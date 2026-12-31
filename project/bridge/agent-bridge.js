// Runs on the user's machine, outside the container, because Claude Code and its sign-in live there.
// Standard library only, Node 20 or later.
//
// What it allows is fixed here and cannot be widened by a request:
// - it listens on a socket file that only this user can open, never on the network;
// - it runs one program, `claude -p`, and never a command line that was sent to it;
// - each call works in its own temporary folder, which holds only the files sent with the call and is removed after it;
// - the only tools are Read, Glob and Grep, inside that folder: no writing, no shell, no web, no MCP, no user settings.
import { spawn } from 'node:child_process';
import { chmod, mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODEL = /^claude-[a-z0-9.-]{1,60}$/;
/** Plain names only, so a file can never land outside the folder. */
const FILE = /^(steps|files)\/[a-z0-9][a-z0-9-]{0,40}\.[a-z0-9]{1,5}$/;
const MAX_BODY = 60 * 1024 * 1024;
const MAX_FILES = 400;
const MAX_TURNS = 40;
const MAX_CALLS = 2;
const TIME_LIMIT_MS = 30 * 60_000;
const READ_TOOLS = ['Read', 'Glob', 'Grep'];
/** API keys are left out on purpose: this way of working is the one that uses the sign-in. */
const KEEP_ENV = /^(HOME|PATH|USER|LOGNAME|SHELL|LANG|LC_\w+|TMPDIR|XDG_\w+|CLAUDE_CONFIG_DIR|CLAUDE_CODE_OAUTH_TOKEN|https?_proxy|no_proxy|NODE_EXTRA_CA_CERTS)$/i;
const env = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => KEEP_ENV.test(k)));

class Refused extends Error {}
const refuse = (message) => { throw new Refused(message); };
const isText = (v) => typeof v === 'string';

export function checkRequest(req) {
  if (!req || typeof req !== 'object') refuse('invalid request');
  const { model, effort, system, prompt, schema, tools = false, files = [] } = req;
  if (!isText(model) || !MODEL.test(model)) refuse('invalid model');
  if (!EFFORTS.includes(effort)) refuse('invalid effort');
  if (!isText(system) || !isText(prompt) || !prompt) refuse('invalid prompt');
  if (schema !== undefined && (typeof schema !== 'object' || schema === null)) refuse('invalid schema');
  if (typeof tools !== 'boolean') refuse('invalid tools');
  if (!Array.isArray(files) || files.length > MAX_FILES || !files.every((f) => isText(f?.path) && FILE.test(f.path) && isText(f.base64))) refuse('invalid files');
  return { model, effort, system, prompt, schema, tools, files };
}

export const argumentsFor = ({ model, effort, schema, tools }, systemFile) => [
  '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
  '--tools', tools ? READ_TOOLS.join(',') : '',
  ...(tools ? ['--allowedTools', READ_TOOLS.map((t) => `${t}(./**)`).join(',')] : []),
  '--permission-mode', 'dontAsk', '--max-turns', String(MAX_TURNS),
  '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
  '--system-prompt-file', systemFile, '--model', model, '--effort', effort,
  ...(schema ? ['--json-schema', JSON.stringify(schema)] : []),
];

/** Which of the known problems an error text describes; the application words it for the user. */
export function problemOf(text) {
  if (/not logged in|\/login|authentication|oauth|invalid api key|401/i.test(text)) return 'signed_out';
  if (/usage limit|limit reached|hit your .{0,30}limit|rate.?limit|out of .{0,20}usage|429/i.test(text)) return 'limit';
  if (/too long|context window/i.test(text)) return 'too_long';
  if (/model.{0,80}(not exist|not found|not have access|not available|unavailable)|404/i.test(text)) return 'model';
  if (/overloaded|529|50[0-4]/i.test(text)) return 'busy';
  return 'failed';
}

