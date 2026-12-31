import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { toNumber } from '../src/domain/conditions.js';
import { createLanguage } from '../src/domain/lang/index.js';
import { setupProblems } from '../src/domain/run.js';
import { canon, renameTokens, usedIn } from '../src/domain/templates.js';

const ARABIC = /[\u0600-\u06ff]/;
let app; let dataDir; let config; let dictionary;
before(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  config = await loadConfig(path.join(import.meta.dirname, '../config'));
  dictionary = JSON.parse(await readFile(path.join(import.meta.dirname, '../src/domain/lang/en.json'), 'utf8'));
  app = buildApp({ dataDir, delay: 0, config });
});
after(async () => { await app.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let body = res.body;
  try { body = res.json(); } catch { /* a stream of lines */ }
  return { status: res.statusCode, body };
}
async function examples(kind, language) {
  const made = await call('POST', '/examples', { kind, language });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const at = `/projects/${made.body.id}`;
  const list = (await call('GET', `${at}/workflows`)).body;
  const flows = await Promise.all(list.map(async (w) => (await call('GET', `${at}/workflows/${w.id}`)).body));
  assert.deepEqual(list.map((w) => w.name[0]), ['1', '2', '3', '4', '5']);
  return { at, project: made.body, files: (await call('GET', `${at}/files`)).body, flows: flows.sort((a, b) => a.name.localeCompare(b.name)) };
}
/** Runs a workflow as a safe test to its end, giving each file it asks for. */
async function safeTest({ at, files }, flow, fileName = '') {
  const url = `${at}/workflows/${flow.id}/runs`;
  const created = await call('POST', url, { mode: 'test' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const go = async () => JSON.parse((await call('POST', `${url}/${created.body.id}/advance`, { single: false })).body.trim().split('\n').at(-1)).run;
  let run = await go();
  if (run.state === 'input') {
    const agent = flow.agents.find((a) => a.components.some((c) => c.type === 'ask'));
    const ask = agent.components.find((c) => c.type === 'ask');
    await call('POST', `${url}/${created.body.id}/steps/${agent.id}/provide`, { files: { [ask.id]: [files.find((f) => f.name === fileName).id] } });
    run = await go();
  }
  assert.equal(run.state, 'done', `${flow.name}: ${JSON.stringify(run.events.filter((e) => e.tone === 'error'))}`);
  return run;
}
const results = (run) => Object.values(run.steps).flatMap((s) => s.attempts.at(-1)?.components ?? []);
const choiceIn = (run, flow) => run.steps[flow.conditions[0].id].attempts[0].decision.label;

test('every place of a text is in its translation too', () => {
  const places = (t) => [...new Set(t.match(/\{\d+\}/g))].sort().join();
  for (const [key, text] of Object.entries(dictionary)) assert.equal(places(text), places(key), key);
});

test('a finished sentence is translated with its values, and unknown words stay', () => {
  const { say, sayAll } = createLanguage({ 'عدد الصفوف: {0}.': 'Number of rows: {0}.', 'نجح الطلب.': 'It worked.', فارغ: 'Empty', '{0} من {1}': '{0} of {1}', 'مخرج «{0}»': 'Output of “{0}”', '«{0}»: {1}': '“{0}”: {1}' });
  assert.equal(say('عدد الصفوف: 12.'), 'Number of rows: 12.');
  assert.equal(say('نجح الطلب. عدد الصفوف: 3.'), 'It worked. Number of rows: 3.');
  assert.equal(say('جملة من المستخدم، وفيها فاصلة.'), 'جملة من المستخدم، وفيها فاصلة.');
  assert.equal(say('3 من 10'), '3 of 10');
  assert.equal(say('مخرج «كاتب الرد»'), 'Output of “كاتب الرد”');
  assert.equal(say('«ملف»: نجح الطلب. عدد الصفوف: 4.'), '“ملف”: It worked. Number of rows: 4.');
  assert.deepEqual(sayAll({ a: ['فارغ', 5, null], b: 'x' }), { a: ['Empty', 5, null], b: 'x' });
});

test('values are read in both languages, and keep the way they were written', () => {
  assert.equal(canon('Output of Reader: Total'), canon('مخرج Reader: Total'));
  assert.equal(canon('Data of A: Fetch from an API'), 'ناتج A: جلب من API');
  const template = { id: 't', type: 'template', config: { text: '{{Output of A}} {{مخرج A}} {{Result}}', name: 'x', vars: [] } };
  assert.deepEqual(usedIn(template), ['مخرج A', 'النتيجة']);
  assert.equal(renameTokens(template, new Map([['مخرج A', 'مخرج B']])).config.text, '{{Output of B}} {{مخرج B}} {{Result}}');
});

test('prices are numbers', () => {
  for (const [text, n] of [['£51.77', 51.77], ['30 ريال', 30], ['SAR 1,200.50', 1200.5], ['٤٥ ر.س', 45], ['-$5', null], ['5 كتب', null]]) assert.equal(toNumber(text), n, text);
});

test('the chosen language is remembered, and only known ones are accepted', async () => {
  assert.equal((await call('PUT', '/settings', { language: 'en' })).status, 200);
  assert.equal((await call('GET', '/settings')).body.language, 'en');
  await call('PUT', '/settings', { publicUrl: 'https://hooks.example.com/' });
  assert.deepEqual([(await call('GET', '/settings')).body.language, (await call('GET', '/settings')).body.publicUrl], ['en', 'https://hooks.example.com']);
  assert.equal((await call('PUT', '/settings', { language: 'xx' })).status, 400);
  await call('PUT', '/settings', { language: 'ar' });
});

test('the first examples work in English like in Arabic', async () => {
  const [en, ar] = [await examples('basics', 'en'), await examples('basics', 'ar')];
  for (const flow of en.flows) assert.deepEqual(setupProblems(flow, config.models), [], flow.name);
  const left = JSON.stringify([en.project, en.files, en.flows]).match(/"[^"]*[\u0600-\u06ff][^"]*"/g) ?? [];
  assert.deepEqual(left, []);
  for (const [i, name, other] of [[1, 'Learner scores.csv', 'درجات المتعلمين.csv'], [1, 'Scores of a steady class.csv', 'درجات فصل مستقر.csv'], [1, 'Scores of a strong class.csv', 'درجات فصل متفوق.csv'], [2, 'League data.xlsx', 'بيانات الدوري.xlsx']]) {
    await call('PUT', '/settings', { language: 'en' });
    const a = await safeTest(en, en.flows[i], name);
    await call('PUT', '/settings', { language: 'ar' });
    const b = await safeTest(ar, ar.flows[i], other);
    const numbers = (run) => results(run).map((c) => c.result.output?.rows?.map((r) => r.filter((v) => typeof v === 'number')));
    assert.deepEqual(numbers(a), numbers(b), name);
    if (i === 1) assert.equal(choiceIn(a, en.flows[i]), dictionary[choiceIn(b, ar.flows[i])]);
    for (const step of Object.values(a.steps)) assert.ok(!ARABIC.test(step.attempts.at(-1)?.output ?? ''), step.attempts.at(-1)?.output);
  }
});

for (const language of ['ar', 'en']) {
  test(`the connected examples read the shop, and nothing is sent (${language})`, async () => {
    const all = await examples('connected', language);
    assert.equal(all.flows.length, 5);
    for (const flow of all.flows) assert.deepEqual(setupProblems(flow, config.models), [], flow.name);
    if (language === 'en') assert.deepEqual(JSON.stringify([all.project, all.files, all.flows]).match(/"[^"]*[\u0600-\u06ff][^"]*"/g) ?? [], []);
    const { body: triggers } = await call('GET', `${all.at}/triggers`);
    assert.equal(triggers.length, 5);
    assert.ok(triggers.every((t) => t.enabled === false));

    const [request, daily, , reply, alarm] = all.flows;
    const first = await safeTest(all, request);
    assert.equal(choiceIn(first, request), language === 'en' ? 'Gold customer' : 'عميل ذهبي');
    const sales = await safeTest(all, daily);
    const late = results(sales).find((c) => c.result.output?.name === (language === 'en' ? 'Late orders' : 'الطلبات المتأخرة'));
    assert.equal(late.result.output.rows.length, 1);
    const found = results(await safeTest(all, reply))[0].result;
    assert.match(JSON.stringify(found), /1042/);
    const alert = results(await safeTest(all, alarm))[0].result;
    assert.match(JSON.stringify(alert), language === 'en' ? /2\. Daily sales summary/ : /2\. ملخص مبيعات يومي/);
  });
}
