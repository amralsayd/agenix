import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { buildApp } from '../src/app.js';
import { runComponent } from '../src/components/run.js';
import { loadConfig } from '../src/config.js';
import { parseCurl } from '../src/domain/curl.js';
import { createConnections } from '../src/storage/connections.js';
import { createFiles } from '../src/storage/files.js';
import { createRepository } from '../src/storage/repository.js';

let app;
let dataDir;
let origin;
let server;
let other;
let pid;
const seen = [];
const KEY = 'super-secret/key+42';
const oauth = { refreshes: 0, challenge: null, expiresIn: 3600 };

function mock(req, res, body) {
  const url = new URL(req.url, origin);
  seen.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body });
  const json = (status, data, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
  const go = (to) => { res.writeHead(302, { location: to }); res.end(); };
  switch (url.pathname) {
    case '/echo': return json(200, { method: req.method, headers: req.headers, query: Object.fromEntries(url.searchParams), body });
    case '/denied': return json(401, { error: `bad key ${KEY}` });
    case '/flaky': return seen.filter((s) => s.path === '/flaky').length === 1 ? json(503, {}) : json(200, { ok: true });
    case '/drop': return req.socket.destroy();
    case '/away': return go(`http://localhost:${other.address().port}/stolen`);
    case '/hop': return go('/echo');
    case '/big': return res.end('x'.repeat(6 * 1024 * 1024));
    case '/page': res.writeHead(200, { 'content-type': 'text/html; charset=windows-1256' });
      return res.end(Buffer.concat([Buffer.from('<title>T</title><body><script>var hidden=1</script><h1>'), Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]), Buffer.from(`</h1><p>${'Readable sentence. '.repeat(30)}</p><a href="/next">more</a><a href="javascript:alert(1)">bad</a>`)]));
    case '/spa': res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<div id="root"></div>');
    case '/image': res.writeHead(200, { 'content-type': 'image/png' }); return res.end('x');
    case '/token': {
      const form = Object.fromEntries(new URLSearchParams(body));
      if (form.grant_type === 'client_credentials') return json(200, { access_token: 'machine-token', expires_in: 3600 });
      if (form.grant_type === 'refresh_token') { oauth.refreshes += 1; return json(200, { access_token: `fresh-token-${oauth.refreshes}`, expires_in: 3600 }); }
      const ok = form.code === 'good-code' && createHash('sha256').update(form.code_verifier).digest('base64url') === oauth.challenge;
      return ok ? json(200, { access_token: 'user-token', refresh_token: 'refresh-me', expires_in: oauth.expiresIn }) : json(400, { error: 'invalid_grant' });
    }
    default: return json(404, {});
  }
}
const listen = (handler) => new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => handler(req, res, body));
  }).listen(0, '127.0.0.1', () => resolve(s));
});

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  server = await listen(mock);
  other = await listen(mock);
  origin = `http://127.0.0.1:${server.address().port}`;
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
});
after(async () => {
  await app.close();
  server.close();
  other.close();
  await rm(dataDir, { recursive: true });
});

async function call(method, url, payload, headers = {}) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400', ...headers } });
  let body = null;
  try { body = res.json(); } catch { /* not JSON */ }
  return { status: res.statusCode, body, res };
}
async function upload(...files) {
  const form = new FormData();
  for (const [name, content] of files) form.append('files', new Blob([content]), name);
  const req = new Request('http://x', { method: 'POST', body: form });
  return call('POST', `/projects/${pid}/files`, Buffer.from(await req.arrayBuffer()), { 'content-type': req.headers.get('content-type') });
}
/** Minimal zip writer, so that hostile archives can be made by hand. */
function zip(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data, claimed, flags = 0 } of entries) {
    const n = Buffer.from(name);
    const raw = Buffer.from(data);
    const packed = deflateRawSync(raw);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(0x800 | flags, 2); common.writeUInt16LE(8, 4);
    common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(claimed ?? raw.length, 18); common.writeUInt16LE(n.length, 22);
    const local = Buffer.concat([Buffer.from('504b0304', 'hex'), common, n, packed]);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from('504b01021400', 'hex'), common, tail, n]));
    parts.push(local);
    offset += local.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const attempt = async (type, config, live = false) => {
  const component = { id: randomUUID(), type, config };
  if (!live) return (await call('POST', `/projects/${pid}/components/try`, { component })).body;
  const repo = createRepository(dataDir);
  return runComponent(component, { pid, live, files: createFiles(repo), connections: createConnections(repo) });
};
const http1 = (over) => ({ connectionId: null, method: 'GET', url: '', query: [], headers: [], bodyType: 'none', body: '', form: [], ...over });
const connect = (over) => call('POST', `/projects/${pid}/connections`, { name: 'ا', type: 'none', baseUrl: origin, settings: {}, secrets: {}, ...over });

