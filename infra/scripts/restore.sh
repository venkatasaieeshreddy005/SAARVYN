#!/usr/bin/env bash
# Restores a backup archive. Usage: infra/scripts/restore.sh backups/saarvyn-<stamp>.archive.gz [mongo-uri]
set -euo pipefail
FILE="$1"
URI="${2:-${MONGO_URI:-mongodb://localhost:27017/saarvyn?replicaSet=rs0}}"
if command -v mongorestore >/dev/null; then
  mongorestore --uri="$URI" --gzip --archive="$FILE" --drop
else
  docker compose -f "$(dirname "$0")/../docker-compose.yml" exec -T mongo mongorestore --uri="mongodb://localhost:27017" --gzip --archive --drop < "$FILE"
fi
echo "restored $FILE"
