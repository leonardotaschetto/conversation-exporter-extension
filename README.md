# Conversation Exporter (Chrome extension)

Current version: **2.1.0**

Conversation Exporter provides three features:

1. **Export the current conversation** as Markdown, JSON, or plain text. Each message includes its text, the speaker when the page identifies them, and a timestamp when available.
2. **Send a message from the extension popup.** Enter your message in the popup and select **Enviar no chat** (Send to chat). The extension inserts the text into the page's chat input and clicks the send button.
3. **Send commands from your own code.** Use the local HTTP endpoint to send chat messages or update a conversation export on demand from Dart, curl, tmux, or another client. The extension includes a Dart Native Messaging host in `native-host/`. See [External commands through the Dart host](#external-commands-through-the-dart-host).

Everything runs locally. Exporting or sending a message from the popup requires a user action. External commands require an additional permission to access pages. The popup prompts you to grant this permission once. Until you grant it, external commands cannot act on browser tabs.

## Quick start

You need a Chromium-based browser such as Chrome, Chromium, Brave, or Edge, as well as Git and Python 3. Python is used only to generate the icons. Install the Dart SDK and add it to your PATH if you plan to use external commands. The popup features do not require Dart. See [Git](https://git-scm.com/) and the [Dart SDK](https://dart.dev/get-dart).

1. **Clone the repository** to a permanent location. The browser loads the extension directly from this directory.

   ```bash
   git clone https://github.com/leonardotaschetto/conversation-exporter-extension.git
   cd conversation-exporter-extension
   ```

2. **Generate the icons.** The repository does not track the PNG files.

   ```bash
   python3 tools/generate_icons.py
   ```

   On Windows, use `py tools\generate_icons.py`.

3. **Load the extension.** Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the cloned directory. You can pin **Conversation Exporter** to the toolbar.

4. **Install the Dart host.** The installer compiles the host and registers it for Native Messaging.

   ```bash
   bash native-host/install/install-linux.sh    # Linux, run without sudo
   bash native-host/install/install-macos.sh    # macOS
   ```

   On Windows, run:

   ```powershell
   powershell -ExecutionPolicy Bypass -File native-host\install\install-windows.ps1
   ```

5. **Grant page access.** Open the chat page and click the extension icon. Confirm that the popup displays **Host Dart conectado** (Dart host connected), then click **Permitir comando externo nas páginas** (Allow external commands on pages). This one-time permission allows external commands to act on tabs without first opening the popup. For regular use, configure an authentication token. Without one, any local process can send messages from your chat account. See [Security](#security).

6. **Check that the host is running.**

   ```bash
   curl http://127.0.0.1:8765/health
   # {"ok":true,"host":"dart","pendentes":0}
   ```

7. **Send a test message** with the chat tab open.

   ```bash
   curl -X POST http://127.0.0.1:8765/enviar-no-chat \
        -H 'Content-Type: application/json' \
        -d '{"texto": "Hello from the terminal!"}'
   # {"tipo":"resultado","id":"...","ok":true,"via":"botão de enviar",
   #  "tabId":123,"titulo":"Muse","url":"https://..."}
   ```

If both requests succeed, the host is running and the extension can send messages to the chat. If you have already configured a token, include the `X-Token` header in both requests as shown in [Security](#security).

## Install the unpacked extension

The recommended installation method is to clone the repository as described above. If you received a ZIP archive instead, extract it to a permanent location and load the extracted directory. The ZIP archive already contains the icons.

In a cloned repository, generate the icons before loading the extension:

```bash
python3 tools/generate_icons.py
```

On Windows, use `py tools\generate_icons.py`. The script uses only the Python standard library and creates `icon16.png`, `icon48.png`, and `icon128.png` in the project root.

1. Open `chrome://extensions`.
2. Enable **Developer mode** in the upper-right corner.
3. Click **Load unpacked** and select the extension directory.
4. To pin **Conversation Exporter**, open the Extensions menu using the puzzle piece icon in the toolbar.

The `key` field in `manifest.json` fixes the extension ID at `nndpbiaghphiifikbankebnejmnkbkpe`. The Dart host is configured for this ID regardless of where you load the extension from.

To update an existing installation, run `git pull` in the cloned repository, regenerate the icons if needed, and click the extension's reload icon at `chrome://extensions`. If the Dart host has changed, rerun its installer to compile and register the updated executable.

## Export a conversation from the popup

1. Open the conversation page, for example a Muse chat.
2. Click the extension icon in the toolbar.
3. Choose Markdown, JSON, or plain text.
4. For long conversations, leave **Rolar a página antes** (Scroll the page first) selected. The extension scrolls to capture messages that load only when they come into view, then restores your original position.
5. Click **Exportar esta página** (Export this page). The browser saves the file to your Downloads folder. The filename includes the page title and timestamp, for example `muse-2026-12-23-03-45-00.md`.

Use `atualizar-exportacao` to update the same file on subsequent exports. See [Update the export file](#update-the-export-file).

To check your installation, export a short conversation as Markdown. The output should follow this format. This example retains the Portuguese labels emitted by the extension.

```markdown
# Minha Conversa Ágil

- Fonte: https://...
- Exportado em: 2026-12-23T08:00:00.000Z
- Mensagens: 2

## 1. Usuário

Olá, vim do terminal!

## 2. Assistente — 05:00

Olá! Como posso ajudar?
```

In JSON, the export contains `title`, `url`, `exportedAt`, `method`, and a `messages` array. Each message has `index`, `speaker`, `timestamp`, and `text` fields. Plain text contains the same content without Markdown formatting.

## Send a message from the popup

1. Open the chat page.
2. Click the extension icon.
3. Enter your message in the **Enviar mensagem no chat** (Send a chat message) field.
4. Click **Enviar no chat** (Send to chat) or press Ctrl+Enter (Cmd+Enter on macOS).

The extension locates the chat input, which may be a `textarea`, an `input`, or a `contenteditable` editor. It inserts the text and triggers the events that React and Vue pages expect. It then waits for the send button to become available and clicks it. If it cannot find the button, it tries submitting the form and then pressing Enter. If none of these methods succeeds, the popup reports the failure and leaves the text in the chat input so you can press Enter yourself.

If the chat input already contains a draft, the extension appends your message to it.

The popup displays the Dart host's connection status or the connection error. If you have not granted page access, it also shows **Permitir comando externo nas páginas**.

## External commands through the Dart host

The Dart host at `native-host/bin/host.dart` handles HTTP requests. The browser starts the host when the extension connects through Native Messaging. The host listens at `http://127.0.0.1:8765` and forwards requests to the extension. The extension runs the command in the chat tab and sends the result back to the host, which returns it as the HTTP response. Any HTTP client can send a local POST request to submit a chat message or refresh an export.

```text
Your code ──POST 127.0.0.1:8765──▶ Dart host ──stdin/stdout──▶ extension ──▶ chat tab
```

The extension reconnects automatically if the service worker goes idle or the host stops. It marks the host as connected after receiving the `host-pronto` confirmation. The message **Host Dart conectado. Endpoint local: http://127.0.0.1:8765** in the popup confirms that the connection is ready.

### Install the host

Add the Dart SDK to your PATH before running the installer. See the [Dart SDK installation instructions](https://dart.dev/get-dart).

- **Linux** — `bash native-host/install/install-linux.sh`
- **macOS** — `bash native-host/install/install-macos.sh`
- **Windows** — `powershell -ExecutionPolicy Bypass -File native-host\install\install-windows.ps1`

Each script compiles the host with `dart compile exe` into `native-host/build/` and registers the host manifest. On Linux and macOS, the browser looks for the manifest in `NativeMessagingHosts`. On Windows, the installer registers it in the Registry. Reload the extension, open the popup, confirm that **Host Dart conectado** appears, and click **Permitir comando externo nas páginas** to grant page access.

#### Linux installer

- Run the installer without `sudo`, using the same account that runs the browser. The installer refuses to run as root because it would register the host under the wrong account.
- The installer always registers the host for Chrome and Chromium. It also registers it for Brave, Edge, Vivaldi, Opera, Thorium, Yandex, and the Beta, Dev, Testing, and Nightly channels when their configuration directories exist. It respects `XDG_CONFIG_HOME`, reports the user, `HOME`, allowed extension ID, executable path, and each registration, and validates the generated manifests.
- For Flatpak and Snap, the browser sandbox cannot access the executable in the project directory. The installer copies the compiled host into the browser's own directory and points the manifest to that copy. The locations are `~/.var/app/<browser-id>/config/.../NativeMessagingHosts/` for Flatpak and `~/snap/...` for Snap. If `native-host/build/token.txt` exists, the installer copies it with mode `600`. Rerun the installer after a host update to replace the copy.
- If the browser uses a custom `--user-data-dir`, place the manifest in `NativeMessagingHosts/` within that directory.

### Endpoints

| Method and route | Description |
| --- | --- |
| `GET /health` | Reports the host status as `{"ok":true,"host":"dart","pendentes":N}`, where `N` is the number of pending commands. |
| `POST /enviar-no-chat` | Sends a chat message. |
| `POST /atualizar-exportacao` | Updates the conversation export file. |
| `POST /exportar-conversa` | Alias for `/atualizar-exportacao`. |
| `POST /comando` | Runs the command specified in the `tipo` field. |

The host waits for the extension to confirm the result before returning the HTTP response. The timeout is 20 seconds for standard commands and 120 seconds for exports, which may involve scrolling through the entire conversation. Errors return `ok: false` and a description in `reason`.

#### Send a chat message

The endpoint accepts a JSON object or a plain text body.

```bash
curl -X POST http://127.0.0.1:8765/enviar-no-chat \
     -H 'Content-Type: application/json' \
     -d '{"texto": "Hello from Dart!"}'

curl -X POST http://127.0.0.1:8765/enviar-no-chat -d 'This is a plain text message.'
```

A successful response looks like this:

```json
{"tipo":"resultado","id":"...","ok":true,"via":"botão de enviar","tabId":123,"titulo":"Muse","url":"https://..."}
```

The `via` field indicates how the extension sent the message, such as by clicking the send button, submitting the form, or pressing Enter. The `tabId`, `titulo`, and `url` fields identify the tab. If the extension cannot find a chat tab or lacks page access, for example, it returns `ok: false` and explains the failure in `reason`.

#### Update the export file

Each chat exports to a fixed file in the user's home directory. On Linux, the path takes this form:

```text
/home/<user>/chat_<chatName>
```

The first export creates the file, and each subsequent export overwrites it. The filename has no timestamp or file extension, regardless of the export format. By default, the host derives the name from the page title, strips accents, and replaces spaces with underscores. A chat titled “Minha Conversa Ágil” therefore exports to `~/chat_Minha_Conversa_Agil`.

The extension reads the conversation and sends the formatted content to the Dart host. It splits large exports into chunks if they exceed the size limit for a single Native Messaging message. The host writes a temporary file alongside the destination and renames it into place so readers always see a complete file.

```bash
# No request body. Use Markdown and derive the chat name from the page title.
curl -X POST http://127.0.0.1:8765/atualizar-exportacao

# Specify options.
curl -X POST http://127.0.0.1:8765/atualizar-exportacao \
     -H 'Content-Type: application/json' \
     -d '{"formato": "md", "urlContains": "muse"}'
```

All request fields are optional.

| Field | Description |
| --- | --- |
| `formato` | Export format. Accepts `md` or `markdown`, `json`, and `txt`, `texto`, or `text`. Defaults to `md`. |
| `nomeDoChat` or `nome` | Overrides the chat name derived from the page title. The same filename rules apply. |
| `urlContains` or `tabId` | Selects a specific tab. See [Run a generic command or select a tab](#run-a-generic-command-or-select-a-tab). |
| `rolar` or `autoScroll` | Set to `false` to read the page without scrolling. Scrolling is enabled by default. |

A successful response looks like this:

```json
{"tipo":"resultado","id":"...","ok":true,"formato":"md","mensagens":42,"titulo":"Minha Conversa Ágil","url":"https://...","metodo":"message-elements","exportadoEm":"2026-12-23T08:00:00.000Z","tabId":123,"arquivo":"/home/voce/chat_Minha_Conversa_Agil","nomeDoChat":"Minha_Conversa_Agil","bytes":12345}
```

The `arquivo` field gives the exact path written, and `metodo` identifies the method used to find messages. The HTTP response contains metadata only. The conversation itself goes into the export file.

> **Filename collisions.** When two chat titles produce the same filename, their exports overwrite the same file. If a chat title changes, the next export uses a new filename and the previous file remains in place. Specify `nomeDoChat` to give different chats distinct filenames or keep a filename stable when its title changes.

#### Run a generic command or select a tab

`POST /comando` accepts the same commands through the `tipo` field, along with the `ping` and `status` diagnostic commands.

```bash
curl http://127.0.0.1:8765/health
curl -X POST http://127.0.0.1:8765/comando -d '{"tipo": "ping"}'
curl -X POST http://127.0.0.1:8765/comando -d '{"tipo": "status"}'
curl -X POST http://127.0.0.1:8765/comando \
     -d '{"tipo": "enviar-no-chat", "texto": "Hello!"}'
curl -X POST http://127.0.0.1:8765/comando \
     -d '{"tipo": "atualizar-exportacao", "formato": "json"}'
```

The `status` response includes `permissaoPaginas`, which indicates whether page access was granted, and `abas`, which lists the open HTTP and HTTPS tabs. Each tab has `tabId`, `titulo`, `url`, and an `ativa` flag indicating whether it is active.

By default, send and export commands target the active tab or the most recent tab that appears to contain a chat. To target a specific tab, include `"urlContains": "muse"` to match part of its URL, or specify its ID with `"tabId": 123`. You can include either field in the JSON body of a command.

#### Call the host from Dart

Use a standard HTTP POST request.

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

### Security

The endpoint listens only on `127.0.0.1`. Any process on the same machine can reach it. **Without a token, any local process can use `/enviar-no-chat` to send messages from your chat account without your knowledge.** Configure a token for regular use. Run without a token only for a brief test on a machine where you trust the software running on it.

Create `native-host/build/token.txt` containing a secret. You can generate one with `openssl rand -hex 24`. Rerun the host installer and reload the extension. Because the browser launches the host, the host reads the token from the file beside its executable. For Flatpak and Snap, the installer copies the token alongside the executable with mode `600`. Once the token is configured, every request must include it in the `X-Token` header.

```bash
curl http://127.0.0.1:8765/health -H "X-Token: $SEU_TOKEN"
curl -X POST http://127.0.0.1:8765/enviar-no-chat \
     -H "X-Token: $SEU_TOKEN" \
     -H 'Content-Type: application/json' \
     -d '{"texto": "Hello, this request includes a token."}'
```

Requests with a missing or invalid token return HTTP `401` with the following response:

```json
{"ok":false,"reason":"Token ausente ou inválido (header X-Token)."}
```

Keep the secret out of version control. The repository's `.gitignore` already excludes `token.txt`. If you launch the host manually, you can also set the token using `--token` or `HOST_TOKEN` and change the port using `--port` or `PORT`. The default port is `8765`.

The `atualizar-exportacao` command writes only to `/home/<user>/chat_<chatName>`. The request cannot supply a destination path. The host writes logs to standard error and records only the command type, ID, and success status. It does not log conversation content.

### Troubleshooting

- **The popup displays “Host Dart não conectado.”** Confirm that the installer completed successfully and that `native-host/build/` is still at the registered path. Reload the extension.
- **The browser reports `Specified native messaging host not found`.** Rerun the installer without `sudo` using the account that runs the browser. Check that the extension ID at `chrome://extensions` is `nndpbiaghphiifikbankebnejmnkbkpe`. For Flatpak or Snap, confirm that the installer registered the host in the browser's own area under `~/.var/app/...` or `~/snap/...`. If you use a custom `--user-data-dir`, confirm that the manifest is in `NativeMessagingHosts/` within that directory.
- **curl cannot connect on port `8765`.** The host runs only while the extension is connected to it. Make sure the browser is open and the extension is loaded, then check with `curl http://127.0.0.1:8765/health`.
- **A command reports a permission error.** Open the popup and click **Permitir comando externo nas páginas**.
- **You need connection logs.** The host logs to standard error. Connection errors also appear in the popup and in the console for the extension's service worker, accessible from `chrome://extensions`.

## Optional tmux workflow

Use one pane to monitor the export file and another as a regular terminal. You can bind keys to send messages and refresh the export from tmux.

To monitor the export, use `tail -F`. It follows the filename and displays the new content each time an export replaces the file.

```bash
tail -n +1 -F ~/chat_Muse
```

To refresh the export with a key press, add a binding to `~/.tmux.conf`. The `-b` option runs the command in the background so tmux remains responsive during the export.

```tmux
bind-key e run-shell -b 'curl -sS -X POST http://127.0.0.1:8765/atualizar-exportacao >/dev/null'
# Alternatively, bind F9 directly without a prefix.
bind-key -n F9 run-shell -b 'curl -sS -X POST http://127.0.0.1:8765/atualizar-exportacao >/dev/null'
```

To send messages through a tmux popup, save this script as `~/bin/chat-input.sh`.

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
  echo 'Unable to send the message. Press any key to close.'
  read -n 1 -s
fi
```

Make the script executable:

```bash
chmod +x ~/bin/chat-input.sh
```

Add this binding to `~/.tmux.conf`:

```tmux
bind-key m display-popup -E -w 80% -h 3 '~/bin/chat-input.sh'
```

Press your tmux prefix followed by `m`, type the message, and press Enter. The script submits the message to the chat and closes the popup. `jq` encodes the input as JSON, including quotes and literal text such as `$(...)`. If you do not use `jq`, the endpoint also accepts plain text with `--data-binary "$texto"`.

To operate without an attached client, create a detached session with fixed dimensions, capture the pane IDs, and use `send-keys` and `capture-pane`.

```bash
esq=$(tmux new-session -d -P -F '#{pane_id}' -s meu-chat -n monitor \
        -x 200 -y 50 'tail -n +1 -F ~/chat_Muse')
dir=$(tmux split-window -h -P -F '#{pane_id}' -t "$esq")

tmux send-keys -t "$dir" 'curl -X POST http://127.0.0.1:8765/atualizar-exportacao' Enter
tmux capture-pane -p -t "$esq"          # Read the left pane.
tmux capture-pane -p -S -200 -t "$dir"  # Include scrollback.
tmux attach -t meu-chat                 # View the session. Press Ctrl-b, then d to detach.
tmux kill-session -t meu-chat
```

The popup and key bindings require an attached client. In a detached session, call curl directly or through `send-keys`. If you configured a token, add `-H "X-Token: $SEU_TOKEN"` to the curl requests in the bindings and popup script. See [Security](#security).

## How the extension finds messages

The extension looks for common message markers, including `data-message-author-role`, `data-message-id`, `data-testid="conversation-turn"`, `data-testid` values containing `message`, `role="article"`, `article` elements, and class names containing `message`, `chat-bubble`, `bubble`, or `turn`. It removes buttons, navigation controls, the composer, and short speaker labels. It filters out nested and near-duplicate copies, then uses attributes, classes, and labels to infer speakers and timestamps.

If it cannot identify any message elements, it exports the page's text blocks. This fallback is reported in the popup or in the response's `metodo` field.

The popup and external commands share the same extraction, formatting, and message sending logic in `shared.js`. An export from the popup contains the same conversation content as an export through `atualizar-exportacao`.

## Limitations

- The browser blocks extensions on `chrome://` pages and in the Chrome Web Store.
- The extension can export only messages the page loads. If earlier messages load only when you scroll up manually, scroll up before exporting.
- Speaker detection is approximate. The export labels an unidentified speaker as `"unknown"` in JSON and `Desconhecido` in Markdown and plain text.
- External commands require an open browser, a loaded extension, and page access. Specify `urlContains` or `tabId` to override the default tab selection.
- Chat titles that resolve to the same filename overwrite the same export. Changing the chat title changes the default filename. Use `nomeDoChat` to distinguish chats or keep a filename stable.

## Project structure

| Path | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3 configuration and fixed extension ID through the `key` field. |
| `popup.html` and `popup.js` | Popup for exporting, sending messages, and viewing host status. |
| `shared.js` | Shared code for extracting and formatting conversations and sending messages. |
| `background.js` | Service worker that manages the connection to the host and handles commands. |
| `tools/generate_icons.py` | Generates the PNG icons, which the repository does not track. |
| `native-host/bin/host.dart` | Dart Native Messaging host and local HTTP endpoint. |
| `native-host/install/` | Installers for Linux, macOS, and Windows. |

## License

MIT. See [LICENSE](LICENSE).
