# Compila o host Dart e registra no Chrome (Windows).
# Uso: powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 [-ExtensionId <id>]
param(
  [string]$ExtensionId = "nndpbiaghphiifikbankebnejmnkbkpe"
)

$ErrorActionPreference = "Stop"
$HostName = "com.lume.conversation_exporter"
$HostDir = Split-Path -Parent $PSScriptRoot
$BuildDir = Join-Path $HostDir "build"
$Exe = Join-Path $BuildDir "$HostName.exe"
$ManifestPath = Join-Path $BuildDir "$HostName.json"

if (-not (Get-Command dart -ErrorAction SilentlyContinue)) {
  Write-Error "Dart SDK nao encontrado no PATH. Instale de https://dart.dev/get-dart"
  exit 1
}

New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null
Write-Host "Compilando $HostDir\bin\host.dart ..."
dart compile exe (Join-Path $HostDir "bin\host.dart") -o $Exe

$Manifest = @{
  name            = $HostName
  description     = "Host Dart da extensao Conversation Exporter"
  path            = $Exe
  type            = "stdio"
  allowed_origins = @("chrome-extension://$ExtensionId/")
} | ConvertTo-Json
Set-Content -Path $ManifestPath -Value $Manifest -Encoding UTF8

# No Windows o Chrome acha o host por esta chave do Registry (HKCU).
$RegKey = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$HostName"
New-Item -Path $RegKey -Force | Out-Null
Set-Item -Path $RegKey -Value $ManifestPath

Write-Host "Registrado: $RegKey -> $ManifestPath"
Write-Host ""
Write-Host "Pronto. Agora recarregue a extensao em chrome://extensions"
Write-Host "e abra o painel dela pra conferir 'Host Dart conectado'."
