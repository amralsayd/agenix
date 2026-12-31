import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATALOGUE } from '../src/domain/components.js';
import { newRule } from '../src/domain/conditions.js';
import { missingIn } from '../src/domain/graph.js';
import { CHOICE, fromAnswer, outputSchema, placeIn, PLACES, readOutput } from '../src/domain/output.js';
import { drawSources, mapReads, readProblems, sharedValues, tablesFor } from '../src/domain/tables.js';
import { fillTemplates, renameTokens } from '../src/domain/templates.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let app; let dataDir; let pid; let service; let sent; let asked; let answers;
/** Stands in for the Claude API: keeps what was asked, and answers with the next prepared text. */
before(async () => {
  asked = []; answers = []; sent = [];
  service = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (req.url.startsWith('/orders')) { sent.push(JSON.parse(body)); return res.writeHead(200, { 'content-type': 'application/json' }).end('{}'); }
    asked.push(JSON.parse(body));
    const events = [
      ['message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: answers.shift() } }], ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }], ['message_stop', {}],
    ];
    return res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map(([type, e]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...e })}\n\n`).join(''));
  });
  await new Promise((r) => { service.listen(0, '127.0.0.1', r); });
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  const { createClaude } = await import('../src/providers/claude.js');
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')), claude: createClaude({ apiKey: 'k', baseURL: `http://127.0.0.1:${service.address().port}`, maxRetries: 0 }) });
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '', aiVia: 'api' })).body.id;
});
after(async () => { await app.close(); service.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload, headers = {}) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400', ...headers } });
  let { body } = res;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
async function picture() {
  const head = Buffer.from('--xx\r\ncontent-disposition: form-data; name="files"; filename="p.png"\r\ncontent-type: image/png\r\n\r\n');
  return (await call('POST', `/projects/${pid}/files`, Buffer.concat([head, PNG, Buffer.from('\r\n--xx--\r\n')]), { 'content-type': 'multipart/form-data; boundary=xx' })).body[0];
}
const position = { x: 0, y: 0 };
const make = (type, config) => ({ id: randomUUID(), type, config: { ...structuredClone(CATALOGUE.find((c) => c.type === type).config), ...config } });
const shape = (kind, over = {}) => ({ kind, choices: [], columns: [], ...over });
const column = (name, type = 'text') => ({ name, type, hint: '' });
const agent = (name, from = [], over = {}) => ({
  id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [],
  inputs: { initial: !from.length, agentIds: from }, position, ...over,
});
const on = (writer, value) => ({ ...newRule(), subject: 'cell', fileId: writer.id, column: CHOICE, op: 'eq', value });
const condition = (from, ...branches) => ({ id: randomUUID(), name: 'شرط', kind: 'rules', inputs: { initial: false, agentIds: [from.id] }, elseLabel: 'غير ذلك', position, branches: branches.map(([label, ...rules]) => ({ id: randomUUID(), label, match: 'all', rules })) });
async function start(agents, conditions = [], mode = 'test') {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  const put = await call('PUT', url, { revision: w.revision, name: 'آلية', description: '', input: { ...w.input, text: 'مدخل' }, report: w.report, agents, conditions });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const made = await call('POST', `${url}/runs`, { mode, external: true });
  if (made.status !== 201) return made;
  const at = `${url}/runs/${made.body.id}`;
  const go = async () => { const r = await call('POST', `${at}/advance`, { single: false }); assert.equal(r.status, 200, JSON.stringify(r.body)); return (await call('GET', at)).body; };
  return { at, url, go, get: async () => (await call('GET', at)).body };
}
const failure = (run) => Object.values(run.steps).flatMap((s) => s.attempts.map((a) => a.error)).filter(Boolean).join('|');

test('a shape: what it lacks, what the model must return, and how its answer reads', () => {
  const a = agent('مصنف', [], { output: shape('choice', { choices: ['أ'] }) });
  assert.match(missingIn(a).join(), /اختياران/);
  a.output.choices.push('أ');
  assert.match(missingIn(a).join(), /مكررة/);
  a.output.choices[1] = 'ب';
  assert.deepEqual(missingIn(a), []);
  assert.deepEqual(outputSchema(a).properties.choice.enum, ['أ', 'ب']);
  assert.equal(fromAnswer(a, '{"choice":"ب"}'), 'ب');
  assert.throws(() => readOutput(a, 'لا يوجد أ'), /ليست من اختياراته/);

  const t = agent('جدول', [], { output: shape('table', { columns: [column('الاسم'), column('العدد', 'number'), column('المكان', 'place')] }) });
  const text = fromAnswer(t, JSON.stringify({ rows: [{ c1: 'قط', c2: 3, c3: { x: 10.04, y: 5, w: 20, h: 30 } }, { c1: 'كلب', c2: null, c3: null }] }));
  assert.deepEqual(readOutput(t, text).rows, [{ الاسم: 'قط', العدد: 3, المكان: '10, 5, 20, 30' }, { الاسم: 'كلب', العدد: null, المكان: null }]);
  assert.throws(() => fromAnswer(t, 'كلام'), /بالشكل المطلوب/);
  assert.throws(() => readOutput(t, 'كلام'), /أعد تنفيذه/);
  assert.deepEqual(placeIn('90, 0, 20, 10'), { x: 90, y: 0, w: 10, h: 10 });
  for (const bad of ['', 'أ', '1,2,3', '-1,0,5,5', '0,0,0,5']) assert.equal(placeIn(bad), null);
});

test('later steps list an earlier result by name, and hear when it no longer fits', () => {
  const a = agent('مصنف', [], { output: shape('fields', { columns: [column('النوع'), column('العدد', 'number')] }) });
  const b = agent('لاحق', [a.id], { components: [make('filter', { table: { id: a.id, sheet: '' }, rules: [{ column: 'العدد', op: 'gt', value: '1' }] })] });
  const w = { input: { fileIds: [] }, agents: [a, b], conditions: [] };
  assert.deepEqual(tablesFor(w, [], b).find((t) => t.id === a.id), { id: a.id, sheet: '', columns: ['النوع', 'العدد'], label: 'مخرج «مصنف»' });
  assert.deepEqual(sharedValues(w, b).map((v) => v.label), ['مخرج مصنف', 'مخرج مصنف: النوع', 'مخرج مصنف: العدد']);
  assert.deepEqual(readProblems(w, b), []);
  a.output.columns.pop();
  assert.match(readProblems(w, b)[0], /لم يعد.*العدد/);
  a.output.kind = 'text';
  assert.match(readProblems(w, b)[0], /نوع مخرجه الآن نص/);
  const c = condition(a, ['نعم', on(a, 'قديم')]);
  a.output = shape('choice', { choices: ['جديد', 'آخر'] });
  assert.match(readProblems({ ...w, conditions: [c] }, c)[0], /ليس من اختيارات/);
  assert.equal(mapReads(b.components[0], () => 'x').config.table.id, 'x');
});

test('results placed in a request: whole, a field, inside JSON text, and after a rename', () => {
  const config = { method: 'POST', bodyType: 'json', body: '{"all":{{مخرج أ}},"n":{{مخرج أ: عدد}},"t":"س {{مخرج أ: نص}}","k":{{other}}}', form: [], query: [{ name: 'q', value: '{{مخرج أ: نص}}' }] };
  const outputs = { 'مخرج أ': { عدد: 2 }, 'مخرج أ: عدد': 2, 'مخرج أ: نص': 'قال "نعم"' };
  const done = fillTemplates(config, { outputs });
  assert.equal(done.body, '{"all":{"عدد":2},"n":2,"t":"س قال \\"نعم\\"","k":{{other}}}');
  assert.equal(done.query[0].value, 'قال "نعم"');
  assert.throws(() => fillTemplates(config, { outputs: {} }), /غير متاح/);
  assert.match(renameTokens({ type: 'http', config: { ...config, url: '' } }, new Map([['مخرج أ', 'مخرج ب'], ['مخرج أ: عدد', 'مخرج ب: عدد']])).config.body, /مخرج ب}}.*مخرج ب: عدد/);
});

