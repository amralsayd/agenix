import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { costOf, createClaude } from '../src/providers/claude.js';

const KEY = 'sk-ant-test-SECRET-1234';
const OPUS = 'claude-opus-5-6';
const configDir = path.join(import.meta.dirname, '../config');
const logged = [];
let app; let dataDir; let service; let baseURL; let pid; let tableFile; let imageFile;
/** What the fake service answers next, and what it was asked. */
let reply; const asked = [];

const usage = (output_tokens) => ({ input_tokens: 1000, cache_creation_input_tokens: null, cache_read_input_tokens: null, output_tokens });
const event = (res, e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
function answer(res, { status, error, texts = ['نص ', 'من Claude'], stop = 'end_turn', cut = false }) {
  if (status) {
    res.writeHead(status, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ type: 'error', error: { type: 'x', message: error ?? 'why' } }));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  event(res, { type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: OPUS, content: [], stop_reason: null, stop_sequence: null, usage: usage(1) } });
  event(res, { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } });
  event(res, { type: 'content_block_stop', index: 0 });
  event(res, { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } });
  for (const text of texts) event(res, { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } });
  if (cut) return setTimeout(() => res.destroy(), 20);
  event(res, { type: 'content_block_stop', index: 1 });
  event(res, { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 500 } });
  event(res, { type: 'message_stop' });
  return res.end();
}
const make = async (claude) => buildApp({
  dataDir, delay: 0, claude, config: await loadConfig(configDir),
  logger: { level: 'info', stream: { write: (line) => logged.push(line) } },
});

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  service = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; }).on('end', () => {
      if (req.url === '/orders') { res.setHeader('content-type', 'application/json'); return res.end('{"customer":"عميل-سري"}'); }
      if (req.method === 'GET') return req.url.includes('haiku') ? answer(res, { status: 404 }) : res.writeHead(200, { 'content-type': 'application/json' }).end('{"id":"x","type":"model"}');
      asked.push({ auth: `${req.headers.authorization}${req.headers['x-api-key']}`, body: JSON.parse(body), text: body });
      return Promise.resolve(typeof reply === 'function' ? reply(JSON.parse(body)) : reply).then((r) => answer(res, r));
    });
  });
  await new Promise((r) => { service.listen(0, '127.0.0.1', r); });
  baseURL = `http://127.0.0.1:${service.address().port}`;
  app = await make(createClaude({ apiKey: KEY, baseURL, maxRetries: 0 }));
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: OPUS, defaultEffort: 'high', sharedInstructions: 'اكتب بإيجاز شديد', aiVia: 'api' })).body.id;
  const form = new FormData();
  form.append('f', new Blob(['المتعلم,الدرجة\nسالم-سري,40\nمها-سري,90\n']), 'marks.csv');
  form.append('f', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')]), 'dot.png');
  const req = new Request('http://x', { method: 'POST', body: form });
  const res = await app.inject({ method: 'POST', url: `/api/projects/${pid}/files`, payload: Buffer.from(await req.arrayBuffer()), headers: { host: 'localhost', 'content-type': req.headers.get('content-type') } });
  [tableFile, imageFile] = ['marks.csv', 'dot.png'].map((n) => res.json().find((f) => f.name === n).id);
});
after(async () => { await app.close(); service.close(); await rm(dataDir, { recursive: true }); });
beforeEach(() => { reply = {}; asked.length = 0; });

