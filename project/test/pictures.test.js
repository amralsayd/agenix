import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before } from 'node:test';
import { runComponent } from '../src/components/run.js';
import { fillComponent, isGivenLink } from '../src/domain/templates.js';
import { workOrder, writersOf } from '../src/domain/tables.js';
import { buildWorkflow } from '../src/share/draft.js';
import { toPlan } from '../src/share/edit.js';
import { setupProblems } from '../src/domain/run.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let site; let origin; let asked;
before(async () => {
  asked = [];
  site = http.createServer((req, res) => { asked.push(req.url); const ok = req.url.startsWith('/ok'); res.writeHead(req.url === '/gone.png' ? 404 : 200); res.end(ok ? PNG : '<html>login</html>'); });
  await new Promise((r) => { site.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${site.address().port}`;
});
after(() => site.close());

const save = (urls, links) => {
  const kept = [];
  const files = { save: async (_, all) => { kept.push(...all); return all.map((f, i) => ({ id: String(i), name: f.name, archive: f.archive, kind: 'image' })); } };
  const tables = { tableOf: async () => ({ columns: ['url'], rows: urls.map((url) => ({ url })) }) };
  return runComponent({ id: 's', type: 'save', config: { name: 'صوري', table: { id: 't', sheet: '' }, column: 'url' } }, { pid: 'p', files, tables, links }).then((r) => ({ r, kept }));
};
const open = { known: () => true, hosts: ['127.0.0.1'] };

test('saves pictures once each, in one folder, and says what was not saved', async () => {
  const { r, kept } = await save([`${origin}/ok/a.jpg`, `${origin}/ok/a.jpg`, `${origin}/ok2/a.jpg?x=1`, `${origin}/page`, `${origin}/gone.png`, 'not a link'], open);
  assert.equal(r.status, 'note', r.message);
  assert.deepEqual(kept.map((f) => [f.name, f.archive]), [['a.png', 'صوري'], ['a (2).png', 'صوري']]);
  assert.equal(r.output.failed.length, 3);
});

test('opens nothing while designing, nothing on the local network, and no link that a model made up', async () => {
  asked.length = 0;
  assert.match((await save([`${origin}/ok/a.png`], undefined)).r.message, /ستُحفظ عند التشغيل: 1/);
  assert.match((await save([`${origin}/ok/a.png`], { ...open, hosts: [] })).r.message, /شبكتك المحلية/);
  assert.match((await save([`${origin}/ok/a.png`], { ...open, known: () => false })).r.message, /كتبه النموذج/);
  assert.deepEqual(asked, []);
});

test('a link given at the start becomes the address, and nothing else may', () => {
  const url = (config, input) => fillComponent({ type: 'browser', config: { url: config, steps: [] } }, { input, received: 'https://evil.test' }).config.url;
  assert.equal(url('{{المدخل الأولي}}', 'افحص هذا: https://a.test/x?y=1.'), 'https://a.test/x?y=1');
  assert.equal(url(' {{Initial input}} ', 'a.test/x'), 'a.test/x');
  assert.equal(url('{{المدخل الأولي: page.link}}', '{"page":{"link":"https://a.test"}}'), 'https://a.test');
  assert.throws(() => url('{{المدخل الأولي}}', ''), /لم يُكتب الرابط/);
  assert.throws(() => url('{{المدخل الأولي}}', 'صور القطط'), /ليس فيه رابط/);
  assert.throws(() => url('{{المدخل الأولي}}', 'https://a.test https://b.test'), /أكثر من رابط/);
  assert.throws(() => url('{{المستلم}}', ''), /لا يمكن أن تبدأ/);
  assert.equal(isGivenLink('https://a.test/{{المدخل الأولي}}'), false);
});

const step = (over) => ({ id: '', kind: 'agent', name: '', role: '', icon: 'bot', after: [{ step: 'input', path: '' }], instructions: 'اعمل', approval: false, output: 'text', choices: [], fields: [], tools: [], decides: 'rules', otherwise: '', paths: [], ...over });
const tool = (over) => ({ id: '', tool: '', name: '', reads: '', also: '', text: '', columns: [], tests: [], measures: [], settings: [], ...over });
test('a described picture workflow comes out ready to run, without a connection', () => {
  const plan = { name: 'صور', description: '', notes: [], steps: [step({ id: 'a', name: 'فاحص', tools: [
    tool({ id: 's', tool: 'save', name: 'المجلد', reads: 'f' }),
    tool({ id: 'b', tool: 'browser', name: 'الصفحة', settings: [{ name: 'url', value: '{{input}}' }, { name: 'images', value: 'yes' }] }),
    tool({ id: 'r', tool: 'rows', name: 'الصور', reads: 'b', columns: ['url', 'width', 'size'], settings: [{ name: 'list', value: 'images' }] }),
    tool({ id: 'f', tool: 'filter', name: 'الكبيرة', reads: 'r', tests: [{ column: 'width', op: 'gte', value: '800' }] }),
  ] })] };
  const start = plan.steps[0].after[0]; start.step = 'initial';
  const { workflow, lost } = buildWorkflow(plan, { model: 'stand-in', effort: 'medium', choiceModel: 'x' });
  workflow.agents[0].inputs.initial = true;
  assert.deepEqual(lost, []);
  assert.deepEqual(workOrder(workflow.agents[0]).map((c) => c.type), ['browser', 'rows', 'filter', 'save']);
  assert.ok(isGivenLink(workflow.agents[0].components.find((c) => c.type === 'browser').config.url));
  assert.deepEqual(setupProblems(workflow, [{ id: 'stand-in' }], 'test'), []);
  const saved = workflow.agents[0].components.find((c) => c.type === 'save');
  assert.deepEqual(writersOf(workflow, saved.config.table.id), []);
  assert.equal(writersOf({ ...workflow, agents: [{ ...workflow.agents[0], id: saved.config.table.id, components: [] }] }, saved.config.table.id).length, 1);
});

test('a described search on a named site is ready to run, reads its words and pictures, and keeps both when edited', () => {
  const plan = { name: 'بحث', description: '', notes: [], steps: [step({ id: 'a', name: 'باحث', tools: [
    tool({ id: 'b', tool: 'browser', name: 'البحث', settings: [{ name: 'url', value: 'https://shop.test/s?k={{input}}' }, { name: 'images', value: 'yes' }, { name: 'text', value: 'yes' }] }),
  ] })] };
  const options = { model: 'stand-in', effort: 'medium', choiceModel: 'x' };
  const { workflow, lost } = buildWorkflow(plan, options);
  assert.deepEqual(lost, []);
  assert.deepEqual(setupProblems(workflow, [{ id: 'stand-in' }], 'test'), []);
  const page = workflow.agents[0].components[0];
  assert.deepEqual([page.config.images, page.config.text], [true, true]);
  assert.equal(fillComponent(page, { input: 'آيفون 16', received: '' }).config.url, `https://shop.test/s?k=${encodeURIComponent('آيفون 16')}`);
  const again = toPlan(workflow);
  const { config } = buildWorkflow(again.plan, { ...options, known: again.known }).workflow.agents[0].components[0];
  assert.deepEqual([config.url, config.images, config.text], [page.config.url, true, true]);
});
