# compose

Docker-compose files for the Brotea platform itself (Postgres, Redis,
bot, orchestrator) deployed via Coolify + Traefik on this VPS.
Do NOT put per-project compose files here (those live in each project repo)
and never inline secrets — use Coolify-managed environment variables.
