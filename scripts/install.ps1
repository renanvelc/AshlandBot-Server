[CmdletBinding()]
param(
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "$Name não foi encontrado. Instale o Node.js LTS e abra um novo PowerShell."
  }
}

Require-Command "node"
Require-Command "npm"

Write-Host "Node.js: $(node --version)"
Write-Host "npm: $(npm --version)"

if (-not (Test-Path (Join-Path $projectRoot ".env"))) {
  throw "Arquivo .env não encontrado. Copie .env.example para .env e preencha as configurações."
}

Write-Host "Instalando dependências..."
& npm install
if ($LASTEXITCODE -ne 0) { throw "npm install falhou." }

if (-not $SkipBuild) {
  Write-Host "Compilando o projeto..."
  & npm run build
  if ($LASTEXITCODE -ne 0) { throw "npm run build falhou." }
}

if (-not (Test-Path (Join-Path $projectRoot "node_modules\.bin\pm2.cmd"))) {
  throw "PM2 não foi instalado junto com as dependências."
}

Write-Host "Instalação concluída. Preencha DISCORD_TOKEN no .env antes de iniciar o bot."