async function call(method, url, payload, on = app) {
  const res = await on.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let body = res.body;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
const agent = (name, agentIds = [], over = {}) => ({
  id: randomUUID(), name, role: 'دور', icon: 'bot', model: OPUS, effort: 'high', systemPrompt: `تعليمات ${name}`, expectedOutput: 'فقرة', mode: 'auto',
  components: [], inputs: { initial: !agentIds.length, agentIds }, position: { x: 0, y: 0 }, ...over,
});
const part = (type, config) => ({ id: randomUUID(), type, config });
async function setup(agents, conditions = [], on = app) {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' }, on);
  const url = `/projects/${pid}/workflows/${w.id}`;
  const saved = await call('PUT', url, { revision: 1, name: 'آلية', description: '', input: { ...w.input, text: 'مقهى قرب الجامعة' }, report: w.report, agents, conditions }, on);
  assert.equal(saved.status, 200, saved.body.detail);
  const start = async (mode = 'live', external = true) => {
    const created = await call('POST', `${url}/runs`, { mode, external }, on);
    const at = `${url}/runs/${created.body.id}`;
    const go = async () => {
      const lines = (await call('POST', `${at}/advance`, { single: false }, on)).body.trim().split('\n').map((l) => JSON.parse(l));
      return { run: lines.at(-1).run, text: lines.filter((l) => l.type === 'delta').map((l) => l.text).join('') };
    };
    return { created, go, step: (n, action, body) => call('POST', `${at}/steps/${n.id}/${action}`, body, on) };
  };
  return { start, url };
}
const last = (run, node) => run.steps[node.id].attempts.at(-1);

test('the chosen model and effort are what is sent and what is recorded, with real tokens and cost', async () => {
  const a = agent('أ');
  const b = agent('ب', [a.id], { model: 'claude-haiku-5-5', effort: 'low' });
  const { run, text } = await (await (await setup([a, b])).start()).go();
  assert.equal(run.state, 'done');
  assert.equal(text, 'نص من Claudeنص من Claude');
  const [first, second] = asked.map((x) => x.body);
  assert.deepEqual([first.model, first.output_config, second.model, second.output_config], [OPUS, { effort: 'high' }, 'claude-haiku-5-5', { effort: 'low' }]);
  // These settings are rejected by the current models.
  for (const key of ['thinking', 'temperature', 'top_p', 'top_k', 'tool_choice']) assert.equal(key in first, false);
  for (const said of ['تعليمات أ', 'اكتب بإيجاز شديد', 'فقرة']) assert.ok(first.system.includes(said), said);
  assert.match(first.messages[0].content.at(-1).text, /مقهى قرب الجامعة/);
  assert.match(second.messages[0].content.at(-1).text, /<received from="أ">\nنص من Claude/);
  assert.deepEqual(last(run, a).model, { id: OPUS, name: 'Claude Opus 5.6', effort: 'high', via: 'api' });
  assert.deepEqual(last(run, a).usage, { input: 1000, output: 500 });
  assert.equal(last(run, a).cost, 0.014);
  assert.equal(last(run, a).tokens, null);
});

test('long prompts of a model with two prices cost the higher one', async () => {
  const haiku = (await loadConfig(configDir)).models.find((m) => m.id === 'claude-haiku-5-5');
  assert.equal(costOf(haiku, { input: 100_000, output: 1000 }), 0.0105);
  assert.equal(costOf(haiku, { input: 200_000, output: 1000 }), 0.1025);
});

test('a test run never reaches Claude, and works without a key', async () => {
  const a = agent('أ');
  const { run } = await (await (await setup([a])).start('test', undefined)).go();
  assert.equal(run.state, 'done');
  assert.equal(asked.length, 0);
  assert.equal(last(run, a).model, null);
  assert.ok(run.events.some((e) => e.text.includes('المزوّد البديل بدل Claude Opus 5.6')));

  const bare = await make(null);
  const w = await setup([agent('أ')], [], bare);
  assert.equal((await (await w.start('test')).go()).run.state, 'done');
  const refused = (await w.start('live')).created;
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /لا يوجد مفتاح Claude API/);
  assert.equal((await call('POST', '/claude/check', undefined, bare)).status, 400);
  await bare.close();
});

test('a live run with Claude needs a yes; without Claude it does not', async () => {
  const refused = (await (await setup([agent('أ')])).start('live', false)).created;
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /أكّد/);
  assert.equal((await (await setup([agent('أ', [], { model: 'stand-in' })])).start('live', false)).created.status, 201);
  assert.equal(asked.length, 0);
});

test('every way it can stop is a failed step with a clear reason, and what was used is still counted', async () => {
  const cases = [
    [{ stop: 'refusal' }, /اعتذر Claude/, 0.014], [{ stop: 'max_tokens' }, /أقصى طول/, 0.014], [{ cut: true }, /انقطع|الاتصال/, 0.00402],
    [{ texts: [] }, /لم يكتب/, 0.014], [{ status: 401 }, /ANTHROPIC_API_KEY/, undefined], [{ status: 402 }, /رصيد/, undefined],
    [{ status: 429 }, /حد الاستخدام/, undefined], [{ status: 529 }, /مزدحمة/, undefined], [{ status: 400, error: 'bad field' }, /bad field/, undefined],
  ];
  const a = agent('أ');
  const b = agent('ب', [a.id]);
  const w = await setup([a, b]);
  for (const [next, reason, cost] of cases) {
    reply = next;
    const started = await w.start();
    const { run } = await started.go();
    assert.equal(run.state, 'failed', JSON.stringify(next));
    assert.match(last(run, a).error, reason);
    assert.equal(last(run, a).cost, cost, JSON.stringify(next));
    assert.equal(run.steps[b.id].status, 'pending');
  }
  // Nothing falls back to the stand-in: the same agent is asked again and then goes on.
  reply = { status: 529 };
  const started = await w.start();
  await started.go();
  reply = {};
  await started.step(a, 'retry');
  const { run } = await started.go();
  assert.deepEqual([run.state, run.steps[a.id].attempts.length], ['done', 2]);
});

