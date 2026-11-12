// The Bash guard is what stops a slip from reaching production, and a guard
// nobody provokes is a guard that quietly stops working: one badly edited
// pattern leaves it wide open without anything failing. Here it is fed real
// commands, and we watch whether it blocks (exit 2) or lets through (exit 0).
//
// Two levels. The rules are a pure module (scripts/lib/guard.mjs), so most
// cases call `judge()` with a made-up factory: which directory is on which
// branch, which SQL files exist. The rest go through the hook's real entry
// point, scripts/guard-bash.sh, copied into a sandbox so that no test writes an
// `events` row or a spool file in the tree it runs from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { judge, parse, ParseError } from '../lib/guard.mjs';

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ─── A factory that exists only here ────────────────────────────────────────
// The session sits in the factory root, which is on main: that is the host.
const BRANCH = {
  '/factory': 'main',
  '/factory/projects/shop': 'main',
  '/factory/projects/shop/wt-cart': 'feature/cart',
};
const FILE = {
  '/factory/migrate.sql': 'ALTER TABLE features ADD COLUMN rank int;\nUPDATE features SET rank = 0 WHERE rank IS NULL;\n',
  '/factory/wipe.sql': "DELETE FROM story_i18n WHERE story_id='x';\nDELETE FROM audit_log;\n",
  '/factory/drop.sql': 'DROP TABLE stories;\n',
  '/factory/chain.sql': '\\i wipe.sql\n',
};
const factory = {
  cwd: '/factory',
  home: '/home/agent',
  branchOf: (dir) => BRANCH[dir] ?? '',
  readFile: (path) => {
    if (!(path in FILE)) throw new Error('ENOENT');
    return FILE[path];
  },
};
/** The rule that blocks the command, or null if it passes. */
const rule = (command, over = {}) => {
  const v = judge(command, { ...factory, ...over });
  return v.verdict === 'block' ? v.rule : null;
};
const reason = (command, over = {}) => judge(command, { ...factory, ...over }).reason ?? '';

// ─── 1. What must keep working ──────────────────────────────────────────────

test('lets the ordinary commands of the factory through', () => {
  for (const command of [
    'ls -la',
    'npm test',
    'gh pr merge 12 --squash --delete-branch',
    'gh pr create --fill --base main',
    'gh run watch',
    'git status',
    'git fetch origin main',
    'git pull',
    'git checkout main',
    'git log --oneline origin/main..HEAD',
    'git diff main -- scripts/',
    'git worktree add projects/shop/wt-cart -b feature/cart',
    'git push origin feature/main-menu',
    'git push origin main-fix',
    'node cli/brotea.mjs new shop --stack astro --dir projects/shop',
    'node scripts/stamp-and-deploy.mjs shop abc123',
    'node --test scripts/metrics/*.test.mjs',
    'env NODE_ENV=test node --test',
    'export NODE_ENV=production',
    'set -euo pipefail',
    'declare -A seen',
    'declare -f helper',
    'export -f helper',
    'curl -fsS -H "Authorization: Bearer $COOLIFY_TOKEN" https://coolify.example/api/v1/applications',
    'scripts/notify-telegram.sh 19 "ok"',
    'docker exec db psql -U postgres -d app -Atc "SELECT 1"',
    'timeout 60 npm run build',
    'sudo -n systemctl restart brotea-orchestrator',
  ]) assert.equal(rule(command), null, command);
});

