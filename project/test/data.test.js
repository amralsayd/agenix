import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATALOGUE } from '../src/domain/components.js';
import { setupProblems } from '../src/domain/run.js';
import { columnsAtDesign, tablesFor } from '../src/domain/tables.js';
import { calculate } from '../src/engine/calc.js';

let app; let dataDir; let config; let project; let flows; let files;
before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  config = await loadConfig(path.join(import.meta.dirname, '../config'));
  app = buildApp({ dataDir, delay: 0, config });
  project = (await call('POST', '/examples')).body;
  files = (await call('GET', `/projects/${project.id}/files`)).body;
  flows = await Promise.all((await call('GET', `/projects/${project.id}/workflows`)).body.map(async (w) => (await call('GET', `/projects/${project.id}/workflows/${w.id}`)).body));
  flows.sort((a, b) => a.name.localeCompare(b.name));
});
after(async () => { await app.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let body = res.body;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
const fileNamed = (name) => files.find((f) => f.name === name).id;
async function open(flow, mode = 'test') {
  const url = `/projects/${project.id}/workflows/${flow.id}/runs`;
  const created = await call('POST', url, { mode });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const at = `${url}/${created.body.id}`;
  return {
    go: async () => JSON.parse((await call('POST', `${at}/advance`, { single: false })).body.trim().split('\n').at(-1)).run,
    step: (id, action, body) => call('POST', `${at}/steps/${id}/${action}`, body),
  };
}
const asker = (flow) => { const agent = flow.agents.find((a) => a.components.some((c) => c.type === 'ask')); return [agent.id, agent.components.find((c) => c.type === 'ask')]; };
async function runWith(flow, name) {
  const run = await open(flow);
  const [aid, ask] = asker(flow);
  assert.equal((await run.go()).state, 'input');
  const given = await run.step(aid, 'provide', { files: { [ask.id]: [fileNamed(name)] } });
  assert.equal(given.status, 200, JSON.stringify(given.body));
  return run.go();
}
const table = (run, name) => {
  const { output } = Object.values(run.steps).flatMap((s) => s.attempts.at(-1)?.components ?? []).find((c) => c.result.output?.name === name).result;
  return output.rows.map((r) => Object.fromEntries(output.columns.map((c, i) => [c, r[i]])));
};
const T = (columns, ...rows) => ({ columns, rows: rows.map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))) });
const calc = (type, over, ...tables) => calculate({ id: randomUUID(), type, config: { ...CATALOGUE.find((c) => c.key === type).config, table: { id: 'x', sheet: '' }, ...over } }, tables);

test('each data tool gives the result worked out by hand', () => {
  const t = T(['ف', 'م', 'د'], ['أ', '1', '40'], ['أ', '2', '٦٠'], ['ب', '1', ''], ['ب', '2', '90'], ['ب', '2', '90']);
  const check = calc('check', { ranges: [{ column: 'د', min: '50', max: '' }] }, t);
  assert.deepEqual(check.rows.map((r) => [r['رقم الصف'], r['المشكلة']]), [[2, 'أقل من 50'], [4, 'قيمة فارغة'], [6, 'صف مكرر']]);
  assert.equal(calc('filter', { match: 'any', rules: [{ column: 'د', op: 'gt', value: '80' }, { column: 'ف', op: 'eq', value: 'أ' }] }, t).rows.length, 4);
  const group = calc('group', { by: ['ف'], measures: [{ name: 'متوسط', measure: 'avg', column: 'د', where: null }, { name: '', measure: 'rows', column: '', where: null }] }, t);
  assert.deepEqual(group.rows, [{ ف: 'أ', متوسط: 50, 'عدد الصفوف': 2 }, { ف: 'ب', متوسط: 90, 'عدد الصفوف': 3 }]);
  assert.match(group.notes[0], /: 1$/);
  const f = calc('formula', { name: 'ن', a: 'د', op: 'div', with: 'column', b: 'م', times: '10' }, t);
  assert.deepEqual(f.rows.map((r) => r['ن']), [400, 300, null, 450, 450]);
  assert.equal(calc('formula', { name: 'ن', a: 'د', op: 'div', with: 'number', number: '0' }, t).rows[0]['ن'], null);
  assert.deepEqual(calc('sort', { column: 'د', direction: 'asc' }, t).rows.map((r) => r['د']), ['40', '٦٠', '90', '90', '']);
  assert.equal(calc('sort', { column: 'د', limit: '2' }, t).rows.length, 2);
  assert.deepEqual(calc('compare', { by: ['ف'], period: 'م', from: '1', to: '2', value: 'د' }, t).rows, [{ ف: 'أ', 1: 40, 2: 60, التغيّر: 20 }, { ف: 'ب', 1: null, 2: 90, التغيّر: null }]);
  assert.throws(() => calc('compare', { by: ['ف'], period: 'م', from: '1', to: '9', value: 'د' }, t), /9/);
  const j = calc('join', { left: 'ف', right: 'رمز', other: { id: 'y', sheet: '' } }, t, T(['رمز', 'د'], ['أ', 'س'], ['أ', 'ص']));
  assert.deepEqual([j.columns, j.rows[0]['د (2)'], j.rows[4]['د (2)'], j.notes.length], [['ف', 'م', 'د', 'د (2)'], 'س', null, 2]);
  assert.throws(() => calc('sort', { column: 'غائب' }, t), /غائب/);
});

