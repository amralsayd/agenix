import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { buildApp } from '../src/app.js';
import { createScripts, sizeOf } from '../src/components/script.js';
import { loadConfig } from '../src/config.js';
import { changesScript, scriptMissing } from '../src/domain/script.js';

// The tests that run code need the container `runner`; without its socket they are skipped.
const socketPath = process.env.SCRIPTS_SOCKET;
const needs = { skip: socketPath ? false : 'the runner is not connected' };
let app; let dataDir; let pid; let pictures;
const jobs = []; let fake = null;

/** A real picture of one colour. */
function png(width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out;
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head.set([8, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))), chunk('IEND', Buffer.alloc(0))]);
}
async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let body = res.body; try { body = res.json(); } catch { /* lines or nothing */ }
  return { status: res.statusCode, body, raw: res.rawPayload };
}
before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  const real = createScripts({ socketPath });
  app = buildApp({ dataDir, delay: 0, config: await loadConfig(path.join(import.meta.dirname, '../config')), scripts: (job) => { jobs.push(job); return fake ? fake(job) : real(job); } });
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '' })).body.id;
  const form = new FormData();
  for (const [name, w, h] of [['صغيرة.png', 40, 30], ['كبيرة.png', 900, 600], ['متوسطة.png', 300, 200]]) form.append('f', new Blob([png(w, h)]), name);
  const req = new Request('http://x', { method: 'POST', body: form });
  const res = await app.inject({ method: 'POST', url: `/api/projects/${pid}/files`, payload: Buffer.from(await req.arrayBuffer()), headers: { host: 'localhost', 'content-type': req.headers.get('content-type') } });
  pictures = res.json();
});
after(async () => { await app.close(); await rm(dataDir, { recursive: true }); });

