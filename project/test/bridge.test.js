import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before, beforeEach } from 'node:test';
import { checkRequest, createBridge, createReader, listen, problemOf, request } from '../bridge/agent-bridge.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createBridgeClient } from '../src/providers/bridge.js';

const SONNET = 'claude-sonnet-5-6';
/** Stands in for Claude Code: notes what it was given and which files it can see, then plays the next script. */
const FAKE = `#!${process.execPath}
const fs = require('node:fs'); const path = require('node:path');
const here = __dirname; const args = process.argv.slice(2);
const plan = JSON.parse(fs.readFileSync(path.join(here, 'plan.json'), 'utf8'));
if (args[0] === '--version') { console.log('9.9.9 (Claude Code)'); process.exit(); }
if (args[0] === 'auth') { console.log(JSON.stringify({ loggedIn: plan.signedIn !== false })); process.exit(); }
const at = (n) => args[args.indexOf(n) + 1];
const files = {};
for (const e of fs.readdirSync('.', { recursive: true, withFileTypes: true })) if (e.isFile()) { const f = path.join(e.parentPath, e.name); files[path.relative('.', f)] = fs.readFileSync(f, 'utf8'); }
const call = { args, cwd: process.cwd(), pid: process.pid, files, env: Object.keys(process.env), system: fs.readFileSync(at('--system-prompt-file'), 'utf8'), prompt: fs.readFileSync(0, 'utf8') };
fs.appendFileSync(path.join(here, 'calls.jsonl'), JSON.stringify(call) + '\\n');
for (const e of plan.events ?? []) console.log(typeof e === 'string' ? e : JSON.stringify(e));
if (plan.stderr) console.error(plan.stderr);
if (plan.hang) setInterval(() => {}, 1000); else process.exitCode = plan.code ?? 0;
`;
const say = (text) => ({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
const begin = { type: 'stream_event', event: { type: 'message_start' } };
const use = (name, input) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input }] } });
const end = (result, over = {}) => ({
  type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', result, total_cost_usd: 0.02,
  usage: { input_tokens: 10, cache_creation_input_tokens: 90, output_tokens: 40 }, modelUsage: { 'claude-haiku-4-5': { outputTokens: 5 }, [SONNET]: { outputTokens: 40 } }, ...over,
});
const writes = (...texts) => [begin, ...texts.map(say), end(texts.join(''))];

