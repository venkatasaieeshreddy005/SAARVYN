#!/usr/bin/env bash
cd "$(dirname "$0")"
docker compose -f infra/docker-compose.yml --env-file .env stop
echo "SAARVYN stopped. Your data is kept. Run ./start-mac-linux.sh to start again."