test('several files are stored, described and previewed', async () => {
  const { status, body } = await upload(['درجات.csv', 'الاسم;الدرجة\nسارة;90\nعلي;75\n'], ['photo.png', PNG], ['note.txt', 'مرحبا'], ['x.pdf', Buffer.from('%PDF-1.7\n\0\0')]);
  assert.equal(status, 201);
  assert.deepEqual(body.map((f) => f.kind), ['table', 'image', 'text', 'other']);
  assert.equal(body[0].name, 'درجات.csv');
  const r = await attempt('files', { fileIds: body.map((f) => f.id) });
  assert.equal(r.status, 'note');
  assert.match(r.message, /x\.pdf/);
  assert.deepEqual(r.output.files[0].sheets[0], { name: 'درجات.csv', columns: ['الاسم', 'الدرجة'], types: [{ type: 'text', odd: 0 }, { type: 'number', odd: 0 }], rowCount: 2, rows: [['سارة', '90'], ['علي', '75']] });
  assert.equal(r.output.files[2].text, 'مرحبا');
});

test('zip contents become separate files and names never become paths', async () => {
  const { status, body } = await upload(['a.zip', zip([{ name: 'مجلد/a.txt', data: 'one' }, { name: '__MACOSX/a', data: 'junk' }, { name: 'b.csv', data: 'x,y\n1,2' }])]);
  assert.equal(status, 201);
  assert.deepEqual(body.map((f) => [f.name, f.kind, f.archive]), [['مجلد/a.txt', 'text', 'a.zip'], ['b.csv', 'table', 'a.zip']]);
  assert.equal((await upload(['evil.zip', zip([{ name: '../../evil.txt', data: 'x' }])])).status, 400);
});

test('hostile archives are refused and nothing from the batch is kept', async () => {
  const count = async () => (await call('GET', `/projects/${pid}/files`)).body.length;
  const before = await count();
  const bad = {
    broken: Buffer.from('504b030400000000', 'hex'),
    lying: zip([{ name: 'a.txt', data: 'x'.repeat(5000), claimed: 10 }]),
    huge: zip([{ name: 'a.txt', data: Buffer.alloc(11 * 1024 * 1024) }]),
    many: zip(Array.from({ length: 201 }, (_, i) => ({ name: `${i}.txt`, data: 'x' }))),
    locked: zip([{ name: 'a.txt', data: 'x', flags: 1 }]),
  };
  for (const [name, data] of Object.entries(bad)) {
    const { status } = await upload(['fine.txt', 'ok'], [`${name}.zip`, data]);
    assert.equal(status, 400, name);
  }
  assert.equal(await count(), before);
});

test('a big single file is refused', async () => {
  assert.equal((await upload(['big.txt', Buffer.alloc(10 * 1024 * 1024 + 1, 'a')])).status, 400);
});

test('active content downloads, images open', async () => {
  const { body } = await upload(['x.svg', '<svg onload="alert(1)"/>'], ['fake.png', '<script>1</script>'], ['ok.png', PNG]);
  const heads = await Promise.all(body.map(async (f) => (await call('GET', `/projects/${pid}/files/${f.id}/content`)).res.headers));
  assert.match(heads[0]['content-disposition'], /^attachment/);
  assert.match(heads[1]['content-disposition'], /^attachment/);
  assert.match(heads[2]['content-disposition'], /^inline/);
  assert.equal(heads[0]['x-content-type-options'], 'nosniff');
});

test('a deleted file is reported by the component', async () => {
  const [a, b] = (await upload(['a.txt', 'a'], ['b.txt', 'b'])).body;
  assert.equal((await call('DELETE', `/projects/${pid}/files/${a.id}`)).status, 204);
  assert.equal((await attempt('files', { fileIds: [a.id, b.id] })).status, 'note');
  assert.equal((await attempt('files', { fileIds: [a.id] })).status, 'error');
});

test('a page is read with its own charset, without scripts', async () => {
  const r = await attempt('web', { url: `${origin}/page` });
  assert.equal(r.status, 'ok', r.message);
  assert.match(r.output.text, /مرحبا[\s\S]*Readable sentence/);
  assert.doesNotMatch(r.output.text, /hidden/);
  assert.deepEqual(r.output.links, [{ href: `${origin}/next`, text: 'more' }]);
});

test('pages that cannot be read say why', async () => {
  assert.equal((await attempt('web', { url: `${origin}/spa` })).status, 'note');
  for (const url of [`${origin}/missing`, `${origin}/image`, `${origin}/big`, 'file:///etc/passwd', 'http://169.254.169.254/latest', 'http://user:pw@example.com', 'http://127.0.0.1:1/']) {
    assert.equal((await attempt('web', { url })).status, 'error', url);
  }
});

