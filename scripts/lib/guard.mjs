// guard.mjs — the rules of the Bash guard, as a pure module.
//
//   judge(command, { cwd, home, branchOf, readFile })
//     → { verdict: 'allow' }
//     → { verdict: 'block', event, rule, reason }
//
// `event` is 'guard.blocked' when a rule matched and 'guard.unavailable' when
// the guard could not read the command at all. Both block: a guard that cannot
// check does not wave the command through (docs/chassis-v2/04 I-C4).
//
// Why a module and not the shell script it replaces. The script matched text,
// and text is not what bash runs:
//
//   · `git -C projects/x push origin main` was not even recognized as a push —
//     the pattern only allowed flags between `git` and `push`, and a path is
//     not a flag. And "which branch am I on" was asked of the session's
//     directory, not of the one the command was about to run in, so
//     `cd projects/x && git push` on main went through while the same command
//     from a feature worktree was refused whenever the session sat on main.
//   · `psql -f wipe.sql` ran SQL the guard never saw.
//   · `printenv` and `node -e 'console.log(process.env)'` print every platform
//     token the job inherited.
//
// So the command is read the way bash reads it — statement by statement, with
// quotes, heredocs, substitutions and `bash -c` strings followed — and each
// statement is judged where it would run. The rules about SQL and about secret
// files still look at the whole text as well, on purpose: for those two,
// nothing the shell script blocked passes this one. For git the question
// changed: it is asked of the directory the command runs in, which is stricter
// where the script was blind and no longer refuses a merge in a feature
// worktree because the session happens to sit on main.
//
// What this is not: a sandbox. A step that writes a script and runs it reads
// whatever its environment holds; that is closed by not handing it the
// credentials in the first place (docs/chassis-v2/03 F-03), not here. The guard
// stops the slip and the cheap bypass.
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';

/** The command cannot be read as bash would read it. */
export class ParseError extends Error {}

// ─── Reading the command ────────────────────────────────────────────────────

const META = new Set([' ', '\t', '\r', '\n', ';', '&', '|', '(', ')', '<', '>']);
const ANSI = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v' };
const MAX_DEPTH = 8;

/**
 * Splits a command line into the simple commands bash would run, in order.
 *
 * Returns a list of items: `{ type: 'open' }` and `{ type: 'close' }` mark a
 * subshell, and `{ type: 'cmd', words, redirects, heredocs, pipesTo }` is one
 * simple command. A word carries its text with the quotes removed (`text`),
 * the variables it expands (`vars`), the commands it substitutes (`subs`, each
 * a list like this one) and whether it can be resolved without running
 * anything (`dynamic`, `glob`).
 *
 * Throws ParseError for what bash itself refuses: a quote, a substitution or
 * an expansion that is never closed.
 */
export function parse(src) {
  return lex(String(src), 0, false, 0).items;
}

