[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$pm2 = Join-Path $projectRoot "node_modules\.bin\pm2.cmd"
Set-Location $projectRoot

if (-not (Test-Path (Join-Path $projectRoot ".env"))) {
  throw "Arquivo .env não encontrado. A atualização foi interrompida sem alterar configurações."
}

Write-Host "Atualizando dependências conforme package-lock.json..."
& npm install
if ($LASTEXITCODE -ne 0) { throw "npm install falhou." }

Write-Host "Compilando o projeto..."
& npm run build
if ($LASTEXITCODE -ne 0) { throw "npm run build falhou." }

if (-not (Test-Path $pm2)) {
  throw "PM2 não está disponível em node_modules. Execute scripts\\install.ps1 primeiro."
}

& $pm2 restart AshlandBot
if ($LASTEXITCODE -ne 0) { throw "Não foi possível reiniciar AshlandBot no PM2. Inicie-o com: pm2 start ecosystem.config.cjs"
}

& $pm2 save
if ($LASTEXITCODE -ne 0) { throw "O bot foi reiniciado, mas pm2 save falhou. Execute 'pm2 save' manualmente."
}

Write-Host "Atualização concluída. O .env e o banco SQLite não foram alterados."
