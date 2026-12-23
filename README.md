# Conversation Exporter (extensão do Chrome)

Versão atual: **2.1.0**. Três coisas:

1. **Exportar a conversa** da página atual pra um arquivo — Markdown, JSON
   ou texto puro. Cada mensagem vai com quem falou (quando a página
   identifica), horário (quando existe) e o texto.
2. **Enviar uma mensagem no chat** da página atual: você digita na caixa de
   texto do painel, clica em **Enviar no chat**, e a extensão digita na
   caixa do chat e clica no botão de enviar por você.
3. **Receber comandos de código seu** (Dart, curl, tmux, o que for) por um
   endpoint HTTP local, via um host de Native Messaging escrito em Dart
   que vem junto, na pasta `native-host/`: mandar mensagem no chat e
   atualizar o arquivo de exportação da conversa quando quiser. Ver
   [Comando externo via host Dart](#comando-externo-via-host-dart).

Tudo roda localmente. O export e o envio pelo painel só agem na página
quando você clica na extensão. O comando externo precisa de uma permissão
extra de páginas, que o painel pede uma vez, com um clique seu — sem ela,
nenhum comando de fora consegue agir numa aba.

## Instalar a extensão (sem compactar)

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

1. Abra `chrome://extensions` no navegador.
2. Ative o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e selecione a pasta da extensão.
4. Opcional: clique no ícone de quebra-cabeça na barra de ferramentas e
   fixe o **Conversation Exporter**.

O ID da extensão é fixo — `nndpbiaghphiifikbankebnejmnkbkpe`, graças ao
campo `key` do `manifest.json` — então o host Dart já vem configurado pra
ele, carregue a extensão de onde carregar.

Pra atualizar uma versão já instalada: atualize o clone (`git pull`) ou
descompacte o zip novo por cima da pasta antiga, gere os ícones de novo se
precisar, e clique no ícone de recarregar da extensão em
`chrome://extensions`. Se o host Dart mudou na atualização, rode o
instalador dele de novo também (ver abaixo) — é ele que compila e registra
o executável novo.

## Exportar pelo painel

1. Abra a página da conversa (por exemplo, um chat do Muse).
2. Clique no botão da extensão na barra de ferramentas.
3. Escolha o formato — Markdown, JSON ou texto puro.
4. Deixe **Rolar a página antes** marcado em conversas longas: a extensão
   rola a página pra mensagens que só aparecem quando visíveis também serem
   capturadas, e depois volta pra posição onde você estava.
5. Clique em **Exportar esta página**. O arquivo baixa pra sua pasta de
   Downloads, com nome baseado no título da página e no horário, ex.:
   `muse-2026-12-23-03-45-00.md`.

Pra um arquivo que se atualiza no lugar, sem gerar um download novo a cada
vez, use o comando externo `atualizar-exportacao` (abaixo).

## Enviar mensagem pelo painel

1. Abra a página do chat.
2. Clique no botão da extensão.
3. Digite a mensagem na caixa **Enviar mensagem no chat**.
4. Clique em **Enviar no chat** (ou aperte Ctrl+Enter / Cmd+Enter).

A extensão procura a caixa de mensagem do chat (textarea, input ou editor
contenteditable), digita o texto nela disparando os eventos que páginas
React/Vue esperam, espera o botão de enviar habilitar e clica nele. Se não
achar o botão, tenta o submit do formulário e depois a tecla Enter. Se
mesmo assim não conseguir enviar, ela avisa no painel e deixa o texto
digitado na caixa do chat — aí é só você apertar Enter.

Se a caixa do chat já tiver um rascunho, a sua mensagem é acrescentada
depois dele, sem apagar nada.

O painel também mostra o estado do host Dart (**"Host Dart conectado"** ou
o erro de conexão) e, quando falta, o botão **Permitir comando externo nas
páginas**.

## Comando externo via host Dart

Extensão não abre porta nem escuta HTTP. Quem faz isso é o host Dart em
`native-host/bin/host.dart`: o navegador lança esse programa quando a
extensão conecta via Native Messaging, o host abre um endpoint em
`http://127.0.0.1:8765`, e cada chamada nesse endpoint vira um comando pra
extensão — que executa na aba do chat e devolve o resultado, que o host
entrega como resposta HTTP. Ou seja, do seu código Dart/Flutter (ou de
qualquer linguagem, ou do terminal) você manda mensagem no chat e atualiza
a exportação quando quiser, com um POST local.

```
seu código ──POST 127.0.0.1:8765──▶ host Dart ──stdin/stdout──▶ extensão ──▶ aba do chat
```

A extensão mantém a conexão com o host viva (reconecta sozinha se o
service worker dormir ou o host cair) e só considera o host "conectado"
quando ele confirma com um `host-pronto` — abrir o painel e ver
**"Host Dart conectado. Endpoint local: http://127.0.0.1:8765"** é a
confirmação de que a ponte inteira está de pé.

### Instalar o host

Pré-requisito: [Dart SDK](https://dart.dev/get-dart) no PATH.

- **Linux:** `bash native-host/install/install-linux.sh`
- **macOS:** `bash native-host/install/install-macos.sh`
- **Windows:** `powershell -ExecutionPolicy Bypass -File native-host\install\install-windows.ps1`

Cada script compila o host (`dart compile exe`) pra `native-host/build/` e
registra o manifesto do host onde o navegador procura (pasta
`NativeMessagingHosts` no Linux/macOS, Registry no Windows). Depois,
recarregue a extensão, abra o painel, confira **"Host Dart conectado"** e
clique em **Permitir comando externo nas páginas** (permissão única,
necessária pro comando agir na aba sem você clicar na extensão antes).

Detalhes do instalador do Linux:

- Rode **sem `sudo`**, como o mesmo usuário que abre o navegador — ele se
  recusa a rodar como root, porque registraria o host na conta errada.
- Registra sempre no Chrome e no Chromium, e também em Brave, Edge,
  Vivaldi, Opera, Thorium, Yandex e canais Beta/Dev/Testing/Nightly quando
  as pastas de configuração deles já existem, respeitando
  `XDG_CONFIG_HOME`. Ele imprime usuário, `HOME`, ID permitido, caminho do
  executável e cada registro feito, e valida os manifestos gerados.
- **Flatpak/Snap:** o sandbox não enxerga o executável na pasta do projeto,
  então o instalador copia o host compilado pra dentro da área do próprio
  navegador (`~/.var/app/<id-do-navegador>/config/.../NativeMessagingHosts/`
  no Flatpak, `~/snap/...` no Snap) e aponta o manifesto pra essa cópia. Se
  existir `native-host/build/token.txt`, ele é copiado junto, com permissão
  `600`. Ao atualizar o host, rode o instalador de novo pra renovar a cópia.
- Se o navegador usa `--user-data-dir` personalizado, o manifesto precisa
  ficar em `NativeMessagingHosts/` dentro daquele diretório.

### Endpoints

| Método e rota | O que faz |
| --- | --- |
| `GET /health` | Saúde do host: `{"ok":true,"host":"dart","pendentes":N}` |
| `POST /enviar-no-chat` | Envia uma mensagem no chat |
| `POST /atualizar-exportacao` | Atualiza o arquivo de exportação da conversa |
| `POST /exportar-conversa` | Apelido de `/atualizar-exportacao` |
| `POST /comando` | Comando genérico com campo `tipo` (ver abaixo) |

A resposta HTTP só volta quando a extensão confirma o resultado — timeout
de 20s nos comandos comuns e de 120s na exportação, que pode rolar a
conversa inteira. Erro volta com `ok:false` e o motivo em `reason`.

#### Enviar mensagem no chat

Aceita JSON ou texto puro no corpo:

```bash
curl -X POST http://127.0.0.1:8765/enviar-no-chat \
     -H 'Content-Type: application/json' \
     -d '{"texto": "olá, vim do Dart!"}'

curl -X POST http://127.0.0.1:8765/enviar-no-chat -d 'texto puro também vai'
```

A resposta traz `ok`, por onde enviou (`via`: botão de enviar, submit ou
Enter) e em qual aba (`tabId`, `titulo`, `url`).

#### Atualizar o arquivo de exportação

O destino é **sempre o mesmo arquivo por chat**:

```
/home/<usuario>/chat_<nomeDoChat>
```

Cria na primeira vez, sobrescreve nas próximas — nada de arquivo novo,
timestamp ou pasta variável a cada exportação. `<nomeDoChat>` vem do título
da página, sem acentos nem espaços (ex.: um chat "Minha Conversa Ágil"
exporta sempre pra `~/chat_Minha_Conversa_Agil`), e o arquivo não tem
extensão no nome, qualquer que seja o formato do conteúdo. Quem grava é o
host Dart (a extensão sozinha só conseguiria baixar um arquivo novo por
vez): a extensão lê a conversa, devolve o conteúdo formatado pro host — em
partes, quando a conversa é longa demais pra uma mensagem só de Native
Messaging — e o host sobrescreve o arquivo de forma atômica (temporário ao
lado + rename), então quem estiver lendo nunca vê uma versão pela metade.

```bash
# Sem corpo: Markdown, nome do chat vindo do título da página
curl -X POST http://127.0.0.1:8765/atualizar-exportacao

# Com opções
curl -X POST http://127.0.0.1:8765/atualizar-exportacao \
     -H 'Content-Type: application/json' \
     -d '{"formato": "md", "urlContains": "muse"}'
```

Campos aceitos (todos opcionais):

- `formato`: `md`/`markdown`, `json` ou `txt`/`texto`/`text`. Padrão: `md`.
- `nomeDoChat` (ou `nome`): força o nome usado no arquivo, em vez do
  título da página. Passa pela mesma limpeza de acentos/espaços.
- `urlContains` / `tabId`: miram numa aba específica (ver "Escolher a aba").
- `rolar`: `false` pra não rolar a página antes de ler. `autoScroll` é
  aceito como apelido. Padrão: rola.

A resposta traz `ok`, `arquivo` (caminho exato gravado), `nomeDoChat`,
`bytes`, `mensagens`, `formato`, `titulo`, `url`, `metodo` (como as
mensagens foram encontradas) e `exportadoEm`. O conteúdo da conversa em si
não volta na resposta HTTP — ele vai só pro arquivo.

#### Comando genérico e escolher a aba

`POST /comando` aceita os mesmos comandos pelo campo `tipo`, mais dois de
diagnóstico:

```bash
curl http://127.0.0.1:8765/health
curl -X POST http://127.0.0.1:8765/comando -d '{"tipo": "ping"}'
curl -X POST http://127.0.0.1:8765/comando -d '{"tipo": "status"}'
curl -X POST http://127.0.0.1:8765/comando \
     -d '{"tipo": "enviar-no-chat", "texto": "olá!"}'
curl -X POST http://127.0.0.1:8765/comando \
     -d '{"tipo": "atualizar-exportacao", "formato": "json"}'
```

O `status` devolve `permissaoPaginas` (se a permissão de páginas foi
concedida) e `abas`: as abas HTTP/HTTPS abertas, com `tabId`, `titulo`,
`url` e qual está `ativa`.

Por padrão, enviar/exportar agem na aba ativa ou na aba que parece ser de
chat mais recente — nunca numa aba qualquer. Pra mirar numa aba específica,
mande `"urlContains": "muse"` (trecho da URL) ou `"tabId": 123` junto no
JSON, em qualquer um dos comandos.

#### Do seu código Dart

É um POST comum:

```dart
import 'dart:convert';
import 'dart:io';

Future<void> enviarNoChat(String texto) async {
  final client = HttpClient();
  final req = await client.postUrl(
    Uri.parse('http://127.0.0.1:8765/enviar-no-chat'),
  );
  req.headers.contentType = ContentType.json;
  req.write(jsonEncode({'texto': texto}));
  final resp = await req.close();
  print(await utf8.decoder.bind(resp).join());
  // {"ok":true,"via":"botão de enviar",...}
  client.close();
}

Future<void> atualizarExportacao() async {
  final client = HttpClient();
  final req = await client.postUrl(
    Uri.parse('http://127.0.0.1:8765/atualizar-exportacao'),
  );
  final resp = await req.close();
  print(await utf8.decoder.bind(resp).join());
  // {"ok":true,"arquivo":"/home/voce/chat_Muse","mensagens":42,...}
  client.close();
}
```

### Segurança

O endpoint escuta só em `127.0.0.1`, então nada fora da sua máquina alcança
ele — mas qualquer programa local alcança, e um comando local consegue
mandar mensagem no seu chat. Se quiser trancar, crie um arquivo
`native-host/build/token.txt` com um segredo qualquer e rode o instalador
de novo (o host lê esse arquivo ao lado do executável, já que quem lança
ele é o navegador, sem argumentos seus; no Flatpak/Snap o instalador copia
o token junto da cópia do host). Com token, toda chamada precisa do header
`X-Token` com o mesmo segredo. O host também aceita `--token` e a variável
`HOST_TOKEN` quando lançado manualmente, e `--port`/`PORT` pra trocar a
porta (padrão 8765).

Mesmo sem token, o `atualizar-exportacao` só grava no arquivo fixo
`/home/<usuario>/chat_<nomeDoChat>` — o comando não escolhe caminho. E os
logs do host (stderr) registram só tipo/id/ok dos comandos, nunca o
conteúdo da conversa.

### Se não conectar

- Painel diz "Host Dart não conectado": confira se o script de instalação
  rodou sem erro, se a pasta `native-host/build/` continua onde estava
  (o registro aponta pra lá) e recarregue a extensão.
- Erro `Specified native messaging host not found`: o navegador não achou o
  manifesto do host na pasta de configuração dele. Rode o instalador de novo
  **sem `sudo`**, como o mesmo usuário que abre o navegador, e confira se o
  ID em `chrome://extensions` é `nndpbiaghphiifikbankebnejmnkbkpe`. Se o
  navegador é Flatpak/Snap, confira se o instalador registrou na área dele
  (`~/.var/app/...` ou `~/snap/...`) — é lá que o sandbox procura. Se usa
  `--user-data-dir` personalizado, o manifesto precisa ficar em
  `NativeMessagingHosts/` dentro daquele diretório.
- `curl` não conecta na 8765: o host só roda enquanto a extensão está
  conectada nele — ou seja, com o navegador aberto e a extensão carregada.
  Confira com `curl http://127.0.0.1:8765/health`.
- Comando volta com erro de permissão: abra o painel e clique em
  **Permitir comando externo nas páginas**.
- Logs do host vão pro stderr dele; erros de conexão aparecem no painel e
  no console do service worker (`chrome://extensions` → "service worker").

## Fluxo com tmux (opcional)

O desenho que motivou o comando externo: um painel monitorando o arquivo
de exportação, outro com terminal normal, e teclas pra enviar mensagem e
atualizar a exportação sem sair do tmux.

Monitorar o arquivo (o `tail -F` segue pelo nome e mostra o conteúdo novo
cada vez que a exportação sobrescreve o arquivo):

```bash
tail -n +1 -F ~/chat_Muse
```

Atualizar a exportação com uma tecla, no `~/.tmux.conf` (o `-b` roda em
background pra não travar o tmux enquanto a exportação rola a conversa):

```tmux
bind-key e run-shell -b 'curl -sS -X POST http://127.0.0.1:8765/atualizar-exportacao >/dev/null'
# ou sem prefixo:
bind-key -n F9 run-shell -b 'curl -sS -X POST http://127.0.0.1:8765/atualizar-exportacao >/dev/null'
```

Enviar mensagem sem sair do tmux: um popup como caixa de entrada. Script
`~/bin/chat-input.sh`:

```bash
#!/usr/bin/env bash
set -o pipefail

read -e -p 'chat> ' texto || exit 0
[ -n "${texto// }" ] || exit 0

if ! jq -n --arg texto "$texto" '{texto: $texto}' |
     curl -sS -X POST http://127.0.0.1:8765/enviar-no-chat \
       -H 'Content-Type: application/json' \
       --data-binary @- >/dev/null; then
  echo
  echo 'Falhou ao enviar. Aperte qualquer tecla pra fechar.'
  read -n 1 -s
fi
```

```bash
chmod +x ~/bin/chat-input.sh
```

```tmux
bind-key m display-popup -E -w 80% -h 3 '~/bin/chat-input.sh'
```

`prefix + m`, digita, Enter — a mensagem cai no chat e o popup fecha. O
`jq` monta o JSON, então aspas e `$(...)` no texto vão escapados; sem
`jq`, o endpoint também aceita texto puro (`--data-binary "$texto"`).

E pra operar a sessão headless (sem attach): crie detached com tamanho
fixo, guarde os `pane_id`, e controle com `send-keys`/`capture-pane`:

```bash
esq=$(tmux new-session -d -P -F '#{pane_id}' -s meu-chat -n monitor \
        -x 200 -y 50 'tail -n +1 -F ~/chat_Muse')
dir=$(tmux split-window -h -P -F '#{pane_id}' -t "$esq")

tmux send-keys -t "$dir" 'curl -X POST http://127.0.0.1:8765/atualizar-exportacao' Enter
tmux capture-pane -p -t "$esq"          # lê o painel da esquerda
tmux capture-pane -p -S -200 -t "$dir"  # com histórico
tmux attach -t meu-chat                 # entra pra olhar (Ctrl-b d sai)
tmux kill-session -t meu-chat
```

Popup e `bind-key` precisam de um cliente anexado; headless, chame os
`curl` direto ou via `send-keys`.

## Como ela encontra as mensagens

O scraper procura marcações comuns de mensagem (`data-message-author-role`,
`data-message-id`, `data-testid="conversation-turn"`, `data-testid`
contendo "message", `role="article"`, elementos `article` e classes
contendo "message", "chat-bubble", "bubble" ou "turn"), remove botões,
navegação, a caixa de composição e rótulos curtos de autor, elimina cópias
aninhadas e quase-duplicadas, e tenta identificar quem falou e o horário
pelos atributos, classes ou rótulos. Se não reconhecer nenhum elemento de
mensagem, exporta os blocos de texto da página e avisa (`metodo` na
resposta, mensagem no painel).

A mesma lógica de leitura/formatação e de envio é compartilhada entre o
painel e o comando externo (`shared.js`), então exportar pelo painel e
pelo `atualizar-exportacao` produzem o mesmo conteúdo.

## Limites

- O navegador bloqueia extensões em páginas `chrome://` e na Chrome Web
  Store.
- Só dá pra exportar mensagens que a página realmente carrega. A rolagem
  automática ajuda, mas se a conversa só carrega mensagens antigas quando
  você rola pra cima manualmente, role pra cima primeiro e depois exporte.
- A identificação de quem falou é uma estimativa; quem não for reconhecido
  sai como `"unknown"` (JSON) / `Desconhecido` (Markdown e texto).
- O comando externo só funciona com o navegador aberto, a extensão
  carregada e a permissão de páginas concedida — e mira na aba ativa/de
  chat, salvo `urlContains`/`tabId` explícitos.

## Estrutura do projeto

```
manifest.json                  extensão (MV3), ID fixo via "key"
popup.html / popup.js          painel: exportar, enviar, estado do host
shared.js                      leitura/formatação da conversa e envio no chat
background.js                  service worker: conexão com o host e comandos
tools/generate_icons.py        gera os ícones PNG (não versionados)
native-host/bin/host.dart      host de Native Messaging + endpoint HTTP local
native-host/install/           instaladores Linux, macOS e Windows
```

Licença: MIT (ver `LICENSE`).
