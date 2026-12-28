@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist "runtime\node.exe" goto bundled
where.exe node.exe >nul 2>nul || goto fetch
node.exe -e "process.exit(Number(process.versions.node.split('.')[0])>=18?0:1)" >nul 2>nul
if errorlevel 1 goto fetch
node.exe "local\start.mjs" --browser
goto done
:fetch
echo Node.js 18+ not found. Downloading a verified portable runtime for Windows x64.
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "tools\windows-runtime.ps1"
if errorlevel 1 goto failed
:bundled
"runtime\node.exe" "local\start.mjs" --browser
:done
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Could not start Qisi. See README.md for alternatives.
popd
if not "%QISI_NO_OPEN%"=="1" pause
exit /b 1
