import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { writeJson } from '../src/storage/json-store.js';

let app;
let dataDir;
let server;
let origin;
let pid;
let mood = 'ok';
const sent = [];

before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  server = http.createServer((req, res) => {
    if (req.method !== 'GET') sent.push(req.url);
    req.resume().on('end', () => {
      if (mood === 'drop' && req.method !== 'GET') return req.socket.destroy();
      res.writeHead(mood === 'refuse' && req.method !== 'GET' ? 422 : 200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${server.address().port}`;
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
});
after(async () => { await app.close(); server.close(); await rm(dataDir, { recursive: true }); });
beforeEach(() => { mood = 'ok'; sent.length = 0; });

async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let body = null;
  try { body = res.json(); } catch { body = res.body; }
  return { status: res.statusCode, body };
}
const agent = (name, agentIds = [], over = {}) => ({
  id: randomUUID(), name, role: `دور ${name}`, icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '',
  mode: 'auto', components: [], inputs: { initial: !agentIds.length, agentIds }, position: { x: 0, y: 0 }, ...over,
});
const httpPart = (method) => ({ id: randomUUID(), type: 'http', config: { connectionId: null, method, url: `${origin}/x`, query: [], headers: [], bodyType: 'none', body: '', form: [] } });
async function workflow(agents, text = 'مقهى قرب الجامعة') {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  const put = (list, revision) => call('PUT', url, { revision, name: 'آلية', description: '', input: { ...w.input, text }, report: w.report, agents: list });
  assert.equal((await put(agents, 1)).status, 200);
  const start = async (mode) => {
    const { body, status } = await call('POST', `${url}/runs`, { mode });
    const at = `${url}/runs/${body.id}`;
    const advance = async (single = false) => {
      const res = await call('POST', `${at}/advance`, { single });
      if (res.status !== 200) return res;
      const messages = String(typeof res.body === 'string' ? res.body : JSON.stringify(res.body)).trim().split('\n').map((l) => JSON.parse(l));
      return { status: 200, messages, run: messages.at(-1).run };
    };
    const step = (a, action, payload) => call('POST', `${at}/steps/${a.id}/${action}`, payload);
    return { status, body, at, advance, get: async () => (await call('GET', at)).body, approve: (a, output = 'معتمد', resend = false) => step(a, 'approve', { output, resend }), retry: (a) => step(a, 'retry') };
  };
  return { url, w, put, start };
}
const statuses = (run) => run.order.map((id) => run.steps[id].status);

test('a chain runs in order, streams its text and hands results on', async () => {
  const a = agent('أ');
  const b = agent('ب', [a.id]);
  const run = await (await workflow([b, a])).start('live');
  const { messages, run: end } = await run.advance();
  assert.deepEqual(end.order, [a.id, b.id]);
  assert.equal(end.state, 'done');
  assert.equal(end.active, false);
  const text = (id) => messages.filter((m) => m.type === 'delta' && m.agentId === id).map((m) => m.text).join('');
  assert.equal(text(a.id), end.steps[a.id].approvedOutput);
  assert.match(text(a.id), /مقهى قرب الجامعة/);
  assert.equal(end.steps[b.id].attempts[0].received[0].text, end.steps[a.id].approvedOutput);
  assert.equal((await run.advance()).status, 400);
});

test('one step at a time', async () => {
  const a = agent('أ');
  const run = await (await workflow([a, agent('ب', [a.id])])).start('test');
  assert.deepEqual(statuses((await run.advance(true)).run), ['done', 'pending']);
  assert.deepEqual(statuses((await run.advance(true)).run), ['done', 'done']);
});

test('a live run stops for approval and passes on the edited text', async () => {
  const a = agent('أ', [], { mode: 'approval' });
  const b = agent('ب', [a.id]);
  const run = await (await workflow([a, b])).start('live');
  assert.deepEqual(statuses((await run.advance()).run), ['awaiting', 'pending']);
  assert.equal((await run.advance()).status, 400);
  assert.equal((await run.approve(b)).status, 400);
  const approved = (await run.approve(a, 'نص عدّلته')).body;
  assert.notEqual(approved.steps[a.id].attempts[0].output, 'نص عدّلته');
  assert.equal((await run.advance()).run.steps[b.id].attempts[0].received[0].text, 'نص عدّلته');
});

test('a test run never sends and never stops; a live run sends once, after approval, even when set to automatic', async () => {
  const a = agent('أ', [], { components: [httpPart('POST'), httpPart('GET')] });
  const w = await workflow([a]);
  const trial = (await (await w.start('test')).advance()).run;
  assert.equal(trial.state, 'done');
  assert.equal(trial.steps[a.id].attempts[0].components.find((c) => c.sends).result.output.sent, false);
  assert.equal(sent.length, 0);

  const run = await w.start('live');
  assert.equal((await run.advance()).run.state, 'awaiting');
  assert.equal(sent.length, 0);
  assert.equal((await run.approve(a)).body.state, 'done');
  assert.equal(sent.length, 1);
  await run.retry(a);
  await run.advance();
  assert.equal((await run.approve(a)).body.state, 'done');
  assert.equal(sent.length, 1);
  await run.retry(a);
  await run.advance();
  await run.approve(a, 'x', true);
  assert.equal(sent.length, 2);
});

test('a lost answer counts as possibly sent; a refusal does not', async () => {
  const a = agent('أ', [], { components: [httpPart('POST')] });
  const w = await workflow([a]);
  for (const [how, state, total] of [['drop', 'unknown', 1], ['refuse', 'failed', 2]]) {
    sent.length = 0;
    mood = how;
    const run = await w.start('live');
    await run.advance();
    const failed = (await run.approve(a)).body;
    assert.equal(failed.state, 'failed');
    assert.equal(Object.values(failed.steps[a.id].actions)[0].state, state);
    mood = 'ok';
    await run.retry(a);
    await run.advance();
    assert.equal((await run.approve(a)).body.state, 'done');
    assert.equal(sent.length, total, how);
  }
});

test('failure stops the run with a reason; retry keeps attempts and marks later results stale', async () => {
  const a = agent('أ');
  const bad = agent('ب', [a.id], { systemPrompt: '[[fail]]' });
  const c = agent('ج', [bad.id]);
  const run = await (await workflow([a, bad, c])).start('test');
  const failed = (await run.advance()).run;
  assert.deepEqual(statuses(failed), ['done', 'failed', 'pending']);
  assert.match(failed.steps[bad.id].attempts[0].error, /فشل مقصود/);

  const x = agent('أ');
  const y = agent('ب', [x.id]);
  const second = await (await workflow([x, y])).start('test');
  await second.advance();
  assert.deepEqual(statuses((await second.retry(x)).body), ['pending', 'stale']);
  const again = (await second.advance()).run;
  assert.deepEqual(statuses(again), ['done', 'done']);
  assert.deepEqual([again.steps[x.id].attempts.length, again.steps[y.id].attempts.length], [2, 2]);
});

test('later edits do not change a run, and an incomplete design cannot start', async () => {
  const a = agent('أ');
  const w = await workflow([a]);
  const run = await w.start('test');
  await w.put([{ ...a, name: '' }], 2);
  assert.equal((await run.advance()).run.workflow.agents[0].name, 'أ');
  assert.equal((await w.start('test')).status, 400);
  await w.put([], 3);
  assert.equal((await w.start('test')).status, 400);
  await w.put([{ ...a, model: 'claude-opus-5-6' }], 4);
  assert.equal((await w.start('live')).status, 400);
});

test('two requests at once: one works, the other is refused', async () => {
  const run = await (await workflow([agent('أ')])).start('test');
  const results = await Promise.all([run.advance(), run.advance()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
});

test('a run cut off by a restart is shown as failed, and its request as possibly sent', async () => {
  const a = agent('أ', [], { components: [httpPart('POST')] });
  const run = await (await workflow([a])).start('live');
  await run.advance();
  const file = path.join(dataDir, 'projects', pid, 'workflows', run.at.split('/')[4], 'runs', `${run.body.id}.json`);
  const doc = JSON.parse(await readFile(file, 'utf8'));
  doc.steps[a.id].status = 'running';
  doc.steps[a.id].actions = { [a.components[0].id]: { name: 'x', state: 'sending', at: '', result: null } };
  await writeJson(file, doc);
  const seen = await run.get();
  assert.equal(seen.state, 'failed');
  assert.equal(Object.values(seen.steps[a.id].actions)[0].state, 'unknown');
  await run.retry(a);
  await run.advance();
  await run.approve(a);
  assert.equal(sent.length, 0);
});

test('runs are listed newest first and can be deleted', async () => {
  const w = await workflow([agent('أ')]);
  const one = await w.start('test');
  await one.advance();
  await w.start('live');
  const list = (await call('GET', `${w.url}/runs`)).body;
  assert.deepEqual(list.map((r) => [r.mode, r.state]), [['live', 'ready'], ['test', 'done']]);
  assert.equal((await call('DELETE', one.at)).status, 204);
  assert.equal((await call('GET', one.at)).status, 404);
});
