import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATALOGUE } from '../src/domain/components.js';
import { zip } from '../src/domain/zip.js';
import { PLAN } from '../src/share/draft.js';
import { unzip } from '../src/storage/files.js';

let app; let dataDir; let service; let asked; let answer; let pid; let other;
before(async () => {
  asked = [];
  service = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    asked.push(JSON.parse(body));
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer);
    const pieces = text.match(/[\s\S]{1,200}/g);
    const events = [
      ['message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }], ...pieces.map((t) => ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: t } }]), ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }], ['message_stop', {}],
    ];
    return res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map(([type, e]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...e })}\n\n`).join(''));
  });
  await new Promise((r) => { service.listen(0, '127.0.0.1', r); });
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  const { createClaude } = await import('../src/providers/claude.js');
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')), claude: createClaude({ apiKey: 'k', baseURL: `http://127.0.0.1:${service.address().port}`, maxRetries: 0 }) });
  const project = async (name) => (await call('POST', '/projects', { name, description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: 'سر المشروع', aiVia: 'api' })).body.id;
  [pid, other] = [await project('أ'), await project('ب')];
});
after(async () => { await app.close(); service.close(); await rm(dataDir, { recursive: true }); });

async function raw(method, url, payload, headers = {}) { return app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400', ...headers } }); }
async function call(method, url, payload) {
  const res = await raw(method, url, payload);
  let { body } = res;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
const upload = async (url, name, data) => {
  const head = Buffer.from(`--xx\r\ncontent-disposition: form-data; name="f"; filename="${name}"\r\ncontent-type: application/octet-stream\r\n\r\n`);
  const res = await raw('POST', url, Buffer.concat([head, Buffer.from(data), Buffer.from('\r\n--xx--\r\n')]), { 'content-type': 'multipart/form-data; boundary=xx' });
  return { status: res.statusCode, body: res.json() };
};
const make = (key, config) => { const c = CATALOGUE.find((x) => x.key === key); return { id: randomUUID(), type: c.type, config: { ...structuredClone(c.config), ...config } }; };
const agent = (name, from = [], over = {}) => ({
  id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [],
  inputs: { initial: !from.length, agentIds: from }, position: { x: 0, y: 0 }, ...over,
});
const workflowsOf = async (p) => (await call('GET', `/projects/${p}/workflows`)).body;

test('a zip made here opens again, names and bytes intact', async () => {
  const data = new Uint8Array([0, 255, 1, 2]);
  const files = await unzip(Buffer.from(zip([{ name: 'تقرير.md', data }, { name: 'files/a', data: new Uint8Array() }])), 'x');
  assert.deepEqual(files.map((f) => [f.name, [...f.buffer]]), [['تقرير.md', [0, 255, 1, 2]], ['files/a', []]]);
});

test('a workflow moves to another project with its files and without a single secret', async () => {
  const { body: [file] } = await upload(`/projects/${pid}/files`, 'd.csv', 'الاسم,الدرجة\nسعد,90\n');
  const connection = { name: 'خدمة', type: 'bearer', baseUrl: 'https://api.test/v1', settings: {}, secrets: { token: 'TOP-SECRET-1' } };
  const { body: link } = await call('POST', `/projects/${pid}/connections`, connection);
  const ask = make('ask', { label: 'درجات', sampleIds: [file.id] });
  const get = make('http-get', { connectionId: link.id, url: '/orders?api_key=TOP-SECRET-2&page=1', headers: [{ name: 'X-Auth-Token', value: 'TOP-SECRET-3' }, { name: 'Accept', value: 'a/b' }], query: [{ name: 'key', value: '{{المستلم}}' }] });
  const post = make('http-send', { url: 'https://u:TOP-SECRET-4@b.test/x' });
  const agents = [agent('قارئ', [], { components: [ask, get, post] })];
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية/1', description: 'و' });
  await call('PUT', `/projects/${pid}/workflows/${w.id}`, { revision: 1, name: 'آلية/1', description: 'و', input: { ...w.input, fileIds: [file.id] }, report: w.report, agents, conditions: [] });

  const res = await raw('GET', `/projects/${pid}/workflows/${w.id}/export?files=yes`);
  assert.equal(res.statusCode, 200);
  assert.equal(decodeURIComponent(res.headers['content-disposition']), "attachment; filename*=UTF-8''آلية-1.agenix.zip");
  const entries = await unzip(res.rawPayload, 'x');
  const text = entries.map((e) => e.buffer.toString()).join('\n');
  assert.ok(!/TOP-SECRET|سر المشروع/.test(text), 'a secret left with the file');
  assert.match(text, /page=1/);
  assert.match(text, /\{\{المستلم\}\}/);

  // Without the connection there: its address stays visible, and the user is told.
  const first = await upload(`/projects/${other}/workflows/import`, 'x.zip', res.rawPayload);
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const { body: copy } = await call('GET', `/projects/${other}/workflows/${first.body.id}`);
  const [askCopy, getCopy] = copy.agents[0].components;
  assert.equal(getCopy.config.connectionId, null);
  assert.equal(getCopy.config.url, 'https://api.test/v1/orders?api_key=&page=1');
  assert.match(first.body.notes.join('|'), /X-Auth-Token.*يحتاج اتصالاً/);
  const { body: there } = await call('GET', `/projects/${other}/files`);
  assert.deepEqual(there.map((f) => f.name), ['d.csv']);
  assert.deepEqual([askCopy.config.sampleIds, copy.input.fileIds], [[there[0].id], [there[0].id]]);
  assert.notEqual(there[0].id, file.id);

  // With the same service known there, its own connection is used.
  const { body: mine } = await call('POST', `/projects/${other}/connections`, { ...connection, secrets: { token: 'other' } });
  const second = await upload(`/projects/${other}/workflows/import`, 'x.zip', res.rawPayload);
  assert.equal((await call('GET', `/projects/${other}/workflows/${second.body.id}`)).body.agents[0].components[1].config.connectionId, mine.id);

  const bare = await unzip((await raw('GET', `/projects/${pid}/workflows/${w.id}/export`)).rawPayload, 'x');
  assert.deepEqual(bare.map((e) => e.name), ['workflow.json']);
  assert.ok(!bare[0].buffer.toString().includes(file.id));
});

test('a file that is not a sound workflow is refused and leaves nothing behind', async () => {
  const count = async () => [(await workflowsOf(pid)).length, (await call('GET', `/projects/${pid}/files`)).body.length];
  const before = await count();
  const pack = (main) => zip([{ name: 'workflow.json', data: new TextEncoder().encode(typeof main === 'string' ? main : JSON.stringify(main)) }]);
  const a = agent('أ'); const b = agent('ب', [a.id]);
  const sound = { name: 'س', description: '', input: { text: '', fileIds: [], position: { x: 0, y: 0 } }, report: { position: { x: 0, y: 0 } }, agents: [a, b], conditions: [] };
  const main = { format: 'agenix-workflow', version: 1, workflow: sound };
  const loop = { ...sound, agents: [{ ...a, inputs: { initial: false, agentIds: [b.id] } }, b] };
  for (const [data, reason] of [
    ['كلام', /تالف/], [pack('كلام'), /ليس آلية/], [pack({ ...main, format: 'x' }), /ليس آلية/], [pack({ ...main, version: 9 }), /أحدث/],
    [pack({ ...main, workflow: { ...sound, extra: 1 } }), /غير صالح/], [pack({ ...main, workflow: { ...sound, agents: [{ ...a, id: '../x' }] } }), /غير صالح/], [pack({ ...main, workflow: loop }), /دائرة/],
  ]) {
    const { status, body } = await upload(`/projects/${pid}/workflows/import`, 'x.zip', data);
    assert.equal(status, 400);
    assert.match(body.message, reason);
  }
  assert.deepEqual(await count(), before);
  const odd = await upload(`/projects/${pid}/workflows/import`, 'x.zip', pack({ ...main, workflow: { ...sound, agents: [{ ...a, model: 'gone' }] } }));
  assert.match(odd.body.notes[0], /نموذج غير متاح/);
  assert.equal((await call('GET', `/projects/${pid}/workflows/${odd.body.id}`)).body.agents[0].model, 'stand-in');
});

const step = (over) => ({ id: '', kind: 'agent', name: '', role: '', icon: 'bot', after: [{ step: 'input', path: '' }], instructions: 'اعمل', approval: false, output: 'text', choices: [], fields: [], tools: [], decides: 'rules', otherwise: '', paths: [], ...over });
const tool = (over) => ({ id: '', tool: 'ask', name: '', reads: '', also: '', text: '', columns: [], settings: [], tests: [], measures: [], ...over });
const setting = (o) => Object.entries(o).map(([name, value]) => ({ name, value }));
const from = (id, p = '') => [{ step: id, path: p }];
const draft = async (body) => {
  const res = await call('POST', `/projects/${pid}/workflows/draft`, { text: 'صنّف الطلبات ثم أرسل العاجل منها', model: 'claude-sonnet-5-6', effort: 'medium', via: 'project', ...body });
  return { status: res.status, messages: res.status === 200 ? (typeof res.body === 'string' ? res.body.trim().split('\n').map((l) => JSON.parse(l)) : [res.body]) : [], body: res.body };
};

test('the plan format uses only what the service accepts, and every object is closed', () => {
  const walk = (s) => {
    assert.ok(Object.keys(s).every((k) => ['type', 'enum', 'items', 'properties', 'required', 'additionalProperties'].includes(k)));
    if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(walk); }
    if (s.items) walk(s.items);
  };
  walk(PLAN);
});

test('a description becomes a workflow that runs', async () => {
  answer = {
    name: 'فرز الطلبات', description: 'يصنف ويرسل', notes: ['أضف عنوان الخدمة'],
    steps: [
      step({ id: 'read', name: 'قارئ الطلبات', tools: [tool({ id: 'file', name: 'ملف الطلبات', settings: setting({ accept: 'table', required: 'no' }) }), tool({ id: 'late', tool: 'filter', name: 'المتأخر', reads: 'file', tests: [{ column: 'الحالة', op: 'eq', value: 'متأخر' }] })] }),
      step({ id: 'sort', name: 'المصنّف', after: from('read'), output: 'choice', choices: ['عاجل', 'عادي'] }),
      step({ id: 'if', kind: 'condition', name: 'الأهمية', after: from('sort'), otherwise: 'عادي', paths: [{ id: 'yes', label: 'عاجل', when: '', match: 'all', rules: [{ checks: 'output', of: 'sort', measure: 'rows', column: '', op: 'eq', value: 'عاجل' }] }] }),
      step({ id: 'send', name: 'المرسل', after: from('if', 'yes'), tools: [tool({ id: 'post', tool: 'http-send', name: '', text: '{"kind":"{{step:sort}}","text":"{{result}}"}', settings: setting({ url: 'https://api.test/x', method: 'GET' }) })] }),
      step({ id: 'sum', name: 'الملخص', after: from('if', 'else'), tools: [tool({ id: 'words', tool: 'template', name: 'نص', text: 'التصنيف {{step:sort}}، {{step:ghost}}{{received}}' })] }),
    ],
  };
  const { messages } = await draft();
  const done = messages.at(-1);
  assert.equal(done.type, 'done', JSON.stringify(done));
  assert.deepEqual(messages.filter((m) => m.type === 'steps').at(-1).names, ['قارئ الطلبات', 'المصنّف', 'الأهمية', 'المرسل', 'الملخص']);
  assert.deepEqual(done.missing, []);
  assert.ok(done.notes.includes('أضف عنوان الخدمة'));
  assert.match(done.notes.join('|'), /محتوى «ملف الطلبات» لا يُرسل إلى Claude، بل نتائج أدوات البيانات/);
  assert.match(done.notes.join('|'), /«الملخص» لم يُعرف مصدرها.*أسماء الأعمدة في «المتأخر»/);
  const sentPrompt = JSON.stringify(asked.at(-1));
  assert.ok(sentPrompt.includes('صنّف الطلبات'));
  assert.ok(!sentPrompt.includes('سر المشروع'));

  const url = `/projects/${pid}/workflows/${done.id}`;
  const { body: w } = await call('GET', url);
  const [read, sort, send, sum] = w.agents;
  assert.equal(send.mode, 'approval');
  assert.equal(send.components[0].config.method, 'POST');
  assert.equal(send.components[0].config.body, '{"kind":"{{مخرج المصنّف}}","text":"{{النتيجة}}"}');
  assert.equal(sum.components[0].config.text, 'التصنيف {{مخرج المصنّف}}، {{المستلم}}');
  assert.equal(read.components[1].config.table.id, read.components[0].id);
  assert.equal(read.components[0].config.share, undefined);
  assert.equal(new Set([...w.agents, ...w.conditions].map((n) => `${n.position.x},${n.position.y}`)).size, 5);
  assert.equal(read.model, 'stand-in');

  const { body: made } = await call('POST', `${url}/runs`, { mode: 'test' });
  assert.ok(made.id, JSON.stringify(made));
  const { body: [table] } = await upload(`/projects/${pid}/files`, 'o.csv', 'الحالة,رقم\nمتأخر,1\nجديد,2\n');
  const at = `${url}/runs/${made.id}`;
  await call('POST', `${at}/advance`, { single: false });
  await call('POST', `${at}/steps/${read.id}/provide`, { files: { [read.components[0].id]: [table.id] } });
  await call('POST', `${at}/advance`, { single: false });
  const { body: run } = await call('GET', at);
  assert.equal(run.state, 'done', JSON.stringify(run.steps));
  assert.deepEqual(run.steps[send.id].attempts[0].components[0].result.output.request.body, `{"kind":"عاجل","text":${JSON.stringify(run.steps[send.id].approvedOutput)}}`);
  const full = await call('GET', `${at}/tables/${read.components[1].id}`);
  assert.deepEqual(full.body, { name: 'المتأخر', columns: ['الحالة', 'رقم'], rows: [['متأخر', full.body.rows[0][1]]] });
  assert.equal((await call('GET', `${at}/tables/${read.components[0].id}`)).status, 404);
});

test('a poor plan is repaired or refused, never half stored', async () => {
  answer = { name: '', description: '', notes: [], steps: [
    step({ id: 'a', name: 'نفسه', after: from('b') }), step({ id: 'b', name: 'نفسه', after: [...from('a'), ...from('nobody')] }),
    step({ id: 'c', name: '', kind: 'condition', after: [], paths: [] }),
    step({ id: 'd', name: '{{x}}', output: 'image', fields: [{ name: 'المكان', type: 'place', hint: '' }], tools: [tool({ id: 't', tool: 'draw', reads: 'd', settings: setting({ color: 'red' }) }), tool({ id: 't', tool: 'web' })] }),
  ] };
  const { messages } = await draft();
  const done = messages.at(-1);
  assert.equal(done.type, 'done', JSON.stringify(done));
  const { body: w } = await call('GET', `/projects/${pid}/workflows/${done.id}`);
  assert.deepEqual(w.agents.map((a) => a.name), ['نفسه', 'نفسه 2', 'x']);
  assert.equal(w.agents[2].components.length, 1);
  assert.equal(w.agents[2].components[0].config.place, 'المكان');
  assert.ok(done.missing.length > 0);

  // The picture and the places, the wrong way round.
  answer = { name: 'ص', description: '', notes: [], steps: [step({ id: 'p', name: 'محلل', output: 'fields', fields: [{ name: 'المكان', type: 'place', hint: '' }], tools: [tool({ id: 'img', settings: setting({ accept: 'image' }) }), tool({ id: 'mark', tool: 'draw', reads: 'img', also: 'p' })] })] };
  const { body: drawn } = await call('GET', `/projects/${pid}/workflows/${(await draft()).messages.at(-1).id}`);
  const [reader] = drawn.agents;
  assert.deepEqual([reader.components[1].config.image.id, reader.components[1].config.table.id, reader.components[1].config.place], [reader.components[0].id, reader.id, 'المكان']);

  const before = (await workflowsOf(pid)).length;
  for (const bad of ['ليس مخططاً', { name: 'س', steps: [] }, { name: 'س', steps: [{ kind: 'agent' }] }]) {
    answer = bad;
    const { messages: [m] } = await draft();
    assert.equal(m.type, 'error');
  }
  assert.equal((await workflowsOf(pid)).length, before);
  assert.match((await draft({ model: 'stand-in' })).body.message, /يحتاج نموذج Claude/);
  assert.match((await draft({ via: 'bridge' })).messages[0].message, /agent-bridge متوقف/);
  assert.ok((await readdir(path.join(dataDir, 'projects', pid))).includes('workflows'));
});

test('a calculation becomes a script that waits for approval', async () => {
  answer = { name: 'عدّ الصور', description: '', notes: [], steps: [
    step({ id: 'count', name: 'العدّاد', work: 'script', tools: [tool({ id: 'photos', name: 'الصور', settings: setting({ accept: 'image', many: 'yes', required: 'no' }) }), tool({ id: 's', tool: 'script', name: 'العدد', reads: 'photos', columns: ['العدد'], text: 'function main(data) { return [{ العدد: data.source.length }]; }', settings: setting({ language: 'js', output: 'table' }) })] }),
    step({ id: 'tell', name: 'الكاتب', after: from('count') }),
  ] };
  const done = (await draft()).messages.at(-1);
  assert.equal(done.type, 'done', JSON.stringify(done));
  assert.deepEqual(done.missing, []);
  const { body: w } = await call('GET', `/projects/${pid}/workflows/${done.id}`);
  const [count] = w.agents;
  assert.equal(count.by, 'script');
  assert.deepEqual([count.components[1].config.approved, count.components[1].config.uses], [false, [{ name: 'source', kind: 'files', table: { id: count.components[0].id, sheet: '' } }]]);
  assert.deepEqual(done.scripts.map((x) => [x.agentId, x.id, x.replaces]), [[count.id, count.components[1].id, true]]);
  assert.equal((await call('POST', `/projects/${pid}/workflows/${done.id}/runs`, { mode: 'test' })).status, 400);
});

test('a script is suggested from the task and the names of its sources only', async () => {
  const suggest = async (over) => {
    const res = await call('POST', `/projects/${pid}/scripts/suggest`, { task: 'قارن أحجام الصور', language: 'auto', agentOutput: null, sources: [{ name: 'photos', kind: 'files', label: 'الصور', columns: [] }, { name: 'table', kind: 'table', label: 'القائمة', columns: ['الاسم'] }], model: 'claude-sonnet-5-6', effort: 'medium', via: 'project', ...over });
    return typeof res.body === 'string' ? JSON.parse(res.body.trim().split('\n').at(-1)) : res.body;
  };
  answer = { possible: true, reason: 'حساب فقط', name: 'الأحجام', language: 'python', uses: ['photos', 'ghost'], output: 'table', columns: ['name'], code: 'def main(data):\n    return []' };
  const got = await suggest();
  assert.deepEqual([got.type, got.language, got.uses, got.possible], ['done', 'python', ['photos'], true]);
  const sent = JSON.stringify(asked.at(-1));
  assert.ok(sent.includes('قارن أحجام الصور') && sent.includes('القائمة') && !sent.includes('سر المشروع'));
  assert.equal((await suggest({ language: 'bash' })).language, 'bash');
  answer = { ...answer, possible: false, code: '' };
  assert.equal((await suggest()).possible, false);
  answer = { ...answer, possible: true };
  assert.equal((await suggest()).type, 'error');
  assert.match((await suggest({ model: 'stand-in' })).message, /يحتاج نموذج Claude/);
});
