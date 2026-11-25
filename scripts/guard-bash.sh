#!/usr/bin/env bash
# PreToolUse hook entry for Bash tool calls (Brotea hard rules).
#
# The rules live in scripts/lib/guard.mjs and scripts/guard.mjs applies them:
# changes reach main only through PR auto-merge (gh pr merge, which is NOT a git
# command and is intentionally allowed), never via a direct push or `git merge`
# on main; destructive SQL, secret files and the environment's credentials stay
# off-limits. Reads the hook JSON payload on stdin; exit 2 blocks the command
# and the single-line stderr reason is fed back to Claude. Anything else: exit 0.
#
# This file exists for one reason: a guard that cannot run has to block, and the
# harness only blocks on exit 2. A hook that dies with any other code is
# reported and the command runs anyway, which is how the previous guard failed
# open on a host without `jq`. So a missing node, a missing file, a syntax error
# or a crash all end here as exit 2 named `guard.unavailable`, never as exit 0.
#
# Two failures are out of this file's reach. Its absence, or an empty copy, is
# the job of the hook entry in .claude/settings.json: it picks the copy to run
# (the host's main checkout, else the checkout of the session) and exits 2
# itself when there is none (scripts/metrics/guard-hook.test.mjs runs it). A
# copy cut short part of the way is not covered by anything yet: bash runs what
# is there, and a file that stops before the check ends in 0.
#
# No external command is used to find the script (no dirname, no readlink): the
# point of this wrapper is to survive a broken PATH.
src="${BASH_SOURCE[0]}"
case "$src" in
  */*) here="${src%/*}" ;;
  *) here="." ;;
esac

unavailable() {
  echo "guard BLOCKED (guard.unavailable): $1 — the guard blocks what it cannot check; repair it, do not work around it" >&2
  exit 2
}

node_bin="$(command -v node 2>/dev/null)" || unavailable "node is not on the PATH of the hook"
[ -n "$node_bin" ] || unavailable "node is not on the PATH of the hook"
[ -f "$here/guard.mjs" ] || unavailable "scripts/guard.mjs is missing"

"$node_bin" "$here/guard.mjs"
rc=$?
case "$rc" in
  0 | 2) exit "$rc" ;;
  *) unavailable "the guard exited with code $rc" ;;
esac
