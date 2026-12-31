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
import { sameSettings } from '../src/domain/graph.js';

/** `answer` gets the plan that was sent and gives Claude's reply. */
let app; let dataDir; let service; let answer; let asked; let pid;
const planIn = (body) => JSON.parse(/<workflow>\n([\s\S]*)\n<\/workflow>/.exec(body.messages[0].content[0].text)[1]);
before(async () => {
  service = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    asked = JSON.parse(body);
    const text = JSON.stringify({ summary: 'تم', name: '', removed: [], notes: [], ...answer(planIn(asked)) });
    const events = [
      ['message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }], ['content_block_delta', { index: 0, delta: { type: 'text_delta', text } }], ['content_block_stop', { index: 0 }],
      ['message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } }], ['message_stop', {}],
    ];
    return res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map(([type, e]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...e })}\n\n`).join(''));
  });
  await new Promise((r) => { service.listen(0, '127.0.0.1', r); });
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  const { createClaude } = await import('../src/providers/claude.js');
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')), claude: createClaude({ apiKey: 'k', baseURL: `http://127.0.0.1:${service.address().port}`, maxRetries: 0 }) });
  pid = (await call('POST', '/projects', { name: 'أ', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: 'سر المشروع', aiVia: 'api' })).body.id;
});
after(async () => { await app.close(); service.close(); await rm(dataDir, { recursive: true }); });
async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let { body } = res; try { body = res.json(); } catch { /* lines */ }
  return { status: res.statusCode, body };
}
const change = async (project, wid, reply, body = {}) => {
  answer = reply;
  const res = await app.inject({ method: 'POST', url: `/api/projects/${project}/workflows/${wid}/edit`, headers: { host: 'localhost:3400' }, payload: { text: 'عدّل', model: 'claude-sonnet-5-6', effort: 'medium', via: 'project', ...body } });
  return res.body.trim().split('\n').map((l) => JSON.parse(l)).at(-1);
};
const make = (key, config) => { const c = CATALOGUE.find((x) => x.key === key); return { id: randomUUID(), type: c.type, config: { ...structuredClone(c.config), ...config } }; };
const agent = (name, from = [], over = {}) => ({ id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [], inputs: { initial: !from.length, agentIds: from }, position: { x: 0, y: 0 }, ...over });
const add = async (agents, conditions = []) => {
  const w = (await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: 'و' })).body;
  const { status, body } = await call('PUT', `/projects/${pid}/workflows/${w.id}`, { revision: 1, name: 'آلية', description: 'و', input: { text: 'سري جداً', fileIds: [], position: { x: 0, y: 0 } }, report: { position: { x: -1200, y: 0 } }, agents, conditions });
  assert.equal(status, 200, JSON.stringify(body));
  return body;
};
const notes = (r) => r.changes.map((c) => `${c.kind}|${c.node}|${c.note}`);

test('every ready example comes back from its plan exactly as it was', async () => {
  let count = 0;
  for (const kind of ['basics', 'connected']) {
    await call('POST', '/examples', { kind });
  }
  for (const project of (await call('GET', '/projects')).body.filter((p) => p.id !== pid)) {
    await call('PATCH', `/projects/${project.id}`, { aiVia: 'api' });
    for (const { id } of (await call('GET', `/projects/${project.id}/workflows`)).body) {
      const real = (await call('GET', `/projects/${project.id}/workflows/${id}`)).body;
      const got = await change(project.id, id, (plan) => ({ steps: plan.steps, description: plan.description, name: plan.name }));
      assert.equal(got.type, 'done', `${real.name}: ${got.message}`);
      assert.deepEqual(got.changes, [], real.name);
      for (const k of ['name', 'description', 'input', 'report', 'agents', 'conditions']) assert.deepEqual(got.workflow[k], real[k], `${real.name}: ${k}`);
      count += 1;
    }
  }
  assert.ok(count >= 8, String(count));
});

