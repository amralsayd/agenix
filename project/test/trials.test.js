import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { differences } from '../src/components/cases.js';
import { jsonIn } from '../src/components/tables.js';
import { loadConfig } from '../src/config.js';
import { hiddenBy, newRule } from '../src/domain/conditions.js';
import { sameDesign } from '../src/domain/graph.js';
import { pathNotes } from '../src/domain/run.js';
import { fileProblem, guessColumn } from '../src/domain/tables.js';
import { typesOf } from '../src/storage/file-content.js';

let app; let dataDir; let pid; let server; let origin; let reply = { data: [{ id: 1, n: 5 }] };
before(async () => {
  server = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply)));
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${server.address().port}`;
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
});
after(async () => { await app.close(); server.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload, headers = {}) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400', ...headers } });
  let { body } = res;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
async function upload(name, text) {
  const mark = 'xx';
  const { body } = await call('POST', `/projects/${pid}/files`, `--${mark}\r\ncontent-disposition: form-data; name="files"; filename="${name}"\r\ncontent-type: text/csv\r\n\r\n${text}\r\n--${mark}--\r\n`, { 'content-type': `multipart/form-data; boundary=${mark}` });
  return body[0];
}
const position = { x: 0, y: 0 };
const part = (type, config) => ({ id: randomUUID(), type, config });
const agent = (name, from = [], components = [], over = {}) => ({
  id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components,
  inputs: { initial: !from.length, agentIds: from }, position, ...over,
});
const textRule = (op, value) => ({ ...newRule(), op, value });
const condition = (name, from, ...branches) => ({
  id: randomUUID(), name, kind: 'rules', inputs: { initial: false, agentIds: [from] }, elseLabel: 'غير ذلك', position,
  branches: branches.map(([label, ...rules]) => ({ id: randomUUID(), label, match: 'all', rules })),
});
const via = (c, i) => `${c.id}/${c.branches[i]?.id ?? 'else'}`;
async function flow(agents, conditions = [], text = 'مدخل') {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  let { revision } = w;
  const save = async () => {
    const put = await call('PUT', url, { revision, name: 'آلية', description: '', input: { ...w.input, text }, report: w.report, agents, conditions });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    revision = put.body.revision;
  };
  await save();
  const start = async (options) => {
    const made = await call('POST', `${url}/runs`, { mode: 'test', ...options });
    if (made.status !== 201) return made;
    const at = `${url}/runs/${made.body.id}`;
    const go = async () => JSON.parse((await call('POST', `${at}/advance`, { single: false })).body.trim().split('\n').at(-1)).run;
    return { go, step: (id, action, body) => call('POST', `${at}/steps/${id}/${action}`, body) };
  };
  return { url, save, start };
}
const resultOf = (run, id, i = 0) => run.steps[id].attempts.at(-1).components[i].result;
const states = (run) => Object.fromEntries(run.paths.results.map((r) => {
  const c = run.workflow.conditions.find((x) => x.id === r.conditionId);
  return [`${c.name}/${c.branches.find((b) => b.id === r.branchId)?.label ?? 'غير ذلك'}`, r.state];
}));

test('column types: numbers, dates, text, and values that do not belong', () => {
  const rows = Array.from({ length: 20 }, (_, i) => [String(i), `2026-01-${String(i + 1).padStart(2, '0')}`, `س${i}`, '']);
  rows[3][0] = 'غائب';
  assert.deepEqual(typesOf({ columns: ['أ', 'ب', 'ج', 'د'], rows }), [{ type: 'number', odd: 1 }, { type: 'date', odd: 0 }, { type: 'text', odd: 0 }, { type: 'empty', odd: 0 }]);
  assert.deepEqual(typesOf({ columns: ['أ'], rows: [['٦٠'], ['x']] })[0], { type: 'text', odd: 0 });
});

test('a template is filled from tables and inputs, and refuses unknown names', async () => {
  const file = await upload('t.csv', 'الاسم,الدرجة\nسعد,90\nمنى,80');
  const files = part('files', { fileIds: [file.id] });
  const table = { id: file.id, sheet: 't.csv' };
  const value = (name, show, column = '') => ({ name, table, show, column });
  const template = part('template', { name: 'رسالة', text: 'الأول {{ الأول }} من {{العدد}}: {{الكل}} | {{المدخل الأولي}}\n{{ج}}', values: [value('الأول', 'cell', 'الاسم'), value('العدد', 'count'), value('الكل', 'list', 'الاسم'), value('ج', 'table')] });
  const a = agent('أ', [], [files, template]);
  const b = agent('ب', [a.id]);
  const w = await flow([a, b]);
  const run = await (await w.start()).go();
  assert.equal(run.state, 'done');
  assert.equal(resultOf(run, a.id, 1).output.text, 'الأول سعد من 2: سعد، منى | مدخل\n| الاسم | الدرجة |\n| --- | --- |\n| سعد | 90 |\n| منى | 80 |');
  assert.equal(run.steps[a.id].attempts[0].components[1].final, true);
  template.config.text = 'أهلاً {{مجهول}}';
  await w.save();
  assert.match((await w.start()).body.message, /قالب نص/);
});

test('fields are taken from JSON inside text; a test falls back to the example, a live run does not', async () => {
  assert.deepEqual([jsonIn('{"a":1}'), jsonIn('إليك:\n```json\n{"a":2}\n```'), jsonIn('قبل {"a":3} بعد'), jsonIn('لا شيء {'), jsonIn('5')], [{ a: 1 }, { a: 2 }, { a: 3 }, null, null]);
  const extract = part('extract', { name: 'حقول', from: 'received', table: { id: '', sheet: '' }, fields: [{ field: 'user.name', name: 'الاسم' }, { field: 'score', name: 'الدرجة' }], sample: '' });
  const a = agent('أ', [], [extract]);
  const w = await flow([a], [], 'النتيجة {"user":{"name":"سعد"},"score":7}');
  const run = await (await w.start({ mode: 'live' })).go();
  assert.deepEqual(resultOf(run, a.id).output.rows, [['سعد', 7]]);

  const first = agent('كاتب');
  extract.config.sample = '{"user":{"name":"مثال"},"score":70}';
  const reader = agent('قارئ', [first.id], [extract]);
  const check = condition('كم', reader.id, ['ناجح', { ...newRule(), subject: 'table', fileId: extract.id, measure: 'max', column: 'الدرجة', op: 'gte', value: '60' }]);
  const w2 = await flow([first, reader, agent('بعد', [via(check, 0)])], [check]);
  const safe = await (await w2.start()).go();
  assert.equal(safe.state, 'done', JSON.stringify(safe.events.at(-1)));
  assert.match(resultOf(safe, reader.id).message, /نص المثال/);
  assert.equal(safe.steps[check.id].attempts[0].decision.label, 'ناجح');
  const live = await (await w2.start({ mode: 'live' })).go();
  assert.equal(live.state, 'failed');
  assert.match(live.steps[reader.id].attempts[0].error, /ليس فيه JSON/);
});

test('saved cases keep their inputs and show what an edit changed', async () => {
  const file = await upload('c.csv', 'ص,د\nأ,50\nأ,70\nب,90');
  const get = part('http', { connectionId: null, method: 'GET', url: origin, query: [], headers: [], bodyType: 'none', body: '', form: [] });
  const group = part('group', { name: 'متوسط', table: { id: file.id, sheet: 'c.csv' }, by: ['ص'], measures: [{ name: 'م', measure: 'avg', column: 'د', where: null }] });
  const rows = part('rows', { name: 'رد', table: { id: get.id, sheet: 'data' }, fields: [{ field: 'n', name: '' }] });
  const a = agent('أ', [], [get, group, rows]);
  const { url } = await flow([a]);
  const save = (component, name) => call('POST', `${url}/cases`, { name, component, related: a.components });
  const check = async (component) => (await call('POST', `${url}/cases/check`, { component })).body;
  const kept = await save(group, 'أساس');
  assert.equal(kept.status, 201, JSON.stringify(kept.body));
  assert.deepEqual((await check(group)).map((c) => c.pass), [true]);
  const edited = structuredClone(group);
  edited.config.measures[0].measure = 'max';
  const [broken] = await check(edited);
  assert.deepEqual([broken.pass, broken.changes], [false, ['الصف 1، «م»: 70 بدل 60']]);
  assert.equal((await call('PUT', `${url}/cases/${kept.body.id}`, { component: edited })).status, 200);
  assert.equal((await check(edited))[0].pass, true);
  assert.equal((await check(group))[0].pass, false);

  await save(rows, 'رد محفوظ'); // the service may answer differently later; the case must not
  reply = { data: [{ id: 1, n: 6 }] };
  assert.equal((await check(rows))[0].pass, true);
  const moved = structuredClone(rows); moved.config.table.id = randomUUID();
  assert.match((await check(moved))[0].changes.join(' '), /مصدر لم يكن/);
  assert.match((await save(get, 'x')).body.message, /أدوات البيانات/);
  assert.equal((await call('DELETE', `${url}/cases/${kept.body.id}`)).status, 204);
  assert.equal((await call('GET', `${url}/cases`)).body.length, 1);
  assert.deepEqual(differences({ columns: ['أ'], rows: [[1]], rowCount: 1 }, { columns: ['ب'], rows: [], rowCount: 0 }), ['أعمدة اختفت: أ', 'أعمدة جديدة: ب', 'عدد الصفوف: 0 بدل 1']);
});

test('one agent alone: earlier results are reused, a closed path is opened, nothing else runs', async () => {
  const a = agent('أ');
  const x = condition('ش', a.id, ['نعم', textRule('contains', 'زرافة')]);
  const yes = agent('نعم', [via(x, 0)]);
  const no = agent('لا', [via(x, 1)]);
  const end = agent('نهاية', [yes.id, no.id]);
  const w = await flow([a, yes, no, end], [x]);
  assert.match((await w.start({ mode: 'live', only: no.id })).body.message, /لا توجد نتائج سابقة/);
  const cold = await (await w.start({ only: yes.id })).go(); // no earlier run: what comes before it is tried first
  assert.equal(cold.state, 'done');
  assert.deepEqual([a, yes, no, end].map((n) => cold.steps[n.id].status), ['done', 'done', 'pending', 'pending']);
  const full = await (await w.start()).go();
  assert.equal(full.steps[yes.id].status, 'skipped');
  no.systemPrompt = 'تعليمات جديدة';
  await w.save();
  const warm = await (await w.start({ only: no.id })).go();
  assert.deepEqual([warm.state, warm.steps[a.id].attempts.length, warm.steps[no.id].attempts.length, warm.steps[end.id].status], ['done', 1, 1, 'pending']);
  assert.equal(warm.steps[a.id].attempts[0].startedAt, full.steps[a.id].attempts[0].startedAt);
  const opened = await (await w.start({ only: yes.id })).go();
  assert.equal(opened.steps[yes.id].status, 'done');
  assert.equal(opened.steps[a.id].attempts.length, 1);
  assert.equal((await w.start({ only: randomUUID() })).status, 400);

  const last = (await call('GET', `${w.url}/last`)).body;
  assert.equal(last[no.id].node.systemPrompt, 'تعليمات جديدة');
  const out = async () => (await call('GET', `/projects/${pid}/outcomes`)).body[w.url.split('/').at(-1)];
  assert.deepEqual([(await out()).state, (await out()).changed], ['done', true]);
});

test('every path is tried once, nested ones and failing ones included', async () => {
  const a = agent('أ');
  const outer = condition('خارجي', a.id, ['س', textRule('contains', 'زرافة')], ['ص', textRule('contains', 'فيل')]);
  const mid = agent('وسط', [via(outer, 0)]);
  const inner = condition('داخلي', mid.id, ['ع', textRule('contains', 'قرد')]);
  const bad = agent('خاسر', [via(outer, 1)], [], { systemPrompt: '[[fail]]' });
  const ends = [agent('١', [via(inner, 0)]), agent('٢', [via(inner, 1)]), agent('٣', [via(outer, 2)])];
  const w = await flow([a, mid, bad, ...ends], [outer, inner]);
  const run = await (await w.start({ allPaths: true })).go();
  assert.equal(run.state, 'done');
  assert.deepEqual(states(run), { 'خارجي/غير ذلك': 'ok', 'خارجي/ص': 'failed', 'خارجي/س': 'ok', 'داخلي/غير ذلك': 'ok', 'داخلي/ع': 'ok' });
  assert.match(run.paths.results.find((r) => r.state === 'failed').error, /فشل مقصود/);
  assert.equal(run.steps[a.id].attempts.length, 1);
  const last = (await call('GET', `${w.url}/last`)).body;
  assert.deepEqual([a, mid, bad, ...ends, outer, inner].map((n) => last[n.id].status), ['done', 'done', 'failed', 'done', 'done', 'done', 'done', 'done']);
  assert.equal((await w.start({ allPaths: true, mode: 'live' })).status, 400);
});

test('a failure on one path does not hide the paths of a later condition', async () => {
  const a = agent('أ');
  const x = condition('أول', a.id, ['س', textRule('contains', 'زرافة')]);
  const bad = agent('خاسر', [via(x, 0)], [], { systemPrompt: '[[fail]]' });
  const good = agent('سليم', [via(x, 1)]);
  const merge = agent('جامع', [bad.id, good.id]);
  const y = condition('ثان', merge.id, ['ع', textRule('contains', 'قرد')]);
  const w = await flow([a, bad, good, merge, agent('٤', [via(y, 0)])], [x, y]);
  assert.deepEqual(states(await (await w.start({ allPaths: true })).go()), { 'أول/غير ذلك': 'ok', 'ثان/غير ذلك': 'ok', 'ثان/ع': 'ok', 'أول/س': 'failed' });
  const doomed = agent('أ', [], [], { systemPrompt: '[[fail]]' });
  const z = condition('ش', doomed.id, ['س', textRule('contains', 'x')]);
  const stuck = await (await (await flow([doomed, agent('ب', [via(z, 0)])], [z])).start({ allPaths: true })).go();
  assert.equal(stuck.state, 'failed');
});

test('notes on paths: loose ones, and ones that can never be taken', () => {
  const a = agent('أ');
  const count = (op, value) => ({ ...newRule(), subject: 'table', fileId: 'f', measure: 'rows', op, value });
  const c = condition('ش', a.id, ['كثير', count('gte', '5')], ['أكثر', count('gt', '12')], ['قليل', count('gt', '0')]);
  assert.equal(hiddenBy(c, c.branches[1]).label, 'كثير');
  assert.equal(hiddenBy(c, c.branches[2]), null);
  const notes = pathNotes({ agents: [a, agent('ب', [via(c, 0)])], conditions: [c] }).map((n) => n.problem);
  assert.equal(notes.length, 4);
  assert.match(notes.join(' '), /«أكثر» لن يُختار/);
  assert.match(pathNotes({ agents: [a], conditions: [c] })[0].problem, /أي مسار/);
  assert.equal(hiddenBy(condition('ش', a.id, ['أ', count('gte', '5'), textRule('contains', 'x')], ['ب', count('gte', '6')]), c.branches[1]), null);
});

test('the operator\'s columns are matched to the wanted ones, in calculations and conditions', async () => {
  assert.equal(guessColumn('الدرجة', ['درجه', 'الاسم']), 'درجه');
  assert.equal(guessColumn('الدرجة', ['درجة أولى', 'درجة ثانية']), null);
  const sample = await upload('s.csv', 'المتعلم,الدرجة\nأ,10');
  const mine = await upload('m.csv', 'student,score,x\nسعد,40\nمنى,80');
  const ask = part('ask', { label: 'ملف', hint: '', accept: 'table', multiple: false, required: true, sampleIds: [sample.id] });
  const avg = part('group', { name: 'متوسط', table: { id: ask.id, sheet: '' }, by: [], measures: [{ name: 'م', measure: 'avg', column: 'الدرجة', where: null }] });
  const a = agent('أ', [], [ask, avg]);
  const c = condition('ش', a.id, ['عال', { ...newRule(), subject: 'table', fileId: ask.id, measure: 'max', column: 'الدرجة', op: 'gte', value: '80' }]);
  const w = await flow([a, agent('ب', [via(c, 0)])], [c]);
  const run = await w.start();
  assert.equal((await run.go()).state, 'input');
  const files = { [ask.id]: [mine.id] };
  assert.match((await run.step(a.id, 'provide', { files })).body.message, /أعمدة غير موجودة/);
  const ok = await run.step(a.id, 'provide', { files, mapping: { [ask.id]: [{ sheet: '', use: '', columns: { الدرجة: 'score' } }] } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const done = await run.go();
  assert.equal(done.state, 'done', JSON.stringify(done.events.at(-1)));
  assert.deepEqual(resultOf(done, a.id, 1).output.rows, [[60]]);
  assert.equal(done.steps[c.id].attempts[0].decision.label, 'عال');
  const meta = [{ kind: 'table', name: 'x', sheets: [{ name: 'Players', columns: ['n'] }, { name: 'Other', columns: ['z'] }] }];
  const needs = [{ ref: { sheet: 'اللاعبون' }, columns: ['اللاعب'] }];
  assert.match(fileProblem({ accept: 'table' }, meta, needs), /الورقة/);
  assert.equal(fileProblem({ accept: 'table' }, meta, needs, [{ sheet: 'اللاعبون', use: 'Players', columns: { اللاعب: 'n' } }]), null);
});

test('moving a card is not a change of design', () => {
  const a = agent('أ');
  const w = { input: { text: '', position }, agents: [a], conditions: [] };
  assert.equal(sameDesign(w, { ...w, agents: [{ ...a, position: { x: 9, y: 9 } }] }), true);
  assert.equal(sameDesign(w, { ...w, agents: [{ ...a, name: 'ب' }] }), false);
});