/** Turns Claude Code's events into ours: text, restart, open, usage, and at the end done or error. */
export function createReader(folder, structured) {
  let message = ''; // text of the message being written now
  let sent = '';
  let ended = false;
  const shorten = (file) => (isText(file) ? path.relative(folder, path.resolve(folder, file)) : '');

  function result(e) {
    ended = true;
    const written = Object.entries(e.modelUsage ?? {}).sort(([, a], [, b]) => (b.outputTokens ?? 0) - (a.outputTokens ?? 0))[0]?.[0];
    const bill = { usage: e.usage ?? {}, cost: e.total_cost_usd ?? null, model: written ?? null };
    const said = isText(e.result) ? e.result : '';
    if (e.stop_reason === 'refusal') return [bill, { error: 'refusal' }];
    if (e.stop_reason === 'max_tokens') return [bill, { error: 'too_much' }];
    if (e.subtype === 'error_max_turns') return [bill, { error: 'turns' }];
    if (e.subtype === 'error_max_structured_output_retries') return [bill, { error: 'no_decision' }];
    if (e.is_error || (e.subtype && e.subtype !== 'success')) return [bill, { error: problemOf(said), detail: said.slice(0, 300) }];
    if (structured) return [bill, e.structured_output ? { text: JSON.stringify(e.structured_output) } : { error: 'no_decision' }, { done: true }];
    // The last message is the answer; what was written before opening files is not.
    return [bill, ...(sent.trim() === said.trim() ? [] : [{ restart: true }, { text: said }]), { done: true }];
  }

  return {
    get ended() { return ended; },
    read(line) {
      let e;
      try { e = JSON.parse(line); } catch { return []; }
      if (e.type === 'result') return result(e);
      if (e.type === 'stream_event' && !e.parent_tool_use_id) {
        const { type, delta } = e.event;
        if (type === 'message_start') {
          message = '';
          if (sent) { sent = ''; return [{ restart: true }]; }
        }
        if (type === 'content_block_delta' && delta.type === 'text_delta' && !structured) {
          message += delta.text;
          sent = message;
          return [{ text: delta.text }];
        }
      }
      if (e.type === 'assistant') {
        return (e.message?.content ?? []).filter((b) => b.type === 'tool_use' && READ_TOOLS.includes(b.name))
          .map((b) => ({ open: b.name === 'Read' ? shorten(b.input?.file_path) : null }));
      }
      return [];
    },
  };
}

function ask(command, args) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(command, args, { env: env(), stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000 });
    child.stdout.on('data', (c) => { out += c; });
    child.on('error', (err) => resolve({ missing: err.code === 'ENOENT', out: '' }));
    child.on('close', () => resolve({ missing: false, out: out.trim() }));
  });
}

export function createBridge({ command = 'claude', log = () => {} } = {}) {
  let status = null; // { at, value }, at being the last look
  let working = 0;
  const waiting = [];
  const running = new Set();
  const enter = () => (working < MAX_CALLS ? (working += 1, Promise.resolve()) : new Promise((r) => { waiting.push(r); }));
  const leave = () => { const next = waiting.shift(); if (next) next(); else working -= 1; };
  const kill = (child) => { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } };

  async function health() {
    // The page asks often: answer with what is known and look again behind it.
    if (!status) return look();
    if (Date.now() - status.at > 5_000) { status.at = Date.now(); look(); }
    return status.value;
  }
  async function look() {
    const [version, auth] = await Promise.all([ask(command, ['--version']), ask(command, ['auth', 'status'])]);
    let signedIn = null; // older versions cannot tell
    try { signedIn = Boolean(JSON.parse(auth.out).loggedIn); } catch { /* unknown */ }
    const value = { installed: !version.missing, version: version.out.split(' ')[0].slice(0, 30), signedIn };
    status = { at: Date.now(), value };
    return value;
  }

  async function run(req, emit, onLeave) {
    const root = await mkdtemp(path.join(tmpdir(), 'agenix-bridge-'));
    try {
      const folder = path.join(root, 'context');
      const systemFile = path.join(root, 'system.txt');
      await mkdir(folder);
      await writeFile(systemFile, req.system);
      for (const f of req.files) {
        const target = path.join(folder, f.path);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, Buffer.from(f.base64, 'base64'));
      }
      const child = spawn(command, argumentsFor(req, systemFile), { cwd: folder, env: env(), stdio: ['pipe', 'pipe', 'pipe'], detached: true });
      running.add(child);
      let late = false;
      const timer = setTimeout(() => { late = true; kill(child); }, TIME_LIMIT_MS);
      onLeave(() => kill(child));
      let errors = '';
      child.stderr.on('data', (c) => { errors = (errors + c).slice(-2000); });
      child.stdin.on('error', () => {}); // it may stop before reading everything
      child.stdin.end(req.prompt);
      const closed = new Promise((resolve) => { child.on('error', (err) => resolve(err)); child.on('close', () => resolve(null)); });
      const reader = createReader(folder, Boolean(req.schema));
      for await (const line of createInterface({ input: child.stdout })) for (const event of reader.read(line)) emit(event);
      const failure = await closed;
      clearTimeout(timer);
      running.delete(child);
      if (reader.ended) return;
      if (failure?.code === 'ENOENT') { status = null; emit({ error: 'missing' }); } else if (late) emit({ error: 'late' });
      else emit({ error: problemOf(errors), detail: errors.trim().slice(-300) });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }

  const server = http.createServer(async (req, res) => {
    const reply = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    try {
      if (req.method === 'GET' && req.url === '/health') return reply(200, await health());
      if (req.method === 'POST' && req.url === '/stop') { reply(200, {}); return server.shutdown(); }
      if (req.method !== 'POST' || req.url !== '/run') return reply(404, { error: 'not found' });
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > MAX_BODY) return reply(413, { error: 'too large' }); chunks.push(c); }
      const wanted = checkRequest(JSON.parse(Buffer.concat(chunks)));
      let gone = false;
      let stop = null;
      res.on('close', () => { gone = true; stop?.(); });
      await enter();
      try {
        if (gone) return undefined;
        const started = Date.now();
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        await run(wanted, (event) => { if (!gone) res.write(`${JSON.stringify(event)}\n`); }, (f) => { if (gone) f(); else stop = f; });
        stop = null;
        log(`${wanted.model} ${((Date.now() - started) / 1000).toFixed(1)}s`);
        return res.end();
      } finally {
        leave();
      }
    } catch (err) {
      if (res.headersSent) { res.write(`${JSON.stringify({ error: 'failed', detail: String(err.message).slice(0, 300) })}\n`); return res.end(); }
      return reply(err instanceof Refused || err instanceof SyntaxError ? 400 : 500, { error: String(err.message).slice(0, 300) });
    }
  });
  server.shutdown = () => { for (const child of running) kill(child); server.close(); server.closeAllConnections(); };
  return server;
}