test('a choice picks the path, whatever other words mean', async () => {
  const a = agent('مصنف', [], { model: 'claude-sonnet-5-6', output: shape('choice', { choices: ['اشخاص', 'حيوان'] }) });
  const c = condition(a, ['اشخاص', on(a, 'اشخاص')], ['حيوان', on(a, 'حيوان')]);
  const ends = c.branches.map((b) => agent(b.label, [`${c.id}/${b.id}`]));
  answers = ['{"choice":"حيوان"}'];
  const live = await (await start([a, ...ends], [c], 'live')).go();
  assert.equal(live.state, 'done', failure(live));
  assert.deepEqual(ends.map((e) => live.steps[e.id].status), ['skipped', 'done']);
  assert.equal(live.steps[a.id].approvedOutput, 'حيوان');
  assert.equal(asked.at(-1).output_config.format.type, 'json_schema');
  assert.doesNotMatch(asked.at(-1).system, /Markdown/);
  const safe = await (await start([a, ...ends], [c])).go();
  assert.deepEqual(ends.map((e) => safe.steps[e.id].status), ['done', 'skipped']);
});

test('rows of an agent feed a tool, a template and a request of later agents', async () => {
  const a = agent('مستخرج', [], { model: 'claude-sonnet-5-6', output: shape('table', { columns: [column('الاسم'), column('العدد', 'number')] }) });
  const ref = { id: a.id, sheet: '' };
  const pick = make('filter', { table: ref, rules: [{ column: 'العدد', op: 'gt', value: '5' }] });
  const words = make('template', { text: 'الأول {{س}}', values: [{ name: 'س', table: { id: pick.id, sheet: '' }, show: 'cell', column: 'الاسم' }] });
  const post = { ...make('http', { method: 'POST', url: `http://127.0.0.1:${service.address().port}/orders`, bodyType: 'json', body: '{"rows":{{مخرج مستخرج}}}' }) };
  const b = agent('مرسل', [a.id], { components: [pick, words, post] });
  answers = ['{"rows":[{"c1":"قط","c2":2},{"c1":"كلب","c2":9}]}'];
  const w = await start([a, b], [], 'live');
  let run = await w.go();
  assert.equal(run.state, 'awaiting', failure(run));
  const made = run.steps[b.id].attempts[0].components;
  assert.deepEqual(made.find((c) => c.id === pick.id).result.output.rows, [['كلب', 9]]);
  assert.equal(made.find((c) => c.id === words.id).result.output.text, 'الأول كلب');
  assert.equal(sent.length, 0);
  run = (await call('POST', `${w.at}/steps/${b.id}/approve`, { output: 'نعم', resend: false })).body;
  assert.equal(run.state, 'done', failure(run));
  assert.deepEqual(sent, [{ rows: [{ الاسم: 'قط', العدد: 2 }, { الاسم: 'كلب', العدد: 9 }] }]);
});

