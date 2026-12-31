import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { buildApp } from '../src/app.js';
import { rowsOf } from '../src/components/tables.js';
import { loadConfig } from '../src/config.js';
import { componentMissing } from '../src/domain/components.js';
import { setupProblems } from '../src/domain/run.js';

// A stand-in for reqres.in with the same shapes, so the tests need no internet.
const page = (data) => ({ page: 1, per_page: 12, total: data.length, total_pages: 1, data });
const USERS = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, email: `u${i + 1}@reqres.in`, first_name: `F${i + 1}`, last_name: `L${i + 1}`, avatar: 'x' }));
const COLOURS = USERS.map(({ id }) => ({ id, name: `c${id}`, year: 1999 + id, color: '#000000', pantone_value: '1' }));

let app; let dataDir; let config; let server; let origin; let project; let flow; let users;
const asked = [];
before(async () => {
  server = http.createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    asked.push({ method: req.method, url: req.url, body });
    const { pathname } = new URL(req.url, 'http://x');
    const answer = (status, data) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (req.method === 'POST') return answer(201, { ...JSON.parse(body), id: '124' });
    if (pathname === '/users') return answer(200, page(users));
    return pathname === '/unknown' ? answer(200, page(COLOURS)) : answer(404, {});
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${server.address().port}`;
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  config = await loadConfig(path.join(import.meta.dirname, '../config'));
  app = buildApp({ dataDir, delay: 0, config });
  project = (await call('POST', '/examples')).body;
  const all = (await call('GET', `/projects/${project.id}/workflows`)).body;
  const example = (await call('GET', `/projects/${project.id}/workflows/${all.find((w) => w.name.startsWith('5.')).id}`)).body;
  flow = await saved(example, (f) => { for (const a of f.agents) a.model = 'stand-in'; });
});
after(async () => { await app.close(); server.close(); await rm(dataDir, { recursive: true }); });
beforeEach(() => { users = USERS; asked.length = 0; });

async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let { body } = res;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
/** A copy of a workflow that talks to the stand-in service, changed by `edit`. */
async function saved(source, edit) {
  const { input, report, agents, conditions } = JSON.parse(JSON.stringify(source).replaceAll('https://reqres.in/api', origin));
  const next = { input, report, agents, conditions };
  edit(next);
  const { body: w } = await call('POST', `/projects/${project.id}/workflows`, { name: 'نسخة', description: '' });
  const put = await call('PUT', `/projects/${project.id}/workflows/${w.id}`, { revision: w.revision, name: 'نسخة', description: '', ...next });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  return put.body;
}
async function open(w, mode) {
  const created = await call('POST', `/projects/${project.id}/workflows/${w.id}/runs`, { mode });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const at = `/projects/${project.id}/workflows/${w.id}/runs/${created.body.id}`;
  return {
    go: async () => JSON.parse((await call('POST', `${at}/advance`, { single: false })).body.trim().split('\n').at(-1)).run,
    step: (id, action, body) => call('POST', `${at}/steps/${id}/${action}`, body),
  };
}
const named = (w, name) => w.agents.find((a) => a.name === name);
const table = (run, name) => {
  const { output } = Object.values(run.steps).flatMap((s) => s.attempts.at(-1)?.components ?? []).find((c) => c.result.output?.name === name).result;
  return output.rows.map((r) => Object.fromEntries(output.columns.map((c, i) => [c, r[i]])));
};
const errors = (run) => run.events.filter((e) => e.tone === 'error').map((e) => e.text).join(' ');

test('a reply becomes a table: nested fields, missing values, single records and wrong names', () => {
  const read = (place, fields, data) => rowsOf({ table: { sheet: place }, fields: fields.map((f) => (typeof f === 'string' ? { field: f, name: '' } : f)) }, data);
  const list = { a: { list: [{ id: 1, who: { city: 'س' }, on: true, tags: ['x'] }, { id: 2, who: {}, on: false, tags: [] }] } };
  const got = read('a.list', ['id', { field: 'who.city', name: 'المدينة' }, 'on', 'tags'], list);
  assert.deepEqual(got.rows, [{ id: 1, المدينة: 'س', on: 'true', tags: '["x"]' }, { id: 2, المدينة: null, on: 'false', tags: '[]' }]);
  assert.match(got.notes[0], /who\.city.*: 1/);
  assert.equal(got.attention, true);
  assert.deepEqual(read('', ['id'], { id: 7 }).rows, [{ id: 7 }]);
  assert.deepEqual(read('', ['القيمة'], [3, 4]).rows, [{ القيمة: 3 }, { القيمة: 4 }]);
  assert.deepEqual(read('data', ['id'], { data: [] }).rows, []);
  assert.throws(() => read('data', ['nme'], { data: [{ name: 'x' }] }), /nme.*المتاحة: name/);
  assert.throws(() => read('rows', ['id'], { data: [] }), /rows.*غير موجود/);
  assert.throws(() => read('page', ['id'], { page: 1 }), /ليست? قائمة/);
});

test('the API example, safe test: requests, parses and joins, and sends nothing', async () => {
  const run = await (await open(flow, 'test')).go();
  assert.equal(run.state, 'done', errors(run));
  assert.deepEqual(asked.map((r) => `${r.method} ${r.url}`), ['GET /users?per_page=12', 'GET /unknown?per_page=12']);
  assert.deepEqual(table(run, 'المستخدمون'), USERS.map((u) => ({ الرقم: u.id, 'الاسم الأول': u.first_name, 'اسم العائلة': u.last_name, البريد: u.email })));
  const expected = COLOURS.filter((c) => c.year >= 2005).sort((a, b) => b.year - a.year);
  assert.deepEqual(table(run, 'الأحدث أولاً').map((r) => [r['الرقم'], r['اللون'], r['السنة']]), expected.map((c) => [c.id, c.name, c.year]));
  assert.equal(run.steps[named(flow, 'منبّه غياب البيانات').id].status, 'skipped');
});

test('the API example, live: the request leaves once, after approval, with the approved text', async () => {
  const live = await open(flow, 'live');
  const waiting = await live.go();
  assert.equal(waiting.state, 'awaiting', errors(waiting));
  assert.equal(asked.filter((r) => r.method === 'POST').length, 0);
  const { id, components: [part] } = named(flow, 'مُنشئ السجل');
  const { body: run } = await live.step(id, 'approve', { output: 'Iris "Lead"', resend: false });
  assert.equal(run.state, 'done', errors(run));
  assert.deepEqual(asked.filter((r) => r.method === 'POST').map((r) => JSON.parse(r.body)), [{ name: 'Agenix demo', job: 'Iris "Lead"' }]);
  assert.equal(JSON.parse(run.steps[id].actions[part.id].result.output.response.text).id, '124');
});

test('an empty reply takes the other path, and a refused request stops the run', async () => {
  users = [];
  const run = await (await open(flow, 'test')).go();
  assert.equal(run.state, 'done', errors(run));
  assert.equal(run.steps[named(flow, 'منبّه غياب البيانات').id].status, 'done');
  assert.equal(asked.length, 1);
  const lost = await saved(flow, (f) => { named(f, 'جالب المستخدمين').components[0].config.url = `${origin}/users/23`; });
  const failed = await (await open(lost, 'test')).go();
  assert.equal(failed.state, 'failed');
  assert.match(errors(failed), /404/);
});

test('the order of components does not matter, and trying one fetches its reply', async () => {
  const turned = await saved(flow, (f) => { named(f, 'جالب المستخدمين').components.reverse(); });
  const run = await (await open(turned, 'test')).go();
  assert.equal(run.state, 'done', errors(run));
  const related = flow.agents.flatMap((a) => a.components);
  const attempt = (component) => call('POST', `/projects/${project.id}/components/try`, { component, related });
  const { body } = await attempt(related.find((c) => c.config.name === 'الأحدث أولاً'));
  assert.equal(body.output.rowCount, 7, JSON.stringify(body));
  asked.length = 0;
  const sending = related.find((c) => c.config.method === 'POST');
  const reading = { id: randomUUID(), type: 'rows', config: { name: 'ر', table: { id: sending.id, sheet: '' }, fields: [{ field: 'id', name: '' }] } };
  assert.equal((await attempt(reading)).body.status, 'error');
  assert.equal(asked.length, 0);
});

test('an unfinished reply table is reported before running', () => {
  const broken = structuredClone(flow);
  const part = named(broken, 'جالب المستخدمين').components[1];
  part.config.fields = [{ field: 'id', name: 'س' }, { field: 'email', name: 'س' }];
  assert.equal(componentMissing(part), 'اسم عمود مكرر');
  part.config.fields = [];
  assert.equal(componentMissing(part), 'لم تُختر الأعمدة');
  assert.match(JSON.stringify(setupProblems(broken, config.models, 'test')), /تحويل الرد إلى جدول/);
});