test('reads bash the way bash does: none of these is a parse error', () => {
  for (const command of [
    'for f in a b c; do echo "$f"; done',
    'while read -r line; do echo "$line"; done < file.txt',
    'if [ -f package.json ]; then npm ci; else echo "no package.json"; fi',
    'case "$1" in start) echo go ;; stop|halt) echo no ;; *) echo "?" ;; esac',
    'f() { echo "it\'s fine"; }; f',
    'echo "a (b) c" && echo \'d "e" f\' && echo "g \\"h\\" i"',
    'x=$(echo "nested $(echo \'deep (paren)\')") && echo "$x"',
    'echo `date +%s`',
    'cat > /tmp/note.txt <<\'EOF\'\nit\'s a "note" with (parens) and $dollars\nEOF',
    'git commit -m "$(cat <<\'EOF\'\nfeat(guard): it\'s a module now\n\nBody with (parens), "quotes" and a `backtick`.\nEOF\n)"',
    'git commit -m "$(cat <<EOF\nfix: one line\nEOF)"',
    'diff <(sort a.txt) <(sort b.txt)',
    '[[ $a < $b ]] && echo less',
    '(( i++ )); echo $(( (1 + 2) * 3 )) $((1<<4))',
    'npm run build 2>&1 | tee build.log; echo "exit ${PIPESTATUS[0]}"',
    "find . -name '*.mjs' -not -path './node_modules/*' -exec node --check {} \\;",
    'echo one \\\n  two',
    'echo "${name:-default value}" "${list[@]}" "${#list[@]}"',
    "echo \"${note:-it's here}\"",
    "# a comment that isn't closed\nls",
    "echo done # with an apostrophe: don't",
    'curl -s "https://example.com/a?b=1&c=2" | head -c 100',
    'ls &>/dev/null; ls >&2; ls 2>/dev/null |& cat',
    "echo $'tab\\there' \"$@\" $# $?",
  ]) {
    assert.doesNotThrow(() => parse(command), command);
    assert.equal(rule(command), null, command);
  }
});

test('prose about a blocked command is not the command', () => {
  for (const command of [
    'git commit -m "docs: printenv and node -e process.env are blocked now"',
    'git commit -m "fix(guard): a merge in a worktree is not a merge on main (again)"',
    'grep -rn "printenv" scripts/',
    'rg "git -C" docs/',
    'echo "run psql -f only on files the guard can read"',
  ]) assert.equal(rule(command), null, command);
});

// ─── 2. What the shell script already blocked ───────────────────────────────

test('blocks DROP and TRUNCATE', () => {
  assert.equal(rule('psql "$DATABASE_URL" -c "DROP TABLE stories"'), 'sql_destructive');
  assert.equal(rule('psql -c "TRUNCATE audit_log"'), 'sql_destructive');
  assert.match(reason('psql -c "TRUNCATE audit_log"'), /DROP\/TRUNCATE/);
});

test('blocks a DELETE with no WHERE: that is emptying a table under another name', () => {
  assert.equal(rule('psql -c "DELETE FROM audit_log;"'), 'sql_delete');
  assert.equal(rule('./scripts/db.sh -c "DELETE FROM events"'), 'sql_delete', 'the factory helper is watched too');
  assert.match(reason('psql -c "DELETE FROM audit_log;"'), /DELETE without WHERE/);
});

test('THE REAL CASE: several statements, and only the last one unfiltered', () => {
  // This is how the first owner's audit log was lost: checking «the command
  // mentions WHERE» would have let it through.
  const command = 'docker exec db psql -U u -d d -A -c "DELETE FROM story_i18n WHERE story_id=\'x\'; '
    + 'DELETE FROM stories WHERE id=\'x\'; DELETE FROM audit_log;"';
  assert.equal(rule(command), 'sql_delete', 'it has to fail on the third one');
});

test('lets through the DELETEs that do filter', () => {
  assert.equal(rule('psql -c "DELETE FROM stories WHERE id = \'st-1\'"'), null);
  assert.equal(rule('psql -c "DELETE FROM a WHERE x=1; DELETE FROM b WHERE y=2"'), null, 'all of them filtered');
  assert.equal(rule("psql -c \"DELETE FROM s WHERE id IN (SELECT id FROM t WHERE k='v')\""), null, 'a WHERE in a subquery counts');
  // The shell script read line by line, so a statement written on two lines
  // was refused for the WHERE it had on the second one.
  assert.equal(rule('psql "$DATABASE_URL" <<SQL\nDELETE FROM stories\n WHERE id = \'st-1\';\nSQL'), null);
});

test('a WHERE somewhere else in the command does not defend a DELETE', () => {
  // The shell script took everything up to the next `;` as the statement, so
  // the second command's text vouched for the first one's DELETE.
  assert.equal(rule('psql -c "DELETE FROM audit_log" && echo " WHERE "'), 'sql_delete');
  assert.equal(rule('psql "$DATABASE_URL" <<SQL\nDELETE FROM audit_log\nSQL\necho "WHERE are we"'), 'sql_delete');
  assert.equal(rule('echo DELETE FROM audit_log | psql "$DATABASE_URL"'), 'sql_delete', 'unquoted SQL is still SQL');
  assert.equal(rule('bash -c "psql -c \'DELETE FROM audit_log\' && echo \' WHERE \'"'), 'sql_delete');
});

