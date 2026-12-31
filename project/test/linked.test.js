import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATALOGUE } from '../src/domain/components.js';
import { resultShape, wouldLoop } from '../src/domain/linked.js';
import { toPlan } from '../src/share/edit.js';
import { buildWorkflow } from '../src/share/draft.js';

let app; let dataDir; let pid; let file; let scriptFails = false; const asked = [];
const call = async (method, url, payload) => { const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } }); let body = res.body; try { body = res.json(); } catch { /* lines or nothing */ } return { status: res.statusCode, body, raw: res.rawPayload }; };
const project = (name) => call('POST', '/projects', { name, description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' });
async function upload(to, name, data, url = 'files') {
  const form = new FormData();
  form.append('f', new Blob([data]), name);
  const req = new Request('http://x', { method: 'POST', body: form });
  return (await app.inject({ method: 'POST', url: `/api/projects/${to}/${url}`, payload: Buffer.from(await req.arrayBuffer()), headers: { host: 'localhost', 'content-type': req.headers.get('content-type') } })).json();
}
before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  // Never the real one: it answers here, and says what it was asked.
  const claude = { check: async () => ({}), async* stream(q) { asked.push(q); yield 'رد Claude'; yield { usage: { input_tokens: 10, output_tokens: 5 } }; } };
  app = buildApp({ dataDir, delay: 0, claude, logger: { level: 'error' }, config: await loadConfig(path.join(import.meta.dirname, '../config')), scripts: async (job) => (scriptFails ? { error: 'crash', reason: 'تعطل', log: '' } : { value: [{ الاسم: 'أ', الدرجة: 1 }, { الاسم: 'ب', الدرجة: JSON.parse(job.input).input.length }], log: '', files: [] }) });
  pid = (await project('م')).body.id;
  [file] = await upload(pid, 'درجات.csv', 'الاسم,الدرجة\nسارة,90\nعمر,40\n');
});
after(async () => { await app.close(); await rm(dataDir, { recursive: true }); });

const make = (key, config) => { const c = CATALOGUE.find((x) => x.key === key); return { id: randomUUID(), type: c.type, config: { ...structuredClone(c.config), ...config } }; };
const agent = (name, from = [], over = {}) => ({ id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [], inputs: { initial: !from.length, agentIds: from }, position: { x: 0, y: 0 }, ...over });
const design = (agents, over = {}) => ({ description: '', input: { text: 'مدخل', fileIds: [], position: { x: 0, y: 0 } }, report: { position: { x: -400, y: 0 } }, agents, conditions: [], ...over });
const base = (wid, p = pid) => `/projects/${p}/workflows/${wid}`;
async function workflow(name, agents, over) {
  const { body } = await call('POST', `/projects/${pid}/workflows`, { name, description: '' });
  const saved = await call('PUT', base(body.id), { revision: 1, name, ...design(agents, over) });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body;
}
const uses = (id, over = {}) => make('workflow', { workflowId: id, ...over });
const linkedAgent = (component, from, over) => agent('المستخدم', from, { by: 'workflow', systemPrompt: '', components: [component], ...over });
const get = async (w, rid) => (await call('GET', `${base(w.id)}/runs/${rid}`)).body;
const go = async (w, rid) => { const res = await call('POST', `${base(w.id)}/runs/${rid}/advance`, { single: false }); assert.equal(res.status, 200, JSON.stringify(res.body)); return get(w, rid); };
async function start(w, options = { mode: 'test' }) {
  const made = await call('POST', `${base(w.id)}/runs`, options);
  return made.status === 201 ? go(w, made.body.id) : made;
}
const childOf = (run, a) => Object.values(run.steps[a.id].links)[0];
const countScript = () => make('script', { name: 'الأعداد', code: 'function main() { return [] }', output: 'table', columns: ['الاسم', 'الدرجة'], approved: true });