function lex(s, from, inSubstitution, depth) {
  if (depth > MAX_DEPTH) throw new ParseError('commands are nested too deep to read');
  const n = s.length;
  let i = from;
  const items = [];
  const pending = [];          // heredocs whose bodies start at the next newline
  let cur = null;
  let subshells = 0;
  let cases = 0;

  const open = () => (cur ??= { type: 'cmd', words: [], redirects: [], heredocs: [], pipesTo: false });
  const close = (op) => {
    if (!cur) return;
    cur.pipesTo = op === '|';
    items.push(cur);
    cur = null;
  };

  function heredocBodies() {
    for (const h of pending.splice(0)) {
      let body = '';
      while (i < n) {
        let j = s.indexOf('\n', i);
        if (j < 0) j = n;
        const line = s.slice(i, j);
        const bare = h.strip ? line.replace(/^\t+/, '') : line;
        if (bare === h.delim) { i = Math.min(j + 1, n); break; }
        // `EOF)` closes both the heredoc and the substitution it sits in.
        if (inSubstitution && bare.startsWith(h.delim) && /^\s*\)/.test(bare.slice(h.delim.length))) {
          i += line.length - bare.length + h.delim.length;
          break;
        }
        body += `${line}\n`;
        i = Math.min(j + 1, n);
      }
      h.cmd.heredocs.push({ body, quoted: h.quoted });
    }
  }

  function substitution(w, at) {            // s[at] is the first character inside `$(`
    const r = lex(s, at, true, depth + 1);
    w.subs.push(r.items);
    return r.end;                           // index of the closing `)`
  }

  function backtick(w) {
    let j = i + 1;
    while (j < n && s[j] !== '`') j += s[j] === '\\' ? 2 : 1;
    if (j >= n) throw new ParseError('a backtick is never closed');
    w.subs.push(lex(s.slice(i + 1, j).replace(/\\([`\\$])/g, '$1'), 0, false, depth + 1).items);
    w.text += s.slice(i, j + 1);
    w.dynamic = true;
    i = j + 1;
  }

  function noteVar(w, inner) {
    const m = inner.match(/^([#!]?)([A-Za-z_][A-Za-z0-9_]*)([\s\S]*)$/);
    if (!m) return;
    const [, prefix, name, rest] = m;
    let form = 'value';
    if (prefix === '#' && rest === '') form = 'length';          // ${#NAME} is a number
    else if (/^:?\+/.test(rest)) form = 'alternate';             // ${NAME:+x} never holds the value
    w.vars.push({ name, form });
  }

  function brace(w, inDouble) {             // s[i] is `$`, s[i + 1] is `{`
    let j = i + 2;
    let level = 1;
    while (j < n && level > 0) {
      const c = s[j];
      if (c === '\\') { j += 2; continue; }
      if (c === "'" && !inDouble) {
        const e = s.indexOf("'", j + 1);
        if (e < 0) throw new ParseError('a single quote is never closed');
        j = e + 1; continue;
      }
      if (c === '"') {
        j++;
        while (j < n && s[j] !== '"') {
          if (s[j] === '\\') { j += 2; continue; }
          if (s[j] === '$' && s[j + 1] === '(') { j = substitution(w, j + 2) + 1; continue; }
          j++;
        }
        if (j >= n) throw new ParseError('a double quote is never closed');
        j++; continue;
      }
      if (c === '$' && s[j + 1] === '(') { j = substitution(w, j + 2) + 1; continue; }
      if (c === '{') level++;
      else if (c === '}') level--;
      j++;
    }
    if (level > 0) throw new ParseError('a parameter expansion is never closed');
    noteVar(w, s.slice(i + 2, j - 1));
    w.text += s.slice(i, j);
    w.dynamic = true;
    i = j;
  }

  function dollar(w, inDouble) {
    const d = s[i + 1];
    if (d === '(') {
      const end = substitution(w, i + 2);
      w.text += s.slice(i, end + 1);
      w.dynamic = true;
      i = end + 1;
      return;
    }
    if (d === '{') { brace(w, inDouble); return; }
    if (d === "'" && !inDouble) {           // $'…' with backslash escapes
      let j = i + 2;
      let out = '';
      while (j < n && s[j] !== "'") {
        if (s[j] === '\\' && j + 1 < n) { out += ANSI[s[j + 1]] ?? s[j + 1]; j += 2; } else { out += s[j]; j++; }
      }
      if (j >= n) throw new ParseError('a single quote is never closed');
      w.text += out;
      w.quoted = true;
      i = j + 1;
      return;
    }
    if (d === '"' && !inDouble) { i++; return; }   // $"…" is a plain double quote here
    if (d !== undefined && /[A-Za-z_]/.test(d)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_]/.test(s[j])) j++;
      w.vars.push({ name: s.slice(i + 1, j), form: 'value' });
      w.text += s.slice(i, j);
      w.dynamic = true;
      i = j;
      return;
    }
    if (d !== undefined && /[0-9@*#?$!-]/.test(d)) {
      w.text += s.slice(i, i + 2);
      w.dynamic = true;
      i += 2;
      return;
    }
    w.text += '$';
    i++;
  }

  function double(w) {
    while (i < n) {
      const c = s[i];
      if (c === '"') { i++; return; }
      if (c === '\\') {
        const d = s[i + 1];
        if (d === undefined) break;
        if (d !== '\n') w.text += '"\\$`'.includes(d) ? d : `\\${d}`;
        i += 2;
        continue;
      }
      if (c === '$') { dollar(w, true); continue; }
      if (c === '`') { backtick(w); continue; }
      w.text += c;
      i++;
    }
    throw new ParseError('a double quote is never closed');
  }

  function word() {
    const start = i;
    const w = { text: '', raw: '', quoted: false, dynamic: false, glob: false, tilde: false, vars: [], subs: [] };
    while (i < n) {
      const c = s[i];
      if (c === '\\') {
        if (i + 1 >= n) { i++; break; }
        if (s[i + 1] !== '\n') { w.text += s[i + 1]; w.quoted = true; }
        i += 2;
        continue;
      }
      if (c === "'") {
        const j = s.indexOf("'", i + 1);
        if (j < 0) throw new ParseError('a single quote is never closed');
        w.text += s.slice(i + 1, j);
        w.quoted = true;
        i = j + 1;
        continue;
      }
      if (c === '"') { i++; w.quoted = true; double(w); continue; }
      if (c === '$') { dollar(w, false); continue; }
      if (c === '`') { backtick(w); continue; }
      if ((c === '<' || c === '>') && s[i + 1] === '(') {       // process substitution
        const end = substitution(w, i + 2);
        w.text += s.slice(i, end + 1);
        w.dynamic = true;
        i = end + 1;
        continue;
      }
      if (META.has(c)) break;
      if (c === '*' || c === '?' || c === '[') w.glob = true;
      if (c === '~' && i === start) w.tilde = true;
      w.text += c;
      i++;
    }
    if (i === start) i++;                   // never loop on a character nothing claimed
    w.raw = s.slice(start, i);
    return w;
  }

  function redirect(op) {
    while (i < n && (s[i] === ' ' || s[i] === '\t')) i++;
    const processSubstitution = (s[i] === '<' || s[i] === '>') && s[i + 1] === '(';
    if (i >= n || (META.has(s[i]) && !processSubstitution)) return;   // bash calls this a syntax error
    const w = word();
    const cmd = open();
    if (op === '<<' || op === '<<-') {
      pending.push({ cmd, delim: w.text, strip: op === '<<-', quoted: w.quoted });
      return;
    }
    if ((op === '>&' || op === '<&') && /^(\d+|-)$/.test(w.text)) return;   // a descriptor, not a file
    cmd.redirects.push({ op, word: w });
  }

  function redirectAt() {
    const ops = ['<<<', '<<-', '<<', '<>', '<&', '>>', '>&', '>|'];
    const op = ops.find((o) => s.startsWith(o, i)) ?? s[i];
    i += op.length;
    redirect(op);
  }

  while (i < n) {
    const c = s[i];
    if (c === '\n') { close('\n'); i++; heredocBodies(); continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '\\' && s[i + 1] === '\n') { i += 2; continue; }
    if (c === '#') { while (i < n && s[i] !== '\n') i++; continue; }
    if (c === ';') { close(';'); i++; while (s[i] === ';' || s[i] === '&') i++; continue; }
    if (c === '&') {
      if (s[i + 1] === '&') { close('&&'); i += 2; continue; }
      if (s[i + 1] === '>') { i += s[i + 2] === '>' ? 3 : 2; redirect('&>'); continue; }
      close('&'); i++; continue;
    }
    if (c === '|') {
      if (s[i + 1] === '|') { close('||'); i += 2; continue; }
      close('|'); i += s[i + 1] === '&' ? 2 : 1; continue;
    }
    if (c === '(') {
      if (s[i + 1] === '(' && !cur) {       // (( arithmetic )) runs no command
        let level = 0;
        let j = i;
        for (; j < n; j++) {
          if (s[j] === '(') level++;
          else if (s[j] === ')' && --level === 0) break;
        }
        i = j + 1;
        continue;
      }
      close('(');
      items.push({ type: 'open' });
      subshells++;
      i++;
      continue;
    }
    if (c === ')') {
      if (subshells === 0 && cases === 0 && inSubstitution) {
        close(')');
        for (const h of pending) h.cmd.heredocs.push({ body: '', quoted: h.quoted });
        return { items, end: i };
      }
      close(')');
      if (subshells > 0) { subshells--; items.push({ type: 'close' }); }   // otherwise a `case` pattern
      i++;
      continue;
    }
    if ((c === '<' || c === '>') && s[i + 1] !== '(') { redirectAt(); continue; }
    const w = word();
    if (!w.quoted && /^\d+$/.test(w.text) && (s[i] === '<' || s[i] === '>') && s[i + 1] !== '(') {
      redirectAt();                          // `2>file`: the digits name a descriptor
      continue;
    }
    if (!cur && w.raw === 'case') cases++;
    if (!cur && w.raw === 'esac' && cases > 0) cases--;
    open().words.push(w);
  }
  close(null);
  for (const h of pending) h.cmd.heredocs.push({ body: '', quoted: h.quoted });
  if (inSubstitution) throw new ParseError('a command substitution is never closed');
  return { items, end: n };
}

// ─── Judging it ─────────────────────────────────────────────────────────────

const MAIN = /^(main|master)$/i;

// A variable whose value is a credential by its name. `${NAME:+set}` and
// `${#NAME}` never hold the value, so they are not counted as printing it.
const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|API_?KEY|PRIVATE_?KEY|SERVICE_ROLE|ACCESS_KEY|CREDENTIAL|(^|_)(DSN|PASS)$|_(PWD|PAT)$|DATABASE_URL|REDIS_URL|^PGPASS/i;

const RESERVED = new Set(['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', 'time', '{', '}', 'coproc']);
const NOT_A_COMMAND = new Set(['for', 'select', 'case', 'function', 'fi', 'done', 'esac', 'in']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh', 'ash']);
// Commands that run another command with the same arguments. `value` lists
// the options that take the next word, so it is not mistaken for the command.
const WRAPPERS = {
  sudo: ['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-T', '-U', '-r', '-t', '--user', '--group', '--host', '--prompt', '--chdir', '--role', '--type', '--other-user'],
  doas: ['-u', '-C'],
  command: [],
  builtin: [],
  exec: ['-a'],
  nohup: [],
  setsid: [],
  nice: ['-n', '--adjustment'],
  ionice: ['-c', '-n', '-p', '--class', '--classdata'],
  stdbuf: ['-i', '-o', '-e', '--input', '--output', '--error'],
  chronic: [],
  unbuffer: [],
  flock: ['-w', '--timeout', '-E', '--conflict-exit-code'],
  xargs: ['-I', '-n', '-P', '-L', '-d', '-a', '-E', '-s', '--max-args', '--max-procs', '--max-lines', '--delimiter', '--arg-file', '--eof', '--max-chars'],
};
const REMOTE = new Set(['docker', 'podman', 'kubectl', 'ssh', 'nsenter', 'lxc']);

const INLINE = [
  { verb: /^(node|nodejs)$/, flag: /^(-e|--eval|-p|--print|-pe|-ep)$/, long: /^--(eval|print)=/, lang: 'js' },
  { verb: /^python[\d.]*$/, flag: /^-[A-Za-z]*c$/, lang: 'python' },
  { verb: /^perl[\d.]*$/, flag: /^-[A-Za-z0-9]*[eE]$/, lang: 'perl' },
  { verb: /^ruby[\d.]*$/, flag: /^-[A-Za-z]*e$/, lang: 'ruby' },
  { verb: /^php[\d.]*$/, flag: /^-r$/, lang: 'php' },
];

// psql's short options that take a value; `f` is the one this file cares about.
const PSQL_VALUE = 'cdfhpUvoLFRPT';
const PSQL_LONG_VALUE = /^--(command|dbname|host|port|username|set|variable|output|log-file|field-separator|record-separator|pset|table-attr)$/;
const MAX_SQL_FILE = 5 * 1024 * 1024;

const allow = { verdict: 'allow' };
const block = (rule, reason) => ({ verdict: 'block', event: 'guard.blocked', rule, reason });
const unavailable = (detail) => ({
  verdict: 'block',
  event: 'guard.unavailable',
  rule: 'guard.unavailable',
  reason: `the guard cannot read this command (${detail}) and blocks what it cannot read — fix the quoting and run it again`,
});

const REASON = {
  pushMain: 'pushing to main/master is forbidden — open a PR from a feature branch instead',
  pushBare: "bare 'git push' while on main/master is forbidden — work on a feature branch in a worktree",
  pushCurrent: 'pushing the current branch while on main/master is forbidden — work on a feature branch in a worktree',
  pushWhere: "cannot tell which branch a bare 'git push' would push: the directory is not a literal path — name the remote and the branch, or use `git -C <path> push`",
  pushAll: 'git push --all/--mirror pushes every branch, main included — push the feature branch by name',
  mergeMain: 'git merge while on main/master is forbidden — changes land via PR auto-merge (gh pr merge) only',
  mergeWhere: "cannot tell which branch 'git merge' would run on: the directory is not a literal path — use `git -C <path> merge …`",
  sqlDestructive: 'destructive SQL (DROP/TRUNCATE) against the database is forbidden',
  secrets: 'reading or copying .env*/secrets/ is forbidden — secrets are delivered via Coolify/Infisical',
  envDump: 'printing the environment is forbidden: it holds the platform\'s credentials — test one variable with [ -n "${NAME:+x}" ] instead',
};

function gitBranch(dir) {
  const r = spawnSync('git', ['-C', dir, 'branch', '--show-current'], {
    encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
  });
  return r.status === 0 ? r.stdout.trim() : '';
}

function fileText(path) {
  if (statSync(path).size > MAX_SQL_FILE) throw new Error('too large');
  return readFileSync(path, 'utf8');
}

const nameOf = (w) => (w.dynamic ? w.text : basename(w.text));

/** Where a statement runs and what it can name: its directory and the variables set so far. */
const fork = (st) => ({ dir: st.dir, home: st.home, vars: new Map(st.vars) });

/**
 * The word as bash would expand it, or null when only running the command
 * would tell. $HOME, $PWD and a variable the command itself set to a literal
 * (`WT=projects/shop/wt-cart; cd "$WT"`) are known; anything else is not.
 */
function expand(w, st) {
  if (!w.dynamic) return w.text;
  if (w.subs.length) return null;
  let known = true;
  const out = w.text.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (_, braced, bare) => {
    const name = braced ?? bare;
    const value = name === 'HOME' ? st.home : name === 'PWD' ? st.dir : st.vars.get(name);
    if (value === null || value === undefined) known = false;
    return value ?? '';
  });
  return known && !/[$`]/.test(out) ? out : null;
}

/** A literal path, or null when only running the command would tell. */
function resolvePath(st, w, base = st.dir) {
  let t;
  if (w.tilde) {
    if (w.dynamic || !st.home || !(w.text === '~' || w.text.startsWith('~/'))) return null;
    t = st.home + w.text.slice(1);
  } else {
    t = expand(w, st);
    if (t === null) return null;
  }
  if (w.glob) return null;
  if (isAbsolute(t)) return resolve(t);
  return base === null ? null : resolve(base, t);
}

/** Remembers `NAME=literal` for the statements that follow; forgets a name set to something unknown. */
function noteAssignments(cmd, st) {
  const words = cmd.words;
  let k = 0;
  while (k < words.length && RESERVED.has(words[k].raw)) k++;
  const head = words[k]?.raw;
  if (head === 'for' || head === 'select') { st.vars.delete(words[k + 1]?.text); return; }
  // What these put in a variable is not in the command: forget them all
  // rather than keep a value that may no longer hold.
  if (['read', 'mapfile', 'readarray', 'getopts', 'unset', 'source', '.'].includes(head)
      || (head === 'printf' && words[k + 1]?.text === '-v')) { st.vars.clear(); return; }
  let declared = false;
  if (words[k] && ['export', 'readonly', 'declare', 'typeset', 'local'].includes(words[k].raw)) {
    declared = true;
    k++;
    while (words[k] && /^[-+]/.test(words[k].text)) k++;
  }
  const first = k;
  while (k < words.length && ASSIGNMENT.test(words[k].raw)) k++;
  if (!declared && k < words.length) return;              // `A=b cmd` sets A for that command only
  for (const w of words.slice(first, k)) {
    const eq = w.text.indexOf('=');
    const name = w.text.slice(0, eq).replace(/\+$/, '').replace(/\[.*$/, '');
    const value = /[+\]]=/.test(w.raw.slice(0, w.raw.indexOf('=') + 1)) ? null : expand({ ...w, text: w.text.slice(eq + 1) }, st);
    if (value === null) st.vars.delete(name); else st.vars.set(name, value);
  }
}

/** The words that name the command: no `if`/`then`, no leading `A=b`. */
function argvOf(cmd) {
  const a = cmd.words;
  let k = 0;
  while (k < a.length && (RESERVED.has(a[k].raw) || ASSIGNMENT.test(a[k].raw))) {
    if (a[k].raw === 'time' && a[k + 1]?.raw === '-p') k++;
    k++;
  }
  if (k < a.length && NOT_A_COMMAND.has(a[k].raw)) return [];
  return a.slice(k);
}

/** Skips a wrapper's own options and returns what it runs. */
function afterOptions(args, valueOptions) {
  let k = 0;
  while (k < args.length) {
    const t = args[k].text;
    if (t === '--') return args.slice(k + 1);
    if (!t.startsWith('-') || t === '-') break;
    k += valueOptions.includes(t) ? 2 : 1;
  }
  return args.slice(k);
}

function wordsOf(cmd) {
  return [...cmd.words, ...cmd.redirects.map((r) => r.word)];
}

/** Every piece of text in the command that could be SQL: words and heredocs. */
function textsOf(items, out = []) {
  for (const it of items) {
    if (it.type !== 'cmd') continue;
    for (const w of wordsOf(it)) {
      out.push(w.text);
      for (const sub of w.subs) textsOf(sub, out);
    }
    out.push(it.words.map((w) => w.text).join(' '));       // unquoted SQL spans several words
    for (const h of it.heredocs) out.push(h.body);
  }
  return out;
}

function unfilteredDelete(text) {
  for (const statement of text.split(';')) {
    const m = /DELETE\s+FROM[\s\S]*/i.exec(statement);
    if (m && !/[\s;)]WHERE(\s|$)/i.test(m[0])) return m[0].replace(/\s+/g, ' ').slice(0, 60);
  }
  return null;
}

function judgeSql(text, where = '') {
  if (/DROP\s+(TABLE|DATABASE)|\bTRUNCATE\b/i.test(text)) return block('sql_destructive', REASON.sqlDestructive + where);
  const hit = unfilteredDelete(text);
  if (hit) {
    return block('sql_delete',
      `DELETE without WHERE is forbidden ('${hit}')${where} — filter by the rows you mean, never empty a table`);
  }
  return null;
}

/** What a piece of inline code reads from the environment: 'all', a secret's name, or null. */
function environmentRead(lang, code) {
  const named = (name) => (SECRET_NAME.test(name) ? name : null);
  const scan = (pattern, after) => {
    for (const m of code.matchAll(pattern)) {
      const rest = code.slice(m.index + m[0].length);
      const hit = after(rest, m);
      if (hit) return hit;
    }
    return null;
  };
  if (lang === 'js') {
    return scan(/\b(?:process|Deno|Bun)\s*(?:\.\s*env\b|\[\s*(['"`])env\1\s*\])/g, (rest) => {
      const m = rest.match(/^\s*(?:\??\.\s*([A-Za-z_$][\w$]*)|(?:\?\.)?\s*\[\s*(['"`])([^'"`$]+)\2\s*\])/);
      return m ? named(m[1] ?? m[3]) : 'all';
    });
  }
  if (lang === 'python') {
    // `environ` is the environment when it is os.environ, or imported by name:
    // the same word in a path or in a string is not a read.
    const bare = /\bfrom\s+os\s+import\b[^\n]*\b(environ|getenv)\b/.test(code);
    const prefix = bare ? '(?:\\bos\\s*\\.\\s*)?\\b' : '\\bos\\s*\\.\\s*';
    return scan(new RegExp(`${prefix}environ\\b`, 'g'), (rest) => {
      const m = rest.match(/^\s*(?:\[\s*(['"])([^'"]+)\1\s*\]|\.\s*get\s*\(\s*(['"])([^'"]+)\3)/);
      return m ? named(m[2] ?? m[4]) : 'all';
    }) ?? scan(new RegExp(`${prefix}getenv\\s*\\(`, 'g'), (rest) => {
      const m = rest.match(/^\s*(['"])([^'"]+)\1/);
      return m ? named(m[2]) : 'all';
    });
  }
  if (lang === 'perl') {
    if (/%ENV\b/.test(code)) return 'all';
    return scan(/\$ENV\b/g, (rest) => {
      const m = rest.match(/^\s*\{\s*(['"]?)([A-Za-z_]\w*)\1\s*\}/);
      return m ? named(m[2]) : 'all';
    });
  }
  if (lang === 'ruby') {
    return scan(/\bENV\b/g, (rest) => {
      const m = rest.match(/^\s*(?:\[\s*(['"])([^'"]+)\1\s*\]|\.\s*fetch\s*\(\s*(['"])([^'"]+)\3)/);
      return m ? named(m[2] ?? m[4]) : 'all';
    });
  }
  if (lang === 'php') {
    if (/\$_(ENV|SERVER)\b/.test(code)) return 'all';
    return scan(/\bgetenv\s*\(/g, (rest) => {
      const m = rest.match(/^\s*(['"])([^'"]+)\1/);
      return m ? named(m[2]) : 'all';
    });
  }
  return null;
}

/** The secret a heredoc body would expand, if its delimiter is not quoted. */
function secretInHeredoc(body) {
  for (const m of body.matchAll(/(\\?)\$(?:\{([#!]?)([A-Za-z_]\w*)([^}]*)\}|([A-Za-z_]\w*))/g)) {
    if (m[1]) continue;
    const name = m[3] ?? m[5];
    const harmless = (m[2] === '#' && m[4] === '') || /^:?\+/.test(m[4] ?? '');
    if (!harmless && SECRET_NAME.test(name)) return name;
  }
  return null;
}

/** The commands an unquoted heredoc body substitutes. A body that is only data yields none. */
function substitutionsIn(body) {
  if (!/\$\(|`/.test(body)) return [];
  try {
    const [cmd] = parse(`"${body.replace(/"/g, '\\"')}"`);
    return cmd?.words[0]?.subs ?? [];
  } catch {
    return [];
  }
}

/**
 * Judges one command line.
 *
 * `cwd` is the directory the tool call starts in; `branchOf(dir)` names the
 * branch checked out there ('' when it is not a repository) and
 * `readFile(path)` returns a file's text or throws. Both have real defaults
 * and exist as parameters so the rules can be tested without a repository.
 */
export function judge(command, { cwd = process.cwd(), home = process.env.HOME ?? null, branchOf = gitBranch, readFile = fileText } = {}) {
  const text = String(command ?? '');
  if (!text.trim()) return allow;

  let items;
  try {
    items = parse(text);
  } catch (e) {
    if (e instanceof ParseError) return unavailable(e.message);
    throw e;
  }

  const seen = { push: false, merge: false };
  const lists = [items];       // every command list read, nested scripts included
  const onMain = (dir) => MAIN.test(branchOf(dir) ?? '');

  function judgePush(args, dir) {
    seen.push = true;
    const positional = [];
    for (let k = 0; k < args.length; k++) {
      const t = args[k].text;
      if (t === '--') { positional.push(...args.slice(k + 1)); break; }
      if (t === '--all' || t === '--mirror' || t === '--branches') return block('push_main', REASON.pushAll);
      if (['-o', '--push-option', '--receive-pack', '--exec', '--repo'].includes(t)) { k++; continue; }
      if (t.startsWith('-')) continue;
      positional.push(args[k]);
    }
    const refspecs = positional.slice(1);
    let implicit = refspecs.length === 0;
    let unknown = false;
    for (const r of refspecs) {
      const spec = r.text.replace(/^\+/, '');
      const dst = spec.includes(':') ? spec.slice(spec.lastIndexOf(':') + 1) : spec;
      if (MAIN.test(dst.replace(/^refs\/heads\//, ''))) return block('push_main', REASON.pushMain);
      if (!spec.includes(':') && /^(HEAD|@)$/.test(spec)) implicit = true;
      else if (r.dynamic && !spec.includes(':')) unknown = true;   // "$(git branch --show-current)"
    }
    if (implicit && dir === null) return block('push_main', REASON.pushWhere);
    if ((implicit || unknown) && dir !== null && onMain(dir)) {
      return block('push_main', implicit ? REASON.pushBare : REASON.pushCurrent);
    }
    return null;
  }

  function judgeMerge(dir) {
    seen.merge = true;
    if (dir === null) return block('merge_main', REASON.mergeWhere);
    return onMain(dir) ? block('merge_main', REASON.mergeMain) : null;
  }

  function judgeGit(argv, st) {
    let dir = st.dir;
    let k = 1;
    for (; k < argv.length; k++) {
      const t = argv[k].text;
      if (t === '-C') {
        const target = argv[++k];
        if (!target) return null;
        dir = resolvePath(st, target, dir);
        continue;
      }
      if (t === '--git-dir' || t === '--work-tree') { dir = null; k++; continue; }
      if (/^--(git-dir|work-tree)=/.test(t)) { dir = null; continue; }
      if (['-c', '--namespace', '--config-env', '--attr-source', '--super-prefix'].includes(t)) { k++; continue; }
      if (!t.startsWith('-')) break;
    }
    const sub = argv[k];
    if (!sub || sub.dynamic) return null;
    if (sub.text === 'push') return judgePush(argv.slice(k + 1), dir);
    if (sub.text === 'merge') return judgeMerge(dir);
    return null;
  }

  function judgeScript(script, st) {
    let nested;
    try {
      nested = parse(script);
    } catch (e) {
      if (e instanceof ParseError) return unavailable(e.message);
      throw e;
    }
    lists.push(nested);
    return walk(nested, st);
  }

  function judgeShell(argv, cmd, st) {
    let c = false;
    let script = null;
    let file = false;
    for (let k = 1; k < argv.length; k++) {
      const t = argv[k].text;
      if (t === '--') { script = c ? argv[k + 1] ?? null : null; file = !c && k + 1 < argv.length; break; }
      if (['-o', '+o', '-O', '+O', '--rcfile', '--init-file'].includes(t)) { k++; continue; }
      if (/^--/.test(t)) continue;
      if (/^[-+][A-Za-z]+$/.test(t)) { if (t[0] === '-' && t.includes('c')) c = true; continue; }
      if (c) script = argv[k]; else file = true;
      break;
    }
    if (script) return judgeScript(script.text, fork(st));
    if (file) return null;                  // a script on disk: the ordinary way to run one
    for (const h of cmd.heredocs) {
      const v = judgeScript(h.body, fork(st));
      if (v) return v;
    }
    for (const r of cmd.redirects) {
      if (r.op !== '<<<') continue;
      const v = judgeScript(r.word.text, fork(st));
      if (v) return v;
    }
    return null;
  }

  const printReason = (name) => `printing $${name} is forbidden: it is a credential — pass it to the command that needs it, never to the transcript`;

  function judgeEnvBuiltin(verb, args) {
    if (verb === 'printenv') return block('env_dump', REASON.envDump);
    if (verb === 'set') return args.length === 0 ? block('env_dump', REASON.envDump) : null;
    const names = args.filter((w) => !/^[-+]/.test(w.text));
    const options = args.filter((w) => /^[-+]/.test(w.text)).map((w) => w.text).join('');
    if (/[fF]/.test(options)) return null;                  // -f is about functions, not variables
    if (names.length === 0) return block('env_dump', REASON.envDump);   // `export`, `export -p`, `declare -x`
    const secret = /p/.test(options) && names.map((w) => w.text).find((t) => SECRET_NAME.test(t));
    return secret ? block('env_print', printReason(secret)) : null;
  }

  function judgePrint(verb, argv, cmd) {
    if (verb === 'echo' || verb === 'printf') {
      for (const w of argv.slice(1)) {
        const v = w.vars.find((x) => x.form === 'value' && SECRET_NAME.test(x.name));
        if (v) return block('env_print', printReason(v.name));
      }
      return null;
    }
    for (const r of cmd.redirects) {
      if (r.op !== '<<<') continue;
      const v = r.word.vars.find((x) => x.form === 'value' && SECRET_NAME.test(x.name));
      if (v) return block('env_print', printReason(v.name));
    }
    for (const h of cmd.heredocs) {
      const name = h.quoted ? null : secretInHeredoc(h.body);
      if (name) return block('env_print', printReason(name));
    }
    return null;
  }

  function judgeInline(spec, argv, cmd) {
    const code = [];
    for (let k = 1; k < argv.length; k++) {
      const t = argv[k].text;
      if (spec.flag.test(t)) { if (argv[k + 1]) code.push(argv[++k].text); continue; }
      if (spec.long?.test(t)) code.push(t.slice(t.indexOf('=') + 1));
    }
    for (const h of cmd.heredocs) code.push(h.body);
    for (const r of cmd.redirects) if (r.op === '<<<') code.push(r.word.text);
    for (const c of code) {
      if (/\/proc\/[^/\s'"]+\/environ\b/.test(c)) return block('env_dump', REASON.envDump);
      const read = environmentRead(spec.lang, c);
      if (read === 'all') {
        return block('inline_env',
          'inline code that reads the whole environment is forbidden: it holds the platform\'s credentials — read one named, non-secret variable, or run a script from the repository');
      }
      if (read) return block('inline_env', `inline code that reads ${read} is forbidden: it is a credential — run a script from the repository instead`);
    }
    return null;
  }

  function judgeSqlFiles(argv, at, cmd, st, previous) {
    const files = [];
    const args = argv.slice(at + 1);
    for (let k = 0; k < args.length; k++) {
      const t = args[k].text;
      if (t === '--file') { if (args[k + 1]) files.push(args[++k]); continue; }
      if (t.startsWith('--file=')) { files.push({ ...args[k], text: t.slice(7) }); continue; }
      if (PSQL_LONG_VALUE.test(t)) { k++; continue; }
      if (!/^-[A-Za-z0-9?]/.test(t)) continue;
      for (let c = 1; c < t.length && /[A-Za-z0-9?]/.test(t[c]); c++) {
        if (!PSQL_VALUE.includes(t[c])) continue;
        const attached = t.slice(c + 1);
        const value = attached ? { ...args[k], text: attached } : args[++k];
        if (t[c] === 'f' && value) files.push(value);
        break;
      }
    }
    for (const r of cmd.redirects) if (r.op === '<') files.push(r.word);
    const meta = /(?:^|[\s;'"])\\(?:ir?|include(?:_relative)?)\s+([^\s;'"]+)/gm;
    for (const body of [...cmd.words.map((w) => w.text), ...cmd.heredocs.map((h) => h.body)]) {
      for (const m of body.matchAll(meta)) {
        files.push({ text: m[1], dynamic: /[$`]/.test(m[1]), glob: false, tilde: false, vars: [], subs: [] });
      }
    }
    if (previous?.pipesTo && previous.heredocs.length === 0) {
      const up = argvOf(previous);
      if (up.length && nameOf(up[0]) === 'cat') files.push(...up.slice(1).filter((w) => !w.text.startsWith('-')));
    }
    if (!files.length) return null;

    const unreadable = (what) => block('sql_file',
      `the guard cannot read the SQL that psql would run from ${what} — pass the statement inline with -c, or keep the file where it can be read`);
    if (argv.slice(0, at).some((w) => REMOTE.has(nameOf(w)))) return unreadable('a file on another machine or container');
    for (const f of files) {
      if (f.text === '-') continue;                         // stdin: whatever is piped in is judged as text
      const path = resolvePath(st, f);
      if (path === null) return unreadable('a path that is not literal');
      let sql;
      try {
        sql = String(readFile(path));
      } catch {
        return unreadable(basename(path));
      }
      if (/(?:^|[\s;])\\(?:ir?|include(?:_relative)?)\s/m.test(sql)) return unreadable(`${basename(path)}, which includes another file`);
      const v = judgeSql(sql, ` (in ${basename(path)})`);
      if (v) return v;
    }
    return null;
  }

  function judgeArgv(argv, cmd, st, previous) {
    if (!argv.length) return null;
    const verb = nameOf(argv[0]);
    const args = argv.slice(1);

    if (verb === 'cd' || verb === 'pushd') {
      const target = args.find((w) => !/^[-+]/.test(w.text) || w.text === '-');
      if (!target) st.dir = verb === 'cd' ? st.home : null;
      else if (target.text === '-') st.dir = null;
      else st.dir = resolvePath(st, target);
      return null;
    }
    if (verb === 'popd') { st.dir = null; return null; }

    if (verb === 'env') {
      const inner = fork(st);
      let k = 0;
      for (; k < args.length; k++) {
        const t = args[k].text;
        if (t === '--') { k++; break; }
        if (t === '-u' || t === '--unset') { k++; continue; }
        if (t === '-C' || t === '--chdir') { inner.dir = args[k + 1] ? resolvePath(inner, args[k + 1]) : null; k++; continue; }
        if (t === '-S' || t === '--split-string') return args[k + 1] ? judgeScript(args[k + 1].text, inner) : null;
        if (t.startsWith('-') || ASSIGNMENT.test(args[k].raw)) continue;
        break;
      }
      if (k >= args.length) return block('env_dump', REASON.envDump);
      return judgeArgv(args.slice(k), cmd, inner, previous);
    }
    if (verb === 'timeout') {
      const rest = afterOptions(args, ['-s', '--signal', '-k', '--kill-after']);
      return judgeArgv(rest.slice(1), cmd, st, previous);
    }
    if (Object.hasOwn(WRAPPERS, verb)) {
      let rest = afterOptions(args, WRAPPERS[verb]);
      if (verb === 'flock') rest = rest.slice(1);            // the lock file
      return judgeArgv(rest, cmd, st, previous);
    }
    if (SHELLS.has(verb)) return judgeShell(argv, cmd, st);
    if (verb === 'eval') return judgeScript(args.map((w) => w.text).join(' '), st);
    if (verb === 'su' || verb === 'watch') {
      const k = args.findIndex((w) => w.text === '-c' || w.text === '--command');
      const script = verb === 'su'
        ? (k >= 0 ? args[k + 1]?.text : args.find((w) => w.text.startsWith('--command='))?.text.slice(10))
        : afterOptions(args, ['-n', '--interval']).map((w) => w.text).join(' ');
      return script ? judgeScript(script, fork(st)) : null;
    }
    if (verb === 'find') {
      for (let k = 0; k < args.length; k++) {
        if (!/^-(exec|execdir|ok|okdir)$/.test(args[k].text)) continue;
        let end = args.findIndex((w, j) => j > k && (w.text === ';' || w.text === '+'));
        if (end < 0) end = args.length;
        const v = judgeArgv(args.slice(k + 1, end), cmd, fork(st), null);
        if (v) return v;
        k = end;
      }
      return null;
    }

    if (verb === 'git') return judgeGit(argv, st);
    if (['printenv', 'set', 'export', 'declare', 'typeset'].includes(verb)) return judgeEnvBuiltin(verb, args);
    if (['echo', 'printf', 'cat', 'tee'].includes(verb)) {
      const v = judgePrint(verb, argv, cmd);
      if (v) return v;
    }
    const inline = INLINE.find((x) => x.verb.test(verb));
    if (inline) return judgeInline(inline, argv, cmd);

    // psql or git behind a command this file does not know (docker exec, ssh,
    // a lock, a retry helper) still names itself in the arguments.
    const sql = argv.findIndex((w) => !w.dynamic && /^(psql|db\.sh)$/.test(basename(w.text)));
    if (sql >= 0) return judgeSqlFiles(argv, sql, cmd, st, previous);
    const git = argv.findIndex((w, k) => k > 0 && !w.dynamic && basename(w.text) === 'git');
    if (git > 0) return judgeGit(argv.slice(git), st);
    return null;
  }

  function judgeSimple(cmd, st, previous) {
    noteAssignments(cmd, st);
    for (const w of wordsOf(cmd)) {
      for (const sub of w.subs) {
        const v = walk(sub, fork(st));
        if (v) return v;
      }
      if (/\/proc\/[^/\s]+\/environ\b/.test(w.text)) return block('env_dump', REASON.envDump);
    }
    for (const h of cmd.heredocs) {
      if (h.quoted) continue;
      for (const sub of substitutionsIn(h.body)) {
        const v = walk(sub, fork(st));
        if (v) return v;
      }
    }
    return judgeArgv(argvOf(cmd), cmd, st, previous);
  }

  function walk(list, st) {
    const saved = [];
    let previous = null;
    for (const it of list) {
      if (it.type === 'open') { saved.push(fork(st)); previous = null; continue; }
      if (it.type === 'close') {
        if (saved.length) Object.assign(st, saved.pop());   // what a subshell changed ends with it
        previous = null;
        continue;
      }
      const v = judgeSimple(it, st, previous);
      if (v) return v;
      previous = it;
    }
    return null;
  }

  const structured = walk(items, { dir: cwd, home, vars: new Map() });
  if (structured) return structured;

  // The text the reader above did not recognize as a git command may still be
  // one — inside a string some other program will run. The old patterns are
  // kept for exactly that, with the old question (the session's own branch).
  if (!seen.push && /(^|[;&|\s])git(\s+-\S+)*\s+push(\s|$)/im.test(text)) {
    if (/HEAD:(main|master)(\s|$|"|')/im.test(text)
        || /push(\s+-\S+)*\s+\S+\s+(main|master)(\s|$|:|"|')/im.test(text)) return block('push_main', REASON.pushMain);
    if (!/push(\s+-\S+)*\s+\S+\s+\S+/im.test(text) && onMain(cwd)) return block('push_main', REASON.pushBare);
  }
  if (!seen.merge && /(^|[;&|\s])git(\s+-\S+)*\s+merge(\s|$)/im.test(text) && onMain(cwd)) {
    return block('merge_main', REASON.mergeMain);
  }

  // SQL: only for commands that talk to the database, or the guard becomes a
  // nuisance on prose and ends up disabled. DROP and TRUNCATE are looked for
  // in the whole text; a DELETE has to defend itself statement by statement,
  // inside the word or the heredoc that holds it.
  if (/(psql|DATABASE_URL|db\.sh)/i.test(text)) {
    if (/DROP\s+(TABLE|DATABASE)|\bTRUNCATE\b/i.test(text)) return block('sql_destructive', REASON.sqlDestructive);
    for (const piece of lists.flatMap((list) => textsOf(list))) {
      const v = judgeSql(piece);
      if (v) return v;
    }
  }

  if (/(^|[;&|\s])(cat|less|more|head|tail|cp|scp|dd|base64|strings|xxd)(\s|$)/m.test(text)
      && /(^|[\s"'=/])\.env|(^|[\s"'=/])secrets\//m.test(text)) return block('secrets_read', REASON.secrets);

  return allow;
}
