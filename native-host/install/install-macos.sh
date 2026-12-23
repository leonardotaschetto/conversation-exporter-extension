#!/usr/bin/env bash
# Compila o host Dart e registra no Chrome (macOS).
# Uso: ./install-macos.sh [ID_DA_EXTENSAO]
set -euo pipefail

EXTENSION_ID="${1:-nndpbiaghphiifikbankebnejmnkbkpe}"
HOST_NAME="com.lume.conversation_exporter"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HOST_DIR="$(dirname "$SCRIPT_DIR")"
BUILD_DIR="$HOST_DIR/build"
EXE="$BUILD_DIR/$HOST_NAME"

command -v dart >/dev/null || { echo "Dart SDK não encontrado no PATH. Instale de https://dart.dev/get-dart"; exit 1; }

mkdir -p "$BUILD_DIR"
echo "Compilando $HOST_DIR/bin/host.dart ..."
dart compile exe "$HOST_DIR/bin/host.dart" -o "$EXE"

DIR="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
mkdir -p "$DIR"
cat > "$DIR/$HOST_NAME.json" <<JSON
{
  "name": "$HOST_NAME",
  "description": "Host Dart da extensão Conversation Exporter",
  "path": "$EXE",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXTENSION_ID/"]
}
JSON
echo "Registrado em $DIR/$HOST_NAME.json"
echo
echo "Pronto. Agora recarregue a extensão em chrome://extensions"
echo "e abra o painel dela pra conferir \"Host Dart conectado\"."