test('raw rows, files and API answers leave the device only when allowed; calculated tables always do', async () => {
  const ask = (share) => part('files', { fileIds: [tableFile, imageFile], ...(share !== undefined && { share }) });
  const get = (share) => part('http', { connectionId: null, method: 'GET', url: `${baseURL}/orders`, query: [], headers: [], bodyType: 'none', body: '', form: [], share });
  for (const share of [undefined, false, true]) {
    asked.length = 0;
    const file = ask(share);
    const group = part('group', { name: 'المتوسط العام', table: { id: tableFile, sheet: 'marks.csv' }, by: [], measures: [{ name: 'المتوسط', measure: 'avg', column: 'الدرجة', where: null }] });
    const a = agent('أ', [], { components: [file, get(Boolean(share)), group] });
    const b = agent('ب', [a.id]);
    const { run } = await (await (await setup([a, b])).start()).go();
    assert.equal(run.state, 'done', JSON.stringify(run.events));
    const [{ text, body }, next] = asked;
    assert.equal(text.includes('سالم-سري'), Boolean(share));
    assert.equal(text.includes('عميل-سري'), Boolean(share));
    assert.equal(body.messages[0].content.some((c) => c.type === 'image' && c.source.media_type === 'image/png'), Boolean(share));
    assert.match(text, /المتعلم، الدرجة/);
    assert.match(text, /المتوسط العام.*65/);
    assert.match(next.text, /المتوسط العام.*65/, 'the next agent reads figures from the table, not from the wording');
    assert.equal(next.text.includes('سالم-سري'), false);
  }
});

test('Claude picks one of the defined paths and says why', async () => {
  const a = agent('أ', [], { model: 'stand-in' });
  const c = {
    id: randomUUID(), name: 'نوع الطلب', kind: 'model', model: 'claude-sonnet-5-6', effort: 'low', inputs: { initial: false, agentIds: [a.id] },
    branches: [{ id: randomUUID(), label: 'شكوى', match: 'all', rules: [], when: 'العميل غير راضٍ' }], elseLabel: 'غير ذلك', position: { x: 0, y: 0 },
  };
  const yes = agent('نعم', [`${c.id}/${c.branches[0].id}`], { model: 'stand-in' });
  const no = agent('لا', [`${c.id}/else`], { model: 'stand-in' });
  const w = await setup([a, yes, no], [c]);
  assert.equal((await w.start('live', false)).created.status, 400);

  reply = { texts: ['{"reason":"لا شكوى في النص",', '"path":"path_2"}'] };
  const { run } = await (await w.start()).go();
  assert.deepEqual([run.steps[yes.id].status, run.steps[no.id].status], ['skipped', 'done']);
  assert.deepEqual([last(run, c).decision.by, last(run, c).decision.reason, last(run, c).cost], ['model', 'لا شكوى في النص', 0.007]);
  assert.deepEqual(asked[0].body.output_config.format.schema.properties.path.enum, ['path_1', 'path_2']);
  assert.match(asked[0].body.system, /path_1: «شكوى»، ويُختار إذا: العميل غير راضٍ/);

  for (const texts of [['{"reason":"x","path":"path_9"}'], ['ليس JSON']]) {
    reply = { texts };
    assert.equal((await (await w.start()).go()).run.state, 'failed');
  }
  asked.length = 0;
  const trial = (await (await w.start('test')).go()).run;
  assert.deepEqual([trial.steps[yes.id].status, last(trial, c).decision.by, asked.length], ['done', 'test', 0]);

  const incomplete = { ...c, branches: [{ ...c.branches[0], when: '' }] };
  assert.equal((await (await setup([a, yes, no], [incomplete])).start('test')).created.status, 400);
});

