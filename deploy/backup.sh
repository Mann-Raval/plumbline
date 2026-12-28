#!/usr/bin/env bash
# Saves a compressed copy of the database into ./backups and keeps the last 7 days.
# A backup on the same server is not enough: also copy ./backups somewhere else (see docs/DEPLOY.md).
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p backups
file="backups/mongo-$(date +%F-%H%M).archive.gz"

docker compose -f docker-compose.prod.yml exec -T mongo sh -c \
  'mongodump --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --db interview-prep --archive --gzip' \
  > "$file"

# an empty or tiny file means the dump failed
if [ "$(wc -c < "$file")" -lt 200 ]; then
  rm -f "$file"
  echo "backup failed: the dump was empty" >&2
  exit 1
fi

find backups -name 'mongo-*.archive.gz' -mtime +7 -delete
echo "saved $file ($(du -h "$file" | cut -f1))"