test('a public site cannot lead into the local network', async (t) => {
  const visited = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    visited.push(url.href);
    return new Response(null, { status: 302, headers: { location: `${origin}/echo` } });
  });
  const r = await attempt('web', { url: 'http://93.184.216.34/' });
  assert.match(r.message, /داخل شبكتك/);
  assert.deepEqual(visited, ['http://93.184.216.34/']);
});

test('GET sends query and headers; a temporary failure is retried once', async () => {
  const r = await attempt('http', http1({ url: `${origin}/echo?a=1`, query: [{ name: 'q', value: 'س ص' }], headers: [{ name: 'X-T', value: 'v' }] }));
  const echoed = JSON.parse(r.output.response.text);
  assert.deepEqual(echoed.query, { a: '1', q: 'س ص' });
  assert.equal(echoed.headers['x-t'], 'v');
  assert.equal((await attempt('http', http1({ url: `${origin}/flaky` }))).status, 'ok');
});

test('sending needs an explicit live run and is never retried', async () => {
  const config = http1({ method: 'POST', url: `${origin}/drop`, bodyType: 'json', body: '{"a":1}' });
  seen.length = 0;
  const preview = await attempt('http', config);
  assert.equal(preview.output.sent, false);
  assert.equal(preview.output.request.body, '{"a":1}');
  assert.equal(seen.length, 0);
  const live = await attempt('http', config, true);
  assert.equal(live.status, 'error');
  assert.match(live.message, /قد يكون الطلب وصل/);
  assert.equal(seen.length, 1);
  assert.equal((await attempt('http', { ...config, body: '{bad' }, true)).status, 'error');
  assert.equal(seen.length, 1);
});

test('every simple sign-in method reaches the server and never the browser', async () => {
  const cases = [
    [{ type: 'apiKey', settings: { keyIn: 'header', keyName: 'X-Api-Key' }, secrets: { apiKey: KEY } }, (s) => s.headers['x-api-key'] === KEY],
    [{ type: 'apiKey', settings: { keyIn: 'query', keyName: 'key' }, secrets: { apiKey: KEY } }, (s) => s.query.key === KEY],
    [{ type: 'bearer', secrets: { token: KEY } }, (s) => s.headers.authorization === `Bearer ${KEY}`],
    [{ type: 'basic', settings: { username: 'مستخدم' }, secrets: { password: KEY } }, (s) => s.headers.authorization === `Basic ${Buffer.from(`مستخدم:${KEY}`).toString('base64')}`],
    [{ type: 'oauthClient', settings: { tokenUrl: `${origin}/token`, clientId: 'c' }, secrets: { clientSecret: KEY } }, (s) => s.headers.authorization === 'Bearer machine-token'],
  ];
  const secretForms = [KEY, encodeURIComponent(KEY), Buffer.from(`مستخدم:${KEY}`).toString('base64'), 'machine-token'];
  for (const [fields, ok] of cases) {
    const created = await connect(fields);
    assert.equal(created.status, 201, created.res.body);
    const tried = await call('POST', `/projects/${pid}/components/try`, { component: { id: randomUUID(), type: 'http', config: http1({ connectionId: created.body.id, url: '/echo' }) } });
    assert.equal(tried.body.status, 'ok', tried.body.message);
    assert.ok(ok(seen.at(-1)), fields.type);
    const denied = await call('POST', `/projects/${pid}/components/try`, { component: { id: randomUUID(), type: 'http', config: http1({ connectionId: created.body.id, url: '/denied' }) } });
    assert.match(denied.body.message, /401/);
    const listed = await call('GET', `/projects/${pid}/connections`);
    for (const { res } of [created, tried, denied, listed]) for (const s of secretForms) assert.ok(!res.body.includes(s), `${fields.type}: ${s}`);
  }
  assert.equal((await stat(path.join(dataDir, 'projects', pid, 'secrets.json'))).mode & 0o777, 0o600);
});

test('a key never leaves its server', async () => {
  const { body: c } = await connect({ type: 'bearer', secrets: { token: KEY } });
  seen.length = 0;
  for (const url of ['/away', `http://localhost:${other.address().port}/stolen`]) {
    assert.equal((await attempt('http', http1({ connectionId: c.id, url }))).status, 'error');
  }
  assert.equal((await attempt('http', http1({ connectionId: c.id, url: '//evil.example/x' }))).status, 'error');
  assert.ok(!seen.some((s) => s.path === '/stolen'));
  assert.equal((await attempt('http', http1({ connectionId: c.id, url: '/hop' }))).status, 'ok');
  const { id, hasSecrets, linked, ...fields } = c;
  const url = `/projects/${pid}/connections/${id}`;
  assert.equal((await call('PUT', url, { ...fields, name: 'جديد', secrets: {} })).status, 200);
  assert.equal((await attempt('http', http1({ connectionId: id, url: '/echo' }))).status, 'ok');
  assert.equal((await call('PUT', url, { ...fields, baseUrl: 'http://evil.example', secrets: {} })).status, 400);
});

