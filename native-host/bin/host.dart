/// Native Messaging host (Dart) da extensão Conversation Exporter.
///
/// O Chrome lança este programa quando a extensão chama
/// `chrome.runtime.connectNative("com.lume.conversation_exporter")`.
/// A conversa com a extensão é por stdin/stdout, com cada mensagem
/// sendo um JSON precedido de 4 bytes (tamanho, little-endian).
///
/// Como o Chrome é quem lança o host, quem quer mandar um comando
/// "quando quiser" chama o endpoint HTTP local que este host abre:
///
///   curl -X POST http://127.0.0.1:8765/enviar-no-chat \
///        -H 'Content-Type: application/json' \
///        -d '{"texto": "olá, vim do Dart!"}'
///
///   curl http://127.0.0.1:8765/health
///   curl -X POST http://127.0.0.1:8765/comando \
///        -d '{"tipo": "status"}'
///
/// A resposta HTTP só volta depois que a extensão confirma o resultado
/// (ou depois do timeout). Logs vão pro stderr — stdout é o canal do
/// protocolo e qualquer print() nele corrompe a comunicação.
///
/// Opções:
///   --port 8765     porta do endpoint local (ou env PORT)
///   --token segredo exige header X-Token nas chamadas (ou env HOST_TOKEN)
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

const _defaultPort = 8765;
const _commandTimeout = Duration(seconds: 20);

late final String? _token;

/// Comandos aguardando a resposta da extensão, por id.
final _pending = <String, Completer<Map<String, dynamic>>>{};
var _nextId = 0;

void log(String message) => stderr.writeln('[host-dart] $message');

/// Envia uma mensagem pra extensão pelo stdout, com o enquadramento
/// do Native Messaging: 4 bytes de tamanho (little-endian) + JSON.
void sendToExtension(Map<String, dynamic> message) {
  final payload = utf8.encode(jsonEncode(message));
  final header = ByteData(4)..setUint32(0, payload.length, Endian.little);
  stdout.add(header.buffer.asUint8List());
  stdout.add(payload);
}

/// Lê mensagens da extensão do stdin, remontando o enquadramento
/// (os chunks do stdin não respeitam fronteira de mensagem).
void listenToExtension() {
  var buffer = <int>[];
  stdin.listen(
    (chunk) {
      buffer.addAll(chunk);
      while (buffer.length >= 4) {
        final length = ByteData.sublistView(
          Uint8List.fromList(buffer.sublist(0, 4)),
        ).getUint32(0, Endian.little);
        if (buffer.length < 4 + length) break;
        final raw = buffer.sublist(4, 4 + length);
        buffer = buffer.sublist(4 + length);
        try {
          final message = jsonDecode(utf8.decode(raw));
          if (message is Map<String, dynamic>) handleFromExtension(message);
        } catch (e) {
          log('Mensagem inválida da extensão: $e');
        }
      }
    },
    onDone: () {
      log('Extensão desconectou (stdin fechou). Encerrando.');
      exit(0);
    },
    onError: (Object e) {
      log('Erro no stdin: $e');
      exit(1);
    },
  );
}

void handleFromExtension(Map<String, dynamic> message) {
  log('Da extensão: ${jsonEncode(message)}');
  if (message['tipo'] == 'extensao-conectada') {
    // Confirma pra extensão que o host está vivo de verdade, pra ela
    // não mostrar "conectado" só porque o Chrome aceitou a chamada.
    sendToExtension({'tipo': 'host-pronto'});
    return;
  }
  final id = message['id']?.toString();
  if (id != null && _pending.containsKey(id)) {
    _pending.remove(id)!.complete(message);
  }
}

/// Manda um comando pra extensão e espera o resultado dela.
Future<Map<String, dynamic>> sendCommand(Map<String, dynamic> command) async {
  // Id único por comando em andamento: se o cliente reusar um id que já
  // está pendente, gera outro em vez de roubar a resposta do primeiro.
  var id = command['id']?.toString() ?? 'cmd-${++_nextId}';
  while (_pending.containsKey(id)) {
    id = '$id-${++_nextId}';
  }
  command['id'] = id;
  final completer = Completer<Map<String, dynamic>>();
  _pending[id] = completer;
  sendToExtension(command);
  try {
    return await completer.future.timeout(_commandTimeout);
  } on TimeoutException {
    _pending.remove(id);
    return {
      'ok': false,
      'id': id,
      'reason':
          'A extensão não respondeu em ${_commandTimeout.inSeconds}s. '
          'Ela está instalada, recarregada e com a permissão de páginas?',
    };
  }
}

