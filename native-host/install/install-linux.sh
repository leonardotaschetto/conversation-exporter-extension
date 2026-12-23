#!/usr/bin/env bash
# Compila o host Dart e registra nos navegadores Chromium encontrados (Linux).
# Uso: ./install-linux.sh [ID_DA_EXTENSAO]
set -euo pipefail

EXTENSION_ID="${1:-nndpbiaghphiifikbankebnejmnkbkpe}"
HOST_NAME="com.lume.conversation_exporter"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_DIR="$(dirname "$SCRIPT_DIR")"
BUILD_DIR="$HOST_DIR/build"
EXE="$BUILD_DIR/$HOST_NAME"

# O Chrome usa XDG_CONFIG_HOME quando ele está definido; registrar sempre em
# ~/.config faz o navegador responder "native messaging host not found" em
# instalações com esse diretório personalizado.
if [[ -n "${XDG_CONFIG_HOME:-}" && "$XDG_CONFIG_HOME" = /* ]]; then
  CONFIG_HOME="$XDG_CONFIG_HOME"
else
  CONFIG_HOME="$HOME/.config"
fi

if [[ "${EUID:-$(id -u)}" -eq 0 && -n "${SUDO_USER:-}" && "$SUDO_USER" != "root" ]]; then
  echo "Não rode este instalador com sudo: o registro iria para a conta root" >&2
  echo "e o navegador do usuário $SUDO_USER não encontraria o host." >&2
  echo "Rode de novo sem sudo, como o mesmo usuário que abre o navegador." >&2
  exit 1
fi

command -v dart >/dev/null || { echo "Dart SDK não encontrado no PATH. Instale de https://dart.dev/get-dart"; exit 1; }

mkdir -p "$BUILD_DIR"
echo "Compilando $HOST_DIR/bin/host.dart ..."
dart compile exe "$HOST_DIR/bin/host.dart" -o "$EXE"
chmod +x "$EXE"

json_escape() {
  local value="$1"
  value=${value//\\/\\\\}
  value=${value//\"/\\\"}
  value=${value//$'\n'/\\n}
  value=${value//$'\r'/\\r}
  value=${value//$'\t'/\\t}
  printf '%s' "$value"
}

BASES=()
add_base() {
  local candidate="$1" existing
  for existing in "${BASES[@]+"${BASES[@]}"}"; do
    [[ "$existing" == "$candidate" ]] && return 0
  done
  BASES+=("$candidate")
}

# Chrome e Chromium estáveis são registrados sempre. Os demais navegadores e
# canais só entram se a pasta de configuração deles já existir, pra não criar
# diretórios de navegadores que a pessoa nem usa.
add_base "$CONFIG_HOME/google-chrome"
add_base "$CONFIG_HOME/chromium"

for relative in \
  google-chrome-beta \
  google-chrome-unstable \
  google-chrome-for-testing \
  chromium-browser \
  BraveSoftware/Brave-Browser \
  BraveSoftware/Brave-Browser-Beta \
  BraveSoftware/Brave-Browser-Nightly \
  microsoft-edge \
  microsoft-edge-beta \
  microsoft-edge-dev \
  vivaldi \
  vivaldi-snapshot \
  opera \
  opera-beta \
  opera-developer \
  thorium \
  yandex
do
  [[ -d "$CONFIG_HOME/$relative" ]] && add_base "$CONFIG_HOME/$relative"
done

# Flatpak e Snap guardam a configuração em outro lugar. Registrar lá também
# ajuda quando o pacote tem acesso ao executável; se o sandbox bloquear a
# execução, o erro muda e a saída abaixo deixa isso explícito.
SANDBOXED=0
for pair in \
  "$HOME/.var/app/com.google.Chrome|$HOME/.var/app/com.google.Chrome/config/google-chrome" \
  "$HOME/.var/app/org.chromium.Chromium|$HOME/.var/app/org.chromium.Chromium/config/chromium" \
  "$HOME/.var/app/com.brave.Browser|$HOME/.var/app/com.brave.Browser/config/BraveSoftware/Brave-Browser" \
  "$HOME/.var/app/com.microsoft.Edge|$HOME/.var/app/com.microsoft.Edge/config/microsoft-edge" \
  "$HOME/.var/app/com.vivaldi.Vivaldi|$HOME/.var/app/com.vivaldi.Vivaldi/config/vivaldi" \
  "$HOME/snap/chromium|$HOME/snap/chromium/common/chromium" \
  "$HOME/snap/brave|$HOME/snap/brave/common/BraveSoftware/Brave-Browser"
do
  app_dir="${pair%%|*}"
  base="${pair#*|}"
  if [[ -d "$app_dir" ]]; then
    add_base "$base"
    SANDBOXED=1
  fi
done

MANIFESTS=()
for base in "${BASES[@]}"; do
  dir="$base/NativeMessagingHosts"
  manifest="$dir/$HOST_NAME.json"
  mkdir -p "$dir"
  cat > "$manifest" <<JSON
{
  "name": "$HOST_NAME",
  "description": "Host Dart da extensão Conversation Exporter",
  "path": "$(json_escape "$EXE")",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$(json_escape "$EXTENSION_ID")/"]
}
JSON
  MANIFESTS+=("$manifest")
  echo "Registrado em $manifest"
done

if command -v python3 >/dev/null; then
  for manifest in "${MANIFESTS[@]}"; do
    python3 -m json.tool "$manifest" >/dev/null
  done
  echo "Manifestos do host validados como JSON."
fi

echo
echo "Usuário: $(id -un)"
echo "HOME: $HOME"
echo "Configuração do navegador: $CONFIG_HOME"
echo "ID permitido: $EXTENSION_ID"
echo "Executável: $EXE"
if [[ "$SANDBOXED" -eq 1 ]]; then
  echo "Aviso: navegador Flatpak/Snap detectado. Se ele continuar sem conectar,"
  echo "o sandbox pode estar impedindo a execução do host fora do pacote."
fi
echo
echo "Pronto. Recarregue a extensão em chrome://extensions (ou brave://extensions,"
echo "edge://extensions etc.) e abra o painel pra conferir \"Host Dart conectado\"."
echo "Se o navegador foi aberto com --user-data-dir personalizado, o manifesto"
echo "precisa ficar em NativeMessagingHosts dentro daquele diretório."
