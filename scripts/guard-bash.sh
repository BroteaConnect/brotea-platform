#!/usr/bin/env bash
# PreToolUse guard for Bash tool calls (Brotea hard rules).
# The factory now ships autonomously (auto-merge + auto-deploy, no human
# approval gate), so this guard no longer enforces approvals. It still keeps
# the integrity invariants that the autonomous flow relies on: changes reach
# main only through PR auto-merge (gh pr merge, which is NOT a git command and
# is intentionally allowed here), never via a direct push or `git merge` on
# main; and secrets / destructive SQL stay off-limits.
# Reads the hook JSON payload on stdin; exit 2 blocks the command and the
# single-line stderr reason is fed back to Claude. Anything else: exit 0.
set -uo pipefail

payload="$(cat)"
cmd="$(jq -r '.tool_input.command // empty' <<<"$payload" 2>/dev/null)" || exit 0
cwd="$(jq -r '.cwd // empty' <<<"$payload" 2>/dev/null)"

[ -z "$cmd" ] && exit 0

block() {
  echo "guard-bash BLOCKED: $1" >&2
  exit 2
}

current_branch() {
  git -C "${cwd:-.}" branch --show-current 2>/dev/null || true
}

# --- Rule 1: git push to main/master (direct, via refspec, or bare push while on main)
if grep -qiE '(^|[;&|[:space:]])git([[:space:]]+-[^[:space:]]+)*[[:space:]]+push([[:space:]]|$)' <<<"$cmd"; then
  if grep -qiE 'HEAD:(main|master)([[:space:]]|$|"|'\'')' <<<"$cmd" \
     || grep -qiE 'push([[:space:]]+-[^[:space:]]+)*[[:space:]]+[^[:space:]]+[[:space:]]+(main|master)([[:space:]]|$|:|"|'\'')' <<<"$cmd"; then
    block "pushing to main/master is forbidden — open a PR from a feature branch instead"
  fi
  case "$(current_branch)" in
    main|master)
      if ! grep -qiE 'push([[:space:]]+-[^[:space:]]+)*[[:space:]]+[^[:space:]]+[[:space:]]+[^[:space:]]+' <<<"$cmd"; then
        block "bare 'git push' while on main/master is forbidden — work on a feature branch in a worktree"
      fi
      ;;
  esac
fi

# --- Rule 2: git merge while on main/master
if grep -qiE '(^|[;&|[:space:]])git([[:space:]]+-[^[:space:]]+)*[[:space:]]+merge([[:space:]]|$)' <<<"$cmd"; then
  case "$(current_branch)" in
    main|master) block "git merge while on main/master is forbidden — changes land via PR auto-merge (gh pr merge) only" ;;
  esac
fi

# --- Rule 3: destructive SQL against Brotea's DB
if grep -qiE '(psql|DATABASE_URL)' <<<"$cmd" \
   && grep -qiE '(DROP[[:space:]]+(TABLE|DATABASE)|TRUNCATE)' <<<"$cmd"; then
  block "destructive SQL (DROP/TRUNCATE) against the database is forbidden"
fi

# --- Rule 4: reading/dumping .env files or secrets/
if grep -qE '(^|[;&|[:space:]])(cat|less|more|head|tail|cp|scp|dd|base64|strings|xxd)([[:space:]]|$)' <<<"$cmd" \
   && grep -qE '(^|[[:space:]"'\''=/])\.env|(^|[[:space:]"'\''=/])secrets/' <<<"$cmd"; then
  block "reading or copying .env*/secrets/ is forbidden — secrets are delivered via Coolify/Infisical"
fi

exit 0
