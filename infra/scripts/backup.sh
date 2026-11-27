#!/usr/bin/env bash
# Daily MongoDB backup with 14 day retention. Usage: infra/scripts/backup.sh [mongo-uri]
set -euo pipefail
URI="${1:-${MONGO_URI:-mongodb://localhost:27017/saarvyn?replicaSet=rs0}}"
DIR="$(cd "$(dirname "$0")/../.." && pwd)/backups"
mkdir -p "$DIR"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
if command -v mongodump >/dev/null; then
  mongodump --uri="$URI" --gzip --archive="$DIR/saarvyn-$STAMP.archive.gz"
else
  docker compose -f "$(dirname "$0")/../docker-compose.yml" exec -T mongo mongodump --uri="mongodb://localhost:27017/saarvyn" --gzip --archive > "$DIR/saarvyn-$STAMP.archive.gz"
fi
find "$DIR" -name 'saarvyn-*.archive.gz' -mtime +14 -delete
echo "$DIR/saarvyn-$STAMP.archive.gz"
