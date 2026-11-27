@echo off
cd /d "%~dp0"
docker compose -f infra/docker-compose.yml --env-file .env stop
echo SAARVYN stopped. Your data is kept. Run START-WINDOWS.bat to start again.
pause
