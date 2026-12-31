import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { withLock, writeJson } from '../src/storage/json-store.js';

let app;
let dataDir;
before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
});
after(async () => {
  await app.close();
  await rm(dataDir, { recursive: true });
});

async function call(method, url, payload, headers = {}) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400', ...headers } });
  return { status: res.statusCode, body: res.body ? res.json() : null };
}
const projectBody = (name = 'مشروع') => ({
  name, description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '',
});
const newProject = async (name) => (await call('POST', '/projects', projectBody(name))).body;
async function newWorkflow() {
  const project = await newProject();
  const { body } = await call('POST', `/projects/${project.id}/workflows`, { name: 'آلية', description: '' });
  return { workflow: body, url: `/projects/${project.id}/workflows/${body.id}`, project };
}
const agent = (agentIds = [], over = {}) => ({
  id: randomUUID(), name: 'وكيل', role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: '',
  expectedOutput: '', mode: 'auto', components: [], inputs: { initial: false, agentIds }, position: { x: 0, y: 0 }, ...over,
});
const content = (w, over = {}) => ({
  revision: w.revision, name: w.name, description: w.description, input: w.input, report: w.report, agents: w.agents, ...over,
});

test('health answers', async () => {
  const res = await app.inject({ url: '/health', headers: { host: '127.0.0.1:3400' } });
  assert.equal(res.statusCode, 200);
});

test('foreign hosts and origins are refused', async () => {
  assert.equal((await call('GET', '/projects', undefined, { host: 'evil.example' })).status, 403);
  assert.equal((await call('POST', '/projects', projectBody(), { origin: 'http://evil.example' })).status, 403);
  assert.equal((await call('POST', '/projects', projectBody(), { origin: 'null' })).status, 403);
  assert.equal((await call('POST', '/projects', projectBody(), { origin: 'http://localhost:3400' })).status, 201);
});

test('projects are independent', async () => {
  const a = await newWorkflow();
  const b = await newProject('آخر');
  await call('PATCH', `/projects/${a.project.id}`, { name: 'معدّل', sharedInstructions: 'خاص' });
  const other = (await call('GET', `/projects/${b.id}`)).body;
  assert.equal(other.name, 'آخر');
  assert.equal(other.sharedInstructions, '');
  assert.equal((await call('GET', `/projects/${b.id}/workflows/${a.workflow.id}`)).status, 404);
});

test('a duplicated project does not share workflows with its source', async () => {
  const { workflow, url, project } = await newWorkflow();
  const copy = (await call('POST', `/projects/${project.id}/duplicate`)).body;
  const [copied] = (await call('GET', `/projects/${copy.id}/workflows`)).body;
  assert.notEqual(copied.id, workflow.id);
  await call('PUT', url, content(workflow, { name: 'تغيّر' }));
  assert.equal((await call('GET', `/projects/${copy.id}/workflows/${copied.id}`)).body.name, 'آلية');
});

test('deleting a project removes only that project', async () => {
  const keep = await newProject('باقٍ');
  const gone = await newProject('محذوف');
  assert.equal((await call('DELETE', `/projects/${gone.id}`)).status, 204);
  assert.equal((await call('GET', `/projects/${gone.id}`)).status, 404);
  assert.equal((await call('GET', `/projects/${keep.id}`)).status, 200);
});

test('incomplete drafts are saved, broken structures are not', async () => {
  const { workflow, url } = await newWorkflow();
  const a = agent();
  const b = agent([a.id]);
  const saved = await call('PUT', url, content(workflow, { agents: [a, b] }));
  assert.equal(saved.status, 200);
  a.inputs.agentIds = [b.id];
  const cyclic = await call('PUT', url, content(saved.body, { agents: [a, b] }));
  assert.equal(cyclic.status, 400);
  assert.match(cyclic.body.message, /دائرة/);
  assert.equal((await call('PUT', url, content(saved.body, { agents: [agent([randomUUID()])] }))).status, 400);
  assert.equal((await call('PUT', url, content(saved.body, { agents: [agent([], { model: 'ghost' })] }))).status, 400);
  assert.equal((await call('GET', url)).body.revision, saved.body.revision);
});

