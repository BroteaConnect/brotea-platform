# scripts

Bash utilities shared by the platform: notify-telegram.sh <topic_id> "<msg>",
guard-bash.sh (PreToolUse hook that blocks dangerous commands), etc.
Every script must be executable, self-documenting (--help or header comment)
and idempotent where possible. Do NOT hardcode tokens or URLs with secrets.
