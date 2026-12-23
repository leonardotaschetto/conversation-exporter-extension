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
///   curl -X POST http://127.0.0.1:8765/atualizar-exportacao \
///        -H 'Content-Type: application/json' \
///        -d '{"formato": "md", "arquivo": "Desktop/conversa.md"}'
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

/// Exportar pode rolar a conversa inteira, então ganha um prazo maior.
const _exportTimeout = Duration(seconds: 120);

late final String? _token;

/// Comandos aguardando a resposta da extensão, por id.
final _pending = <String, Completer<Map<String, dynamic>>>{};

/// Partes de uma exportação longa (mensagens da extensão têm teto de
/// 1 MB no Native Messaging), por id do comando e índice da parte.
final _exportChunks = <String, Map<int, String>>{};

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
  // Não loga o conteúdo inteiro: uma exportação pode ser enorme (e é a
  // conversa do usuário, não precisa ir parar no stderr).
  log(
    'Da extensão: tipo=${message['tipo']} id=${message['id']} '
    'ok=${message['ok']}',
  );
  if (message['tipo'] == 'extensao-conectada') {
    // Confirma pra extensão que o host está vivo de verdade, pra ela
    // não mostrar "conectado" só porque o Chrome aceitou a chamada.
    sendToExtension({'tipo': 'host-pronto'});
    return;
  }

  final id = message['id']?.toString();
  if (id == null) return;

  if (message['tipo'] == 'exportacao-parte') {
    final indice = (message['indice'] as num?)?.toInt();
    final conteudo = message['conteudo']?.toString();
    if (indice != null && conteudo != null) {
      (_exportChunks[id] ??= {})[indice] = conteudo;
    }
    return;
  }

  if (!_pending.containsKey(id)) return;

  // Exportação longa: remonta o conteúdo a partir das partes recebidas.
  if (message['conteudoEmPartes'] == true) {
    final partes = _exportChunks.remove(id) ?? {};
    final total = (message['partes'] as num?)?.toInt() ?? partes.length;
    final buffer = StringBuffer();
    for (var i = 0; i < total; i++) {
      final parte = partes[i];
      if (parte == null) {
        message = {
          ...message,
          'ok': false,
          'reason': 'Exportação chegou incompleta (faltou a parte $i).',
        };
        break;
      }
      buffer.write(parte);
    }
    if (message['ok'] == true) {
      message = {...message, 'conteudo': buffer.toString()};
    }
  }

  _pending.remove(id)!.complete(message);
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
  final isExport =
      command['tipo'] == 'atualizar-exportacao' ||
      command['tipo'] == 'exportar-conversa';
  final timeout = isExport ? _exportTimeout : _commandTimeout;
  try {
    return await completer.future.timeout(timeout);
  } on TimeoutException {
    _pending.remove(id);
    _exportChunks.remove(id);
    return {
      'ok': false,
      'id': id,
      'reason':
          'A extensão não respondeu em ${timeout.inSeconds}s. '
          'Ela está instalada, recarregada e com a permissão de páginas?',
    };
  }
}

String? _homeDir() =>
    Platform.environment['HOME'] ?? Platform.environment['USERPROFILE'];

String _normalizePath(String path) =>
    File(path).absolute.uri.normalizePath().toFilePath();