Future<void> handleHttp(HttpRequest request) async {
  final path = request.uri.path;

  Future<void> reply(int status, Map<String, dynamic> body) async {
    request.response
      ..statusCode = status
      ..headers.contentType = ContentType.json
      ..write(jsonEncode(body));
    await request.response.close();
  }

  if (_token != null && request.headers.value('x-token') != _token) {
    await reply(HttpStatus.unauthorized, {
      'ok': false,
      'reason': 'Token ausente ou inválido (header X-Token).',
    });
    return;
  }

  if (request.method == 'GET' && path == '/health') {
    await reply(HttpStatus.ok, {
      'ok': true,
      'host': 'dart',
      'pendentes': _pending.length,
    });
    return;
  }

  if (request.method != 'POST') {
    await reply(HttpStatus.methodNotAllowed, {
      'ok': false,
      'reason': 'Use POST /enviar-no-chat ou POST /comando.',
    });
    return;
  }

  final bodyText = await utf8.decoder.bind(request).join();
  Map<String, dynamic> command;

  if (path == '/enviar-no-chat') {
    // Aceita JSON {"texto": "..."} ou texto puro no corpo.
    String? texto;
    Map<String, dynamic> extra = {};
    try {
      final decoded = jsonDecode(bodyText);
      if (decoded is Map<String, dynamic>) {
        texto = decoded['texto']?.toString();
        extra = decoded;
      } else if (decoded is String) {
        texto = decoded;
      } else {
        // JSON válido mas não é objeto (ex.: "123"): trata como texto puro.
        texto = bodyText.trim();
      }
    } catch (_) {
      texto = bodyText.trim();
    }
    if (texto == null || texto.trim().isEmpty) {
      await reply(HttpStatus.badRequest, {
        'ok': false,
        'reason': 'Mande {"texto": "sua mensagem"} ou texto puro no corpo.',
      });
      return;
    }
    command = {...extra, 'tipo': 'enviar-no-chat', 'texto': texto};
  } else if (path == '/comando') {
    try {
      final decoded = jsonDecode(bodyText);
      if (decoded is! Map<String, dynamic> || decoded['tipo'] == null) {
        throw const FormatException('sem tipo');
      }
      command = decoded;
    } catch (_) {
      await reply(HttpStatus.badRequest, {
        'ok': false,
        'reason': 'Mande um JSON com "tipo", ex.: {"tipo": "status"}',
      });
      return;
    }
  } else {
    await reply(HttpStatus.notFound, {
      'ok': false,
      'reason': 'Rota desconhecida. Use /health, /enviar-no-chat ou /comando.',
    });
    return;
  }

  final result = await sendCommand(command);
  await reply(
    result['ok'] == true ? HttpStatus.ok : HttpStatus.badGateway,
    result,
  );
}

Future<void> main(List<String> args) async {
  var port = int.tryParse(Platform.environment['PORT'] ?? '') ?? _defaultPort;
  _token = Platform.environment['HOST_TOKEN'];

  for (var i = 0; i < args.length; i++) {
    if (args[i] == '--port' && i + 1 < args.length) {
      port = int.tryParse(args[++i]) ?? port;
    } else if (args[i] == '--token' && i + 1 < args.length) {
      _token = args[++i];
    }
    // O Chrome passa a origem da extensão como argumento
    // (chrome-extension://.../); ignoramos.
  }

  // Como quem lança o host é o Chrome (sem os seus argumentos), o token
  // também pode vir de um arquivo token.txt ao lado do executável.
  if (_token == null) {
    try {
      final tokenFile = File.fromUri(Platform.script.resolve('token.txt'));
      if (tokenFile.existsSync()) {
        final fromFile = tokenFile.readAsStringSync().trim();
        if (fromFile.isNotEmpty) _token = fromFile;
      }
    } catch (_) {
      // Sem token.txt legível: segue sem token.
    }
  }

  listenToExtension();

  // Se a porta estiver ocupada (host anterior ainda encerrando numa
  // reconexão, por exemplo), tenta de novo por alguns segundos em vez
  // de morrer na largada e entrar em loop de desconexão.
  HttpServer? server;
  for (var attempt = 1; attempt <= 20 && server == null; attempt++) {
    try {
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
    } on SocketException catch (e) {
      if (attempt == 20) {
        log(
          'Não consegui abrir a porta $port ($e). '
          'Outro host já está rodando? Encerrando.',
        );
        exit(1);
      }
      await Future<void>.delayed(const Duration(milliseconds: 500));
    }
  }
  log(
    'Endpoint local ouvindo em http://127.0.0.1:$port '
    '(POST /enviar-no-chat, POST /comando, GET /health)',
  );
  if (_token != null) log('Token exigido via header X-Token.');

  await for (final request in server!) {
    unawaited(
      handleHttp(request).catchError((Object e) async {
        log('Erro tratando requisição: $e');
        try {
          request.response
            ..statusCode = HttpStatus.internalServerError
            ..write(jsonEncode({'ok': false, 'reason': '$e'}));
          await request.response.close();
        } catch (_) {}
      }),
    );
  }
}
