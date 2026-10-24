[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false
$projectRoot = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $projectRoot ".env"
$envExampleFile = Join-Path $projectRoot ".env.example"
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

function Get-EnvFileEncoding {
  param(
    [Parameter(Mandatory)]
    [string]$Path
  )

  $bytes = [System.IO.File]::ReadAllBytes($Path)

  if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
    return [System.Text.UTF8Encoding]::new($true)
  }

  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) {
    return [System.Text.Encoding]::Unicode
  }

  if ($bytes.Length -ge 2 -and $bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF) {
    return [System.Text.Encoding]::BigEndianUnicode
  }

  return [System.Text.UTF8Encoding]::new($false)
}

function Get-EnvVariableNames {
  param(
    [Parameter(Mandatory)]
    [string]$Path
  )

  $encoding = Get-EnvFileEncoding -Path $Path
  foreach ($line in [System.IO.File]::ReadAllLines($Path, $encoding)) {
    if ($line -match '^\s*(?:export\s+)?(?<Name>[A-Za-z_][A-Za-z0-9_]*)\s*=') {
      $matches.Name
    }
  }
}

function ConvertFrom-SecureValue {
  param(
    [Parameter(Mandatory)]
    [System.Security.SecureString]$SecureValue
  )

  $valuePointer = [IntPtr]::Zero
  try {
    $valuePointer = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
    return [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($valuePointer)
  } finally {
    if ($valuePointer -ne [IntPtr]::Zero) {
      [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($valuePointer)
    }
  }
}

function Sync-EnvFile {
  param(
    [Parameter(Mandatory)]
    [string]$ExamplePath,

    [Parameter(Mandatory)]
    [string]$TargetPath
  )

  Write-Host "Verificando configurações do .env..."

  if (-not (Test-Path -LiteralPath $ExamplePath -PathType Leaf)) {
    throw "Arquivo .env.example não encontrado após a atualização. npm e build não foram executados."
  }

  $existingNames = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
  foreach ($name in @(Get-EnvVariableNames -Path $TargetPath)) {
    [void]$existingNames.Add($name)
  }

  $requiredNames = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::Ordinal)
  $missingNames = [System.Collections.Generic.List[string]]::new()
  foreach ($name in @(Get-EnvVariableNames -Path $ExamplePath)) {
    if ($requiredNames.Add($name) -and -not $existingNames.Contains($name)) {
      [void]$missingNames.Add($name)
    }
  }

  if ($missingNames.Count -eq 0) {
    Write-Host "Todas as variáveis obrigatórias estão configuradas."
    return
  }

  $pendingValues = [System.Collections.Generic.List[object]]::new()
  try {
    foreach ($name in $missingNames) {
      Write-Host ""
      Write-Host "Nova variável encontrada: $name" -ForegroundColor Yellow

      $isSensitive = $name -match '(?i)(TOKEN|PASSWORD|SECRET|KEY|PRIVATE)'
      if ($isSensitive) {
        $secureValue = Read-Host "Digite o valor para $name" -AsSecureString
        if ($null -eq $secureValue -or $secureValue.Length -eq 0) {
          if ($null -ne $secureValue) {
            $secureValue.Dispose()
          }
          throw "A variável $name ficou sem valor. A atualização foi interrompida antes de npm, build e PM2."
        }

        [void]$pendingValues.Add([PSCustomObject]@{
          Name = $name
          IsSensitive = $true
          Value = $secureValue
        })
      } else {
        $value = Read-Host "Digite o valor para $name"
        if ([string]::IsNullOrWhiteSpace($value)) {
          throw "A variável $name ficou sem valor. A atualização foi interrompida antes de npm, build e PM2."
        }

        [void]$pendingValues.Add([PSCustomObject]@{
          Name = $name
          IsSensitive = $false
          Value = $value
        })
      }
    }

    $newLines = [System.Collections.Generic.List[string]]::new()
    foreach ($pendingValue in $pendingValues) {
      $valueToWrite = if ($pendingValue.IsSensitive) {
        ConvertFrom-SecureValue -SecureValue $pendingValue.Value
      } else {
        [string]$pendingValue.Value
      }

      [void]$newLines.Add("$($pendingValue.Name)=$valueToWrite")
      $valueToWrite = $null
    }

    $targetEncoding = Get-EnvFileEncoding -Path $TargetPath
    $currentContent = [System.IO.File]::ReadAllText($TargetPath, $targetEncoding)
    $leadingNewLine = if (
      $currentContent.Length -gt 0 -and
      -not $currentContent.EndsWith("`r") -and
      -not $currentContent.EndsWith("`n")
    ) { [Environment]::NewLine } else { "" }

    $textToAppend = $leadingNewLine + ($newLines -join [Environment]::NewLine) + [Environment]::NewLine
    [System.IO.File]::AppendAllText($TargetPath, $textToAppend, $targetEncoding)
    $textToAppend = $null

    foreach ($pendingValue in $pendingValues) {
      Write-Host "Valor salvo com sucesso para $($pendingValue.Name)."
    }
    Write-Host "Todas as variáveis obrigatórias estão configuradas."
  } finally {
    foreach ($pendingValue in $pendingValues) {
      if ($pendingValue.IsSensitive -and $null -ne $pendingValue.Value) {
        $pendingValue.Value.Dispose()
      }
    }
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

$trackedEnvFile = @(& $git -C $projectRoot ls-files -- ".env")
if ($LASTEXITCODE -ne 0) {
  throw "Não foi possível verificar se o .env está protegido do Git. Código de saída: $LASTEXITCODE."
}
if ($trackedEnvFile.Count -gt 0) {
  throw "O arquivo .env está versionado pelo Git. A atualização foi interrompida para proteger as configurações locais."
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

Sync-EnvFile -ExamplePath $envExampleFile -TargetPath $envFile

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
  Write-Host "Reiniciando AshlandBot pelo ecosystem.config.cjs com variáveis de ambiente atualizadas..."
  Invoke-CheckedCommand `
    -Executable $pm2 `
    -CommandArguments @("startOrRestart", $ecosystemConfig, "--only", "AshlandBot", "--update-env") `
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

Write-Host "Atualização concluída com sucesso. Novas configurações foram sincronizadas sem substituir valores existentes; os bancos SQLite não foram alterados." -ForegroundColor Green