test('an agent finds places, its component marks them, and an edit before approval moves the marks', async () => {
  const file = await picture();
  const ask = make('ask', { label: 'الصورة', accept: 'image', share: true });
  const a = agent('مستلم', [], { components: [ask] });
  const b = agent('معلّم', [a.id], { model: 'claude-sonnet-5-6', mode: 'approval', output: shape('image', { columns: PLACES }) });
  assert.match(missingIn(b).join(), /رسم على الصورة/);
  const draw = make('draw', { image: { id: ask.id, sheet: '' }, table: { id: b.id, sheet: '' }, place: 'المكان', write: 'الاسم', caption: 'تم' });
  b.components = [draw];
  assert.deepEqual([missingIn(b), readProblems({ input: { fileIds: [] }, agents: [a, b], conditions: [] }, b)], [[], []]);
  assert.deepEqual(drawSources({ agents: [a, b], conditions: [] }, b).images, [ask]);
  answers = ['{"rows":[{"c1":"سعد","c2":{"x":10,"y":20,"w":30,"h":40}},{"c1":"خفي","c2":null}]}'];
  const w = await start([a, b], [], 'live');
  await w.go();
  assert.equal((await call('POST', `${w.at}/steps/${a.id}/provide`, { files: { [ask.id]: [file.id] } })).status, 200);
  let run = await w.go();
  assert.equal(run.state, 'awaiting', failure(run));
  // The picture came to an earlier agent, and the one that marks it still sees it.
  assert.ok(asked.at(-1).messages[0].content.some((c) => c.type === 'image'));
  const { result, final } = run.steps[b.id].attempts[0].components[0];
  assert.deepEqual([final, result.status, result.output], [true, 'note', { type: 'image', name: 'الصورة بعد التحليل', file: { id: file.id, name: 'p.png', mime: 'image/png' }, shape: 'circle', color: '#F2B705', caption: 'تم', marks: [{ x: 10, y: 20, w: 30, h: 40, label: 'سعد' }] }]);
  const approve = (output) => call('POST', `${w.at}/steps/${b.id}/approve`, { output, resend: false });
  assert.equal((await approve('كلام')).status, 400);
  assert.equal((await w.get()).state, 'awaiting');
  run = (await approve('[{"الاسم":"سعد","المكان":"1, 2, 3, 4"}]')).body;
  assert.equal(run.state, 'done', failure(run));
  assert.deepEqual(run.steps[b.id].attempts[0].components[0].result.output.marks, [{ x: 1, y: 2, w: 3, h: 4, label: 'سعد' }]);
});

test('trials and saved cases work on example rows', async () => {
  const a = agent('مستخرج', [], { output: shape('table', { columns: [column('الاسم'), column('العدد', 'number')] }) });
  const component = make('sort', { table: { id: a.id, sheet: '' }, column: 'العدد' });
  const outputs = [{ id: a.id, name: a.name, output: a.output }];
  const tried = await call('POST', `/projects/${pid}/components/try`, { component, related: [], outputs });
  assert.deepEqual(tried.body.output.rows, [['الاسم 2', 2], ['الاسم 1', 1]]);
  const { url } = await start([a]);
  assert.equal((await call('POST', `${url}/cases`, { name: 'ح', component, related: [], outputs })).status, 201);
  const check = async (config) => (await call('POST', `${url}/cases/check`, { component: { ...component, config: { ...component.config, ...config } } })).body[0].pass;
  assert.deepEqual([await check({}), await check({ direction: 'asc' })], [true, false]);
  const file = await picture();
  const ask = make('ask', { label: 'صورة', accept: 'image', sampleIds: [file.id] });
  const draw = make('draw', { image: { id: ask.id, sheet: '' }, caption: 'نص' });
  assert.equal((await call('POST', `/projects/${pid}/components/try`, { component: draw, related: [ask], outputs: [] })).body.output.caption, 'نص');
});
