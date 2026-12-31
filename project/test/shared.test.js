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
import { readProblems, renamedTokens, sharedValues, usableValues } from '../src/domain/tables.js';
import { fillComponent, renameTokens } from '../src/domain/templates.js';

let app; let dataDir; let pid; let service; let origin; let asked;
before(async () => {
  asked = [];
  service = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    asked.push({ method: req.method, url: decodeURIComponent(req.url), body });
    if (req.url.startsWith('/page')) return res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('نص الصفحة عاجل');
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 7, class: 'أ', items: [{ n: 'س', class: 'أ' }, { n: 'ص', class: 'ب' }] }));
  });
  await new Promise((r) => { service.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${service.address().port}`;
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
});
after(async () => { await app.close(); service.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let { body } = res;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
const make = (key, config) => { const c = CATALOGUE.find((x) => x.key === key); return { id: randomUUID(), type: c.type, config: { ...structuredClone(c.config), ...config } }; };
const agent = (name, from = [], over = {}) => ({
  id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [],
  inputs: { initial: !from.length, agentIds: from }, position: { x: 0, y: 0 }, ...over,
});
async function start(agents, conditions = [], mode = 'test') {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  const put = await call('PUT', url, { revision: 1, name: 'آلية', description: '', input: { ...w.input, text: 'مدخل' }, report: w.report, agents, conditions });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const made = await call('POST', `${url}/runs`, { mode });
  if (made.status !== 201) return made;
  const at = `${url}/runs/${made.body.id}`;
  await call('POST', `${at}/advance`, { single: false });
  return { at, run: (await call('GET', at)).body };
}
const failure = (run) => Object.values(run.steps).flatMap((s) => s.attempts.map((a) => a.error)).filter(Boolean).join('|');

test('every earlier step is offered by name, only once it has worked, and raw content only where it may go', () => {
  const get = make('http-get', { url: 'https://a.test/x' });
  const page = make('web', { url: 'https://a.test' });
  const one = agent('جامع', [], { components: [get, page] });
  const two = agent('وسيط', [one.id]);
  const words = make('template', { text: '{{ناتج جامع: صفحة ويب}}' });
  const send = make('http-send', { url: 'https://a.test/y' });
  const three = agent('كاتب', [two.id], { components: [send, words] });
  const w = { input: { fileIds: [] }, agents: [one, two, three], conditions: [] };
  const names = (list) => list.map((v) => v.label);
  assert.deepEqual(names(sharedValues(w, three, send)), ['مخرج جامع', 'ناتج جامع: جلب من API', 'ناتج جامع: صفحة ويب', 'مخرج وسيط', 'ناتج كاتب: النص الجاهز']);
  assert.ok(!names(usableValues(w, three, words)).includes('ناتج جامع: جلب من API'));
  assert.ok(names(usableValues(w, three, send)).includes('ناتج جامع: جلب من API'));
  assert.deepEqual(readProblems(w, three), []);
  words.config.text = '{{ناتج جامع: جلب من API}} {{مخرج كاتب}}';
  const [hidden, late] = readProblems(w, three);
  assert.match(hidden, /لا يسمح بإرسال محتواه/);
  assert.match(late, /غير متاح قبل/);
  get.config.share = true;
  assert.equal(readProblems(w, three).length, 1);

  // Two steps of the same name stay apart, and settings follow a new name.
  const after = { ...w, agents: [one, { ...two, name: 'جامع' }, three] };
  assert.ok(names(sharedValues(after, three, send)).includes('مخرج جامع (2)'));
  const renamed = renamedTokens(w, after);
  assert.equal(renameTokens({ ...words, config: { ...words.config, text: '{{مخرج وسيط}} {{مخرج جامع}}' } }, renamed).config.text, '{{مخرج جامع (2)}} {{مخرج جامع}}');
});

test('a value fills a place in an address and never chooses where it leads', () => {
  const url = (text, v) => fillComponent({ type: 'web', config: { url: text } }, { outputs: { 'مخرج أ': v } }).config.url;
  assert.equal(url('https://a.test/o/{{مخرج أ}}?q={{مخرج أ}}', 'x/../y?z=1&b'), `https://a.test/o/${encodeURIComponent('x/../y?z=1&b')}?q=${encodeURIComponent('x/../y?z=1&b')}`);
  assert.equal(url('/orders/{{مخرج أ}}', 5), '/orders/5');
  assert.equal(url('a.test/{{مخرج أ}}', 5), 'a.test/5');
  for (const bad of ['{{مخرج أ}}', 'https://{{مخرج أ}}/x', 'https://a.{{مخرج أ}}', 'https://u@{{مخرج أ}}/x', 'https:{{مخرج أ}}', '//{{مخرج أ}}/x', '/\\{{مخرج أ}}', 'https://a.test{{مخرج أ}}', 'https://a.test@{{مخرج أ}}/']) {
    let out = null;
    try { out = url(bad, 'evil.test'); } catch (err) { assert.match(err.message, /اسم الموقع/); continue; }
    assert.fail(`${bad} → ${out}`);
  }
  for (const bad of ['..', '.', '', ' ']) assert.throws(() => url('https://a.test/o/{{مخرج أ}}', bad), /لا تصلح|فارغ/);
  assert.equal(url('https://a.test/o?q={{مخرج أ}}', ''), 'https://a.test/o?q=');
});

