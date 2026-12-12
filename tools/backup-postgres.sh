#!/usr/bin/env bash
# Nightly PostgreSQL backup for the UniBridgeAI VPS.
# Reads the database name and user from the server environment file (never prints them),
# writes a custom-format dump, checks it with pg_restore --list, and keeps 14 days.
# Usage (as root on the VPS): sudo /opt/unibridge/tools/backup-postgres.sh
set -euo pipefail

ENV_FILE="${UB_ENV_FILE:-/opt/unibridge/.env}"
CONTAINER="${UB_DB_CONTAINER:-}"
BACKUP_DIR="${UB_BACKUP_DIR:-/var/backups/unibridge/db}"
KEEP_DAYS="${UB_BACKUP_KEEP_DAYS:-14}"

if [ -z "$CONTAINER" ]; then
  CONTAINER="$(docker ps --filter 'ancestor=pgvector/pgvector:pg17' --format '{{.Names}}' | head -n 1)"
fi
if [ -z "$CONTAINER" ]; then
  echo "No running PostgreSQL container found. Set UB_DB_CONTAINER." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
DB_NAME="${POSTGRES_DB:-unibridge}"
DB_USER="${POSTGRES_USER:-unibridge}"

mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TARGET="$BACKUP_DIR/unibridge-$STAMP.dump"

docker exec "$CONTAINER" pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > "$TARGET.partial"
mv "$TARGET.partial" "$TARGET"
chmod 640 "$TARGET"

# A dump that cannot be listed is not a backup.
docker exec -i "$CONTAINER" pg_restore --list < "$TARGET" > /dev/null
echo "Backup written and verified: $TARGET"

find "$BACKUP_DIR" -name 'unibridge-*.dump' -mtime +"$KEEP_DAYS" -delete