test('a workflow works inside another one, and its table is read like any table', async () => {
  const inner = await workflow('الحساب', [agent('الحاسب', [], { by: 'script', components: [countScript()] })]);
  assert.deepEqual(resultShape(inner), { output: 'table', columns: ['الاسم', 'الدرجة'] });
  const first = agent('المقدمة');
  const link = uses(inner.id, { output: 'table', columns: ['الاسم', 'الدرجة'], input: 'خمسة' });
  const user = linkedAgent(link, [first.id]);
  const filter = make('filter', { name: 'الكبيرة', table: { id: link.id, sheet: '' }, rules: [{ column: 'الدرجة', op: 'gt', value: '3' }] });
  const last = agent('الكاتب', [user.id], { components: [filter] });
  const outer = await workflow('الأم', [first, user, last]);
  const run = await start(outer);
  assert.equal(run.state, 'done', JSON.stringify(run.steps));
  assert.match(run.steps[user.id].approvedOutput, /\| ب \| 4 \|/);
  assert.equal(run.steps[user.id].attempts[0].by, 'workflow');
  assert.equal(run.steps[user.id].attempts[0].tokens, null);
  assert.equal(run.steps[last.id].attempts[0].components[0].result.output.rowCount, 1);
  // Its run is a real one of its own, and says who started it.
  const child = await get(inner, childOf(run, user).rid);
  assert.deepEqual([child.state, child.mode, child.workflow.input.text, child.parent.name, child.parent.rid], ['done', 'test', 'خمسة', 'الأم', run.id]);
  assert.equal((await call('GET', `${base(inner.id)}/runs`)).body[0].parent, 'الأم');
  const { body: whole } = await call('GET', `${base(outer.id)}/runs/${run.id}/tables/${link.id}`);
  assert.equal(whole.rows.length, 2);
  // Asked to do it again, it starts again.
  await call('POST', `${base(outer.id)}/runs/${run.id}/steps/${user.id}/retry`);
  const again = await go(outer, run.id);
  assert.equal(again.state, 'done');
  assert.notEqual(childOf(again, user).rid, child.id);
  assert.equal((await call('GET', `${base(inner.id)}/runs`)).body.length, 2);
});

test('it stops for the approval inside, then goes on from the same run', async () => {
  const writer = agent('كاتب', [], { mode: 'approval' });
  const inner = await workflow('المراجعة', [writer, agent('منسق', [writer.id])]);
  const user = linkedAgent(uses(inner.id));
  const outer = await workflow('أم', [user, agent('خاتم', [user.id])]);
  let run = await start(outer, { mode: 'live' });
  assert.equal(run.state, 'linked', JSON.stringify(run));
  const link = childOf(run, user);
  assert.deepEqual([link.state, link.done, link.total, link.now], ['awaiting', 0, 2, 'كاتب']);
  assert.match(run.events.at(-1).text, /تنتظر موافقتك/);
  // Nothing changes until the operator has answered.
  run = await go(outer, run.id);
  assert.equal(run.state, 'linked');
  const child = await get(inner, link.rid);
  assert.equal((await call('POST', `${base(inner.id)}/runs/${link.rid}/steps/${writer.id}/approve`, { output: `${child.steps[writer.id].attempts[0].output} معتمد`, resend: false })).status, 200);
  assert.equal(childOf(await get(outer, run.id), user).state, 'ready');
  run = await go(outer, run.id);
  assert.equal(run.state, 'done', JSON.stringify(run.steps));
  assert.equal(run.steps[user.id].attempts.length, 1);
  assert.equal(childOf(run, user).rid, link.rid);
});

test('files of one workflow go to what the other one asks for; without them it waits', async () => {
  const ask = make('ask', { label: 'ملف الدرجات', accept: 'table' });
  const shaped = make('filter', { name: 'الناجحون', table: { id: ask.id, sheet: '' }, rules: [{ column: 'الدرجة', op: 'gt', value: '50' }] });
  const inner = await workflow('الدرجات', [agent('القارئ', [], { components: [ask, shaped] })]);
  const given = make('files', { fileIds: [file.id] });
  const link = uses(inner.id, { files: [{ ask: ask.id, table: { id: given.id, sheet: '' } }] });
  const user = linkedAgent(link, [], { components: [given, link] });
  const run = await start(await workflow('بملف', [user]));
  assert.equal(run.state, 'done', JSON.stringify(run));
  assert.match(run.steps[user.id].approvedOutput, /سارة/);
  const alone = linkedAgent(uses(inner.id));
  const waiting = await start(await workflow('بلا ملف', [alone]));
  assert.deepEqual([waiting.state, childOf(waiting, alone).state], ['linked', 'input']);
});

test('a failure inside is told outside, and a retry goes on from where it stopped', async () => {
  const first = agent('أول');
  const inner = await workflow('المتعثرة', [first, agent('حاسب', [first.id], { by: 'script', components: [countScript()] })]);
  const user = linkedAgent(uses(inner.id));
  const outer = await workflow('أم المتعثرة', [user]);
  scriptFails = true;
  let run = await start(outer);
  scriptFails = false;
  assert.equal(run.state, 'failed');
  assert.match(run.steps[user.id].attempts[0].error, /«المتعثرة» عند «حاسب»/);
  const { rid } = childOf(run, user);
  await call('POST', `${base(outer.id)}/runs/${run.id}/steps/${user.id}/retry`);
  run = await go(outer, run.id);
  assert.equal(run.state, 'done', JSON.stringify(run.steps));
  assert.equal(childOf(run, user).rid, rid);
  const child = await get(inner, rid);
  assert.deepEqual(Object.values(child.steps).map((s) => s.attempts.length), [1, 2]);
});

