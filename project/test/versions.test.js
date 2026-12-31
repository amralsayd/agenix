import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATALOGUE } from '../src/domain/components.js';
import { changesBetween } from '../src/domain/diff.js';

let app; let dataDir; let pid;
const call = async (method, url, payload) => { const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } }); return { status: res.statusCode, body: res.body ? res.json() : null }; };
before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  pid = (await call('POST', '/projects', { name: 'أ', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
});
after(async () => { await app.close(); await rm(dataDir, { recursive: true }); });

const make = (key, config) => { const c = CATALOGUE.find((x) => x.key === key); return { id: randomUUID(), type: c.type, config: { ...structuredClone(c.config), ...config } }; };
const agent = (name, from = [], over = {}) => ({ id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [], inputs: { initial: !from.length, agentIds: from }, position: { x: 0, y: 0 }, ...over });
const design = (agents, over = {}) => ({ name: 'آلية', description: '', input: { text: '', fileIds: [], position: { x: 0, y: 0 } }, report: { position: { x: -400, y: 0 } }, agents, conditions: [], ...over });
const notes = (list) => list.map((c) => `${c.kind}|${c.node}|${c.note}`);

test('changes between two designs are told card by card', () => {
  const rows = make('filter', { name: 'المتأخرة' });
  const code = make('script', { code: 'function main() { return [] }', approved: true });
  const a = agent('جامع', [], { components: [rows, code] });
  const b = agent('كاتب', [a.id]);
  const gone = agent('زائد', [a.id]);
  const path1 = { id: randomUUID(), label: 'نعم', match: 'all', rules: [] };
  const check = { id: randomUUID(), name: 'شرط', kind: 'user', inputs: { initial: false, agentIds: [b.id] }, branches: [path1], elseLabel: 'غير ذلك', position: { x: 0, y: 0 } };
  const before = design([a, b, gone], { conditions: [check] });
  const added = agent('جديد', [`${check.id}/${path1.id}`]);
  const after = design([
    { ...a, name: 'جامع الطلبات', components: [{ ...rows, config: { ...rows.config, match: 'any' } }, { ...code, config: { ...code.config, code: 'function main() { return 1 }', approved: false } }], position: { x: 9, y: 9 } },
    { ...b, model: 'x', systemPrompt: 'اعمل بدقة', mode: 'approval', inputs: { initial: true, agentIds: [] } }, added,
  ], { conditions: [{ ...check, branches: [{ ...path1, label: 'موافق' }] }] });
  const list = changesBetween(before, after, (id) => `نموذج ${id}`);
  assert.deepEqual(notes(list), [
    'changed|جامع الطلبات|الاسم من «جامع» إلى «جامع الطلبات»',
    'changed|جامع الطلبات|عُدّل المكوّن «المتأخرة»: طريقة جمع الشروط',
    'changed|جامع الطلبات|عُدّل المكوّن «نتيجة السكربت»: الكود',
    'changed|كاتب|صار يستقبل من «المدخل الأولي»', 'changed|كاتب|لم يعد يستقبل من «جامع الطلبات»',
    'changed|كاتب|التعليمات', 'changed|كاتب|صار يتوقف لموافقتك', 'changed|كاتب|النموذج من نموذج stand-in إلى نموذج x',
    'added|جديد|وكيل جديد', 'changed|شرط|اسم المسار من «نعم» إلى «موافق»', 'removed|زائد|حُذف الوكيل',
  ]);
  assert.deepEqual([list[5].before, list[5].after], ['اعمل', 'اعمل بدقة']);
  assert.deepEqual(changesBetween(before, structuredClone(before)), []);
  assert.deepEqual(changesBetween(before, { ...before, agents: before.agents.map((x) => ({ ...x, position: { x: 5, y: 5 } })) }).map((c) => c.kind), ['moved']);
});

test('each version says what changed since the one before, and a restore can be undone', async () => {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  let { revision } = w;
  const save = async (agents) => { const res = await call('PUT', url, { revision, ...design(agents) }); assert.equal(res.status, 200, JSON.stringify(res.body)); revision = res.body.revision; };
  assert.deepEqual((await call('GET', `${url}/changes`)).body, { since: null, changes: [] });
  const a = agent('أول');
  await save([a]);
  const one = (await call('POST', `${url}/versions`, { name: 'النسخة 1' })).body;
  await save([a, agent('ثانٍ', [a.id])]);
  const now = (await call('GET', `${url}/changes`)).body;
  assert.deepEqual([now.since.number, notes(now.changes)], [1, ['added|ثانٍ|وكيل جديد']]);
  await call('POST', `${url}/versions`, { name: 'النسخة 2', note: 'أضفت مراجعاً' });
  // The newest version already holds this design, so going back adds no copy of it.
  const back = (await call('POST', `${url}/versions/${one.id}/restore`)).body;
  assert.equal(back.agents.length, 1);
  const list = (await call('GET', `${url}/versions`)).body;
  assert.deepEqual(list.map((v) => [v.number, v.name, v.note ?? null, v.changes && notes(v.changes)]), [[2, 'النسخة 2', 'أضفت مراجعاً', ['added|ثانٍ|وكيل جديد']], [1, 'النسخة 1', null, null]]);
  assert.equal(list[0].workflow, undefined);
  assert.equal((await call('POST', `${url}/versions/keep`, { name: 'قبل' })).body.kept.name, 'قبل');
  assert.equal((await call('POST', `${url}/versions/keep`, { name: 'قبل' })).body.kept, null);
});

test('a fork lives on its own, from the design or from a version, and remembers its origin', async () => {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'أصل', description: 'و' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  const a = agent('أول');
  const saved = (await call('PUT', url, { revision: w.revision, ...design([a], { name: 'أصل' }) })).body;
  const version = (await call('POST', `${url}/versions`, { name: 'ثابتة' })).body;
  await call('PUT', url, { revision: saved.revision, ...design([a, agent('ثانٍ', [a.id])], { name: 'أصل' }) });

  const fork = (await call('POST', `${url}/fork`, { name: 'فرع' })).body;
  assert.deepEqual([fork.agents.length, fork.origin, fork.revision], [2, { wid: w.id, name: 'أصل', version: null }, 1]);
  const old = (await call('POST', `${url}/fork`, { name: 'فرع قديم', vid: version.id })).body;
  assert.deepEqual([old.agents.length, old.origin.version, old.name], [1, 'ثابتة', 'فرع قديم']);

  const there = `/projects/${pid}/workflows/${fork.id}`;
  await call('PUT', there, { revision: 1, ...design([{ ...a, systemPrompt: 'غيره' }], { name: 'فرع' }) });
  assert.deepEqual(notes((await call('GET', `${there}/changes`)).body.changes), ['changed|أول|التعليمات', 'removed|ثانٍ|حُذف الوكيل']);
  assert.equal((await call('GET', there)).body.origin.wid, w.id);
  const original = (await call('GET', url)).body;
  assert.deepEqual([original.agents.length, original.agents[0].systemPrompt], [2, 'اعمل']);
  assert.equal((await call('POST', `${url}/fork`, { name: 'x', vid: randomUUID() })).status, 404);
});