test('only looks at commands that talk to the database', () => {
  // With no psql/DATABASE_URL/db.sh involved it is none of its business:
  // blocking here would turn the guard into a nuisance and it would end up
  // disabled.
  assert.equal(rule('echo "DELETE FROM something"'), null);
});

// A guard that cries wolf on prose is a guard people learn to work around.
// The destructive-SQL rule once matched TRUNCATE with no word boundary, so on
// 2026-08-21 an INSERT whose payload described messages being truncated was
// refused as destructive SQL.
const WORD = 'TRUNC' + 'ATE'; // split so a guard watching this file being edited stays quiet

test('the word "truncated" in a payload is prose, not a table wipe', () => {
  assert.equal(
    rule(`scripts/db.sh -c "INSERT INTO events (event_type, payload) VALUES ('bug', '{\\"note\\":\\"curl truncated the message\\"}')"`),
    null,
  );
  assert.equal(rule("scripts/db.sh -c \"SELECT * FROM events WHERE payload::text LIKE '%truncating%'\""), null);
});

test('and the statement itself is still blocked, however it is spaced', () => {
  for (const command of [
    `psql -c "${WORD} events"`,
    `psql -c "${WORD.toLowerCase()} table events"`,
    `scripts/db.sh -c "${WORD}  events CASCADE"`,
    `psql -c "${WORD}\tevents"`,
  ]) assert.equal(rule(command), 'sql_destructive', command);
});

test('still blocks reading secret files', () => {
  assert.equal(rule('cat .env'), 'secrets_read');
  assert.equal(rule('cp secrets/prod.json /tmp/'), 'secrets_read');
  assert.match(reason('cat .env'), /secrets/);
});

// ─── 3. Pushing and merging: asked of the directory the command runs in ─────

test('blocks every spelling of a push to main', () => {
  for (const command of [
    'git push origin main',
    'git push origin HEAD:main',
    'git push origin master',
    'git push origin +main',
    'git push origin refs/heads/main',
    'git push origin feature/cart:main',
    'git push origin :main',
    'git push --force origin "HEAD:main"',
    'git push -u origin HEAD:refs/heads/main',
    'git push --all origin',
    'git push --mirror',
    'sudo -u ubuntu git push origin main',
    'flock /tmp/push.lock git push origin main',
    "bash -c 'git push origin main'",
    'bash -lc "cd projects/shop && git push origin main"',
    'eval "git push origin main"',
    'watch -d git push origin main',
    'nohup git push origin main &',
    '\\git push origin "ma""in"',
    'echo ok; git push origin main',
    'for r in a b; do git push origin main; done',
    'x=$(git push origin main)',
    'ssh build "cd repo && git push origin main"',
  ]) assert.equal(rule(command), 'push_main', command);
  assert.match(reason('git push origin HEAD:main'), /pushing to main/);
});

test('BYPASS git -C: the push is judged where it runs, not where the session sits', () => {
  // The shell script only allowed flags between `git` and `push`, and a path
  // is not a flag: with -C it did not see a push at all.
  assert.equal(rule('git -C projects/shop push origin main'), 'push_main');
  assert.equal(rule('git -c user.name=x push origin main'), 'push_main');
  assert.equal(rule('git -C projects/shop push'), 'push_main', 'bare push in a checkout that is on main');
  assert.equal(rule('git -C projects/shop push origin HEAD'), 'push_main', 'HEAD is main there');
  assert.equal(rule('git -C projects/shop push origin "$(git branch --show-current)"'), 'push_main');
  assert.equal(rule('cd projects/shop && git push'), 'push_main');
  assert.equal(rule('cd projects && cd shop && git push -u origin HEAD'), 'push_main');
  assert.equal(rule('(cd projects/shop/wt-cart && npm test); git push'), 'push_main', 'the subshell is over: back on main');
  assert.equal(rule('git -C projects/shop merge feature/cart'), 'merge_main');
  assert.equal(rule('cd projects/shop && git merge feature/cart'), 'merge_main');
  assert.equal(rule('git merge feature/cart'), 'merge_main', 'the session itself is on main');
});

