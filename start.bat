@echo off
cd /d "%~dp0"
if not exist "node_modules\express\package.json" (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node server.mjs %*
pause
