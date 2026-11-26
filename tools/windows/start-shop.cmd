@echo off
rem TK Auto Service - start the shop program (backend + screens on one port)
rem Run on the main shop PC. Other devices open http://<this PC IP>:4100
chcp 65001 >nul
cd /d "%~dp0..\..\backend"
set NODE_ENV=production
if not exist "..\frontend\dist\index.html" (
  echo [ERROR] frontend\dist not found. Run update.cmd first.
  pause
  exit /b 1
)
if not exist "..\backups" mkdir "..\backups"
:loop
node src\server.js >> "..\backups\server-log.txt" 2>&1
echo [%date% %time%] server stopped, restarting in 5s >> "..\backups\server-log.txt"
timeout /t 5 /nobreak >nul
goto loop