test('and the same commands pass in a feature worktree, wherever the session sits', () => {
  // The other half of the same mistake: the shell script asked for the branch
  // of the SESSION, so from the factory root (on main) it refused a merge that
  // was about to run in a feature worktree.
  for (const command of [
    'git -C projects/shop/wt-cart push',
    'git -C projects/shop/wt-cart push -u origin feature/cart',
    'git -C projects/shop/wt-cart push origin HEAD',
    'git -C projects/shop/wt-cart merge origin/main',
    'git -C /factory/projects/shop/wt-cart merge origin/main',
    'cd projects/shop/wt-cart && git merge origin/main',
    'cd projects/shop/wt-cart && git push',
    'cd projects/shop/wt-cart && git push -u origin HEAD',
    '(cd projects/shop/wt-cart && git push); git status',
    'bash -c "cd projects/shop/wt-cart && git merge origin/main"',
  ]) assert.equal(rule(command), null, command);
  assert.equal(rule('git push', { cwd: '/factory/projects/shop/wt-cart' }), null);
  assert.equal(rule('git merge origin/main', { cwd: '/factory/projects/shop/wt-cart' }), null);
});

test('a directory only bash can name is not assumed to be safe', () => {
  for (const command of [
    'cd "$WORKTREE" && git push',
    'cd "$WORKTREE" && git merge origin/main',
    'git -C "$WORKTREE" merge origin/main',
    'git --git-dir=projects/shop/.git push',
    'cd projects/*/ && git push',
    'cd - && git merge x',
  ]) assert.match(rule(command) ?? '', /^(push|merge)_main$/, command);
  // A variable the command itself set to a literal is as good as the literal…
  assert.equal(rule('WT=projects/shop/wt-cart; cd "$WT" && git merge origin/main'), null);
  assert.equal(rule('export WT=projects/shop/wt-cart && git -C "$WT" push'), null);
  assert.equal(rule('WT=projects/shop; cd "${WT}" && git push'), 'push_main', 'and it can name a checkout on main');
  // …until something the guard cannot follow may have changed it.
  for (const command of [
    'WT=projects/shop/wt-cart; read WT < target.txt; cd "$WT" && git push',
    'WT=projects/shop/wt-cart; WT=$(cat target.txt); cd "$WT" && git push',
    'WT=projects/shop/wt-cart; for WT in projects/*; do cd "$WT" && git push; done',
    'WT=projects/shop/wt-cart sh -c true; cd "$WT" && git push',
  ]) assert.equal(rule(command), 'push_main', command);
  // …but naming the branch is enough to push from it.
  assert.equal(rule('cd "$WORKTREE" && git push -u origin feature/cart'), null);
  assert.equal(rule('cd "$HOME/work" && git push', { branchOf: (d) => (d === '/home/agent/work' ? 'feature/x' : 'main') }), null);
  assert.equal(rule('cd ~/work && git merge origin/main', { branchOf: (d) => (d === '/home/agent/work' ? 'feature/x' : 'main') }), null);
});

// ─── 4. The environment holds the platform's credentials ────────────────────

test('BYPASS printenv: no way of printing the environment passes', () => {
  for (const command of [
    'printenv',
    'printenv DATABASE_URL',
    'printenv | grep -i token',
    'env',
    'env | sort',
    'env -0',
    'sudo printenv',
    "bash -c 'printenv'",
    'echo "$(printenv)"',
    'x=`env`; echo ${#x}',
    'cat <<EOF\n$(printenv)\nEOF',
    'export -p',
    'export',
    'declare -x',
    'declare -p',
    'set',
    'set | grep URL',
    'cat /proc/self/environ',
    "tr '\\0' '\\n' < /proc/$$/environ",
    'xargs -0 -n1 < /proc/1/environ',
  ]) assert.equal(rule(command), 'env_dump', command);
});

test('and a credential is not printed one variable at a time either', () => {
  for (const command of [
    'echo $DATABASE_URL',
    'echo "token: ${TELEGRAM_BOT_TOKEN}"',
    'printf "%s\\n" "$COOLIFY_TOKEN"',
    'echo "${SUPABASE_SERVICE_ROLE_KEY:-none}"',
    'echo "$GH_TOKEN" > /tmp/t',
    'cat <<EOF\nurl=$DATABASE_URL\nEOF',
    'cat <<< "$TWILIO_AUTH_TOKEN"',
    'declare -p DATABASE_URL',
    "bash -c 'echo $REDIS_URL'",
  ]) assert.equal(rule(command), 'env_print', command);
  for (const command of [
    'echo "$HOME" "$PWD" "$NODE_ENV"',
    'echo "${DATABASE_URL:+set}"',
    'echo "${#TELEGRAM_BOT_TOKEN}"',
    "echo '$DATABASE_URL is never printed'",
    '[ -n "$DATABASE_URL" ] && echo ok',
    "cat <<'EOF'\nurl=$DATABASE_URL\nEOF",
    'psql "$DATABASE_URL" -Atc "SELECT count(*) FROM events"',
  ]) assert.equal(rule(command), null, command);
});