test('the examples are complete, and design knows the columns of every table', () => {
  assert.equal(flows.length, 5);
  for (const flow of flows) {
    assert.deepEqual(setupProblems(flow, config.models), [], flow.name);
    for (const agent of flow.agents) {
      const tables = tablesFor(flow, files, agent);
      for (const c of agent.components.filter((x) => x.config.table && x.type !== 'rows')) {
        assert.ok(tables.some((t) => t.id === c.config.table.id && t.sheet === c.config.table.sheet), c.config.name);
        if (c.type === 'sort') assert.ok(columnsAtDesign(flow, c.config.table, files).includes(c.config.column), c.config.name);
      }
    }
  }
});

test('learners: figures match an independent calculation, and each file takes its own path', async () => {
  const flow = flows[1];
  const chosen = async (name) => {
    const run = await runWith(flow, name);
    assert.equal(run.state, 'done', JSON.stringify(run.events.filter((e) => e.tone === 'error')));
    return [run, run.steps[flow.conditions[0].id].attempts[0].decision.label];
  };
  const [run, label] = await chosen('درجات المتعلمين.csv');
  const raw = (await readFile(path.join(import.meta.dirname, '../src/examples/data/درجات المتعلمين.csv'), 'utf8')).slice(1).trim().split(/\r?\n/).slice(1).map((l) => l.split(','));
  const good = raw.filter((r) => r[5] !== '' && +r[5] >= 0 && +r[5] <= 100);
  const mean = (rows) => rows.reduce((s, r) => s + +r[5], 0) / rows.length;
  const r2 = (n) => Math.round(n * 100) / 100;
  const names = [...new Set(good.map((r) => r[0]))];
  assert.equal(names.length, 60);
  const expected = names.filter((n) => {
    const own = good.filter((r) => r[0] === n);
    return r2(mean(own)) < 60 || r2(r2(mean(own.filter((r) => r[4] === 'الثالث'))) - r2(mean(own.filter((r) => r[4] === 'الأول')))) < -10;
  });
  assert.equal(expected.length, 14);
  assert.deepEqual(table(run, 'المتعثرون بالترتيب').map((r) => r['المتعلم']).toSorted(), expected.toSorted());
  for (const r of table(run, 'مستوى الصفوف والمواد')) assert.equal(r['المتوسط'], r2(mean(good.filter((g) => g[1] === r['الصف'] && g[3] === r['المادة']))));
  assert.deepEqual(table(run, 'مشكلات الملف').map((r) => r['رقم الصف']).toSorted((a, b) => a - b), [12, 79, 202, 335, 403]);
  assert.equal(label, '12 فأكثر');
  assert.equal((await chosen('درجات فصل مستقر.csv'))[1], 'عدد قليل');
  assert.equal((await chosen('درجات فصل متفوق.csv'))[1], 'لا يوجد متعثرون');
});

