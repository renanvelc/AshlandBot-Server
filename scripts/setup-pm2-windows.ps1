[CmdletBinding()]
param(
  [string]$TaskName = "AshlandBot PM2 Restore"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot
$pm2 = Join-Path $projectRoot "node_modules\.bin\pm2.cmd"

if (-not (Test-Path $pm2)) {
  throw "PM2 local não encontrado. Execute scripts\\install.ps1 antes deste script."
}

Set-Location $projectRoot
& $pm2 save
if ($LASTEXITCODE -ne 0) { throw "pm2 save falhou. Inicie o bot com PM2 antes de configurar a inicialização automática." }

$arguments = '/d /c ""' + $pm2 + '" resurrect"'
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument $arguments -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Description "Restaura os processos PM2 salvos para AshlandBot no logon deste usuário." -Force | Out-Null

Write-Host "Tarefa '$TaskName' criada para o usuário atual. Ela executará 'pm2 resurrect' a cada logon."
