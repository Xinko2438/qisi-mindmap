@echo off
setlocal
cd /d "%~dp0"
if "%~1"=="" (
  echo Drop a .qisi-library.json file onto Restore-Qisi.cmd on a new PC.
  if not defined QISI_VERIFY_HOME pause
  exit /b 2
)
if not "%~2"=="" exit /b 2
"%~dp0runtime\node.exe" "%~dp0tools\migrate-library.mjs" new-computer "%~f1"
set "result=%errorlevel%"
if not defined QISI_VERIFY_HOME pause
exit /b %result%
