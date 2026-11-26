@echo off
rem TK Auto Service - FIRST install on the shop PC (run once, after setup-shop.ps1)
rem Uses the data in the "transfer" folder of the install package (PD-D5: move the current real data).
rem Refuses if the database already exists, so it can never overwrite live shop data.
chcp 65001 >nul
cd /d "%~dp0..\..\backend"
if not exist ".env" (
  echo [ERROR] backend\.env not found. Run setup-shop.ps1 first.
  pause
  exit /b 1
)
set SQL=
for /f "delims=" %%f in ('dir /b /o:n "..\transfer\tk_autoservice-*.sql" 2^>nul') do set SQL=%%f
if not defined SQL (
  echo [ERROR] no transfer\tk_autoservice-*.sql in the package.
  pause
  exit /b 1
)
set UPL=
for /f "delims=" %%d in ('dir /b /ad /o:n "..\transfer\uploads-tk_autoservice-*" 2^>nul') do set UPL=%%d
call npm ci --omit=dev || goto fail
if defined UPL (
  node src\scripts\restore.js --file=transfer\%SQL% --uploads=transfer\%UPL% --yes-real --only-if-new || goto fail
) else (
  node src\scripts\restore.js --file=transfer\%SQL% --yes-real --only-if-new || goto fail
)
echo.
echo Data restored from %SQL%. Now running update (backup, migration, build screens)...
call "%~dp0update.cmd"
exit /b %errorlevel%
:fail
echo.
echo [ERROR] first install stopped. Nothing after the failed step was run.
pause
exit /b 1