test('BYPASS node -e process.env: inline code does not read the environment', () => {
  for (const command of [
    'node -e "console.log(process.env)"',
    'node -p process.env.DATABASE_URL',
    "node --eval 'console.log(JSON.stringify(process.env))'",
    "node -e 'const { DATABASE_URL } = process.env; console.log(DATABASE_URL)'",
    'node -e "console.log(process.env[\'TELEGRAM_BOT_TOKEN\'])"',
    'node -e "console.log(process.env[name])"',
    'node -pe "Object.keys(process.env)"',
    "node <<'EOF'\nconsole.log(process.env)\nEOF",
    'python3 -c "import os; print(os.environ)"',
    "python3 -c 'import os; print(os.environ[\"DATABASE_URL\"])'",
    "python3 -c 'import os; print(os.getenv(\"COOLIFY_TOKEN\"))'",
    "perl -e 'print %ENV'",
    "perl -e 'print $ENV{DATABASE_URL}'",
    "ruby -e 'puts ENV.to_h'",
    "php -r 'var_dump(getenv());'",
    'bash -c "node -e \'console.log(process.env)\'"',
    'sudo -E node -e "console.log(process.env)"',
    'node -e "console.log(process.env?.DATABASE_URL)"',
    'python3 -c "from os import environ; print(dict(environ))"',
  ]) assert.equal(rule(command), 'inline_env', command);
  assert.equal(rule('python3 -c "print(open(\'/proc/self/environ\').read())"'), 'env_dump');
  assert.equal(rule("python3 - <<'PY'\nprint(open('/proc/self/environ').read())\nPY"), 'env_dump');
  for (const command of [
    "node -e 'console.log(1 + 1)'",
    'node -e "console.log(process.env.HOME)"',
    "MESSAGE=hi node -e 'process.stdout.write(JSON.stringify({ text: process.env.MESSAGE }))'",
    "node -e 'console.log(JSON.parse(require(\"fs\").readFileSync(\"brotea.json\", \"utf8\")).stack)'",
    'python3 -c "import json, sys; print(json.load(sys.stdin)[\'a\'])"',
    'python3 -c "import os; print(os.environ.get(\'HOME\'))"',
    'node -e "console.log(process.env?.HOME ?? process.env[\'USER\'])"',
    // The word in a path or in a string is not a read of the environment.
    "python3 - <<'PY'\ntext = open('notes.txt').read().replace('environ', 'env')\nPY",
    "perl -pe 's/a/b/' file.txt",
    'node scripts/measure-fleet.mjs',
  ]) assert.equal(rule(command), null, command);
});

// ─── 5. SQL the guard cannot see is SQL it does not let run ─────────────────

test('BYPASS psql -f: a file is judged by the statements in it', () => {
  for (const [command, expected] of [
    ['psql "$DATABASE_URL" -f wipe.sql', 'sql_delete'],
    ['psql "$DATABASE_URL" -f drop.sql', 'sql_destructive'],
    ['psql "$DATABASE_URL" -Atf wipe.sql', 'sql_delete'],
    ['psql "$DATABASE_URL" -fwipe.sql', 'sql_delete'],
    ['psql "$DATABASE_URL" --file=wipe.sql', 'sql_delete'],
    ['psql "$DATABASE_URL" --file wipe.sql', 'sql_delete'],
    ['psql "$DATABASE_URL" < wipe.sql', 'sql_delete'],
    ['cat wipe.sql | psql "$DATABASE_URL"', 'sql_delete'],
    ['scripts/db.sh -f wipe.sql', 'sql_delete'],
    ['sudo -u postgres psql -f /factory/wipe.sql', 'sql_delete'],
    ["psql \"$DATABASE_URL\" -c '\\i wipe.sql'", 'sql_delete'],
    ['psql "$DATABASE_URL" -f chain.sql', 'sql_file'],
    ['psql "$DATABASE_URL" -f missing.sql', 'sql_file'],
    ['psql "$DATABASE_URL" -f "$SQL_FILE"', 'sql_file'],
    ['psql "$DATABASE_URL" -f migrations/*.sql', 'sql_file'],
    ['docker exec -i db psql -U postgres -f /tmp/wipe.sql', 'sql_file'],
    ['cd projects && psql "$DATABASE_URL" -f wipe.sql', 'sql_file'],
  ]) assert.equal(rule(command), expected, command);
  assert.match(reason('psql "$DATABASE_URL" -f wipe.sql'), /DELETE without WHERE.*wipe\.sql/);
  for (const command of [
    'psql "$DATABASE_URL" -f migrate.sql',
    'psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f migrate.sql',
    'psql "$DATABASE_URL" < migrate.sql',
    'cat migrate.sql | psql "$DATABASE_URL"',
    'cd projects && psql "$DATABASE_URL" -f ../migrate.sql',
    'echo "SELECT 1" | psql "$DATABASE_URL" -f -',
  ]) assert.equal(rule(command), null, command);
});