/** Resolves to null when nothing answers. */
export const request = (socketPath, method, url) => new Promise((resolve) => {
  const req = http.request({ socketPath, method, path: url, timeout: 45_000 }, (res) => {
    let text = '';
    res.on('data', (c) => { text += c; }).on('end', () => { try { resolve(JSON.parse(text)); } catch { resolve(null); } });
  });
  req.on('error', () => resolve(null)).on('timeout', () => req.destroy());
  req.end();
});

export async function listen(server, socketPath) {
  await mkdir(path.dirname(socketPath), { recursive: true, mode: 0o700 });
  await rm(socketPath, { force: true }); // left behind by a bridge that was cut off
  const before = process.umask(0o177); // private from its first moment
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
  } finally {
    process.umask(before);
  }
  await chmod(socketPath, 0o600);
}

async function main(action) {
  const folder = process.env.AGENIX_BRIDGE_DIR ?? path.resolve(import.meta.dirname, '../../data/bridge');
  const socketPath = path.join(folder, 'agent-bridge.sock');
  const say = (text) => process.stdout.write(`${text}\n`);
  const describe = (h) => (!h.installed ? 'لكن Claude Code غير مثبت على هذا الجهاز.' : h.signedIn === false ? 'لكنك لم تسجل الدخول في Claude Code. نفّذ: claude ثم /login' : `Claude Code ${h.version} جاهز.`);
  const alive = await request(socketPath, 'GET', '/health');

  if (action === 'status') { say(alive ? `agent-bridge يعمل. ${describe(alive)}` : 'agent-bridge متوقف.'); process.exitCode = alive ? 0 : 1; return; }
  if (action === 'stop') { if (alive) await request(socketPath, 'POST', '/stop'); say(alive ? 'أُوقف agent-bridge.' : 'agent-bridge متوقف أصلاً.'); return; }
  if (!['start', 'run'].includes(action)) { say('الاستخدام: ./agent-bridge start | stop | status | run'); process.exitCode = 2; return; }
  if (alive) { say(`agent-bridge يعمل من قبل. ${describe(alive)}`); return; }

  if (action === 'start') {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const out = await open(path.join(folder, 'bridge.log'), 'a', 0o600);
    spawn(process.execPath, [import.meta.filename, 'run'], { detached: true, stdio: ['ignore', out.fd, out.fd], cwd: folder }).unref();
    await out.close();
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => { setTimeout(r, 250); });
      const now = await request(socketPath, 'GET', '/health');
      if (now) { say(`بدأ agent-bridge. ${describe(now)}`); return; }
    }
    say(`لم يبدأ agent-bridge. راجع ${path.join(folder, 'bridge.log')}`);
    process.exitCode = 1;
    return;
  }
  const server = createBridge({ log: (line) => say(`${new Date().toISOString()} ${line}`) });
  await listen(server, socketPath);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.shutdown());
  say(`${new Date().toISOString()} agent-bridge: ${socketPath}`);
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) await main(process.argv[2] ?? 'run');