test('OAuth account linking: PKCE, one-time state, refresh once', async () => {
  const { body: c } = await connect({ type: 'oauthCode', settings: { authorizeUrl: `${origin}/authorize`, tokenUrl: `${origin}/token`, clientId: 'c', scope: 'read' } });
  const use = () => attempt('http', http1({ connectionId: c.id, url: '/echo' }));
  assert.match((await use()).message, /غير مربوط/);
  const callback = (query) => app.inject({ url: `/oauth/callback?${new URLSearchParams(query)}`, headers: { host: 'localhost:3400' } });
  const begin = async () => {
    const url = new URL((await call('POST', `/projects/${pid}/connections/${c.id}/link`)).body.url);
    oauth.challenge = url.searchParams.get('code_challenge');
    assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:3400/oauth/callback');
    return url.searchParams.get('state');
  };
  assert.equal((await callback({ state: 'forged', code: 'good-code' })).statusCode, 400);
  const denied = await callback({ state: await begin(), error: '<script>x</script>' });
  assert.equal(denied.statusCode, 400);
  assert.ok(!denied.body.includes('<script>x'));
  oauth.expiresIn = 1;
  const state = await begin();
  assert.equal((await callback({ state, code: 'good-code' })).statusCode, 200);
  assert.equal((await callback({ state, code: 'good-code' })).statusCode, 400);
  const results = await Promise.all([use(), use(), use()]);
  assert.deepEqual(results.map((r) => r.status), ['ok', 'ok', 'ok']);
  assert.equal(oauth.refreshes, 1);
  assert.equal(seen.at(-1).headers.authorization, 'Bearer fresh-token-1');
  assert.equal((await call('GET', `/projects/${pid}/connections`)).body.find((x) => x.id === c.id).linked, true);
});

test('copying a project copies files and connections but no secrets', async () => {
  await connect({ type: 'bearer', secrets: { token: KEY } });
  const { body: copy } = await call('POST', `/projects/${pid}/duplicate`);
  const files = (await call('GET', `/projects/${copy.id}/files`)).body;
  assert.equal(files.length, (await call('GET', `/projects/${pid}/files`)).body.length);
  assert.equal((await call('GET', `/projects/${copy.id}/files/${files[0].id}/content`)).status, 200);
  const connections = (await call('GET', `/projects/${copy.id}/connections`)).body;
  assert.ok(connections.length > 0 && connections.every((c) => !c.hasSecrets.length && !c.linked));
  await assert.rejects(readFile(path.join(dataDir, 'projects', copy.id, 'secrets.json')), { code: 'ENOENT' });
});

test('cURL commands become a form, with the credentials set apart', () => {
  const a = parseCurl(`curl -X PUT 'https://api.x.com/v1/items?a=1&b=%D8%B3' \\\n -H "Authorization: Bearer abc" -H 'Content-Type: application/json' --data-raw $'{"n":"it\\'s"}'`);
  assert.deepEqual(a.auth, { type: 'bearer', settings: {}, secrets: { token: 'abc' } });
  assert.deepEqual([a.config.method, a.config.url, a.config.headers], ['PUT', 'https://api.x.com/v1/items', []]);
  assert.deepEqual(a.config.query, [{ name: 'a', value: '1' }, { name: 'b', value: 'س' }]);
  assert.deepEqual(JSON.parse(a.config.body), { n: "it's" });

  const b = parseCurl('curl -u user:p:w -d a=1 -d "b=x y" https://x.com/form');
  assert.deepEqual(b.auth, { type: 'basic', settings: { username: 'user' }, secrets: { password: 'p:w' } });
  assert.deepEqual([b.config.method, b.config.bodyType, b.config.form], ['POST', 'form', [{ name: 'a', value: '1' }, { name: 'b', value: 'x y' }]]);

  const c = parseCurl('curl -G https://x.com/s --data-urlencode "q=a&b" -H "X-Api-Key: k" -k');
  assert.deepEqual([c.config.method, c.config.query, c.auth.secrets, c.warnings.length], ['GET', [{ name: 'q', value: 'a&b' }], { apiKey: 'k' }, 1]);

  for (const bad of ['wget x', 'curl', "curl 'https://x.com", 'curl https://x.com -d @/etc/passwd', 'curl -F f=@a https://x.com']) assert.throws(() => parseCurl(bad), Error, bad);
});
