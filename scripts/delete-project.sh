#!/usr/bin/env bash
# delete-project.sh — permanently remove a project from every system it
# touches: Coolify (application + project), GitHub repo, database row
# (children removed by ON DELETE CASCADE — the script itself never writes
# to approvals), Telegram forum topic and the local clone with its
# worktrees. Records a project.deleted event (events has no FK, so the
# audit trail survives) and notifies the "Proyectos" department topic.
#
# Usage: delete-project.sh <slug> --yes
#
# GitHub note: deleting a repo needs the delete_repo token scope. If the
# delete fails the script archives the repo instead and says so, leaving
# the definitive delete to a human with the right scope.
set -euo pipefail
cd "$(dirname "$0")/.."

SLUG="${1:-}"; CONFIRM="${2:-}"
if [ -z "$SLUG" ] || [ "$CONFIRM" != "--yes" ]; then
  echo "usage: delete-project.sh <slug> --yes" >&2
  exit 64
fi
case "$SLUG" in
  *[!a-z0-9-]*) echo "invalid slug: $SLUG" >&2; exit 64 ;;
esac

warn() { echo "WARN: $*" >&2; WARNINGS=$((WARNINGS + 1)); }
WARNINGS=0

# ---- 1. Look everything up first (the DB delete cascades topics away) ----
ROW="$(scripts/db.sh -A -t -c "SELECT id, coalesce(repo_url,'') FROM projects WHERE slug='$SLUG'")"
if [ -z "$ROW" ]; then
  echo "no project with slug '$SLUG' in the database" >&2
  exit 1
fi
PID="${ROW%%|*}"
REPO_URL="${ROW#*|}"
TOPIC_ID="$(scripts/db.sh -A -t -c "SELECT topic_id FROM topics WHERE project_id=$PID LIMIT 1")"
# Deployment URLs are the only exact key for the project's Kuma monitors (the
# slug over-matches other projects and under-matches domain-named monitors).
# Read them before step 6 deletes the rows.
DEPLOY_URLS=()
while IFS= read -r u; do [ -n "$u" ] && DEPLOY_URLS+=(--url "$u"); done < <(
  scripts/db.sh -A -t -c "SELECT DISTINCT url FROM deployments WHERE project_id=$PID AND url <> ''")
DEPT_TOPIC="$(scripts/db.sh -A -t -c "SELECT topic_id FROM topics WHERE department='projects' AND project_id IS NULL LIMIT 1")"

# Exact-name match only: a slug like "carlos" must never match
# "carlos-pintura-landing".
pick_uuid() {
  tail -n +2 | node -e '
    let s = "";
    process.stdin.on("data", (d) => { s += d; }).on("end", () => {
      const names = process.argv[1].split(",");
      let list; try { list = JSON.parse(s); } catch { process.exit(0); }
      const hit = list.find((o) => names.includes(o.name));
      if (hit) process.stdout.write(hit.uuid);
    })' "$1"
}
APP_UUID="$( (node scripts/coolify-api.mjs GET /applications || true) | pick_uuid "$SLUG,$SLUG-landing")"
PRJ_UUID="$( (node scripts/coolify-api.mjs GET /projects || true) | pick_uuid "$SLUG")"

echo "project id=$PID slug=$SLUG"
echo "  repo:            ${REPO_URL:-none}"
echo "  telegram topic:  ${TOPIC_ID:-none}"
echo "  coolify app:     ${APP_UUID:-none}"
echo "  coolify project: ${PRJ_UUID:-none}"
echo "  deployment urls: ${DEPLOY_URLS[*]+${DEPLOY_URLS[*]//--url /}}"

# ---- 2. Farewell notice on the project's own topic (it is deleted below) ----
if [ -n "$TOPIC_ID" ]; then
  BYE_MSG="🗑️ Este proyecto va a ser eliminado de la plataforma (despliegue, repositorio y datos). Este topic desaparecerá en unos segundos."  # lang-sweep: allow — Telegram payload
  scripts/notify-telegram.sh "$TOPIC_ID" "$BYE_MSG" \
    || warn "could not send farewell message to topic $TOPIC_ID"
fi

