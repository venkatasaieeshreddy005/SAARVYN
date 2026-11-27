#!/usr/bin/env bash
# Resets all demo data and accounts to a fresh "today" (about 2 minutes). SAARVYN must be running.
set -e
cd "$(dirname "$0")"
docker compose -f infra/docker-compose.yml --env-file .env run --rm seed node backend/src/seed/cli.js demo
echo "Done. Sign in again at http://localhost:3000/login"
