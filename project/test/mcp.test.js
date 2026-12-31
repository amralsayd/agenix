import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATALOGUE } from '../src/domain/components.js';
import { bindSql, renameTokens } from '../src/domain/templates.js';

const TOKEN = 'ghp_TOP-SECRET-9';
let app; let dataDir; let pid; let service; let origin; let calls; let elsewhere;
const TOOLS = [
  { name: 'list_issues', description: 'قائمة المشكلات', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { repo: { type: 'string' }, limit: { type: 'integer' }, labels: { type: 'array', items: { type: 'string' } }, open: { type: 'boolean' }, filter: { type: 'object' } }, required: ['repo'] } },
  { name: 'create_issue', annotations: { readOnlyHint: false }, inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
  { name: 'silent', inputSchema: { type: 'object', properties: {} } },
  { name: 'broken', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: {} } },
];
before(async () => {
  calls = [];
  service = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url === '/moved') return res.writeHead(307, { location: elsewhere }).end();
    if (req.method !== 'POST') return res.writeHead(405).end();
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"bad token"}');
    const { id, method, params } = JSON.parse(body);
    calls.push({ method, params });
    if (id === undefined) return res.writeHead(202).end();
    const result = {
      initialize: () => ({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } }),
      'tools/list': () => ({ tools: TOOLS }),
      'tools/call': () => (params.name === 'broken' ? { isError: true, content: [{ type: 'text', text: `لا يوجد مستودع ${TOKEN}` }] } : { content: [{ type: 'text', text: JSON.stringify({ items: [{ id: 1, title: 'خلل', args: params.arguments }, { id: 2, title: 'ميزة' }] }) }] }),
    }[method]?.();
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -32601, message: 'Method not found' } }) }));
  });
  await new Promise((r) => { service.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${service.address().port}`;
  elsewhere = `http://localhost:${service.address().port}/`;
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  process.env.TMPDIR = dataDir; // Other test files put files there too, and one test checks that nothing is left behind.
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
});
after(async () => { await app.close(); service.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload, headers = {}) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400', ...headers } });
  let { body } = res;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
const upload = async (name, data) => (await call('POST', `/projects/${pid}/files`, Buffer.concat([Buffer.from(`--xx\r\ncontent-disposition: form-data; name="f"; filename="${name}"\r\ncontent-type: application/octet-stream\r\n\r\n`), data, Buffer.from('\r\n--xx--\r\n')]), { 'content-type': 'multipart/form-data; boundary=xx' })).body;
const connect = async (over) => (await call('POST', `/projects/${pid}/connections`, { name: 'اتصال', type: 'bearer', baseUrl: `${origin}/mcp`, service: 'mcp', settings: {}, secrets: { token: TOKEN }, ...over })).body;
const make = (key, config) => { const c = CATALOGUE.find((x) => x.key === key); return { id: randomUUID(), type: c.type, config: { ...structuredClone(c.config), ...config } }; };
const tryIt = async (component, related = []) => (await call('POST', `/projects/${pid}/components/try`, { component, related })).body;
const agent = (name, from = [], over = {}) => ({
  id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [],
  inputs: { initial: !from.length, agentIds: from }, position: { x: 0, y: 0 }, ...over,
});
async function database() {
  const file = path.join(dataDir, `${randomUUID()}.db`);
  const db = new DatabaseSync(file);
  db.exec("create table orders(id integer, customer text, status text); insert into orders values (1,'سعد','متأخر'),(2,'ليلى','جديد'),(3,'نورة','متأخر')");
  db.close();
  const [meta] = await upload('shop.sqlite', await readFile(file));
  return { meta, link: await connect({ name: 'المتجر', type: 'database', baseUrl: '', service: 'sqlite', settings: { fileId: meta.id }, secrets: {} }) };
}
async function start(agents, mode, input = '') {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آ', description: '' });
  const saved = await call('PUT', `/projects/${pid}/workflows/${w.id}`, { revision: 1, name: 'آ', description: '', input: { ...w.input, text: input }, report: w.report, agents, conditions: [] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { body: run } = await call('POST', `/projects/${pid}/workflows/${w.id}/runs`, { mode });
  const at = `/projects/${pid}/workflows/${w.id}/runs/${run.id}`;
  await call('POST', `${at}/advance`, { single: false });
  return { at, wid: w.id, get: async () => (await call('GET', at)).body };
}
const approve = async (live, { id }, output) => { const { status, body } = await call('POST', `${live.at}/steps/${id}/approve`, { output, resend: false }); assert.ok(status < 300, JSON.stringify(body)); };

test('a value is bound to an SQL text and never becomes part of it', () => {
  const values = { input: "x' or '1'='1", received: '5' };
  const pg = (n) => `$${n}`;
  assert.deepEqual(bindSql("select * from t where a = '{{المدخل الأولي}}' and b = {{المستلم}} limit {{المستلم}}", values, pg), {
    sql: 'select * from t where a = $1 and b = $2 limit $3',
    params: [{ label: 'المدخل الأولي', value: "x' or '1'='1", number: false }, { label: 'المستلم', value: '5', number: false }, { label: 'المستلم', value: '5', number: true }],
  });
  for (const bad of ["a like '%{{المستلم}}%'", 'select "{{المستلم}}"', '-- {{المستلم}}\nselect 1', "'it''s {{المستلم}}'"]) assert.throws(() => bindSql(bad, values, pg), /خارج النص/);
  assert.equal(bindSql("select 'a--b', {{المستلم}}", values, pg).sql, "select 'a--b', $1");
  const renamed = renameTokens({ type: 'mcp', config: { sql: 'select {{مخرج أ}}', args: [{ name: 'x', kind: 'text', value: '{{مخرج أ}}' }] } }, new Map([['مخرج أ', 'مخرج ب']]));
  assert.deepEqual([renamed.config.sql, renamed.config.args[0].value], ['select {{مخرج ب}}', '{{مخرج ب}}']);
});

test('a database is explored and read, and its rows feed the data tools', async () => {
  const { link } = await database();
  const { body } = await call('GET', `/projects/${pid}/connections/${link.id}/explore`);
  assert.deepEqual(body.tables, [{ name: 'orders', columns: [{ name: 'id', type: 'INTEGER' }, { name: 'customer', type: 'TEXT' }, { name: 'status', type: 'TEXT' }] }]);
  const read = make('mcp-database', { connectionId: link.id, sql: "select id, customer from orders where status = 'متأخر'" });
  const result = await tryIt(read);
  assert.equal(result.status, 'ok', result.message);
  assert.deepEqual(JSON.parse(result.output.response.text), [{ id: 1, customer: 'سعد' }, { id: 3, customer: 'نورة' }]);
  const rows = await tryIt(make('rows', { table: { id: read.id, sheet: '' }, fields: [{ field: 'customer', name: 'العميل' }] }), [read]);
  assert.deepEqual(rows.output.rows, [['سعد'], ['نورة']]);
  for (const [sql, reason] of [['delete from orders', /للقراءة فقط/], ['select * from missing_one', /no such table/], ['select 1 where 0', /بلا صفوف/], ['', /فارغ/]]) assert.match((await tryIt({ ...read, config: { ...read.config, sql } })).message, reason);
  assert.equal(JSON.parse((await tryIt({ ...read, config: { ...read.config, sql: 'select count(*) n from orders' } })).output.response.text)[0].n, 3);
  assert.deepEqual((await readdir(tmpdir())).filter((f) => f.startsWith('agenix-db-')), []);
});

test('a change to a database waits for approval, and its values cannot act as SQL', async () => {
  const { link, meta } = await database();
  const count = async () => JSON.parse((await tryIt(make('mcp-database', { connectionId: link.id, sql: 'select customer from orders where id = 9' }))).output.response.text);
  const read = agent('القارئ', [], { components: [make('mcp-database', { name: 'المتأخرة', connectionId: link.id, sql: "select customer from orders where status = {{المدخل الأولي}}" })] });
  const send = agent('الكاتب', [read.id], { components: [make('mcp-database', { connectionId: link.id, access: 'write', sql: "insert into orders values (9, {{النتيجة}}, '{{ناتج القارئ: المتأخرة}}')" })] });
  const trial = await start([read, send], 'test', 'متأخر');
  const run = await trial.get();
  assert.equal(run.state, 'done', JSON.stringify(run.steps));
  assert.match(run.steps[send.id].attempts[0].components[0].result.output.request.body, /values \(9, \?, \?\)\n\[1\] النتيجة = [\s\S]*سعد/);
  assert.deepEqual(await count(), []);

  const live = await start([read, send], 'live', 'متأخر');
  assert.equal((await live.get()).state, 'awaiting');
  assert.deepEqual(await count(), []);
  const text = "x'); delete from orders; --";
  await approve(live, send, text);
  const done = await live.get();
  assert.equal(done.state, 'done', JSON.stringify(done.steps[send.id].actions));
  assert.match(Object.values(done.steps[send.id].actions)[0].result.message, /تأثرت: 1/);
  assert.deepEqual(await count(), [{ customer: text }]);
  assert.ok(meta.id);
});

test('tools of a service: reading runs, changing waits, and the token never shows', async () => {
  const link = await connect();
  const { body } = await call('GET', `/projects/${pid}/connections/${link.id}/explore`);
  assert.deepEqual(body.tools.map((t) => [t.name, t.readOnly]), [['list_issues', true], ['create_issue', false], ['silent', null], ['broken', true]]);
  const use = (config) => tryIt(make('mcp-mcp', { connectionId: link.id, ...config }));
  const arg = (name, value, kind = 'text') => ({ name, kind, value });
  const ok = await use({ tool: 'list_issues', args: [arg('repo', 'a/b'), arg('limit', '5'), arg('labels', 'bug\nurgent'), arg('open', 'true'), arg('filter', '{"a":[1]}', 'json')] });
  assert.equal(ok.status, 'ok', ok.message);
  assert.deepEqual(JSON.parse(ok.output.response.text).items[0].args, { repo: 'a/b', limit: 5, labels: ['bug', 'urgent'], open: true, filter: { a: [1] } });
  for (const [config, reason] of [
    [{ tool: 'list_issues' }, /مطلوبة فارغة: repo/], [{ tool: 'list_issues', args: [arg('repo', 'a'), arg('limit', 'كثير')] }, /limit.*رقم/], [{ tool: 'list_issues', args: [arg('repo', 'a'), arg('gone', '1')] }, /لم تعد تقبل «gone»/],
    [{ tool: 'create_issue', args: [arg('title', 'س')] }, /قد تغيّر بيانات/], [{ tool: 'silent' }, /قد تغيّر بيانات/], [{ tool: 'create_issue', args: [arg('title', 'س')], vouched: true }, /قد تغيّر بيانات/], [{ tool: 'nope' }, /غير متاحة/], [{ tool: 'broken' }, /رفضت الخدمة.*••••/],
  ]) { const r = await use(config); assert.equal(r.status, 'error'); assert.match(r.message, reason); assert.ok(!JSON.stringify(r).includes(TOKEN)); }
  assert.equal((await use({ tool: 'silent', vouched: true })).status, 'ok');
  const sent = () => calls.filter((c) => c.method === 'tools/call' && c.params.name === 'create_issue').length;
  assert.equal(sent(), 0);

  const send = agent('المبلّغ', [], { components: [make('mcp-mcp', { connectionId: link.id, access: 'write', tool: 'create_issue', args: [arg('title', '{{النتيجة}}')] })] });
  const trial = await start([send], 'test');
  assert.equal((await trial.get()).state, 'done');
  assert.equal(sent(), 0);
  const live = await start([send], 'live');
  assert.equal(sent(), 0);
  await approve(live, send, 'عنوان');
  assert.equal((await live.get()).state, 'done');
  assert.equal(sent(), 1);
  assert.deepEqual(calls.at(-1).params.arguments, { title: 'عنوان' });
  assert.ok(!JSON.stringify(await live.get()).includes(TOKEN));

  const res = await app.inject({ url: `/api/projects/${pid}/workflows/${live.wid}/export`, headers: { host: 'localhost:3400' } });
  assert.ok(!res.rawPayload.includes(TOKEN));
});

test('connections are checked, and a token never follows a redirect', async () => {
  const wrong = await connect({ secrets: { token: 'other-token' } });
  assert.match((await call('GET', `/projects/${pid}/connections/${wrong.id}/explore`)).body.message, /رفضت المصادقة/);
  const moved = await connect({ baseUrl: `${origin}/moved` });
  const before = calls.length;
  assert.match((await call('GET', `/projects/${pid}/connections/${moved.id}/explore`)).body.message, /يحوّل إلى عنوان آخر/);
  assert.equal(calls.length, before);
  assert.match((await connect({ service: 'github', type: 'basic', settings: { username: 'x' } })).message, /لا تعمل مع GitHub/);
  const db = { type: 'database', service: 'postgres', baseUrl: '', secrets: { password: 'pw-S3cret' } };
  assert.match((await connect({ ...db, settings: { host: 'https://x/y', database: 'd', username: 'u' } })).message, /اسم الخادم وحده/);
  const pg = await connect({ ...db, settings: { host: '127.0.0.1', port: '1', database: 'd', username: 'u' } });
  assert.ok(!JSON.stringify(pg).includes('S3cret'));
  assert.match((await call('GET', `/projects/${pid}/connections/${pg.id}/explore`)).body.message, /رفض الاتصال/);
  assert.match((await call('PUT', `/projects/${pid}/connections/${pg.id}`, { name: 'x', ...db, settings: { host: 'evil.test', port: '1', database: 'd', username: 'u' }, secrets: {} })).body.message, /اكتب المفتاح من جديد/);
  const meta = { type: 'database', service: 'postgres', baseUrl: '', settings: { host: '169.254.169.254', database: 'd', username: 'u' } };
  assert.match((await call('GET', `/projects/${pid}/connections/${(await connect(meta)).id}/explore`)).body.message, /محجوز/);
  const [plain] = await upload('x.db', Buffer.from('ليس قاعدة'));
  const fake = await connect({ type: 'database', service: 'sqlite', baseUrl: '', settings: { fileId: plain.id }, secrets: {} });
  assert.match((await call('GET', `/projects/${pid}/connections/${fake.id}/explore`)).body.message, /ليس قاعدة بيانات SQLite/);
  // A connection of one service does not serve the component of another.
  assert.match((await tryIt(make('mcp-gmail', { connectionId: wrong.id, tool: 'x' }))).message, /لا يناسب/);
});

// Real servers, when their address is given: AGENIX_TEST_DB="postgres=host mysql=host", password pw-S3cret.
for (const [name, host] of (process.env.AGENIX_TEST_DB ?? '').split(' ').filter(Boolean).map((p) => p.split('='))) {
  test(`a real ${name} server`, async () => {
    const [database, username] = name === 'mysql' ? ['shop', 'root'] : ['postgres', 'postgres'];
    const db = (over, password = 'pw-S3cret') => connect({ type: 'database', service: name, baseUrl: '', settings: { host, database, username, ssl: name === 'mysql' ? 'require' : 'disable', ...over }, secrets: { password } });
    const link = await db();
    const write = (sql) => agent('ك', [], { components: [make('mcp-database', { connectionId: link.id, access: 'write', sql })] });
    for (const sql of ['create table if not exists "o" (id int, n varchar(50))'.replaceAll('"', name === 'mysql' ? '`' : '"'), "insert into o values ({{المدخل الأولي}}, '{{النتيجة}}')"]) {
      const a = write(sql); const live = await start([a], 'live', '7');
      await approve(live, a, "ن'ص");
      const run = await live.get(); assert.equal(run.state, 'done', JSON.stringify(run.steps[a.id].actions));
    }
    const { body } = await call('GET', `/projects/${pid}/connections/${link.id}/explore`);
    assert.deepEqual(body.tables.find((t) => t.name === 'o')?.columns.map((c) => c.name), ['id', 'n'], JSON.stringify(body));
    const reader = agent('ق', [], { components: [make('mcp-database', { connectionId: link.id, sql: 'select * from o where id = {{المدخل الأولي}} limit {{المدخل الأولي}}' })] });
    const run = await (await start([reader], 'test', '7')).get();
    assert.deepEqual(JSON.parse(run.steps[reader.id].attempts[0].components[0].result.output.response.text)[0], { id: 7, n: "ن'ص" });
    for (const sql of ['drop table o', 'insert into o values (1, 1)']) assert.match((await tryIt(make('mcp-database', { connectionId: link.id, sql }))).message, /للقراءة فقط/);
    // MySQL remembers a password after one encrypted login, and then takes it without encryption too.
    if (name === 'mysql') { const a = write('flush privileges'); const live = await start([a], 'live', '7'); await approve(live, a, 'ن'); assert.equal((await live.get()).state, 'done'); }
    for (const [over, password, reason] of [[{ ssl: name === 'mysql' ? 'disable' : 'require' }, undefined, /تشفير/], [{}, 'wrong', /كلمة المرور غير صحيحة/], [{ database: 'nope' }, undefined, /غير موجودة/], [{ host: 'no-such-host.invalid' }, undefined, /اسم الخادم غير موجود/]]) assert.match((await call('GET', `/projects/${pid}/connections/${(await db(over, password)).id}/explore`)).body.message, reason);
  });
}