test('only what was asked changes, and what a plan cannot say stays', async () => {
  const link = (await call('POST', `/projects/${pid}/connections`, { name: 'خدمة', type: 'bearer', baseUrl: 'https://api.test', settings: {}, secrets: { token: 'T' } })).body;
  const get = make('http-get', { connectionId: link.id, url: '/orders?api_key=HIDDEN-1', headers: [{ name: 'X-Name', value: '{{المدخل الأولي}}' }], share: true });
  const rows = make('rows', { name: 'الطلبات', table: { id: get.id, sheet: 'items' }, fields: [{ field: 'state', name: 'الحالة' }] });
  const late = make('filter', { name: 'المتأخرة', table: { id: rows.id, sheet: '' }, rules: [{ column: 'الحالة', op: 'eq', value: 'late' }] });
  const reader = agent('القارئ', [], { components: [get, rows, late], model: 'claude-opus-5-6', effort: 'high', expectedOutput: 'ملخص' });
  const post = make('http-send', { url: 'https://b.test/x', headers: [{ name: 'X-Note', value: 'ثابت' }], body: '{"text":"{{مخرج القارئ}}","secret":"HIDDEN-2"}' });
  const sender = agent('المرسل', [reader.id], { components: [post], mode: 'approval', position: { x: -390, y: 0 } });
  const w = await add([{ ...reader, position: { x: -1, y: 5 } }, sender]);

  const got = await change(pid, w.id, (plan) => {
    const [s1, s2] = plan.steps;
    return { description: plan.description, name: plan.name, summary: 'أضفت مراجعاً', notes: ['راجع النبرة'], steps: [
      { ...s1, name: 'قارئ الطلبات', tools: s1.tools.map((t) => (t.tool === 'filter' ? { ...t, tests: [...t.tests, { column: 'الحالة', op: 'neq', value: 'done' }] } : t)) },
      { ...s2, after: [{ step: 'n1', path: '' }] },
      { ...s1, id: 'n1', name: 'المراجع', after: [{ step: s1.id, path: '' }], instructions: 'راجع', tools: [], approval: true, model: '', effort: '' },
    ] };
  });
  assert.equal(got.type, 'done', got.message);
  assert.deepEqual(notes(got), [
    'changed|قارئ الطلبات|الاسم من «القارئ» إلى «قارئ الطلبات»', 'changed|قارئ الطلبات|عُدّل المكوّن «المتأخرة»: شروط التصفية',
    'changed|المرسل|صار يستقبل من «المراجع»', 'changed|المرسل|لم يعد يستقبل من «قارئ الطلبات»', 'changed|المرسل|عُدّل المكوّن «إرسال إلى API»: محتوى الطلب', 'added|المراجع|وكيل جديد',
  ]);
  assert.deepEqual([got.summary, got.notes, got.missing], ['أضفت مراجعاً', ['راجع النبرة'], []]);
  const [r, s, n] = got.workflow.agents;
  assert.ok(sameSettings(r.components[0], get) && sameSettings(r.components[1], rows));
  assert.deepEqual([r.model, r.effort, r.expectedOutput, r.id], ['claude-opus-5-6', 'high', 'ملخص', reader.id]);
  assert.equal(r.components[2].config.rules.length, 2);
  assert.equal(s.components[0].config.body, '{"text":"{{مخرج قارئ الطلبات}}","secret":"HIDDEN-2"}');
  assert.deepEqual(s.components[0].config.headers, post.config.headers);
  assert.deepEqual([n.mode, n.model, n.position, s.position, got.workflow.report.position.x], ['approval', 'stand-in', { x: -391, y: 5 }, { x: -781, y: 0 }, -1591]);

  const sent = JSON.stringify(asked);
  assert.ok(!/HIDDEN|سر المشروع|سري جداً/.test(sent), 'something private left');
  assert.match(sent, /سر 1›/);
  assert.equal((await call('GET', `/projects/${pid}/workflows/${w.id}`)).body.revision, w.revision, 'a proposal is not stored');
  assert.equal((await call('PUT', `/projects/${pid}/workflows/${w.id}`, { revision: got.revision, ...got.workflow })).status, 200);
});

