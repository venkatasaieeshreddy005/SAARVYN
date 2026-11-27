@echo off
title SAARVYN reset demo
cd /d "%~dp0"
echo.
echo  Resets all demo data and accounts to a fresh "today" (about 2 minutes).
echo  Use it when the data looks used up or an account is locked. SAARVYN must be running.
echo.
docker compose -f infra/docker-compose.yml --env-file .env run --rm seed node backend/src/seed/cli.js demo
if errorlevel 1 (
  echo  The reset failed. Start SAARVYN first with START-WINDOWS.bat, then run this again.
  pause
  exit /b 1
)
echo.
echo  Done. Sign in again at http://localhost:3000/login
pause
