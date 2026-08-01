#!/usr/bin/env bash
# coolify.sh — call the local Coolify API using COOLIFY_API_TOKEN.
# Usage: coolify.sh <METHOD> <path> [curl args...]   e.g. coolify.sh GET /applications/<uuid>
# Mirrors db.sh: the token comes from the environment and is never echoed.
set -euo pipefail
if [ -z "${COOLIFY_API_TOKEN:-}" ]; then
  echo "COOLIFY_API_TOKEN is not set" >&2
  exit 1
fi
method="$1"; path="$2"; shift 2
exec curl -sS -X "$method" \
  -H "Authorization: Bearer ${COOLIFY_API_TOKEN}" \
  -H "Accept: application/json" \
  "http://localhost:8000/api/v1${path}" "$@"