test('a hidden value returns only to the tool it came from', async () => {
  const post = make('http-send', { url: 'https://b.test/x', body: '{"token":"HIDDEN-3","a":1}' });
  const w = await add([agent('أ', [], { components: [post], mode: 'approval' })]);
  const got = await change(pid, w.id, (plan) => {
    const [s] = plan.steps;
    assert.match(s.tools[0].text, /‹سر 1›/);
    return { description: '', steps: [{ ...s, instructions: 'اكتب ‹سر 1›', tools: [{ ...s.tools[0], text: '{"token":"‹سر 1›","a":2}' }] }] };
  });
  assert.equal(got.workflow.agents[0].components[0].config.body, '{"token":"HIDDEN-3","a":2}');
  assert.equal(got.workflow.agents[0].systemPrompt, 'اكتب ');
});

test('removing a step clears what read from it, and changed code waits for approval', async () => {
  const words = make('script', { name: 'العدّ', code: 'function main(data) { return 1 }', output: 'table', columns: ['ع'], uses: [], approved: true });
  const a = agent('أ', [], { components: [words], by: 'script' });
  const pick = make('sort', { table: { id: words.id, sheet: '' }, column: 'ع' });
  const b = agent('ب', [a.id], { components: [pick] });
  const check = { id: randomUUID(), name: 'شرط', kind: 'rules', inputs: { initial: false, agentIds: [b.id] }, elseLabel: 'غير ذلك', position: { x: -9, y: 0 },
    branches: [{ id: randomUUID(), label: 'نعم', match: 'all', rules: [{ subject: 'table', fileId: words.id, sheet: '', componentId: '', path: '', measure: 'percent', column: '', where: { column: 'ع', op: 'eq', value: '1' }, op: 'gt', value: '5' }] }] };
  const c = agent('ج', [`${check.id}/${check.branches[0].id}`]);
  const w = await add([a, b, c], [check]);

  const code = await change(pid, w.id, (plan) => ({ description: 'و', steps: [{ ...plan.steps[0], tools: [{ ...plan.steps[0].tools[0], text: 'function main(data) { return 2 }' }] }] }));
  assert.deepEqual(notes(code), ['changed|أ|عُدّل المكوّن «العدّ»: الكود']);
  assert.deepEqual([code.scripts.length, code.workflow.agents[0].components[0].config.approved, code.workflow.agents[0].by, code.missing], [1, false, 'script', []]);

  const cut = await change(pid, w.id, (plan) => {
    const [, s2, s3] = plan.steps;
    assert.deepEqual([s3.paths[0].rules[0].checks, s3.paths[0].id], ['fixed', 'p1']);
    return { description: 'و', removed: ['s1'], steps: [{ ...s2, after: [{ step: 'input', path: '' }] }, { ...s3, paths: [...s3.paths, { id: 'n1', label: 'ثانٍ', when: '', match: 'all', rules: [{ checks: 'text', of: '', measure: 'rows', column: '', op: 'contains', value: 'x' }] }] }] };
  });
  assert.deepEqual(cut.workflow.agents.map((x) => x.name), ['ب', 'ج']);
  assert.equal(cut.workflow.agents[0].components[0].config.table.id, '');
  const [kept, added] = cut.workflow.conditions[0].branches;
  assert.deepEqual([kept.rules[0].fileId, kept.rules[0].where, added.label], ['', check.branches[0].rules[0].where, 'ثانٍ']);
  assert.ok(cut.missing.length > 0);

  const none = await change(pid, w.id, () => ({ description: 'و', steps: [], summary: 'لا حاجة' }));
  assert.deepEqual([none.changes, none.summary], [[], 'لا حاجة']);
  assert.match((await change(pid, w.id, () => ({ description: '', steps: [], removed: ['s1', 's2', 's4'] }))).message, /يحذف كل الوكلاء/);
  assert.match((await change(pid, w.id, () => ({ description: '', steps: [{ id: 's1' }] }))).message, /تعديلاً واضحاً/);
  assert.match((await change(pid, w.id, () => ({}), { model: 'stand-in' })).message, /يحتاج نموذج Claude/);
});