// ─── 6. A guard that cannot check blocks ────────────────────────────────────

test('a command it cannot read is blocked as guard.unavailable, never passed', () => {
  for (const command of [
    'echo "never closed',
    "echo 'never closed",
    'echo $(date',
    'echo `date',
    'echo ${HOME',
    "bash -c 'echo \"never closed'",
  ]) {
    const v = judge(command, factory);
    assert.equal(v.verdict, 'block', command);
    assert.equal(v.event, 'guard.unavailable', command);
    assert.equal(v.rule, 'guard.unavailable', command);
  }
  assert.throws(() => parse('echo "never closed'), ParseError);
  assert.equal(judge('', factory).verdict, 'allow', 'nothing to run');
});

// ─── 7. Through the hook's real entry point ─────────────────────────────────

const BASH = spawnSync('bash', ['-c', 'command -v bash'], { encoding: 'utf8' }).stdout.trim() || '/bin/bash';

/** A copy of the guard under a root of its own, with a stand-in for scripts/db.sh. */
function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'guard-'));
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  for (const f of ['guard-bash.sh', 'guard.mjs', 'lib/guard.mjs']) cpSync(join(SCRIPTS, f), join(root, 'scripts', f));
  writeFileSync(join(root, 'scripts/db.sh'), `#!/usr/bin/env bash\nprintf '%s\\n' "$@" >> "${root}/db-calls.log"\n`);
  chmodSync(join(root, 'scripts/db.sh'), 0o755);
  return root;
}

/** Runs the hook as the harness does: the payload on stdin, the verdict in the exit code. */
function hook(root, input, env = {}) {
  const r = spawnSync(BASH, [join(root, 'scripts/guard-bash.sh')], {
    input: typeof input === 'string' ? input : JSON.stringify(input),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, ...env },
  });
  return { status: r.status, stderr: (r.stderr || '').trim() };
}

test('the hook passes and blocks with the exit codes the harness reads', () => {
  const root = sandbox();
  assert.equal(hook(root, { tool_name: 'Bash', tool_input: { command: 'ls -la' }, cwd: root }).status, 0);
  const pushed = hook(root, { tool_name: 'Bash', tool_input: { command: 'git push origin HEAD:main' }, cwd: root });
  assert.equal(pushed.status, 2);
  assert.match(pushed.stderr, /^guard BLOCKED \(push_main\): pushing to main/);
  const lost = hook(root, { tool_input: { command: 'psql -c "DELETE FROM a WHERE x=1; DELETE FROM audit_log;"' }, cwd: root });
  assert.equal(lost.status, 2);
  assert.match(lost.stderr, /DELETE without WHERE/);
  assert.equal(hook(root, { tool_name: 'Read', tool_input: { file_path: 'README.md' } }).status, 0, 'not its tool');
});

