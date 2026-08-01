#!/usr/bin/env bash
# Thin wrapper around poll-deployment.mjs (which parses the deployment's
# top-level status correctly — the embedded application object has its own
# misleading "status" field).
exec node "$(dirname "$0")/poll-deployment.mjs" "$@"
