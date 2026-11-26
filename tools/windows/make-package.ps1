# TK Auto Service - build the install package for the shop PC (run on the development PC)
#   powershell -ExecutionPolicy Bypass -File tools\windows\make-package.ps1
# Output: backups\package\TK-AutoService-<stamp>.zip  (backups\ is not in git)
#   - program files = last git commit (uncommitted files are NOT included; no .env, no node_modules)
#   - transfer\  = backup of the real database right now + its photos (PD-D5)
# The zip contains real shop data: copy it with a USB stick, do not send it by chat or email.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$stamp = (Get-Date).ToUniversalTime().AddHours(7).ToString('yyyyMMdd-HHmm')
$outRoot = Join-Path $root 'backups\package'
$name = "TK-AutoService-$stamp"
$out = Join-Path $outRoot $name
if (Test-Path $out) { throw "$out already exists" }
New-Item -ItemType Directory -Force $out | Out-Null

Write-Host '-> program files from the last commit'
$codeZip = Join-Path $outRoot "$name-code.zip"
git -C $root archive --format=zip -o $codeZip HEAD
if ($LASTEXITCODE -ne 0) { throw 'git archive failed' }
Expand-Archive -Path $codeZip -DestinationPath $out
Remove-Item $codeZip
$dirty = git -C $root status --porcelain -- backend frontend tools
if ($dirty) { Write-Warning 'There are uncommitted program changes - they are NOT in the package.' }

Write-Host '-> backup of the real database'
$transfer = Join-Path $out 'transfer'
New-Item -ItemType Directory -Force $transfer | Out-Null
Push-Location (Join-Path $root 'backend')
try {
  $env:BACKUP_DIR = $transfer
  node src\scripts\backup.js
  if ($LASTEXITCODE -ne 0) { throw 'database backup failed' }
} finally { Remove-Item Env:BACKUP_DIR -ErrorAction SilentlyContinue; Pop-Location }
$sql = Get-ChildItem $transfer -Filter 'tk_autoservice-*.sql' | Select-Object -First 1
if (-not $sql) { throw 'no tk_autoservice-*.sql produced' }

Write-Host '-> photos'
$up = Join-Path $root 'backend\uploads\main'
$upOut = Join-Path $transfer ("uploads-tk_autoservice-" + $sql.BaseName.Substring('tk_autoservice-'.Length))
New-Item -ItemType Directory -Force $upOut | Out-Null
if (Test-Path $up) { Copy-Item (Join-Path $up '*') $upOut -Recurse -Force -ErrorAction SilentlyContinue }
$photoCount = (Get-ChildItem $upOut -Recurse -File | Measure-Object).Count

Write-Host '-> zip'
$zip = Join-Path $outRoot "$name.zip"
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip
$commit = git -C $root rev-parse --short HEAD
Write-Host ''
Write-Host "Package: $zip"
Write-Host "  commit $commit · database $($sql.Name) ($([math]::Round($sql.Length / 1KB)) KB) · photos $photoCount"
Write-Host 'On the shop PC: unzip to C:\TK-AutoService, then follow docs\DEPLOY.md section 2.'
