// guard-hook.test.mjs — the line of .claude/settings.json that starts the Bash
// guard, run the way the harness runs it.
//
// scripts/guard-bash.sh turns everything that stops the guard into exit 2,
// because the harness blocks on exit 2 and on nothing else. That only holds
// once the script has started, and the hook entry was the script's absolute
// path on the host. In any other checkout (a cloud session, a second machine)
// the file is not there: the shell answers 127, the harness calls that a hook
// that could not start, which does not block, and the command runs. Every Bash
// call went unguarded there while guard.test.mjs stayed green, because that
// file starts the script by itself and never asks the settings where it is.
//
// So this file reads the command out of the settings and runs it through a
// shell, as the harness does. Four things have to hold:
//
//   - on the host the guard of the main checkout runs, whatever checkout the
//     session sits in, so a branch that edits the guard is still judged by
//     main's;
//   - anywhere else the guard of the session's own checkout runs;
//   - with no script, an empty one, or one that ends in any code but 0 or 2,
//     the command ends in exit 2 named `guard.unavailable`. It never ends in a
//     third code, whatever options the shell was started with and whoever is
//     or is not reading its stderr;
//   - nothing else on the entry makes the hook optional.
//
// The host's path cannot be created on the machine that runs CI, so it is the
// one thing replaced: every case but the last moves `/home/ubuntu/brotea` to a
// directory of its own, which lets "the host" exist or not as the case needs.
// The last case runs the string exactly as it is committed.
//
// What this cannot see: a guard script cut short part of the way runs as far
// as it goes and can end in 0, which is a verdict to everything above it.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const HOST = '/home/ubuntu/brotea';           // the factory's main checkout, on the host
const SCRIPT = 'scripts/guard-bash.sh';
const settings = JSON.parse(readFileSync(join(ROOT, '.claude/settings.json'), 'utf8'));

/** A PreToolUse matcher is a pattern over tool names; none and `*` mean every tool. */
const selectsBash = (matcher) => !matcher || matcher === '*' || new RegExp(`^(?:${matcher})$`).test('Bash');
const startsGuard = (hook) => typeof hook.command === 'string' && hook.command.includes('guard-bash.sh');
const guardEntries = (settings.hooks?.PreToolUse ?? [])
  .filter((entry) => selectsBash(entry.matcher) && (entry.hooks ?? []).some(startsGuard));
const guardHooks = guardEntries.flatMap((entry) => entry.hooks.filter(startsGuard));
const COMMAND = guardHooks[0]?.command ?? 'exit 1';   // no guard at all fails every case below, not only the first

// The harness hands a command hook to a shell with `-c`: `sh` by its
// documentation, bash when the entry's `shell` field says so. Both are tried,
// so the entry does not depend on which one it gets.
const SHELLS = ['sh', 'bash']
  .map((name) => spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim())
  .filter(Boolean);
const BASH = SHELLS.find((shell) => shell.endsWith('bash'));

const LS = { tool_name: 'Bash', tool_input: { command: 'ls' } };
const PUSH = { tool_name: 'Bash', tool_input: { command: 'git push origin HEAD:main' } };

// Every directory this file makes is under one root, removed at the end. The
// root has to be a path a shell reads as one word, because a case writes it
// into the command where the host's path was.
const TMP = /^[\w./-]+$/.test(tmpdir()) ? tmpdir() : '/tmp';
const made = mkdtempSync(join(TMP, 'guard-hook-'));
after(() => rmSync(made, { recursive: true, force: true }));
let count = 0;
const scratch = () => {
  const dir = join(made, String(count++));
  mkdirSync(dir);
  return dir;
};

// ─── Checkouts that exist only here ─────────────────────────────────────────
const REAL = Symbol('the guard of this tree');
const ALLOWS = 'exit 0\n';                                       // a guard a branch emptied of its rules
const REFUSES = 'echo "stand-in guard: refused" >&2\nexit 2\n';
const ENDS_AS_TOLD = 'exit "$GUARD_HOOK_TEST_EXIT"\n';

