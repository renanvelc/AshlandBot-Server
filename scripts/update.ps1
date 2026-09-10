[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false
$projectRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $projectRoot ".env"
$pm2 = Join-Path $projectRoot "node_modules\.bin\pm2.cmd"
$ecosystemConfig = Join-Path $projectRoot "ecosystem.config.cjs"

function Invoke-CheckedCommand {
  param(
    [Parameter(Mandatory)]
    [string]$Executable,

    [Parameter(Mandatory)]
    [string[]]$CommandArguments,

    [Parameter(Mandatory)]
    [string]$FailureMessage
  )

  & $Executable @CommandArguments
  $exitCode = $LASTEXITCODE

  if ($exitCode -ne 0) {
    throw "$FailureMessage Código de saída: $exitCode."
  }
}

if (-not (Test-Path -LiteralPath $envFile -PathType Leaf)) {
  throw "Arquivo .env não encontrado. A atualização foi interrompida sem alterar configurações."
}

Write-Host "Raiz do projeto: $projectRoot"
Write-Host "Verificando Git e repositório..."

$gitCommand = Get-Command "git.exe" -ErrorAction SilentlyContinue
if (-not $gitCommand) {
  throw "Git não foi encontrado. Instale o Git para Windows e abra um novo PowerShell."
}
$git = $gitCommand.Source

$gitVersion = & $git --version
if ($LASTEXITCODE -ne 0) {
  throw "Não foi possível executar o Git. Código de saída: $LASTEXITCODE."
}
Write-Host $gitVersion

$insideWorkTree = & $git -C $projectRoot rev-parse --is-inside-work-tree 2>$null
if ($LASTEXITCODE -ne 0 -or $insideWorkTree.Trim() -ne "true") {
  throw "A pasta '$projectRoot' não é um repositório Git válido."
}

$repositoryRoot = & $git -C $projectRoot rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0) {
  throw "Não foi possível determinar a raiz do repositório Git. Código de saída: $LASTEXITCODE."
}

$resolvedProjectRoot = [System.IO.Path]::GetFullPath($projectRoot).TrimEnd("\", "/")
$resolvedRepositoryRoot = [System.IO.Path]::GetFullPath($repositoryRoot.Trim()).TrimEnd("\", "/")
if ($resolvedProjectRoot -ne $resolvedRepositoryRoot) {
  throw "A raiz detectada do projeto não corresponde à raiz do repositório Git: '$resolvedRepositoryRoot'."
}

$originUrl = & $git -C $projectRoot remote get-url origin 2>$null
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace(($originUrl -join ""))) {
  throw "O remote Git 'origin' não foi encontrado neste repositório."
}

$currentBranch = & $git -C $projectRoot branch --show-current
if ($LASTEXITCODE -ne 0) {
  throw "Não foi possível identificar a branch atual. Código de saída: $LASTEXITCODE."
}
$currentBranchName = ($currentBranch -join "").Trim()
if ($currentBranchName -ne "main") {
  $branchDescription = if ([string]::IsNullOrWhiteSpace($currentBranchName)) { "detached HEAD" } else { $currentBranchName }
  throw "A atualização foi interrompida porque a branch atual é '$branchDescription'. Use a branch 'main'."
}

$trackedChanges = @(& $git -C $projectRoot status --porcelain --untracked-files=no)
if ($LASTEXITCODE -ne 0) {
  throw "Não foi possível verificar alterações locais. Código de saída: $LASTEXITCODE."
}
if ($trackedChanges.Count -gt 0) {
  Write-Host "Alterações locais encontradas em arquivos versionados:" -ForegroundColor Yellow
  $trackedChanges | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
  throw "A atualização foi interrompida para não sobrescrever alterações locais. Faça commit, stash ou reverta essas alterações manualmente."
}

Write-Host "Buscando atualizações do remote origin..."
Invoke-CheckedCommand `
  -Executable $git `
  -CommandArguments @("-C", $projectRoot, "fetch", "origin") `
  -FailureMessage "git fetch origin falhou."

Write-Host "Atualizando a branch main somente por fast-forward..."
Invoke-CheckedCommand `
  -Executable $git `
  -CommandArguments @("-C", $projectRoot, "pull", "--ff-only", "origin", "main") `
  -FailureMessage "git pull --ff-only origin main falhou. O repositório pode estar divergente; npm e build não foram executados."

Set-Location -LiteralPath $projectRoot

$npmCommand = Get-Command "npm.cmd" -ErrorAction SilentlyContinue
if (-not $npmCommand) {
  throw "npm não foi encontrado. Instale o Node.js LTS e abra um novo PowerShell."
}
$npm = $npmCommand.Source

Write-Host "Atualizando dependências conforme package-lock.json..."
Invoke-CheckedCommand `
  -Executable $npm `
  -CommandArguments @("install") `
  -FailureMessage "npm install falhou."

Write-Host "Compilando o projeto..."
Invoke-CheckedCommand `
  -Executable $npm `
  -CommandArguments @("run", "build") `
  -FailureMessage "npm run build falhou."

if (-not (Test-Path -LiteralPath $pm2 -PathType Leaf)) {
  throw "PM2 local não está disponível em node_modules\.bin\pm2.cmd."
}

if (-not (Test-Path -LiteralPath $ecosystemConfig -PathType Leaf)) {
  throw "Arquivo ecosystem.config.cjs não encontrado."
}

Write-Host "Verificando o processo AshlandBot no PM2 local..."
$pm2DescribeOutput = @(& $pm2 describe "AshlandBot" 2>&1)
$pm2DescribeExitCode = $LASTEXITCODE

if ($pm2DescribeExitCode -eq 0) {
  Write-Host "Reiniciando AshlandBot com variáveis de ambiente atualizadas..."
  Invoke-CheckedCommand `
    -Executable $pm2 `
    -CommandArguments @("restart", "AshlandBot", "--update-env") `
    -FailureMessage "Não foi possível reiniciar AshlandBot no PM2."
} elseif (
  $pm2DescribeExitCode -eq 1 -and
  (($pm2DescribeOutput -join [Environment]::NewLine) -match "doesn't exist")
) {
  Write-Host "O processo AshlandBot ainda não existe. Iniciando pelo ecosystem.config.cjs..."
  Invoke-CheckedCommand `
    -Executable $pm2 `
    -CommandArguments @("start", $ecosystemConfig) `
    -FailureMessage "Não foi possível iniciar AshlandBot pelo ecosystem.config.cjs."
} else {
  $pm2Details = ($pm2DescribeOutput -join [Environment]::NewLine).Trim()
  throw "Não foi possível consultar o processo AshlandBot no PM2. Código de saída: $pm2DescribeExitCode. $pm2Details"
}

Write-Host "Salvando a lista atual de processos do PM2..."
Invoke-CheckedCommand `
  -Executable $pm2 `
  -CommandArguments @("save") `
  -FailureMessage "O processo foi atualizado, mas pm2 save falhou."

Write-Host "Atualização concluída com sucesso. O .env e os bancos SQLite não foram alterados." -ForegroundColor Green