test('model and effort are kept per agent', async () => {
  const { workflow, url } = await newWorkflow();
  const agents = [agent([], { model: 'claude-opus-5-6', effort: 'max' }), agent([], { model: 'claude-haiku-5-5', effort: 'low' })];
  await call('PUT', url, content(workflow, { agents }));
  const loaded = (await call('GET', url)).body.agents.map((a) => [a.model, a.effort]);
  assert.deepEqual(loaded, [['claude-opus-5-6', 'max'], ['claude-haiku-5-5', 'low']]);
});

test('a stale tab cannot overwrite newer work, even concurrently', async () => {
  const { workflow, url } = await newWorkflow();
  const results = await Promise.all(['أ', 'ب', 'ج'].map((name) => call('PUT', url, content(workflow, { name }))));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409]);
});

test('versions restore content and keep what they replaced', async () => {
  const { workflow, url } = await newWorkflow();
  const first = (await call('PUT', url, content(workflow, { agents: [agent([], { name: 'الأصل' })] }))).body;
  const version = (await call('POST', `${url}/versions`, { name: 'مستقر' })).body;
  await call('PUT', url, content(first, { agents: [] }));
  const restored = (await call('POST', `${url}/versions/${version.id}/restore`)).body;
  assert.equal(restored.agents[0].name, 'الأصل');
  assert.equal(restored.revision, first.revision + 2);
  const versions = (await call('GET', `${url}/versions`)).body;
  assert.equal(versions.length, 2);
  assert.deepEqual([versions[0].kind, versions[0].agentCount], ['auto', 0]);
});

test('ids that are not UUIDs never reach the disk', async () => {
  assert.equal((await call('GET', '/projects/..%2F..%2Fetc')).status, 400);
  assert.equal((await call('GET', '/projects/abc')).status, 400);
});

test('unknown fields and wrong types are refused, not coerced', async () => {
  assert.equal((await call('POST', '/projects', { ...projectBody(), extra: 1 })).status, 400);
  assert.equal((await call('POST', '/projects', { ...projectBody(), name: 5 })).status, 400);
  assert.equal((await call('POST', '/projects', projectBody('   '))).status, 400);
});

test('writes are atomic: no temp files, and a failed write keeps the old document', async () => {
  const dir = await mkdtemp(path.join(dataDir, 'store-'));
  const file = path.join(dir, 'a.json');
  await writeJson(file, { v: 1 });
  await assert.rejects(writeJson(file, { get v() { throw new Error('boom'); } }));
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { v: 1 });
  assert.deepEqual(await readdir(dir), ['a.json']);
});

test('a corrupt file is reported, not treated as missing', async () => {
  const project = await newProject();
  await writeFile(path.join(dataDir, 'projects', project.id, 'project.json'), '{broken');
  assert.equal((await call('GET', `/projects/${project.id}`)).status, 500);
  await call('DELETE', `/projects/${project.id}`);
  await rm(path.join(dataDir, 'projects', project.id), { recursive: true });
});

test('locks run tasks in order and survive failures', async () => {
  const log = [];
  const task = (n, ms, fail) => withLock('k', async () => {
    await new Promise((r) => setTimeout(r, ms));
    log.push(n);
    if (fail) throw new Error('x');
  });
  await Promise.allSettled([task(1, 20, true), task(2, 5), task(3, 0)]);
  assert.deepEqual(log, [1, 2, 3]);
});

test('workflows saved before components existed still open and save', async () => {
  const { workflow, url, project } = await newWorkflow();
  const old = structuredClone(workflow);
  const { components, ...oldAgent } = agent();
  delete old.input.fileIds;
  old.agents = [oldAgent];
  await writeJson(path.join(dataDir, 'projects', project.id, 'workflows', workflow.id, 'workflow.json'), old);
  const { body } = await call('GET', url);
  assert.deepEqual(body.agents[0].components, []);
  assert.deepEqual(body.input.fileIds, []);
  assert.equal((await call('PUT', url, content(body))).status, 200);
});