/// Grava a conversa exportada no arquivo pedido, atualizando o mesmo
/// arquivo a cada comando. Quem escreve é o host (processo nativo): a
/// extensão, sozinha, só conseguiria baixar um arquivo novo por vez.
///
/// Por segurança, o arquivo precisa ficar dentro da pasta do usuário,
/// fora de pastas ocultas, e ter extensão .md/.json/.txt coerente com o
/// formato — o endpoint é local, mas qualquer programa da máquina pode
/// chamá-lo (use o token se isso for uma preocupação).
Future<Map<String, dynamic>> _writeExportFile(
  Map<String, dynamic> command,
  Map<String, dynamic> result,
) async {
  final conteudo = result['conteudo']?.toString();
  final formato = result['formato']?.toString() ?? 'md';
  if (conteudo == null) {
    return {
      ...result,
      'ok': false,
      'reason': 'A extensão não devolveu o conteúdo da conversa.',
    };
  }

  final home = _homeDir();
  if (home == null || home.isEmpty) {
    return {
      ...result,
      'ok': false,
      'reason': 'Não consegui descobrir a pasta do usuário (HOME).',
    };
  }
  final homePath = _normalizePath(home);
  final sep = Platform.pathSeparator;

  var raw = command['arquivo']?.toString().trim() ?? '';
  if (raw.isEmpty) raw = 'conversa-exportada.$formato';
  if (raw == '~') raw = homePath;
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    raw = '$homePath$sep${raw.substring(2)}';
  }
  var path = File(raw).isAbsolute ? raw : '$homePath$sep$raw';

  final basename = path.split(sep).last;
  if (!basename.contains('.')) {
    path = '$path.$formato';
  } else if (!basename.toLowerCase().endsWith('.$formato')) {
    return {
      ...result,
      'ok': false,
      'reason':
          'O arquivo precisa terminar em .$formato pra combinar com o formato pedido.',
    };
  }
  path = _normalizePath(path);

  if (!path.startsWith('$homePath$sep')) {
    return {
      ...result,
      'ok': false,
      'reason':
          'Por segurança, o arquivo de exportação precisa ficar dentro da sua pasta de usuário ($homePath).',
    };
  }
  final relative = path.substring(homePath.length + 1);
  if (relative.split(sep).any((s) => s.length > 1 && s.startsWith('.'))) {
    return {
      ...result,
      'ok': false,
      'reason': 'Por segurança, o arquivo de exportação não pode ficar em pasta oculta.',
    };
  }

  try {
    final file = File(path);
    await file.parent.create(recursive: true);
    // Escreve num temporário ao lado e renomeia: quem estiver lendo o
    // arquivo nunca vê uma versão pela metade.
    final tmp = File(
      '${file.parent.path}$sep.${file.uri.pathSegments.last}.tmp-$pid-${DateTime.now().microsecondsSinceEpoch}',
    );
    await tmp.writeAsString(conteudo, flush: true);
    try {
      await tmp.rename(path);
    } on FileSystemException {
      // Windows pode recusar renomear por cima de um arquivo existente.
      if (await file.exists()) await file.delete();
      await tmp.rename(path);
    }
  } on FileSystemException catch (e) {
    return {...result, 'ok': false, 'reason': 'Não consegui gravar $path: $e'};
  }

  final clean = {...result}
    ..remove('conteudo')
    ..remove('conteudoEmPartes')
    ..remove('partes');
  return {...clean, 'arquivo': path, 'bytes': utf8.encode(conteudo).length};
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
      'reason': 'Use POST /enviar-no-chat, POST /atualizar-exportacao ou POST /comando.',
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
  } else if (path == '/atualizar-exportacao' || path == '/exportar-conversa') {
    // Corpo opcional: {"formato": "md", "arquivo": "Desktop/conversa.md",
    // "urlContains": "muse", "rolar": true}. Sem corpo, exporta em
    // Markdown pra ~/conversa-exportada.md.
    Map<String, dynamic> decoded = {};
    if (bodyText.trim().isNotEmpty) {
      try {
        final parsed = jsonDecode(bodyText);
        if (parsed is! Map<String, dynamic>) {
          throw const FormatException('não é objeto');
        }
        decoded = parsed;
      } catch (_) {
        await reply(HttpStatus.badRequest, {
          'ok': false,
          'reason': 'Mande um JSON como {"formato": "md", "arquivo": "Desktop/conversa.md"} ou nenhum corpo.',
        });
        return;
      }
    }
    command = {...decoded, 'tipo': 'atualizar-exportacao'};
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
      'reason':
          'Rota desconhecida. Use /health, /enviar-no-chat, '
          '/atualizar-exportacao ou /comando.',
    });
    return;
  }

  var result = await sendCommand(command);
  if (result['ok'] == true &&
      (command['tipo'] == 'atualizar-exportacao' ||
          command['tipo'] == 'exportar-conversa')) {
    result = await _writeExportFile(command, result);
  }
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
    '(POST /enviar-no-chat, POST /atualizar-exportacao, '
    'POST /comando, GET /health)',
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
