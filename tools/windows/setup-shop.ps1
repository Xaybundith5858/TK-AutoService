# TK Auto Service - one-time setup of the main shop PC (owner-approved defaults PD-D1..D5, 2026-11-26)
# Run in PowerShell "Run as Administrator":
#   powershell -ExecutionPolicy Bypass -File tools\windows\setup-shop.ps1 -UsbDir E:\TK-Backup
# Preview without changing anything:
#   powershell -ExecutionPolicy Bypass -File tools\windows\setup-shop.ps1 -DryRun
# What it does: checks Node/MySQL, creates backend\.env if missing (random JWT_SECRET),
# opens port 4100 for Private networks only, adds Task Scheduler jobs:
#   "TK Start"  - start-shop.cmd at log on
#   "TK Backup" - backup-daily.cmd every day at -BackupTime (default 22:00), runs later if the PC was off
param(
  [string]$UsbDir = '',
  [string]$BackupTime = '22:00',
  [int]$Port = 4100,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$backend = Join-Path $root 'backend'
$envFile = Join-Path $backend '.env'
function Step($msg) { Write-Host "-> $msg" }
function Do-Change($msg, [scriptblock]$action) {
  if ($DryRun) { Write-Host "   [dry-run] $msg" } else { & $action; Write-Host "   done: $msg" }
}

if (-not $DryRun) {
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $admin) { throw 'Run this script in PowerShell opened with "Run as Administrator".' }
}

Step 'Checking programs'
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js not found. Install Node.js LTS (20+) first.' }
Write-Host "   node $(node -v)"
$mysqlBin = 'C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqldump.exe'
if (-not (Test-Path $mysqlBin) -and -not (Get-Command mysqldump -ErrorAction SilentlyContinue)) { throw 'MySQL 8 (mysqldump) not found. Install MySQL Server 8.0 first.' }
Write-Host '   MySQL tools OK'

Step 'backend\.env'
if (Test-Path $envFile) {
  $text = Get-Content $envFile -Raw
  if ($text -match '(?m)^DB_NAME=.*_test\s*$') { throw 'backend\.env points to a _test database. The shop PC must use the real database.' }
  $m = [regex]::Match($text, '(?m)^JWT_SECRET=(.*)$')
  if (-not $m.Success -or $m.Groups[1].Value.Trim().Length -lt 32) { Write-Warning 'JWT_SECRET is missing or shorter than 32 characters - set a long random value.' }
  Write-Host '   exists - not changed'
} else {
  $bytes = New-Object byte[] 48
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $secret = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  Do-Change 'create backend\.env from .env.example (NODE_ENV=production, new JWT_SECRET)' {
    $pw = Read-Host 'MySQL root password of this PC' -AsSecureString
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($pw))
    $t = Get-Content (Join-Path $backend '.env.example') -Raw
    $t = $t -replace '(?m)^NODE_ENV=.*$', 'NODE_ENV=production'
    $t = $t -replace '(?m)^JWT_SECRET=.*$', "JWT_SECRET=$secret"
    $t = $t -replace '(?m)^DB_PASSWORD=.*$', ('DB_PASSWORD=' + $plain.Replace('$', '$$'))
    [IO.File]::WriteAllText($envFile, $t, (New-Object Text.UTF8Encoding($false)))
  }
}

if ($UsbDir) {
  Step "Second backup copy -> $UsbDir"
  Do-Change "set BACKUP_COPY_DIR=$UsbDir in backend\.env" {
    $t = if (Test-Path $envFile) { Get-Content $envFile -Raw } else { '' }
    if ($t -match '(?m)^BACKUP_COPY_DIR=') { $t = $t -replace '(?m)^BACKUP_COPY_DIR=.*$', "BACKUP_COPY_DIR=$UsbDir" }
    else { $t = $t.TrimEnd() + "`r`nBACKUP_COPY_DIR=$UsbDir`r`n" }
    [IO.File]::WriteAllText($envFile, $t, (New-Object Text.UTF8Encoding($false)))
  }
}

Step "Firewall: allow TCP $Port on Private networks only"
$ruleName = "TK Auto Service $Port"
if (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue) { Write-Host '   rule exists' }
else { Do-Change "add inbound rule '$ruleName'" { New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -Action Allow | Out-Null } }

Step 'Task Scheduler'
$start = Join-Path $PSScriptRoot 'start-shop.cmd'
$backup = Join-Path $PSScriptRoot 'backup-daily.cmd'
$user = "$env:USERDOMAIN\$env:USERNAME"
Do-Change "TK Start: run start-shop.cmd when $user logs on" {
  $a = New-ScheduledTaskAction -Execute $start -WorkingDirectory $PSScriptRoot
  $tr = New-ScheduledTaskTrigger -AtLogOn -User $user
  $s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  Register-ScheduledTask -TaskName 'TK Start' -Action $a -Trigger $tr -Settings $s -User $user -RunLevel Limited -Force | Out-Null
}
Do-Change "TK Backup: run backup-daily.cmd every day at $BackupTime (catch up if the PC was off)" {
  $a = New-ScheduledTaskAction -Execute $backup -WorkingDirectory $PSScriptRoot
  $tr = New-ScheduledTaskTrigger -Daily -At $BackupTime
  $s = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 2) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
  $p = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName 'TK Backup' -Action $a -Trigger $tr -Settings $s -Principal $p -Force | Out-Null
}

Step 'Addresses for other devices in the shop'
Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
  ForEach-Object { Write-Host "   http://$($_.IPAddress):$Port   ($($_.InterfaceAlias))" }

Write-Host ''
Write-Host 'Next: 1) set this PC IP fixed on the router  2) set the shop Wi-Fi as Private network'
Write-Host '      3) run update.cmd  4) first time only: restore the transferred data (docs\DEPLOY.md section 2)'
Write-Host '      5) start-shop.cmd (or log off / on)  6) run backup-daily.cmd once and check backups\backup-log.txt'