test('FAIL CLOSED: whatever stops the guard from running is a block, never exit 0', () => {
  const root = sandbox();
  const ls = { tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: root };

  for (const [name, payload] of [
    ['not JSON', 'ls -la'],
    ['empty', ''],
    ['no command', { tool_name: 'Bash', tool_input: {} }],
    ['no tool input', { cwd: root }],
    ['a command that is not text', { tool_input: { command: ['ls'] } }],
    ['an unreadable command', { tool_input: { command: 'echo "never closed' } }],
  ]) {
    const r = hook(root, payload);
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /guard BLOCKED \(guard\.unavailable\)/, name);
  }

  // The parser is missing: this is the case the shell script failed open on
  // (no `jq` → exit 0). Here it is `node`.
  const empty = mkdtempSync(join(tmpdir(), 'guard-nopath-'));
  const noNode = hook(root, ls, { PATH: empty });
  assert.equal(noNode.status, 2);
  assert.match(noNode.stderr, /guard\.unavailable.*node is not on the PATH/);

  for (const [name, source] of [
    ['a syntax error', 'this is not javascript ('],
    ['a crash', 'throw new Error("boom")'],
    ['an exit code nobody defined', 'process.exit(7)'],
    ['a rules module that does not load', "import './lib/missing.mjs';"],
  ]) {
    const broken = sandbox();
    writeFileSync(join(broken, 'scripts/guard.mjs'), source);
    const r = hook(broken, ls);
    assert.equal(r.status, 2, name);
    assert.match(r.stderr, /guard\.unavailable/, name);
  }

  const gone = sandbox();
  writeFileSync(join(gone, 'scripts/lib/guard.mjs'), 'export const nothing = 1;');
  assert.equal(hook(gone, ls).status, 2, 'rules that export no judge()');
});

test('a block leaves a row with the rule and a hash, never the command', () => {
  const root = sandbox();
  const command = 'echo "$DATABASE_URL" # s3cret-marker';
  const r = hook(root, { tool_name: 'Bash', session_id: 'sess-1', tool_input: { command }, cwd: root },
    { DATABASE_URL: 'postgres://stand-in', BROTEA_JOB_ID: 'implement-70' });
  assert.equal(r.status, 2);
  const sql = readFileSync(join(root, 'db-calls.log'), 'utf8');
  assert.match(sql, /INSERT INTO events \(actor, event_type, payload\) VALUES \('guard', 'guard\.blocked'/);
  assert.match(sql, /"rule":"env_print"/);
  assert.match(sql, /"command_sha":"[0-9a-f]{64}"/);
  assert.match(sql, /"job_id":"implement-70"/);
  assert.match(sql, /"session_id":"sess-1"/);
  assert.doesNotMatch(sql, /s3cret-marker|DATABASE_URL|postgres:/, 'neither the command nor the connection string');
  assert.equal(existsSync(join(root, 'tmp/guard-events.ndjson')), false, 'the row was written: no spool');
});

test('with no database the block is still recorded, in the spool file', () => {
  const root = sandbox();
  assert.equal(hook(root, { tool_input: { command: 'printenv' }, cwd: root }).status, 2);
  assert.equal(hook(root, { tool_input: { command: 'echo "never closed' }, cwd: root }).status, 2);
  const lines = readFileSync(join(root, 'tmp/guard-events.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => l.event_type), ['guard.blocked', 'guard.unavailable']);
  assert.equal(lines[0].payload.rule, 'env_dump');
  assert.equal(lines[1].payload.reason, 'parse');
  assert.equal(existsSync(join(root, 'db-calls.log')), false);
  // A database that does not answer falls back to the same file.
  writeFileSync(join(root, 'scripts/db.sh'), '#!/usr/bin/env bash\nexit 1\n');
  assert.equal(hook(root, { tool_input: { command: 'printenv' }, cwd: root }, { DATABASE_URL: 'postgres://stand-in' }).status, 2);
  assert.equal(readFileSync(join(root, 'tmp/guard-events.ndjson'), 'utf8').trim().split('\n').length, 3);
});

test('with real checkouts: the branch that counts is the one the command runs on', () => {
  const root = sandbox();
  const main = join(root, 'on-main');
  const feature = join(root, 'on-feature');
  for (const [dir, branch] of [[main, 'main'], [feature, 'feature/cart']]) {
    const r = spawnSync('git', ['init', '-q', '-b', branch, dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  const run = (command, cwd) => hook(root, { tool_name: 'Bash', tool_input: { command }, cwd }).status;
  assert.equal(run('git push', main), 2);
  assert.equal(run('git merge feature/cart', main), 2);
  assert.equal(run(`git -C ${main} push`, feature), 2, 'BYPASS git -C');
  assert.equal(run(`cd ${main} && git merge feature/cart`, feature), 2);
  assert.equal(run('git push', feature), 0);
  assert.equal(run(`git -C ${feature} merge origin/main`, main), 0, 'a merge in a feature checkout, asked from main');
  assert.equal(run(`cd ${feature} && git push`, main), 0);
  assert.equal(run('git push origin main', feature), 2, 'and naming main is refused from anywhere');
});