/** A directory standing in for a checkout: with the real guard, with a script of the case's own, or with none. */
function checkout(guard) {
  const root = scratch();
  if (guard === undefined) return root;
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  if (guard === REAL) {
    for (const f of ['guard-bash.sh', 'guard.mjs', 'lib/guard.mjs']) cpSync(join(ROOT, 'scripts', f), join(root, 'scripts', f));
  } else {
    writeFileSync(join(root, SCRIPT), guard);
  }
  return root;
}

/** The hook command with the host's main checkout moved to a directory the case owns. */
const moved = (host) => COMMAND.replaceAll(HOST, host);

/**
 * Runs a hook command as the harness does: through the shell, the payload on
 * stdin, the verdict in the exit code. `project` is what the harness exports as
 * CLAUDE_PROJECT_DIR; left out, the variable is not in the environment at all.
 * `flags` are shell options (the harness sets none, a host's environment may),
 * and `deadStderr` hands the hook a stderr whose reader is already gone.
 * Every run is held to the two codes the harness reads: 0 lets the command
 * through, 2 blocks it, and anything else is a guard that silently is not one.
 */
function run(shell, command, { project, payload = LS, path = process.env.PATH, flags = [], env = {}, deadStderr = false } = {}) {
  const home = scratch();
  const environment = { PATH: path, HOME: home, ...env };
  if (project !== undefined) environment.CLAUDE_PROJECT_DIR = project;
  const argv = deadStderr
    // The reader of fd 2 has exited before the hook starts, so a write to it is a broken pipe.
    ? [BASH, ['-c', 'exec 2> >(:); wait $! 2>/dev/null; exec "$0" "${@:2}" -c "$1"', shell, command, ...flags]]
    : [shell, [...flags, '-c', command]];
  const r = spawnSync(...argv, { input: JSON.stringify({ cwd: home, ...payload }), encoding: 'utf8', env: environment, cwd: home });
  const stderr = (r.stderr || '').trim();
  assert.ok(r.status === 0 || r.status === 2,
    `${shell} ${flags.join(' ')}: the hook ended with ${r.status ?? r.signal ?? r.error?.code}, which the harness does not read as a block: ${stderr}`);
  return { status: r.status, stderr };
}

// ─── 1. What the settings register ──────────────────────────────────────────

test('the settings start the Bash guard with one shell command that knows both checkouts', () => {
  assert.equal(guardHooks.length, 1, 'one PreToolUse hook on Bash starts scripts/guard-bash.sh');
  const [hook] = guardHooks;
  assert.equal(hook.type, 'command');
  assert.equal(hook.args, undefined, 'this file runs the command through a shell: teach it the exec form before using one');
  assert.ok(COMMAND.includes(`${HOST}/${SCRIPT}`), 'the main checkout of the host is named: there a branch must not run under its own copy');
  assert.match(COMMAND, /CLAUDE_PROJECT_DIR/, 'and so is the checkout of the session, for everywhere else');
  assert.ok(SHELLS.length > 0, 'no shell to run the hook with');
});

test('nothing else on the entry makes the guard optional', () => {
  // The command can be perfect and never be asked. The harness reads more
  // fields than `command`: `async` runs a hook without waiting for its verdict,
  // `once` drops it after its first run, `if` asks it about some commands only,
  // a short `timeout` ends it before it answers, `shell` hands it to another
  // interpreter, and `disableAllHooks` turns every hook off. So the entry holds
  // the fields this file knows and no other. `onFailure` is known: set to
  // "block" it makes the harness itself block when the hook cannot run.
  assert.notEqual(settings.disableAllHooks, true, 'disableAllHooks turns the guard off with every other hook');
  for (const entry of guardEntries) {
    assert.deepEqual(Object.keys(entry).sort(), ['hooks', 'matcher'], 'the entry that holds the guard');
  }
  for (const hook of guardHooks) {
    for (const key of Object.keys(hook)) {
      assert.ok(['type', 'command', 'onFailure'].includes(key),
        `"${key}" on the guard's hook: say in this test what it does to the guard before adding it`);
    }
    if ('onFailure' in hook) assert.equal(hook.onFailure, 'block', 'onFailure "continue" lets the command run when the guard cannot');
  }
});

