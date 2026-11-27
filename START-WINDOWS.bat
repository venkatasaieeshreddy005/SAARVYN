@echo off
title SAARVYN
cd /d "%~dp0"
echo.
echo  SAARVYN - starting. The first start builds everything and takes 10 to 20 minutes.
echo  Later starts take about 1 minute (plus 2 minutes once a day to refresh the demo data).
echo.
docker info >nul 2>&1
if errorlevel 1 (
  echo  Docker Desktop is not running. Start Docker Desktop, wait until it says "Engine running", then run this file again.
  pause
  exit /b 1
)
docker compose -f infra/docker-compose.yml --env-file .env up -d --build --remove-orphans
if errorlevel 1 (
  echo  Something went wrong while starting. See the messages above.
  pause
  exit /b 1
)
echo.
echo  Loading the demo data if needed (about 2 minutes on the first start of each day)...
docker compose -f infra/docker-compose.yml --env-file .env wait seed >nul 2>&1
echo.
echo  SAARVYN is running:
echo    Web app            http://localhost:3000
echo    Demo emails        http://localhost:8025
echo    API documentation  http://localhost:4000/api/docs
echo.
echo  To stop it later, run STOP-WINDOWS.bat
start "" http://localhost:3000
pause
