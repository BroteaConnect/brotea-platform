#!/usr/bin/env bash
# db.sh — run a SQL statement against Brotea's DB using DATABASE_URL.
# Usage: db.sh [psql flags] "<sql>"   (defaults to -X -A; never echoes the URL)
set -euo pipefail
if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is not set" >&2
  exit 1
fi
exec psql "$DATABASE_URL" -X "$@"