// ─── 2. No guard script: the case that ran every command unguarded ──────────

test('FAIL CLOSED: with no guard script anywhere the hook blocks, it does not fail to start', () => {
  const nowhere = join(scratch(), 'gone');
  const folder = checkout();
  mkdirSync(join(folder, SCRIPT), { recursive: true });   // a directory by that name is not a script
  for (const shell of SHELLS) {
    for (const flags of [[], ['-eu']]) {
      for (const [name, project] of [
        ['no project directory in the environment', undefined],
        ['an empty one', ''],
        ['a checkout with no scripts/', checkout()],
        ['a directory that is gone', nowhere],
        ['a directory where the script should be', folder],
      ]) {
        const r = run(shell, moved(nowhere), { project, flags });
        assert.equal(r.status, 2, `${shell} ${flags}: ${name}`);
        assert.match(r.stderr, /^guard BLOCKED \(guard\.unavailable\): no guard script at /m, `${shell} ${flags}: ${name}`);
      }
    }
    // Saying so takes no command of the PATH: the hook survives a broken one.
    const r = run(shell, moved(nowhere), { project: checkout(), path: scratch() });
    assert.equal(r.status, 2, `${shell}: an empty PATH`);
    assert.match(r.stderr, /^guard BLOCKED \(guard\.unavailable\): no guard script at /m, `${shell}: an empty PATH`);
  }
});

// ─── 3. Which copy of the guard answers ─────────────────────────────────────

test('outside the host the guard of the session\'s own checkout runs', () => {
  const nowhere = join(scratch(), 'gone');
  const plain = checkout(REAL);
  const spaced = join(scratch(), 'a checkout');           // a path a shell would split in two
  cpSync(plain, spaced, { recursive: true });
  const unmarked = checkout(REAL);                        // the executable bit did not survive the copy
  chmodSync(join(unmarked, SCRIPT), 0o644);
  for (const shell of SHELLS) {
    for (const project of [plain, spaced, unmarked]) {
      assert.equal(run(shell, moved(nowhere), { project }).status, 0, `${shell}: ls, ${project}`);
      const pushed = run(shell, moved(nowhere), { project, payload: PUSH });
      assert.equal(pushed.status, 2, `${shell}: a push to main, ${project}`);
      assert.match(pushed.stderr, /^guard BLOCKED \(push_main\)/m, `${shell}: ${project}`);
    }
    // A shell started with errexit still carries both verdicts, and no third one.
    assert.equal(run(shell, moved(nowhere), { project: plain, flags: ['-eu'] }).status, 0, `${shell} -eu: ls`);
    assert.equal(run(shell, moved(nowhere), { project: plain, flags: ['-eu'], payload: PUSH }).status, 2, `${shell} -eu: a push to main`);
  }
});