test('league: the table adds up, and the planted flaws are found', async () => {
  const run = await runWith(flows[2], 'بيانات الدوري.xlsx');
  assert.equal(run.state, 'done', JSON.stringify(run.events.filter((e) => e.tone === 'error')));
  const standings = table(run, 'جدول الدوري');
  assert.equal(standings.length, 6);
  assert.ok(standings.every((r) => r['لعب'] === 10));
  const total = (k) => standings.reduce((s, r) => s + r[k], 0);
  assert.equal(total('له'), total('عليه'));
  assert.equal(total('الفارق'), 0);
  for (let i = 1; i < 6; i += 1) {
    const [a, b] = [standings[i - 1], standings[i]];
    assert.ok(a['النقاط'] > b['النقاط'] || (a['النقاط'] === b['النقاط'] && a['الفارق'] >= b['الفارق']));
  }
  assert.deepEqual(table(run, 'أندية لا تتطابق أهدافها').map((r) => [r['النادي'], r['الفرق']]), [['صقور الوادي', 1]]);
  assert.deepEqual(table(run, 'مشكلات ورقة اللاعبين').map((r) => [r['رقم الصف'], r['المشكلة']]), [[41, 'قيمة فارغة'], [101, 'أكبر من 90']]);
  for (const r of table(run, 'الأكثر كفاءة')) assert.equal(r['لكل 90 دقيقة'], Math.round((r['المساهمات'] / r['الدقائق']) * 9000) / 100);
});

test('the operator is asked for the file while the workflow runs', async () => {
  const [{ id, createdAt, updatedAt, projectId, ...content }] = flows;
  const flow = (await call('PUT', `/projects/${projectId}/workflows/${id}`, { ...content, agents: content.agents.map((x) => ({ ...x, model: 'stand-in' })) })).body;
  const [aid, ask] = asker(flow);
  const run = await open(flow, 'live');
  assert.equal((await call('POST', `/projects/${project.id}/workflows/${flow.id}/runs`, { mode: 'test' })).status, 201);
  const waiting = await run.go();
  assert.deepEqual([waiting.state, waiting.steps[aid].status, waiting.steps[aid].attempts.length], ['input', 'input', 0]);
  const give = (ids) => run.step(aid, 'provide', { files: { [ask.id]: ids } });
  assert.match((await give([])).body.message, /مطلوب/);
  assert.match((await give([fileNamed('بيانات الدوري.xlsx')])).body.message, /مختلفة الأعمدة/);
  assert.match((await give(files.slice(0, 2).map((f) => f.id))).body.message, /ملف واحد/);
  assert.equal((await give([randomUUID()])).status, 404);
  assert.equal((await give([fileNamed('درجات فصل متفوق.csv')])).status, 200);
  const end = await run.go();
  assert.equal(end.state, 'done');
  assert.equal(table(end, 'متوسط كل مادة').length, 4);
  // Repeating the agent asks again, so another file can be used.
  await run.step(aid, 'retry');
  assert.equal((await run.go()).state, 'input');
  assert.equal((await give([fileNamed('درجات المتعلمين.csv')])).status, 200);
  assert.equal((await run.go()).steps[aid].attempts.length, 2);
});

test('a missing column is named before any work starts', async () => {
  const form = new FormData();
  form.append('f', new Blob(['المادة,العلامة\nعلوم,5\n']), 'x.csv');
  const req = new Request('http://x', { method: 'POST', body: form });
  const res = await app.inject({ method: 'POST', url: `/api/projects/${project.id}/files`, payload: Buffer.from(await req.arrayBuffer()), headers: { host: 'localhost', 'content-type': req.headers.get('content-type') } });
  const run = await open(flows[0]);
  const [aid, ask] = asker(flows[0]);
  await run.go();
  const refused = await run.step(aid, 'provide', { files: { [ask.id]: [res.json()[0].id] } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /الدرجة.*العلامة/);
});

test('reading a table from a card that does not run before is caught', () => {
  const flow = structuredClone(flows[1]);
  flow.agents[1].inputs = { initial: true, agentIds: [] };
  const problems = setupProblems(flow, config.models);
  assert.deepEqual(problems.map((p) => p.name), ['محلل الصفوف والمواد']);
  assert.match(problems[0].problem, /مدقق البيانات/);
});