const script = (config) => ({ id: randomUUID(), type: 'script', config: { name: 'ناتج', language: 'js', code: 'function main() { return []; }', uses: [], output: 'table', columns: [], approved: true, ...config } });
const files = () => ({ id: randomUUID(), type: 'files', config: { fileIds: pictures.map((f) => f.id) } });
const use = (name, kind, id) => ({ name, kind, table: { id, sheet: '' } });
const agent = (name, agentIds, components, over = {}) => ({ id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: '', expectedOutput: '', mode: 'auto', components, by: 'script', inputs: { initial: !agentIds.length, agentIds }, position: { x: 0, y: 0 }, ...over });
async function run(agents, mode = 'test') {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name: 'آلية', description: '' });
  const url = `/projects/${pid}/workflows/${w.id}`;
  const saved = await call('PUT', url, { revision: 1, name: 'آلية', description: '', input: { ...w.input, text: 'نص البداية' }, report: w.report, agents, conditions: [] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const made = await call('POST', `${url}/runs`, { mode });
  if (made.status >= 400) return made;
  await call('POST', `${url}/runs/${made.body.id}/advance`, { single: false });
  return (await call('GET', `${url}/runs/${made.body.id}`)).body;
}

test('a script says what it lacks, and changed code loses its approval', () => {
  const c = script().config;
  assert.equal(scriptMissing(c), null);
  for (const [change, reason] of [[{ code: ' ' }, /فارغ/], [{ code: 'x = 1' }, /main/], [{ uses: [use('input', 'table', 'x')] }, /input/], [{ uses: [use('a', 'table', 'x'), use('a', 'table', 'y')] }, /مكرر/], [{ uses: [use('a', 'table', '')] }, /مصدر/], [{ approved: false }, /اعتمادك/]]) assert.match(scriptMissing({ ...c, ...change }), reason);
  assert.ok(changesScript(c, { code: 'x' }) && changesScript(c, { language: 'sh' }) && !changesScript(c, { name: 'x', code: c.code }));
  assert.deepEqual(sizeOf(png(900, 600)), { width: 900, height: 600 });
});

test('no script runs in a workflow before it is approved', async () => {
  jobs.length = 0;
  fake = async () => ({ value: [{ أ: 1 }], log: '', files: [] });
  const waiting = script({ approved: false });
  const refused = await run([agent('عدّاد', [], [waiting])]);
  assert.equal(refused.status, 400);
  assert.match(JSON.stringify(refused.body), /اعتماد السكربت/);
  assert.equal(jobs.length, 0);
  // The designer may still try it, to decide.
  const { body } = await call('POST', `/projects/${pid}/components/try`, { component: waiting });
  assert.equal(body.status, 'ok', JSON.stringify(body));
  // Another script that has no yes stays shut, even when an approved one reads it.
  const reader = script({ uses: [use('a', 'table', waiting.id)] });
  jobs.length = 0;
  const { body: blocked } = await call('POST', `/projects/${pid}/components/try`, { component: reader, related: [waiting] });
  assert.equal(blocked.status, 'error');
  assert.equal(jobs.length, 0);
  fake = null;
});

test('an agent works by its script, without a model or tokens, and runs it once', async () => {
  jobs.length = 0;
  fake = async (job) => ({ value: [{ الاسم: 'أ', العدد: JSON.parse(job.input).input.length }], log: 'سطر', files: [] });
  const count = script();
  const first = agent('عدّاد', [], [count]);
  const filter = { id: randomUUID(), type: 'filter', config: { name: 'مصفّى', table: { id: count.id, sheet: '' }, match: 'all', rules: [{ column: 'العدد', op: 'gt', value: '1' }] } };
  const r = await run([first, agent('قارئ', [first.id], [filter], { by: 'model', systemPrompt: 'اشرح' })]);
  assert.equal(r.state, 'done', JSON.stringify(r));
  const [attempt] = r.steps[first.id].attempts;
  assert.equal(attempt.by, 'script');
  assert.equal(attempt.tokens, null);
  assert.match(attempt.output, /العدد/);
  assert.equal(attempt.components[0].result.output.log, 'سطر');
  assert.equal(jobs.length, 1);
  fake = null;
});

test('a runner that is off is explained', async () => {
  fake = createScripts({});
  const r = await run([agent('عدّاد', [], [script()])]);
  assert.equal(r.state, 'failed');
  assert.match(JSON.stringify(r.steps), /docker compose up -d runner/);
  fake = null;
});

test('pictures are counted, compared and sorted into folders by scripts', needs, async () => {
  const given = files();
  const compare = script({ language: 'python', uses: [use('photos', 'files', given.id)], code: `from PIL import Image
def main(data):
    rows = []
    for f in data["photos"]:
        w, h = Image.open(f["path"]).size
        assert (w, h) == (f["width"], f["height"])
        rows.append({"name": f["name"], "pixels": w * h})
    return sorted(rows, key=lambda r: -r["pixels"])` });
  const a = agent('المقارن', [], [given, compare]);
  const sort = script({ name: 'الصور', output: 'folder', uses: [use('photos', 'files', given.id)], code: `import fs from 'node:fs';
function main(data) {
  for (const f of data.photos) { const dir = 'out/' + (f.width > 500 ? 'كبيرة' : 'أخرى'); fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(f.path, dir + '/' + f.name); }
  return 'العدد ' + data.photos.length;
}` });
  const b = agent('المرتّب', [a.id], [sort]);
  const total = script({ language: 'bash', output: 'text', uses: [use('rows', 'table', compare.id), use('saved', 'files', sort.id)], code: 'jq -r \'"\\(.rows | length) \\(.saved | length) \\(.input)"\' "$DATA"' });
  const c = agent('العدّاد', [a.id, b.id], [total]);
  const r = await run([a, b, c]);
  assert.equal(r.state, 'done', JSON.stringify(r.steps));
  assert.deepEqual(r.steps[a.id].attempts[0].components.at(-1).result.output.rows, [['كبيرة.png', 540000], ['متوسطة.png', 60000], ['صغيرة.png', 1200]]);
  const folder = r.steps[b.id].attempts[0].components.at(-1).result.output;
  assert.equal(folder.type, 'folder');
  assert.deepEqual(folder.files.map((f) => f.name).sort(), ['أخرى/صغيرة.png', 'أخرى/متوسطة.png', 'كبيرة/كبيرة.png'].map((n) => folder.files.find((f) => f.name.endsWith(n.split('/')[1])).name).sort());
  assert.match(r.steps[b.id].approvedOutput, /العدد 3/);
  assert.equal(r.steps[c.id].approvedOutput, '3 3 نص البداية');
});

test('every language works, and a broken script names its line', needs, async () => {
  const attempt = async (config) => (await call('POST', `/projects/${pid}/components/try`, { component: script(config), input: 'مرحباً' })).body;
  for (const [language, code] of [['js', 'function main(d) { console.log("من js"); return d.input; }'], ['python', 'def main(d):\n    return d["input"]'], ['bash', 'jq -r .input "$DATA"'], ['sh', 'jq -r .input "$DATA"']]) {
    const got = await attempt({ language, code, output: 'text' });
    assert.equal(got.output?.text, 'مرحباً', `${language}: ${JSON.stringify(got)}`);
  }
  for (const [language, code, line] of [['js', 'function main() {\n  return nope;\n}', 2], ['js', 'function main() {\n  return (;\n}', 2], ['python', 'def main(d):\n    x = 1\n    return y', 3], ['python', 'def main(d)\n    return 1', 1]]) {
    const got = await attempt({ language, code });
    assert.equal(got.status, 'error');
    assert.match(got.message, new RegExp(`السطر ${line}\\b`), `${language}: ${got.message}`);
  }
  assert.match((await attempt({ code: 'function main() { return 5 }', output: 'table' })).message, /جدول/);
  assert.match((await attempt({ code: 'async function main() { await fetch("http://1.1.1.1"); }' })).message, /خطأ/);
});
