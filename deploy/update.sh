#!/usr/bin/env bash
# Pulls the latest code and restarts what changed. Run on the server, from anywhere.
set -euo pipefail
cd "$(dirname "$0")/.."

git pull --ff-only
docker compose -f docker-compose.prod.yml up -d --build
docker image prune -f >/dev/null
docker compose -f docker-compose.prod.yml ps