test('on the host the main checkout answers, not the copy the session sits in', () => {
  const host = checkout(REAL);
  for (const shell of SHELLS) {
    // A branch emptied its own guard of its rules. The session that runs in its worktree is still judged by main's.
    const weakened = checkout(ALLOWS);
    assert.equal(run(shell, moved(host), { project: weakened }).status, 0, `${shell}: ls`);
    const pushed = run(shell, moved(host), { project: weakened, payload: PUSH });
    assert.equal(pushed.status, 2, `${shell}: a push to main from a worktree with a weakened guard`);
    assert.match(pushed.stderr, /^guard BLOCKED \(push_main\)/m, shell);

    // Whatever the session knows about itself, one guard is asked, and it is the host's.
    const refusing = checkout(REFUSES);
    const allowing = checkout(ALLOWS);
    for (const [name, project] of [
      ['a checkout with a guard of its own', allowing],
      ['a checkout with none', checkout()],
      ['no project directory in the environment', undefined],
      ['the main checkout itself', refusing],
    ]) {
      const r = run(shell, moved(refusing), { project });
      assert.equal(r.status, 2, `${shell}: ${name}`);
      assert.equal(r.stderr, 'stand-in guard: refused', `${shell}: ${name}`);
    }
    assert.equal(run(shell, moved(allowing), { project: refusing }).status, 0,
      `${shell}: what the host's guard lets through is not asked of the copy again`);
  }
});

// ─── 4. A guard that is there and cannot run ────────────────────────────────

test('FAIL CLOSED: an empty guard script is no guard, and it is not taken for one that allows', () => {
  // bash runs an empty file and ends in 0, which is the code that lets a
  // command through. A file left empty by a full disk or a checkout that was
  // interrupted would turn the guard off with nothing failing.
  const nowhere = join(scratch(), 'gone');
  for (const shell of SHELLS) {
    for (const payload of [LS, PUSH]) {
      const there = run(shell, moved(nowhere), { project: checkout(''), payload });
      assert.equal(there.status, 2, `${shell}: an empty script in the checkout`);
      assert.match(there.stderr, /^guard BLOCKED \(guard\.unavailable\): \S+ is empty /m, shell);
      // On the host an empty main guard blocks. It does not hand the session to its own copy.
      for (const copy of [ALLOWS, REFUSES]) {
        const main = run(shell, moved(checkout('')), { project: checkout(copy), payload });
        assert.equal(main.status, 2, `${shell}: an empty script in the main checkout`);
        assert.match(main.stderr, /^guard BLOCKED \(guard\.unavailable\): \S+ is empty /m, shell);
      }
    }
  }
});

test('FAIL CLOSED: a guard script that cannot run is a block too, never a third exit code', () => {
  const nowhere = join(scratch(), 'gone');
  const told = checkout(ENDS_AS_TOLD);
  // Every code a process can end in, except the two that are verdicts.
  for (let code = 1; code <= 255; code++) {
    if (code === 2) continue;
    const r = run(SHELLS[0], moved(nowhere), { project: told, env: { GUARD_HOOK_TEST_EXIT: String(code) } });
    assert.equal(r.status, 2, `a guard that ends in ${code}`);
    assert.match(r.stderr, new RegExp(`guard BLOCKED \\(guard\\.unavailable\\): \\S+ ended with code ${code} `), `a guard that ends in ${code}`);
  }
  for (const shell of SHELLS) {
    for (const flags of [[], ['-eu']]) {
      for (const [name, source] of [
        ['the conventional failure', 'exit 1\n'],
        ['an exit code nobody defined', 'exit 7\n'],
        ['a guard killed half way', 'kill -9 $$\n'],
        ['a file that is not a script', '\u007fELF\u0000\u0001\u0002\u0000\n'],
      ]) {
        for (const where of ['on the host', 'in the checkout']) {
          const dir = checkout(source);
          const r = where === 'on the host'
            ? run(shell, moved(dir), { project: checkout(REFUSES), flags })
            : run(shell, moved(nowhere), { project: dir, flags });
          assert.equal(r.status, 2, `${shell} ${flags}: ${name}, ${where}`);
          assert.match(r.stderr, /guard BLOCKED \(guard\.unavailable\): \S+ ended with code \d+ /, `${shell} ${flags}: ${name}, ${where}`);
        }
      }
    }
    // bash answers a script it cannot parse with 2 by itself: a block, in bash's own words.
    assert.equal(run(shell, moved(nowhere), { project: checkout('if then (\n') }).status, 2, `${shell}: a syntax error`);
    // The guard is a bash script, and bash is not on the PATH of the hook.
    const r = run(shell, moved(nowhere), { project: checkout(REAL), path: scratch() });
    assert.equal(r.status, 2, `${shell}: no bash`);
    assert.match(r.stderr, /guard BLOCKED \(guard\.unavailable\): \S+ ended with code 127 /, `${shell}: no bash`);
  }
});