# ---- 3. Coolify: application first, then its (now empty) project ----
if [ -n "$APP_UUID" ]; then
  node scripts/coolify-api.mjs DELETE \
    "/applications/$APP_UUID?delete_configurations=true&delete_volumes=true&docker_cleanup=true" \
    || warn "coolify application $APP_UUID could not be deleted"
  # Deletion is queued asynchronously; the project refuses to die while the
  # app still exists, so wait for the app to actually disappear.
  for _ in $(seq 1 20); do
    node scripts/coolify-api.mjs GET "/applications/$APP_UUID" >/dev/null 2>&1 || break
    sleep 3
  done
fi
if [ -n "$PRJ_UUID" ]; then
  node scripts/coolify-api.mjs DELETE "/projects/$PRJ_UUID" \
    || warn "coolify project $PRJ_UUID could not be deleted"
fi

# ---- 4. GitHub: delete, or archive when the token lacks delete_repo ----
REPO_FATE="none"
if [ -n "$REPO_URL" ]; then
  OWNER_REPO="${REPO_URL#https://github.com/}"
  OWNER_REPO="${OWNER_REPO%.git}"
  if ! gh repo view "$OWNER_REPO" --json name >/dev/null 2>&1; then
    REPO_FATE="already-gone"
  elif gh repo delete "$OWNER_REPO" --yes 2>/dev/null; then
    REPO_FATE="deleted"
  elif gh repo archive "$OWNER_REPO" --yes; then
    REPO_FATE="archived"
    warn "token lacks delete_repo scope: $OWNER_REPO was archived, not deleted"
  else
    REPO_FATE="untouched"
    warn "could not delete or archive $OWNER_REPO"
  fi
fi

# ---- 4b. Chassis services (Kuma monitor, Umami site, GlitchTip project) ----
# Without this the Kuma monitor survives and pages the team about a site that
# was deleted on purpose; Umami and GlitchTip just accumulate dead entries.
node scripts/deprovision-services.mjs "$SLUG" ${DEPLOY_URLS[@]+"${DEPLOY_URLS[@]}"} \
  || warn "chassis services for $SLUG may need manual cleanup"

# ---- 5. Telegram topic ----
if [ -n "$TOPIC_ID" ]; then
  node scripts/delete-forum-topic.mjs "$TOPIC_ID" \
    || warn "telegram topic $TOPIC_ID could not be deleted"
fi

# ---- 6. Database: single delete, FKs cascade to all child tables ----
scripts/db.sh -c "DELETE FROM projects WHERE id=$PID"

# ---- 7. Local clone (worktrees live inside it) ----
if [ -d "projects/$SLUG" ]; then
  rm -rf "projects/$SLUG"
fi

# ---- 8. Audit event + notice to the Proyectos department topic ----
scripts/db.sh -q -c "INSERT INTO events (actor, event_type, payload) VALUES
  ('agent', 'project.deleted', jsonb_build_object(
    'slug', '$SLUG', 'project_id', $PID,
    'repo_url', '$REPO_URL', 'repo_fate', '$REPO_FATE',
    'coolify_app_uuid', '$APP_UUID', 'coolify_project_uuid', '$PRJ_UUID',
    'telegram_topic_id', nullif('$TOPIC_ID','')::int))" \
  || warn "could not record project.deleted event"

if [ -n "$DEPT_TOPIC" ]; then
  case "$REPO_FATE" in
    deleted)  REPO_MSG="repositorio borrado" ;;
    archived) REPO_MSG="repositorio archivado (falta el scope delete_repo para borrarlo)" ;;  # lang-sweep: allow — Telegram payload
    none)         REPO_MSG="sin repositorio" ;;
    already-gone) REPO_MSG="el repositorio ya no existía" ;;
    *)        REPO_MSG="repositorio NO borrado (revisar a mano)" ;;
  esac
  DONE_MSG="🗑️ Proyecto «$SLUG» eliminado por completo: app y proyecto de Coolify borrados, fila de BD (con cascada) y clon local eliminados, topic cerrado. Estado del repo: $REPO_MSG."  # lang-sweep: allow — Telegram payload
  scripts/notify-telegram.sh "$DEPT_TOPIC" "$DONE_MSG" \
    || warn "could not notify department topic $DEPT_TOPIC"
fi

echo "done: $SLUG removed ($WARNINGS warning(s))"
[ "$WARNINGS" -eq 0 ]