test('the connection check reports each model, and the key appears nowhere', async () => {
  const { body } = await call('POST', '/claude/check');
  assert.deepEqual(body.map((m) => m.ok), [true, true, false]);
  assert.equal((await call('GET', '/config')).body.ways.api.ready, true);
  assert.equal(JSON.stringify((await call('GET', '/config')).body).includes(KEY), false);
  reply = { status: 401 };
  await (await (await setup([agent('أ')])).start()).go();
  assert.ok(asked.at(-1).auth.includes(KEY));
  assert.equal(logged.join('').includes(KEY), false);
  for (const f of await readdir(dataDir, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) assert.equal((await readFile(path.join(f.parentPath, f.name), 'utf8')).includes(KEY), false);
  }
});

const HAIKU = 'claude-haiku-5-5';
test('models chosen at the start work in that run only, and are checked like those of the design', async () => {
  const [a, b] = [agent('أ', [], { model: 'stand-in' }), agent('ب', [], { via: 'bridge' })];
  const { url } = await setup([a, b]);
  const create = (choices, external = true) => call('POST', `${url}/runs`, { mode: 'live', external, choices });
  const picked = { [a.id]: { model: HAIKU, effort: 'low' }, [b.id]: { model: OPUS, effort: 'max', via: 'api' } };
  assert.equal((await create(picked, false)).status, 400);
  assert.equal((await create({ ...picked, [a.id]: { model: 'none', effort: 'low' } })).status, 400);
  assert.equal((await create({ ...picked, [a.id]: { model: HAIKU } })).status, 400);
  const { status, body: run } = await create(picked);
  assert.equal(status, 201);
  await call('POST', `${url}/runs/${run.id}/advance`, { single: false });
  assert.deepEqual(asked.map((x) => [x.body.model, x.body.output_config.effort]), [[HAIKU, 'low'], [OPUS, 'max']]);
  const { body: design } = await call('GET', url);
  assert.deepEqual(design.agents.map((n) => [n.model, n.effort, n.via]), [['stand-in', 'high', undefined], [OPUS, 'high', 'bridge']]);
  assert.equal((await call('GET', `/projects/${pid}/workflows`)).body.find((w) => w.id === design.id)?.name, 'آلية');
});

test('a card done again with another model keeps its first attempt', async () => {
  const [a, b] = [agent('أ'), agent('ب', [], { model: 'stand-in' })];
  const w = await setup([a, b]);
  const { step, go } = await w.start();
  await go();
  assert.equal((await step(a, 'model', { model: HAIKU, effort: 'none' })).status, 400);
  const changed = (await step(a, 'model', { model: HAIKU, effort: 'low' })).body;
  assert.deepEqual([changed.state, changed.replaced[a.id].model], ['done', OPUS]);
  await step(a, 'retry');
  const { run } = await go();
  assert.deepEqual(run.steps[a.id].attempts.map((x) => [x.model.id, x.model.effort]), [[OPUS, 'high'], [HAIKU, 'low']]);
  // The yes at the start covered the first card only.
  assert.match((await step(b, 'model', { model: HAIKU, effort: 'low' })).body.message, /أكّد/);
  assert.equal((await step(b, 'model', { model: HAIKU, effort: 'low', external: true })).status, 200);
  assert.match((await step(b, 'model', { model: HAIKU, effort: 'low', via: 'bridge' })).body.message, /agent-bridge/);

  const trial = await w.start('test');
  assert.equal((await trial.step(a, 'model', { model: HAIKU, effort: 'low' })).status, 400);
});

test('while one card works, the model of a later one can be changed, not its own', async () => {
  const a = agent('أ');
  const later = agent('ب', [a.id]);
  const { step, go } = await (await setup([a, later])).start();
  let answers;
  reply = async () => { answers ??= [await step(a, 'model', { model: HAIKU, effort: 'low' }), await step(later, 'model', { model: HAIKU, effort: 'max' })]; return {}; };
  const { run } = await go();
  assert.deepEqual(answers.map((x) => x.status), [409, 200]);
  assert.equal(answers[1].body.active, true);
  assert.deepEqual([last(run, a).model.id, last(run, later).model.id, last(run, later).model.effort], [OPUS, HAIKU, 'max']);
  assert.ok(run.events.some((e) => e.agentId === later.id && e.text.includes('اخترت له')));
});
