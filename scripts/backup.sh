#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p backups

npx wrangler d1 export r3links --remote --output="backups/r3links-${STAMP}.sql"

echo "Бэкап: backups/r3links-${STAMP}.sql"