let dir; let app; let server; let socketPath; let pid; let files;
const plan = (p) => writeFile(path.join(dir, 'plan.json'), JSON.stringify(p));
const calls = async () => (await readFile(path.join(dir, 'calls.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'agenix-b-'));
  await writeFile(path.join(dir, 'package.json'), '{"type":"commonjs"}');
  await writeFile(path.join(dir, 'claude'), FAKE);
  await chmod(path.join(dir, 'claude'), 0o755);
  await plan({ events: writes('جاهز') });
  socketPath = path.join(dir, 's', 'b.sock');
  process.env.ANTHROPIC_API_KEY = 'sk-must-not-pass';
  server = createBridge({ command: path.join(dir, 'claude') });
  await listen(server, socketPath);
  app = buildApp({ dataDir: path.join(dir, 'data'), delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')), bridge: createBridgeClient({ socketPath }) });
  pid = (await call('POST', '/projects', project())).body.id;
  const form = new FormData();
  form.append('f', new Blob([`المتعلم,الدرجة\n${Array.from({ length: 30 }, (_, i) => `متعلم-${i + 1},${40 + i}`).join('\n')}\nغائب,\n`]), 'marks.csv');
  form.append('f', new Blob([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')]), 'dot.png');
  const req = new Request('http://x', { method: 'POST', body: form });
  const res = await app.inject({ method: 'POST', url: `/api/projects/${pid}/files`, payload: Buffer.from(await req.arrayBuffer()), headers: { host: 'localhost', 'content-type': req.headers.get('content-type') } });
  files = Object.fromEntries(res.json().map((f) => [f.name, f.id]));
});
after(async () => { delete process.env.ANTHROPIC_API_KEY; await app.close(); server.shutdown(); await rm(dir, { recursive: true }); });
beforeEach(async () => { await rm(path.join(dir, 'calls.jsonl'), { force: true }); await plan({ events: writes('نص ', 'النتيجة') }); });

const project = (over = {}) => ({ name: 'م', description: '', color: '#2E6F63', defaultModel: SONNET, defaultEffort: 'low', sharedInstructions: 'بإيجاز', ...over });
async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let body = res.body;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
const agent = (name, agentIds = [], over = {}) => ({
  id: randomUUID(), name, role: 'دور', icon: 'bot', model: SONNET, effort: 'low', systemPrompt: `تعليمات ${name}`, expectedOutput: 'فقرة', mode: 'auto',
  components: [], inputs: { initial: !agentIds.length, agentIds }, position: { x: 0, y: 0 }, ...over,
});
const part = (type, config) => ({ id: randomUUID(), type, config });
async function start(agents, { conditions = [], mode = 'live', external = true, on = pid } = {}) {
  const { body: w } = await call('POST', `/projects/${on}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${on}/workflows/${w.id}`;
  const saved = await call('PUT', url, { revision: 1, name: 'آلية', description: '', input: { ...w.input, text: 'مقهى' }, report: w.report, agents, conditions });
  assert.equal(saved.status, 200, saved.body.detail);
  const created = await call('POST', `${url}/runs`, { mode, external });
  if (created.status !== 201) return { created };
  const at = `${url}/runs/${created.body.id}`;
  const go = async () => {
    const lines = (await call('POST', `${at}/advance`, { single: false })).body.trim().split('\n').map((l) => JSON.parse(l));
    return { lines, run: lines.at(-1).run };
  };
  return { created, at, go, ...(await go()) };
}
const last = (run, node) => run.steps[node.id].attempts.at(-1);

test('a new project works through agent-bridge with shared context and tools, and older ones too', async () => {
  const { body } = await call('GET', `/projects/${pid}`);
  assert.deepEqual([body.aiVia, body.sharedContext, body.aiTools], ['bridge', true, true]);
  const file = path.join(dir, 'data/projects', pid, 'project.json');
  const { aiVia, sharedContext, aiTools, ...old } = JSON.parse(await readFile(file, 'utf8'));
  await writeFile(file, JSON.stringify(old));
  assert.equal((await call('GET', `/projects/${pid}`)).body.aiVia, 'bridge');
  const { ways } = (await call('GET', '/config')).body;
  assert.deepEqual([ways.bridge.ready, ways.bridge.version, ways.api.ready], [true, '9.9.9', false]);
});

test('an agent is run by Claude Code: its choices are passed, its text streams, its usage is kept', async () => {
  const a = agent('أ');
  const { run, lines } = await start([a]);
  assert.equal(run.state, 'done', JSON.stringify(run.events));
  assert.equal(run.steps[a.id].approvedOutput, 'نص النتيجة');
  assert.equal(lines.filter((l) => l.type === 'delta').map((l) => l.text).join(''), 'نص النتيجة');
  assert.deepEqual(last(run, a).model, { id: SONNET, name: 'Claude Sonnet 5.6', effort: 'low', via: 'bridge' });
  assert.deepEqual([last(run, a).usage, last(run, a).cost], [{ input: 100, output: 40 }, 0.02]);
  const [c] = await calls();
  for (const said of ['تعليمات أ', 'بإيجاز', 'فقرة']) assert.ok(c.system.includes(said), said);
  assert.match(c.prompt, /مقهى/);
  assert.equal(c.args[c.args.indexOf('--model') + 1], SONNET);
  assert.equal(c.args[c.args.indexOf('--effort') + 1], 'low');
});

test('Claude Code gets reading tools inside a folder of its own and nothing else', async () => {
  const a = agent('أ');
  await start([a, agent('ب', [a.id])]);
  const [first, second] = await calls();
  const after = (c, name) => c.args[c.args.indexOf(name) + 1];
  assert.equal(after(first, '--tools'), '', 'nothing to open yet');
  assert.equal(after(second, '--tools'), 'Read,Glob,Grep');
  assert.equal(after(second, '--allowedTools'), 'Read(./**),Glob(./**),Grep(./**)');
  for (const c of [first, second]) {
    assert.equal(after(c, '--setting-sources'), '');
    assert.equal(after(c, '--permission-mode'), 'dontAsk');
    for (const flag of ['--strict-mcp-config', '--no-session-persistence']) assert.ok(c.args.includes(flag));
    assert.equal(c.env.includes('ANTHROPIC_API_KEY'), false);
    await assert.rejects(stat(c.cwd), 'the folder is removed');
  }
  assert.notEqual(first.cwd, second.cwd);
});

test('the shared context holds every earlier result, and raw files in full only when allowed', async () => {
  for (const share of [false, true]) {
    await rm(path.join(dir, 'calls.jsonl'), { force: true });
    const a = agent('أ', [], { components: [part('files', { fileIds: [files['marks.csv'], files['dot.png']], share }), part('group', { name: 'المتوسط العام', table: { id: files['marks.csv'], sheet: 'marks.csv' }, by: [], measures: [{ name: 'المتوسط', measure: 'avg', column: 'الدرجة', where: null }] })] });
    const b = agent('ب', [a.id]);
    const c = agent('ج', [b.id]);
    const { run } = await start([a, b, c]);
    assert.equal(run.state, 'done', JSON.stringify(run.events));
    const third = (await calls())[2];
    const names = Object.keys(third.files).sort();
    // The third agent is linked only to the second, and still knows the first.
    assert.deepEqual(names, share ? ['files/01-1.csv', 'files/02.png', 'steps/01.md', 'steps/02.md'] : ['steps/01.md', 'steps/02.md']);
    assert.match(third.files['steps/01.md'], /نص النتيجة[^]*المتوسط العام[^]*54.5/);
    assert.match(third.prompt, /steps\/01\.md: نتيجة «أ»/);
    assert.match(third.files['steps/01.md'], /ملاحظة من أداة الحساب: .*لم تدخل في الحساب: 1/, 'what a calculation left out is told');
    assert.match(third.prompt, /3\. «ج» \(دور\): أنت/);
    if (share) assert.match(third.files['files/01-1.csv'], /^المتعلم,الدرجة\n[^]*متعلم-30,69\nغائب,$/, 'all rows, not the first ones');
    else assert.equal(JSON.stringify(await calls()).includes('متعلم-1'), false);
  }
});

test('the project can turn tools or the shared context off', async () => {
  const setup = async (over) => (await call('POST', '/projects', project(over))).body.id;
  const chain = () => { const a = agent('أ'); const b = agent('ب', [a.id]); return [a, b, agent('ج', [b.id])]; };
  await start(chain(), { on: await setup({ aiTools: false }) });
  let third = (await calls())[2];
  assert.deepEqual([Object.keys(third.files), third.args[third.args.indexOf('--tools') + 1]], [[], '']);
  assert.match(third.prompt, /<shared from="أ">\nنص النتيجة/);
  await rm(path.join(dir, 'calls.jsonl'));
  await start(chain(), { on: await setup({ sharedContext: false }) });
  third = (await calls())[2];
  assert.equal(third.prompt.includes('<shared'), false);
  assert.deepEqual(Object.keys(third.files), []);
});

test('text written before opening files is not part of the result, and opened files are in the log', async () => {
  const a = agent('أ');
  const b = agent('ب', [a.id]);
  await plan({ events: [begin, say('سأقرأ الملفات أولاً'), use('Read', { file_path: 'steps/01.md' }), use('Grep', { pattern: 'x' }), begin, say('الخلاصة'), end('الخلاصة')] });
  const { run, lines } = await start([a, b]);
  assert.equal(run.steps[b.id].approvedOutput, 'الخلاصة');
  assert.ok(lines.some((l) => l.type === 'restart' && l.agentId === b.id));
  const log = run.events.map((e) => e.text);
  assert.ok(log.includes('فتح نتيجة «أ» كاملة'), log.join('\n'));
  assert.ok(log.includes('بحث في ملفات السياق المشترك'));
});

test('one agent can use its own way; without an API key that is said before the run', async () => {
  const { created } = await start([agent('أ'), agent('ب', [], { via: 'api' })]);
  assert.equal(created.status, 400);
  assert.match(created.body.message, /مفتاح Claude API/);
  assert.equal((await calls()).length, 0);
  const own = (await call('POST', '/projects', project({ aiVia: 'api' }))).body.id;
  assert.equal((await start([agent('أ')], { on: own })).created.status, 400);
  assert.equal((await start([agent('أ', [], { via: 'bridge' })], { on: own })).run.state, 'done');
  await assert.rejects(start([agent('أ', [], { via: 'other' })]), 'an unknown way is not saved');
});

test('a live run through the bridge needs a yes, and a safe test never starts Claude Code', async () => {
  assert.match((await start([agent('أ')], { external: false })).created.body.message, /أكّد/);
  assert.equal((await start([agent('أ')], { mode: 'test' })).run.state, 'done');
  assert.equal((await calls()).length, 0);
});

test('a condition is decided through the bridge', async () => {
  const a = agent('أ', [], { model: 'stand-in' });
  const c = {
    id: randomUUID(), name: 'نوع', kind: 'model', model: SONNET, effort: 'low', via: 'bridge', inputs: { initial: false, agentIds: [a.id] },
    branches: [{ id: randomUUID(), label: 'شكوى', match: 'all', rules: [], when: 'غاضب' }], elseLabel: 'غير ذلك', position: { x: 0, y: 0 },
  };
  const yes = agent('نعم', [`${c.id}/${c.branches[0].id}`], { model: 'stand-in' });
  await plan({ events: [begin, end('', { structured_output: { path: 'path_1', reason: 'طلب استرداد' } })] });
  const { run } = await start([a, yes], { conditions: [c] });
  assert.equal(run.steps[yes.id].status, 'done', JSON.stringify(run.events));
  assert.equal(last(run, c).decision.reason, 'طلب استرداد');
  assert.deepEqual(JSON.parse((await calls())[0].args.at(-1)).properties.path.enum, ['path_1', 'path_2']);
  await plan({ events: [end('', { subtype: 'error_max_structured_output_retries', is_error: true })] });
  assert.equal((await start([a, yes], { conditions: [c] })).run.state, 'failed');
});

test('every way it can stop is a failed step with a clear reason, never another provider', async () => {
  const failed = (result, over = {}) => ({ events: [end(result, { is_error: true, ...over })] });
  const cases = [
    [failed('Not logged in · Please run /login'), /لم تسجل الدخول/], [failed("You've hit your session limit · resets 3pm"), /حد الاستخدام.*resets 3pm/], [failed('Prompt is too long'), /أطول مما يستوعبه/],
    [failed('', { is_error: false, stop_reason: 'refusal' }), /اعتذر/], [failed('', { subtype: 'error_max_turns' }), /مرات كثيرة/], [{ events: [begin, say('نصف')], code: 1, stderr: 'boom' }, /توقف Claude Code.*boom/],
    [{ events: ['not json', begin, end('')] }, /لم يكتب/],
  ];
  const a = agent('أ');
  for (const [next, reason] of cases) {
    await plan(next);
    const { run } = await start([a]);
    assert.equal(run.state, 'failed', JSON.stringify(next));
    assert.match(last(run, a).error, reason);
  }
  await plan({ events: [begin, say('ن'), end('ن', { modelUsage: { 'claude-haiku-5-5': { outputTokens: 9 } } })] });
  assert.ok((await start([a])).run.events.some((e) => e.text.includes('claude-haiku-5-5 بدل Claude Sonnet 5.6')));
});

test('a stopped bridge is reported before the run, and one that stops midway fails the step', async () => {
  const socket = path.join(dir, 's', 'other.sock');
  const other = createBridge({ command: path.join(dir, 'claude') });
  const client = createBridgeClient({ socketPath: socket });
  assert.deepEqual([(await client.status()).ready, /start/.test((await client.status()).reason)], [false, true]);
  await listen(other, socket);
  assert.equal((await stat(socket)).mode & 0o777, 0o600);
  assert.equal((await client.status()).ready, true);
  await plan({ events: [begin, say('بداية')], hang: true });
  const ask = { model: SONNET, effort: 'low', system: 's', content: [{ type: 'text', text: 'p' }] };
  const read = async () => { for await (const t of client.stream(ask)) { assert.equal(t, 'بداية'); await request(socket, 'POST', '/stop'); } };
  await assert.rejects(read(), /انقطع الاتصال/);
  const [{ pid: child }] = await calls();
  await new Promise((r) => { setTimeout(r, 300); });
  assert.throws(() => process.kill(child, 0), 'Claude Code does not stay behind');
  await assert.rejects(async () => { for await (const _ of client.stream(ask)); }, /متوقف/);
});

test('leaving a call ends its Claude Code and removes its folder', async () => {
  await plan({ events: [begin, say('بداية')], hang: true });
  for await (const _ of createBridgeClient({ socketPath }).stream({ model: SONNET, effort: 'low', system: 's', content: [{ type: 'text', text: 'p' }] })) break;
  const [{ pid: child, cwd }] = await calls();
  await new Promise((r) => { setTimeout(r, 500); });
  assert.throws(() => process.kill(child, 0));
  await assert.rejects(stat(cwd));
});

test('the bridge refuses anything outside its fixed shape', () => {
  const good = { model: SONNET, effort: 'low', system: 's', prompt: 'p', files: [{ path: 'steps/01.md', base64: '' }] };
  checkRequest(good);
  const bad = ['../x.md', '/etc/passwd', 'steps/../../x.md', 'steps/.env', 'CLAUDE.md', 'files/a b.csv'].map((p) => ({ files: [{ path: p, base64: '' }] }));
  for (const over of [...bad, { model: '--dangerously-skip-permissions' }, { model: 'opus; rm' }, { effort: 'x' }, { prompt: '' }, { tools: 'Bash' }]) assert.throws(() => checkRequest({ ...good, ...over }), undefined, JSON.stringify(over));
});

test('events of Claude Code are read as they are, unknown ones ignored', () => {
  const reader = createReader('/f', false);
  assert.deepEqual(reader.read('{"type":"system"}'), []);
  assert.deepEqual(reader.read(JSON.stringify(use('Read', { file_path: '/f/steps/01.md' }))), [{ open: 'steps/01.md' }]);
  assert.equal(reader.read(JSON.stringify(end('x'))).at(-1).done, true);
  assert.equal(problemOf('something else'), 'failed');
});

test('the examples project is ready for agent-bridge', async () => {
  const { body } = await call('POST', '/examples');
  assert.deepEqual([body.aiVia, body.defaultModel], ['bridge', SONNET]);
  for (const { id } of (await call('GET', `/projects/${body.id}/workflows`)).body) {
    const { body: w } = await call('GET', `/projects/${body.id}/workflows/${id}`);
    assert.ok(w.agents.every((a) => a.model === SONNET));
  }
  assert.ok((await readdir(path.join(dir, 'data/projects'))).length);
});
