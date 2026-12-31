// Runs scripts away from everything else: no network, no project files, no keys. The app reaches it through one socket.
import { spawn } from 'node:child_process';
import { chmodSync, chownSync, rmSync } from 'node:fs';
import { chown, lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';

const SOCKET = '/socket/scripts.sock';
const MB = 1024 * 1024;
const LIMITS = { ms: Number(process.env.SCRIPT_SECONDS ?? 60) * 1000, body: 90 * MB, result: 20 * MB, log: 20_000, files: 100, file: 10 * MB, all: 50 * MB };
const COMMANDS = {
  js: ['script.mjs', ['node', '--max-old-space-size=384', '/runner/run.mjs']], python: ['script.py', ['python3', '-B', '/runner/run.py']],
  bash: ['script.sh', ['bash', 'script.sh']], sh: ['script.sh', ['sh', 'script.sh']],
};
const PRINTS = ['bash', 'sh']; // what these print is their result

// One user for each script that works at the same time, so none can touch another.
const free = [20001, 20002];
const waiting = [];
const take = () => (free.length ? Promise.resolve(free.pop()) : new Promise((r) => { waiting.push(r); }));
const give = (uid) => { const next = waiting.shift(); if (next) next(uid); else free.push(uid); };

/** Ends every process of that user, also those the script left behind. */
const sweep = (uid) => new Promise((r) => { spawn('/bin/sh', ['-c', 'kill -9 -1'], { uid, gid: uid, stdio: 'ignore' }).on('close', r).on('error', r); });

/** A regular file, read only after the script has ended. A link could lead anywhere, so it is left out. */
async function regular(file, max) {
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile()) return null;
  if (info.size > max) throw new Error('too-large');
  return readFile(file);
}
async function collect(dir) {
  const found = [];
  let total = 0;
  const walk = async (at) => {
    for (const e of (await readdir(path.join(dir, at), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = path.join(at, e.name);
      if (e.isDirectory()) { await walk(name); continue; }
      if (!e.isFile()) continue;
      if (found.length >= LIMITS.files) throw new Error('too-many');
      const data = await regular(path.join(dir, name), LIMITS.file);
      total += data.length;
      if (total > LIMITS.all) throw new Error('too-large');
      found.push({ name, data: data.toString('base64') });
    }
  };
  await walk('');
  return found;
}

async function run({ language, code, input, files }) {
  const [file, command] = COMMANDS[language];
  const uid = await take();
  const dir = `/work/${uid}`;
  try {
    await rm(dir, { recursive: true, force: true });
    for (const d of ['', 'in', 'out']) await mkdir(path.join(dir, d), { mode: 0o700 });
    await writeFile(path.join(dir, file), code);
    await writeFile(path.join(dir, 'input.json'), input);
    for (const f of files) await writeFile(path.join(dir, 'in', path.basename(f.name)), Buffer.from(f.data, 'base64'));
    for (const f of [file, 'input.json', ...files.map((x) => `in/${path.basename(x.name)}`), 'in', 'out', '']) await chown(path.join(dir, f), uid, uid);

    const child = spawn('/bin/sh', ['-c', 'echo 1000 > /proc/self/oom_score_adj; ulimit -c 0; exec "$@"', 'sh', ...command], {
      uid, gid: uid, cwd: dir, stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: dir, TMPDIR: dir, LANG: 'C.UTF-8', DATA: 'input.json', OUT: 'out' },
    });
    const kept = { out: [], err: [], size: 0, said: 0 };
    let ended = '';
    const stop = (why) => { ended ||= why; sweep(uid); };
    const timer = setTimeout(() => stop('timeout'), LIMITS.ms);
    const log = (list) => (chunk) => { if (kept.said < LIMITS.log * 4) { list.push(chunk); kept.said += chunk.length; } };
    child.stdout.on('data', PRINTS.includes(language) ? (chunk) => { kept.size += chunk.length; if (kept.size > LIMITS.result) stop('too-large'); else kept.out.push(chunk); } : log(kept.err));
    child.stderr.on('data', log(kept.err));
    child.stdin.on('error', () => {}); // a script may end without reading
    child.stdin.end(PRINTS.includes(language) ? input : '');
    // «exit», not «close»: a process left behind may hold the pipes open.
    const { exit, signal } = await new Promise((resolve, reject) => { child.on('error', reject); child.on('exit', (e, s) => setTimeout(() => resolve({ exit: e, signal: s }), 20)); });
    clearTimeout(timer);
    await sweep(uid);
    const said = Buffer.concat(kept.err).toString('utf8').slice(0, LIMITS.log);
    if (ended) return { error: ended, log: said };
    if (signal) return { error: 'killed', log: said };
    try {
      if (PRINTS.includes(language)) {
        if (exit) return { error: 'failed', reason: said.trim().split('\n').at(-1) || `exit ${exit}`, line: Number(/line (\d+)|: (\d+):/.exec(said)?.slice(1).find(Boolean)) || null, log: said };
        return { value: Buffer.concat(kept.out).toString('utf8'), log: said, files: await collect(path.join(dir, 'out')) };
      }
      const result = await regular(path.join(dir, 'result.json'), LIMITS.result);
      if (!result) return { error: 'failed', reason: said.trim().split('\n').at(-1) || `exit ${exit}`, line: null, log: said };
      const { value, error, line } = JSON.parse(result.toString('utf8'));
      if (error) return { error: 'failed', reason: error, line, log: said };
      return { value: value ?? null, log: said, files: await collect(path.join(dir, 'out')) };
    } catch (err) {
      return { error: ['too-large', 'too-many'].includes(err.message) ? err.message : 'failed', reason: err.message, line: null, log: said };
    }
  } finally {
    await sweep(uid);
    await rm(dir, { recursive: true, force: true }).catch((err) => console.error(err));
    give(uid);
  }
}

const server = http.createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method === 'GET') return send(200, { status: 'ok' });
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { size += c.length; if (size > LIMITS.body) { send(413, { error: 'too-large' }); req.destroy(); } else chunks.push(c); });
  req.on('end', async () => {
    try {
      const job = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Object.hasOwn(COMMANDS, job.language)) return send(400, { error: 'language' });
      return send(200, await run(job));
    } catch (err) { console.error(err); return send(500, { error: 'failed', reason: 'runner', log: '' }); }
  });
  return undefined;
});
const group = Number(process.env.APP_GID ?? 1000);
rmSync(SOCKET, { force: true });
server.listen(SOCKET, () => {
  // Only the app's group may enter the folder; the users of scripts are not in it.
  chownSync('/socket', 0, group); chmodSync('/socket', 0o750);
  chownSync(SOCKET, 0, group); chmodSync(SOCKET, 0o660);
  console.log('ready');
});
for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(0));
