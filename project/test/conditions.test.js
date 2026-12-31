import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { compare, conditionMissing, describeRule, newRule, toNumber } from '../src/domain/conditions.js';
import { fillTemplates } from '../src/domain/templates.js';
import { measure, pick } from '../src/engine/conditions.js';

let app; let dataDir; let server; let origin; let pid; let fileId;
const got = [];
before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      if (req.method === 'POST') got.push(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ total: 3, orders: [{ s: 'متأخر', n: 5 }, { s: 'جيد', n: 2 }, { s: 'متأخر', n: null }] }));
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${server.address().port}`;
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
  const form = new FormData();
  form.append('f', new Blob(['الاسم,الدرجة\nأ,40\nب,٥٥\nج,90\nد,\n']), 'marks.csv');
  const req = new Request('http://x', { method: 'POST', body: form });
  const res = await app.inject({ method: 'POST', url: `/api/projects/${pid}/files`, payload: Buffer.from(await req.arrayBuffer()), headers: { host: 'localhost', 'content-type': req.headers.get('content-type') } });
  fileId = res.json()[0].id;
});
after(async () => { await app.close(); server.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let body = res.body;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
const agent = (name, agentIds = [], over = {}) => ({
  id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto',
  components: [], inputs: { initial: !agentIds.length, agentIds }, position: { x: 0, y: 0 }, ...over,
});
const rule = (over) => ({ ...newRule(), ...over });
const marks = (over) => rule({ subject: 'table', fileId, sheet: 'marks.csv', op: 'gt', ...over });
const branch = (label, rules, match = 'all') => ({ id: randomUUID(), label, match, rules: [].concat(rules) });
const condition = (from, branches, over = {}) => ({
  id: randomUUID(), name: 'شرط', kind: 'rules', inputs: { initial: false, agentIds: [from] }, branches, elseLabel: 'غير ذلك', position: { x: 0, y: 0 }, ...over,
});
const on = (c, b) => `${c.id}/${b.id ?? b}`;
async function setup(agents, conditions, text = 'مقهى') {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  const saved = await call('PUT', url, { revision: 1, name: 'آلية', description: '', input: { ...w.input, text }, report: w.report, agents, conditions });
  const start = async (mode) => {
    const created = await call('POST', `${url}/runs`, { mode });
    const at = `${url}/runs/${created.body.id}`;
    const go = async (single = false) => JSON.parse((await call('POST', `${at}/advance`, { single })).body.trim().split('\n').at(-1)).run;
    return { created, go, step: (n, action, body) => call('POST', `${at}/steps/${n.id}/${action}`, body) };
  };
  return { saved, start, url };
}
const st = (run, ...nodes) => nodes.map((n) => run.steps[n.id].status);

test('numbers are understood as people write them', () => {
  assert.deepEqual(['٩١', '1,250.5', '60%', ' 7 ', '', 'abc', null, '1e9'].map(toNumber), [91, 1250.5, 60, 7, null, null, null, null]);
  assert.equal(compare('60', 'eq', '٦٠'), true);
  assert.equal(compare('نعم ', 'eq', 'نعم'), true);
  assert.equal(compare('abc', 'gt', '5'), null);
});

test('measures match an independent count, leaving out missing values', () => {
  const rows = [{ g: '40' }, { g: '٥٥' }, { g: 90 }, { g: '' }];
  const m = (over) => measure(rule({ column: 'g', ...over }), rows);
  assert.equal(m({ measure: 'rows' }).value, 4);
  assert.equal(m({ measure: 'rows', where: { column: 'g', op: 'lt', value: '60' } }).value, 2);
  assert.equal(m({ measure: 'percent', where: { column: 'g', op: 'lt', value: '60' } }).value, 50);
  assert.deepEqual(m({ measure: 'avg' }), { value: 61.67, left: 1, note: 'استُبعدت قيم ناقصة أو غير رقمية: 1' });
  assert.deepEqual(['sum', 'min', 'max'].map((x) => m({ measure: x }).value), [185, 40, 90]);
  assert.equal(pick({ a: [{ b: 1 }, { b: 2 }] }, 'a.1.b'), 2);
  assert.equal(pick({ a: [1, 2] }, 'a.length'), 2);
  assert.equal(pick({}, 'constructor.name'), undefined);
});

test('rules read as sentences and say what is missing', () => {
  assert.equal(describeRule(marks({ where: { column: 'الدرجة', op: 'lt', value: '60' }, value: '10' })), 'عدد الصفوف (فيها «الدرجة» أقل من 60) أكبر من 10');
  const c = condition(randomUUID(), [branch('ص', marks({ value: 'كثير' }))]);
  assert.deepEqual(conditionMissing(c), ['قيمة المقارنة في مسار «ص»']);
});

test('one path runs, the others are skipped, and paths can meet again', async () => {
  const a = agent('أ');
  const low = branch('متعثرون', marks({ where: { column: 'الدرجة', op: 'lt', value: '60' }, value: '1' }));
  const c = condition(a.id, [low]);
  const yes = agent('خطة', [on(c, low)]);
  const no = agent('تميز', [on(c, 'else')]);
  const deep = agent('بعد التميز', [no.id]);
  const join = agent('تقرير', [yes.id, no.id]);
  const run = await (await setup([a, yes, no, deep, join], [c])).start('live');
  const end = await run.go();
  assert.equal(end.state, 'done');
  assert.deepEqual(st(end, a, c, yes, no, deep, join), ['done', 'done', 'done', 'skipped', 'skipped', 'done']);
  const { decision } = end.steps[c.id].attempts[0];
  assert.deepEqual([decision.label, decision.checks[0].rules[0].actual], ['متعثرون', '2']);
  assert.deepEqual(end.steps[yes.id].attempts[0].received, [{ id: a.id, name: 'أ', text: end.steps[a.id].approvedOutput }]);
  assert.deepEqual(end.steps[join.id].attempts[0].received.map((r) => r.id), [yes.id]);
});

test('paths are tried in order, and a condition may follow another', async () => {
  const a = agent('أ');
  const first = branch('1', rule({ value: 'مقهى' }));
  const second = branch('2', rule({ op: 'notEmpty' }));
  const c = condition(a.id, [first, second]);
  const inner = branch('داخلي', [rule({ value: 'غير موجود' }), rule({ value: 'مقهى' })], 'any');
  const c2 = condition(on(c, first), [inner]);
  const c3 = condition(on(c, second), [inner]);
  const x = agent('س', [on(c2, inner)]);
  const y = agent('ص', [on(c3, inner)]);
  const end = await (await (await setup([a, x, y], [c, c2, { ...c3, branches: [branch('z', rule({ value: 'q' }))], id: c3.id }].slice(0, 2).concat([{ ...c3, branches: [{ ...inner }] }]))).start('test')).go();
  assert.deepEqual(st(end, c, c2, c3, x, y), ['done', 'done', 'skipped', 'done', 'skipped']);
  assert.equal(end.steps[x.id].attempts[0].received[0].id, a.id);
});

test('values from an API response', async () => {
  const get = { id: randomUUID(), type: 'http', config: { connectionId: null, method: 'GET', url: `${origin}/o`, query: [], headers: [], bodyType: 'none', body: '', form: [] } };
  const a = agent('أ', [], { components: [get] });
  const late = (over) => rule({ subject: 'list', componentId: get.id, path: 'orders', where: { column: 's', op: 'eq', value: 'متأخر' }, op: 'eq', value: '2', ...over });
  const b = branch('ن', [late(), rule({ subject: 'field', componentId: get.id, path: 'total', op: 'eq', value: '3' }), late({ measure: 'sum', column: 'n', value: '5' })]);
  const c = condition(a.id, [b]);
  const end = await (await (await setup([a], [c])).start('test')).go();
  assert.equal(end.steps[c.id].branchId, b.id, JSON.stringify(end.events));
});

test('a value that cannot be computed stops the run instead of taking "otherwise"', async () => {
  const a = agent('أ');
  for (const [bad, why] of [[marks({ measure: 'avg', column: 'العمر', value: '1' }), /العمر/], [marks({ measure: 'avg', column: 'الاسم', value: '1' }), /لا توجد أرقام/], [marks({ fileId: randomUUID(), value: '1' }), /حُذف/]]) {
    const c = condition(a.id, [branch('ن', bad)]);
    const end = await (await (await setup([a], [c])).start('live')).go();
    assert.equal(end.state, 'failed');
    assert.match(end.steps[c.id].attempts[0].error, why);
  }
});

test('the user decides in a live run; a test takes the first path and can try the others', async () => {
  const a = agent('أ');
  const b = branch('نعم', []);
  const c = condition(a.id, [b], { kind: 'user', elseLabel: 'لا' });
  const yes = agent('ن', [on(c, b)]);
  const no = agent('ل', [on(c, 'else')]);
  const w = await setup([a, yes, no], [c]);
  const live = await w.start('live');
  assert.equal((await live.go()).state, 'awaiting');
  assert.equal((await live.step(c, 'approve', { output: 'x', resend: false })).status, 400);
  assert.equal((await live.step(c, 'choose', { branchId: 'nope' })).status, 400);
  await live.step(c, 'choose', { branchId: 'else' });
  assert.deepEqual(st(await live.go(), yes, no), ['skipped', 'done']);
  assert.equal((await live.step(c, 'choose', { branchId: b.id })).status, 400);

  const trial = await w.start('test');
  assert.deepEqual(st(await trial.go(), yes, no), ['done', 'skipped']);
  const changed = (await trial.step(c, 'choose', { branchId: 'else' })).body;
  assert.deepEqual(st(changed, yes, no), ['stale', 'stale']);
  assert.deepEqual(st(await trial.go(), yes, no), ['skipped', 'done']);
});

test('repeating a card before a condition decides again', async () => {
  const a = agent('أ', [], { mode: 'approval' });
  const b = branch('نعم', rule({ value: 'نعم' }));
  const c = condition(a.id, [b]);
  const yes = agent('ن', [on(c, b)]);
  const run = await (await setup([a, yes], [c])).start('live');
  await run.go();
  await run.step(a, 'approve', { output: 'نعم', resend: false });
  assert.deepEqual(st(await run.go(), yes), ['done']);
  await run.step(a, 'retry');
  await run.go();
  await run.step(a, 'approve', { output: 'كلا', resend: false });
  assert.deepEqual(st(await run.go(), yes), ['skipped']);
});

test('broken structures are refused', async () => {
  const a = agent('أ');
  const b = branch('ن', rule({ value: 'x' }));
  const c = condition(a.id, [b]);
  const cases = [
    [[a, agent('ب', [c.id])], [c]], [[a, agent('ب', [`${c.id}/${randomUUID()}`])], [c]], [[a, agent('ب', [`${a.id}/else`])], [c]],
    [[{ ...a, inputs: { initial: false, agentIds: [on(c, b)] } }], [c]], [[a], [{ ...c, inputs: { initial: true, agentIds: [a.id] } }]],
  ];
  for (const [agents, conditions] of cases) assert.equal((await setup(agents, conditions)).saved.status, 400);
  const incomplete = await setup([a], [condition(a.id, [branch('ن', rule({}))])]);
  assert.equal(incomplete.saved.status, 200);
  assert.equal((await incomplete.start('test')).created.status, 400);
});

test('the approved text goes into the request, safely', async () => {
  const text = 'سطر "أول"\nو{{المدخل الأولي}}\\';
  const base = { method: 'POST', bodyType: 'json', query: [], form: [], body: '{"a":"قبل {{النتيجة}}","b":{{ النتيجة }},"c":"\\"{{المدخل الأولي}}"}' };
  assert.deepEqual(JSON.parse(fillTemplates(base, { result: text, input: 'م' }).body), { a: `قبل ${text}`, b: text, c: '"م' });
  assert.throws(() => fillTemplates(base, { input: 'م' }), /النتيجة/);

  const post = { id: randomUUID(), type: 'http', config: { connectionId: null, method: 'POST', url: `${origin}/o`, query: [], headers: [], bodyType: 'json', body: '{"t":"{{النتيجة}}"}', form: [] } };
  const a = agent('أ', [], { components: [post] });
  const run = await (await setup([a], [])).start('live');
  await run.go();
  await run.step(a, 'approve', { output: text, resend: false });
  assert.deepEqual(got.map((g) => JSON.parse(g)), [{ t: text }]);
});