test('workflows never go round in circles, and what stops one stops the other', async () => {
  const a = await workflow('أ', [agent('أول')]);
  const b = await workflow('ب', [linkedAgent(uses(a.id))]);
  const c = await workflow('ج', [linkedAgent(uses(b.id))]);
  const loop = await call('PUT', base(a.id), { revision: a.revision, name: 'أ', ...design([linkedAgent(uses(c.id))]) });
  assert.equal(loop.status, 200);
  const all = [loop.body, b, c];
  assert.ok(wouldLoop(a.id, c.id, all) && wouldLoop(b.id, a.id, all) && wouldLoop(a.id, a.id, all));
  const { body: options } = await call('GET', `${base(b.id)}/linkable`);
  assert.ok(options.find((w) => w.id === c.id).problem && options.find((w) => w.id === a.id).problem);
  const refused = await start(c);
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /تعود إلى هذه الآلية نفسها/);

  const empty = await workflow('ناقصة', [agent('بلا تعليمات', [], { systemPrompt: '' })]);
  assert.match((await start(await workflow('د', [linkedAgent(uses(empty.id))]))).body.message, /في الآلية «ناقصة»: «بلا تعليمات» ينقصه: التعليمات/);
  assert.match((await start(await workflow('هـ', [linkedAgent(uses(randomUUID()))]))).body.message, /حُذفت/);
  assert.match((await start(await workflow('و', [linkedAgent(uses(''))]))).body.message, /إعداد «آلية أخرى»/);
});

test('a live run says yes once for Claude in every workflow it uses', async () => {
  const inner = await workflow('بنموذج', [agent('محلل', [], { model: 'claude-sonnet-5-6', via: 'api' })]);
  const user = linkedAgent(uses(inner.id));
  const outer = await workflow('بلا نموذج', [user]);
  const refused = await start(outer, { mode: 'live' });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(refused.body.message, /Claude/);
  assert.equal(asked.length, 0);
  assert.equal((await start(outer)).state, 'done');
  assert.equal(asked.length, 0);
  const run = await start(outer, { mode: 'live', external: true });
  assert.equal(run.steps[user.id].approvedOutput, 'رد Claude', JSON.stringify(run.steps));
  assert.equal(asked.length, 1);
  // The bill is that of the workflow that did the work, once.
  const { body: totals } = await call('GET', `/projects/${pid}/usage/totals`);
  assert.deepEqual([Boolean(totals[inner.id]), Boolean(totals[outer.id])], [true, false]);
});

test('links survive a copy of the project, and an import says what to bring', async () => {
  const inner = await workflow('داخلية', [agent('أ')]);
  const link = uses(inner.id);
  const outer = await workflow('خارجية', [linkedAgent(link)]);
  assert.deepEqual((await call('GET', `/projects/${pid}/workflows`)).body.find((w) => w.id === outer.id).uses, [inner.id]);
  const { body: copy } = await call('POST', `/projects/${pid}/duplicate`);
  const { body: list } = await call('GET', `/projects/${copy.id}/workflows`);
  assert.deepEqual(list.find((w) => w.name === 'خارجية').uses, [list.find((w) => w.name === 'داخلية').id]);

  const packed = await call('GET', `${base(outer.id)}/export`);
  assert.equal(packed.status, 200);
  const other = (await project('آخر')).body.id;
  const brought = await upload(other, 'x.zip', packed.raw, 'workflows/import');
  assert.match(JSON.stringify(brought.notes), /«داخلية»/, JSON.stringify(brought));
  assert.equal((await call('GET', base(brought.id, other))).body.agents[0].components[0].config.workflowId, '');
  const back = await upload(pid, 'x.zip', packed.raw, 'workflows/import');
  assert.equal((await call('GET', base(back.id))).body.agents[0].components[0].config.workflowId, inner.id);

  // Editing by text keeps the link as it is.
  const { plan, known } = toPlan(outer);
  assert.deepEqual([plan.steps[0].work, plan.steps[0].tools[0].tool], ['workflow', 'kept']);
  const { workflow: built } = buildWorkflow(plan, { model: 'stand-in', effort: 'medium', choiceModel: 'claude-sonnet-5-6', known });
  assert.deepEqual([built.agents[0].by, built.agents[0].components[0]], ['workflow', link]);
});
