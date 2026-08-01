# Bootstrap session — 2026-07-14

Scaffolding created: CLAUDE.md, directory skeleton with READMEs, 6 skills,
4 subagents, settings.json (deny rules + PreToolUse hook), guard-bash.sh
(tested: 12 block cases, 9 pass cases, all green).

## Status — all bootstrap blockers resolved 2026-07-14
1. RESOLVED: DATABASE_URL (Supabase) persisted in ~/.bashrc / ~/.profile.
   No prior schema.sql existed anywhere (VPS + all BroteaConnect repos
   searched), so it was drafted from the mission spec, dry-run validated,
   HUMAN-APPROVED, then applied. 9 tables + 7 enums live; event
   brotea.bootstrap_completed inserted (events id=1). schema.sql at repo
   root is now the source of truth.
2. RESOLVED: gh authenticated as BroteaConnect (repo, workflow, read:org).

## Still pending (non-blocking)
- ~~mmdc not installed~~ → RESOLVED 2026-07-14: Node 22 + npm (apt),
  @mermaid-js/mermaid-cli global, chrome-headless-shell 150 in
  ~/.cache/puppeteer (manual fetch; puppeteer's downloader fails silently
  on this host). Render REQUIRES
  `-p /home/ubuntu/brotea/scripts/puppeteer-config.json` (--no-sandbox;
  Ubuntu 26.04 AppArmor blocks Chromium's userns sandbox). Verified E2E.
- Rotate the Supabase password AND the Telegram bot token (both transited
  chat); create a scoped, non-superuser DB role for the agent (read-only
  on approvals).
- ~~notify-telegram.sh missing~~ → RESOLVED 2026-07-14: script created,
  token verified (@BroteaConnectBot), TELEGRAM_BOT_TOKEN persisted in
  profiles. TELEGRAM_CHAT_ID resolved 2026-07-14 (supergroup "Brotea
  Agent Lab", bot is admin) and persisted; live send to General verified
  (message_id=14). Department topics created via bot API and registered
  in the topics table: projects=15, documentation=16, tools=17,
  deployments=18, alerts=19. Routed send to Alertas verified
  (message_id=20). Telegram is fully operational.