test('FAIL CLOSED: the reason has nobody to read it, and the block still stands', (t) => {
  // The reason goes to stderr. A write to a pipe whose reader is gone kills a
  // shell that has not said otherwise, and a hook killed by a signal is not a
  // block. Waiting for the reader to be gone takes bash 4.4.
  const version = BASH ? spawnSync(BASH, ['-c', 'echo "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"'], { encoding: 'utf8' }).stdout.trim() : '';
  const [major, minor] = version.split('.').map(Number);
  if (!(major > 4 || (major === 4 && minor >= 4))) return t.skip(`bash ${version || 'is missing'}: no way to wait for the reader to be gone`);
  const nowhere = join(scratch(), 'gone');
  for (const shell of SHELLS) {
    // Not `-u` here: with it bash complains about its own startup file on this
    // same stderr, and dies of that before the hook has run a single word.
    for (const flags of [[], ['-e']]) {
      assert.equal(run(shell, moved(nowhere), { project: checkout(), flags, deadStderr: true }).status, 2, `${shell} ${flags}: no script`);
      assert.equal(run(shell, moved(nowhere), { project: checkout(''), flags, deadStderr: true }).status, 2, `${shell} ${flags}: an empty script`);
      assert.equal(run(shell, moved(nowhere), { project: checkout('exit 7\n'), flags, deadStderr: true }).status, 2, `${shell} ${flags}: a guard that ends in 7`);
      assert.equal(run(shell, moved(nowhere), { project: checkout(ALLOWS), flags, deadStderr: true }).status, 0, `${shell} ${flags}: a guard that allows`);
    }
  }
});

// ─── 5. The string in the settings, with nothing replaced ───────────────────

test('as committed: on this machine the hook passes and blocks, and without a guard it blocks', (t) => {
  const onHost = existsSync(join(HOST, SCRIPT));
  if (onHost) t.diagnostic('this machine is the host: its main checkout answers, so only a command that passes is tried');
  const project = checkout(REAL);
  for (const shell of SHELLS) {
    // Whichever guard answers, the host's or the copy, `ls` passes.
    assert.equal(run(shell, COMMAND, { project }).status, 0, `${shell}: ls`);
    // On the host a blocked command would be recorded by the real guard, as a real block.
    if (onHost) continue;
    const pushed = run(shell, COMMAND, { project, payload: PUSH });
    assert.equal(pushed.status, 2, `${shell}: a push to main`);
    assert.match(pushed.stderr, /^guard BLOCKED \(push_main\)/m, shell);
    const lost = run(shell, COMMAND, { project: checkout() });
    assert.equal(lost.status, 2, `${shell}: no guard script`);
    assert.match(lost.stderr, /^guard BLOCKED \(guard\.unavailable\): no guard script at /m, shell);
  }
});

// ─── 6. The permissions written for the host ────────────────────────────────

test('whatever is allowed by the host\'s absolute path is allowed by its relative one too', () => {
  // `Bash(/home/ubuntu/brotea/scripts/db.sh:*)` names a file only the host has.
  // The entry beside it, `Bash(scripts/db.sh:*)`, is the one every other
  // checkout matches, so an absolute entry never stands alone.
  const allow = settings.permissions?.allow ?? [];
  for (const rule of allow.filter((r) => r.includes(`${HOST}/`))) {
    const twin = rule.replace(`${HOST}/`, '');
    assert.ok(allow.includes(twin), `${rule} matches nothing outside the host: add ${twin} beside it`);
  }
});
