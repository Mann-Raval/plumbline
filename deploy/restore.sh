#!/usr/bin/env bash
# Replaces the database with a backup:   deploy/restore.sh backups/mongo-2026-01-31-0300.archive.gz
set -euo pipefail
cd "$(dirname "$0")/.."

file="${1:?usage: deploy/restore.sh <backup file>}"
[ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }

read -r -p "This REPLACES the current database with $file. Type 'yes' to continue: " answer
[ "$answer" = "yes" ] || { echo "cancelled"; exit 1; }

docker compose -f docker-compose.prod.yml exec -T mongo sh -c \
  'mongorestore --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive --gzip --drop' \
  < "$file"
echo "restored from $file"
