@echo off
rem TK Auto Service - daily backup (database + photos), keeps the last BACKUP_KEEP sets (default 30)
rem Optional: set BACKUP_DIR=E:\TK-Backup  (USB drive / second disk) before the call line
chcp 65001 >nul
cd /d "%~dp0..\..\backend"
if not exist "..\backups" mkdir "..\backups"
echo [%date% %time%] backup start >> "..\backups\backup-log.txt"
node src\scripts\backup.js --daily >> "..\backups\backup-log.txt" 2>&1
if errorlevel 1 (
  echo [%date% %time%] BACKUP FAILED >> "..\backups\backup-log.txt"
  exit /b 1
)
echo [%date% %time%] backup done >> "..\backups\backup-log.txt"
