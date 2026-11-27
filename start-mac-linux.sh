#!/usr/bin/env bash
# SAARVYN: one command start. First start builds everything (10 to 20 minutes), later starts take about a minute.
set -e
cd "$(dirname "$0")"
if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running. Start Docker Desktop, wait for it to be ready, then run this again."
  exit 1
fi
docker compose -f infra/docker-compose.yml --env-file .env up -d --build --remove-orphans
echo "Loading the demo data if needed (about 2 minutes on the first start of each day)..."
docker compose -f infra/docker-compose.yml --env-file .env wait seed >/dev/null 2>&1 || true
echo
echo "SAARVYN is running:"
echo "  Web app            http://localhost:3000"
echo "  Demo emails        http://localhost:8025"
echo "  API documentation  http://localhost:4000/api/docs"
echo "Stop it with: ./stop-mac-linux.sh"
(command -v open >/dev/null && open http://localhost:3000) || (command -v xdg-open >/dev/null && xdg-open http://localhost:3000) || true
