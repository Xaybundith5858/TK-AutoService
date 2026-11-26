@echo off
rem TK Auto Service - install/update: dependencies, backup, migration, build screens
rem Close start-shop.cmd before running. Stops at the first error.
chcp 65001 >nul
cd /d "%~dp0..\..\backend"
call npm ci --omit=dev || goto fail
call npm run db:backup || goto fail
call npm run db:migrate || goto fail
cd /d "%~dp0..\..\frontend"
call npm ci || goto fail
call npm run build || goto fail
echo.
echo Update OK. Start the program with start-shop.cmd
pause
exit /b 0
:fail
echo.
echo [ERROR] update stopped - nothing after the failed step was run. Data backup is in the backups folder.
pause
exit /b 1
