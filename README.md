# Conversation Exporter (extensão do Chrome)

Três coisas:

1. **Exportar a conversa** da página atual pra um arquivo — Markdown, JSON
   ou texto puro. Cada mensagem vai com quem falou (quando a página
   identifica), horário (quando existe) e o texto.
2. **Enviar uma mensagem no chat** da página atual: você digita na caixa de
   texto do painel, clica em **Enviar no chat**, e a extensão digita na
   caixa do chat e clica no botão de enviar por você.
3. **Receber comandos de código seu** (Dart, curl, o que for) por um
   endpoint HTTP local, via um host de Native Messaging escrito em Dart
   que vem junto, na pasta `native-host/`: mandar mensagem no chat e
   atualizar o arquivo de exportação da conversa quando quiser. Ver
   [Comando externo via host Dart](#comando-externo-via-host-dart).

Tudo roda localmente. O export e o envio pelo painel só agem na página
quando você clica na extensão. O comando externo precisa de uma permissão
extra de páginas, que o painel pede uma vez, com um clique seu — sem ela,
nenhum comando de fora consegue agir numa aba.

## Instalar (sem compactar)

Se você baixou o zip, descompacte `conversation-exporter-extension.zip`
num lugar permanente (o Chrome carrega a extensão daquela pasta, então não
apague). O zip já vem com os ícones.

Se você clonou este repositório, gere os ícones antes de carregar a
extensão — os PNGs não ficam versionados:

```bash
python3 tools/generate_icons.py
```

No Windows, use `py tools\generate_icons.py`. O script usa só a biblioteca
padrão do Python e cria `icon16.png`, `icon48.png` e `icon128.png` na raiz
do projeto.

Depois:

1. Abra `chrome://extensions` no Chrome.
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione a pasta da extensão.
4. Opcional: clique no ícone de quebra-cabeça na barra de ferramentas e
   fixe o **Conversation Exporter**.

Pra atualizar uma versão já instalada: descompacte o zip novo por cima da
pasta antiga (ou atualize o clone e gere os ícones de novo, se precisar) e
clique no ícone de recarregar da extensão em `chrome://extensions`.

## Exportar

1. Abra a página da conversa (por exemplo, este chat do Muse).
2. Clique no botão da extensão na barra de ferramentas.
3. Escolha o formato — Markdown, JSON ou texto puro.
4. Deixe **Rolar a página antes** marcado em conversas longas: a extensão
   rola a página pra mensagens que só aparecem quando visíveis também serem
   capturadas, e depois volta pra posição onde você estava.
5. Clique em **Exportar esta página**. O arquivo baixa pra sua pasta de
   Downloads, com nome baseado no título da página e no horário, ex.:
   `muse-2026-12-23-03-45-00.md`.

## Enviar mensagem no chat

1. Abra a página do chat.
2. Clique no botão da extensão.
3. Digite a mensagem na caixa **Enviar mensagem no chat**.
4. Clique em **Enviar no chat** (ou aperte Ctrl+Enter).

A extensão procura a caixa de mensagem do chat (textarea ou editor
contenteditable), digita o texto nela disparando os eventos que páginas
React/Vue esperam, espera o botão de enviar habilitar e clica nele. Se não
achar o botão, tenta o submit do formulário e depois a tecla Enter. Se
mesmo assim não conseguir enviar, ela avisa no painel e deixa o texto
digitado na caixa do chat — aí é só você apertar Enter.

Se a caixa do chat já tiver um rascunho, a sua mensagem é acrescentada
depois dele, sem apagar nada.

## Comando externo via host Dart

Extensão não abre porta nem escuta HTTP. Quem faz isso é o host Dart em
`native-host/bin/host.dart`: o Chrome lança esse programa quando a extensão
conecta via Native Messaging, o host abre um endpoint em
`http://127.0.0.1:8765`, e cada chamada nesse endpoint vira um comando pra
extensão — que executa na aba do chat e devolve o resultado, que o host
entrega como resposta HTTP. Ou seja, do seu código Dart/Flutter (ou de
qualquer linguagem) você manda mensagem no chat quando quiser, com um POST
local.

```
seu código ──POST 127.0.0.1:8765──▶ host Dart ──stdin/stdout──▶ extensão ──▶ aba do chat
```

### Instalar o host

Pré-requisito: [Dart SDK](https://dart.dev/get-dart) no PATH. O ID da
extensão é fixo (`nndpbiaghphiifikbankebnejmnkbkpe`, graças ao campo `key`
do manifest), então os scripts já vêm com ele.

- **Linux:** `native-host/install/install-linux.sh`
- **macOS:** `native-host/install/install-macos.sh`
- **Windows:** `powershell -ExecutionPolicy Bypass -File native-host\install\install-windows.ps1`

Cada script compila o host (`dart compile exe`) pra `native-host/build/` e
registra o manifesto do host onde o Chrome procura (pasta
`NativeMessagingHosts` no Linux/macOS, Registry no Windows). Depois,
recarregue a extensão em `chrome://extensions`, abra o painel dela,
confira **"Host Dart conectado"** e clique em **Permitir comando externo
nas páginas** (permissão única, necessária pro comando agir na aba sem você
clicar na extensão antes).

> Atenção: como o ID mudou nesta versão, o Chrome trata como uma extensão
> nova. Se a versão antiga ainda estiver instalada, pode remover.

### Usar

```bash
# Mandar mensagem no chat (JSON ou texto puro)
curl -X POST http://127.0.0.1:8765/enviar-no-chat \
     -H 'Content-Type: application/json' \
     -d '{"texto": "olá, vim do Dart!"}'

curl -X POST http://127.0.0.1:8765/enviar-no-chat -d 'texto puro também vai'

# Atualizar o arquivo de exportação da conversa. O destino é sempre o
# mesmo por chat: /home/<usuario>/chat_<nomeDoChat> (cria na primeira
# vez, sobrescreve nas próximas — nada de arquivo novo a cada vez).
curl -X POST http://127.0.0.1:8765/atualizar-exportacao

curl -X POST http://127.0.0.1:8765/atualizar-exportacao \
     -H 'Content-Type: application/json' \
     -d '{"formato": "md", "urlContains": "muse"}'

# Saúde do host e comandos genéricos
curl http://127.0.0.1:8765/health
curl -X POST http://127.0.0.1:8765/comando -d '{"tipo": "status"}'
curl -X POST http://127.0.0.1:8765/comando -d '{"tipo": "ping"}'
```

Do seu código Dart, é um POST comum:

```dart
final client = HttpClient();
final req = await client.postUrl(Uri.parse('http://127.0.0.1:8765/enviar-no-chat'));
req.headers.contentType = ContentType.json;
req.write(jsonEncode({'texto': 'olá, vim do Dart!'}));
final resp = await req.close();
print(await utf8.decoder.bind(resp).join()); // {"ok":true,"via":"botão de enviar",...}
```

A resposta HTTP só volta quando a extensão confirma (timeout de 20s; 120s
na exportação, que pode rolar a conversa inteira), com `ok`, por onde
enviou (`via`), e em qual aba. Por padrão a extensão escolhe a aba ativa /
de chat mais recente; pra mirar numa aba específica, mande
`"urlContains": "muse"` ou `"tabId": 123` junto no JSON (o comando
`status` lista as abas com seus ids).

No `atualizar-exportacao`, quem grava o arquivo é o host Dart (a extensão
sozinha só conseguiria baixar um arquivo novo por vez): a extensão lê a
conversa, devolve o conteúdo formatado (`md`, `json` ou `txt`) pro host, e
ele sobrescreve de forma atômica sempre o mesmo arquivo por chat:
`/home/<usuario>/chat_<nomeDoChat>`, onde `<nomeDoChat>` vem do título da
página, sem acentos nem espaços (ex.: `chat_Minha_Conversa`). A resposta
traz `arquivo`, `nomeDoChat`, `bytes` e `mensagens`. Campos aceitos:
`formato`, `nomeDoChat` (pra forçar o nome), `urlContains`, `tabId` e
`rolar` (`false` pra não rolar a página antes de ler).

### Segurança

O endpoint escuta só em `127.0.0.1`, então nada fora da sua máquina alcança
ele — mas qualquer programa local alcança. Se quiser trancar, crie um
arquivo `native-host/build/token.txt` com um segredo qualquer (o host lê
esse arquivo ao lado do executável, já que quem lança ele é o Chrome, sem
argumentos seus). Com token, toda chamada precisa do header `X-Token` com
o mesmo segredo. Mesmo sem token, o `atualizar-exportacao` só grava no
arquivo fixo `/home/<usuario>/chat_<nomeDoChat>`.

### Se não conectar

- Painel diz "Host Dart não conectado": confira se o script de instalação
  rodou sem erro, se a pasta `native-host/build/` continua onde estava
  (o registro aponta pra lá) e recarregue a extensão.
- Erro `Specified native messaging host not found`: o navegador não achou o
  manifesto do host na pasta de configuração dele. Rode o instalador de novo
  **sem `sudo`**, como o mesmo usuário que abre o navegador. No Linux ele
  registra no Chrome/Chromium e também em Brave, Edge, Vivaldi, Opera e
  canais Beta/Dev quando as pastas deles existem, respeitando
  `XDG_CONFIG_HOME`. Confira se o ID em `chrome://extensions` é
  `nndpbiaghphiifikbankebnejmnkbkpe`. Se o navegador usa
  `--user-data-dir` personalizado, o manifesto precisa ficar em
  `NativeMessagingHosts/` dentro daquele diretório. Em navegador Flatpak ou
  Snap, o sandbox não enxerga o executável na pasta do projeto, então o
  instalador copia o host pra dentro da área do próprio navegador
  (`~/.var/app/<id-do-navegador>/config/.../NativeMessagingHosts/`) e aponta
  o manifesto pra essa cópia; ao atualizar o host, rode o instalador de novo
  pra renovar a cópia.
- `curl` não conecta na 8765: o host só roda enquanto a extensão está
  conectada nele — ou seja, com o Chrome aberto e a extensão carregada.
- Comando volta com erro de permissão: abra o painel e clique em
  **Permitir comando externo nas páginas**.
- Logs do host vão pro stderr dele; erros de conexão aparecem no painel e
  no console do service worker (`chrome://extensions` → "service worker").

## Como ela encontra as mensagens

O scraper procura marcações comuns de mensagem (`data-message-author-role`,
`data-message-id`, `data-testid` contendo "message", elementos `article` e
classes contendo "message", "bubble" ou "turn"), remove botões e outros
elementos da interface, elimina cópias aninhadas e tenta identificar quem
falou pelos atributos, classes ou rótulos de autor. Se não reconhecer
nenhum elemento de mensagem, exporta os blocos de texto da página e avisa
no painel.

## Limites

- O Chrome bloqueia extensões em páginas `chrome://` e na Chrome Web Store.
- Só dá pra exportar mensagens que a página realmente carrega. Se a
  conversa só carrega mensagens antigas quando você rola pra cima
  manualmente, role pra cima primeiro e depois exporte.
- A identificação de quem falou é uma estimativa; quem não for reconhecido
  sai como `"unknown"` (JSON) / `Desconhecido` (Markdown e texto).
