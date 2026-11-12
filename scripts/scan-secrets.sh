#!/usr/bin/env bash
# scan-secrets.sh [dir] — is there a credential in the tree?
#
#   bash scripts/scan-secrets.sh            the repository
#   bash scripts/scan-secrets.sh <dir>      any directory (the tests do this)
#
# Exit 1 with one line per shape found, naming the shape and the FILES. Never
# the match: this output lands in a CI log, and a log that prints the token is
# the leak. Exit 2 when the scan itself could not run, which is not a pass.
# A token in the history has to be rotated, not deleted.
#
# The shapes live in .github/secret-patterns.txt so that this scanner never
# finds itself; that file is skipped by name. This was a loop inside the CI
# workflow until it needed tests: a scanner that is only ever run on a clean
# tree has never been seen to catch anything.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
patterns="$here/../.github/secret-patterns.txt"
dir="${1:-$here/..}"

[ -f "$patterns" ] || { echo "::error::$patterns is missing: the scan cannot run"; exit 2; }
[ -d "$dir" ] || { echo "::error::$dir is not a directory: the scan cannot run"; exit 2; }

fail=0
checked=0
label="unnamed"
while IFS= read -r pat || [ -n "$pat" ]; do
  case "$pat" in
    '') continue ;;
    '#: '*) label="${pat#\#: }"; continue ;;
    '#'*) continue ;;
  esac
  # A pattern grep cannot compile would match nothing, forever, in silence.
  printf '' | grep -qE -e "$pat" 2>/dev/null
  if [ "$?" -gt 1 ]; then
    echo "::error::the pattern for '$label' is not a valid expression: the scan cannot run"
    exit 2
  fi
  checked=$((checked + 1))
  # -e: without it a pattern starting with '-' is taken as a grep OPTION and
  # the check never runs.
  hits=$(grep -rlE -e "$pat" "$dir" --exclude-dir=.git --exclude-dir=node_modules \
           --exclude=secret-patterns.txt 2>/dev/null | sort | tr '\n' ' ')
  if [ -n "$hits" ]; then
    echo "::error::credential shape '$label' in: $hits"
    fail=1
  fi
done < "$patterns"

[ "$checked" -gt 0 ] || { echo "::error::no pattern was read: the scan checked nothing"; exit 2; }
[ "$fail" -eq 0 ] && echo "scan-secrets: $checked shapes, nothing found"
exit "$fail"