test('tools, requests, templates and conditions all work on what earlier steps produced', async () => {
  const get = make('http-get', { url: `${origin}/first`, share: true });
  const picked = make('extract', { name: 'الطلب', from: 'reply', table: { id: get.id, sheet: '' }, fields: [{ field: 'id', name: '' }, { field: 'class', name: '' }] });
  const list = make('rows', { name: 'الأصناف', table: { id: get.id, sheet: 'items' }, fields: [{ field: 'n', name: '' }, { field: 'class', name: '' }] });
  const one = agent('جامع', [], { components: [get, picked, list] });
  const klass = make('extract', { name: 'الفئة', from: 'step', table: { id: get.id, sheet: '' }, fields: [{ field: 'class', name: 'ف' }] });
  const word = make('template', { name: 'كلمة', text: 'أ' });
  const two = agent('وسيط', [one.id], { components: [klass, word] });
  const some = make('filter', { name: 'المختار', table: { id: list.id, sheet: '' }, rules: [{ column: 'class', op: 'eq', value: '{{ناتج وسيط: كلمة}}' }] });
  const next = make('http-get', { url: `${origin}/page/{{ناتج وسيط: كلمة}}`, query: [{ name: 'q', value: '{{المدخل الأولي}}' }] });
  const page = make('web', { url: `${origin}/page/{{ناتج وسيط: كلمة}}` });
  const words = make('template', { name: 'رسالة', text: 'ج: {{ناتج جامع: الأصناف}}\n{{مخرج جامع}}' });
  const three = agent('كاتب', [two.id], { components: [page, next, some, words] });
  const urgent = { id: randomUUID(), name: 'عاجل', kind: 'rules', inputs: { initial: false, agentIds: [three.id] }, elseLabel: 'لا', position: { x: 0, y: 0 }, branches: [
    { id: randomUUID(), label: 'نعم', match: 'all', rules: [{ ...newRule(), from: page.id, value: 'عاجل' }, { ...newRule(), from: word.id, op: 'eq', value: '{{ناتج وسيط: كلمة}}' }] }] };
  const last = agent('عاجل', [`${urgent.id}/${urgent.branches[0].id}`]);
  const { run, at } = await start([one, two, three, last], [urgent]);
  assert.equal(run.state, 'done', failure(run));
  const of = (step, c) => run.steps[step.id].attempts[0].components.find((x) => x.id === c.id).result;
  assert.deepEqual(of(two, klass).output.rows, [['أ']]);
  assert.deepEqual(of(three, some).output.rows, [['س', 'أ']]);
  assert.match(of(three, words).output.text, /^ج: \| n \| class \|/);
  assert.ok(of(three, words).output.text.includes(run.steps[one.id].approvedOutput));
  assert.ok(asked.some((r) => r.url === '/page/أ?q=مدخل'));
  assert.equal(run.steps[last.id].status, 'done');
  assert.equal(at.includes('/runs/'), true);
});

test('a component that waits for earlier values says so when tried alone', async () => {
  for (const c of [make('web', { url: `${origin}/{{مخرج أ}}` }), make('http-get', { url: `${origin}/{{مخرج أ}}` })]) {
    const { body } = await call('POST', `/projects/${pid}/components/try`, { component: c });
    assert.equal(body.status, 'error');
    assert.match(body.message, /التشغيل والاختبار/);
  }
});
