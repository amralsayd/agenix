import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { CATALOGUE } from '../src/domain/components.js';
import { isDue, newTrigger, pathsIn } from '../src/domain/triggers.js';
import { fillComponent } from '../src/domain/templates.js';

const BOT = '123:SECRET-bot-token'; const META = 'EAA-SECRET-meta'; const APP = 'app-SECRET-x';
let app; let dataDir; let pid; let outside; let origin; const seen = []; let updates = []; const claudeCalls = [];
const claude = { async* stream(o) { claudeCalls.push(o); yield { usage: { input_tokens: 1000, output_tokens: 0 } }; yield 'نص'; yield { usage: { output_tokens: 200 } }; } };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(check, what) { for (let i = 0; i < 200; i += 1) { const v = await check(); if (v) return v; await sleep(20); } throw new Error(`لم يحدث: ${what}`); }

before(async () => {
  outside = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const reply = (code, data) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (req.url.startsWith(`/bot${BOT}/getUpdates`)) {
      const offset = Number(new URL(req.url, 'http://x').searchParams.get('offset'));
      const result = offset === -1 ? updates.slice(-1) : updates.filter((u) => u.update_id >= offset);
      if (!result.length) await sleep(30);
      return reply(200, { ok: true, result });
    }
    seen.push({ url: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) });
    if (req.url === `/bot${BOT}/getMe`) return reply(200, { ok: true, result: { username: 'my_bot' } });
    if (req.url === `/bot${BOT}/sendMessage`) return JSON.parse(body).chat_id === 'gone' ? reply(400, { ok: false, description: 'Bad Request: chat not found' }) : reply(200, { ok: true, result: { message_id: 5 } });
    if (req.headers.authorization === `Bearer ${META}`) return reply(200, req.method === 'GET' ? { verified_name: 'متجر', display_phone_number: '+966' } : { messages: [{ id: 'wamid.1' }] });
    return reply(401, { error: { message: `bad token ${req.headers.authorization}` } });
  });
  await new Promise((r) => { outside.listen(0, '127.0.0.1', r); });
  origin = `http://127.0.0.1:${outside.address().port}`;
  dataDir = await mkdtemp(path.join(tmpdir(), 'agenix-'));
  app = buildApp({ dataDir, delay: 0, claude, config: await loadConfig(path.join(import.meta.dirname, '../config')) });
  pid = (await call('POST', '/projects', { name: 'م', description: '', color: '#2E6F63', defaultModel: 'stand-in', defaultEffort: 'medium', sharedInstructions: '', aiVia: 'api' })).body.id;
});
after(async () => { await app.close(); outside.close(); await rm(dataDir, { recursive: true }); });

async function call(method, url, payload) {
  const res = await app.inject({ method, url: `/api${url}`, payload, headers: { host: 'localhost:3400' } });
  let { body } = res; try { body = res.json(); } catch { /* lines */ }
  return { status: res.statusCode, body };
}
const hook = async (method, url, payload, headers = {}) => {
  const res = await app.hooks.inject({ method, url, payload, headers: { host: 'my.public.example', 'content-type': 'application/json', ...headers } });
  let { body } = res; try { body = res.json(); } catch { /* text */ }
  return { status: res.statusCode, body };
};
const make = (key, config) => { const c = CATALOGUE.find((x) => x.key === key); return { id: randomUUID(), type: c.type, config: { ...structuredClone(c.config), ...config } }; };
const agent = (name, over = {}) => ({ id: randomUUID(), name, role: '', icon: 'bot', model: 'stand-in', effort: 'medium', systemPrompt: 'اعمل', expectedOutput: '', mode: 'auto', components: [], inputs: { initial: true, agentIds: [] }, position: { x: 0, y: 0 }, ...over });
async function workflow(name, agents) {
  const { body: w } = await call('POST', `/projects/${pid}/workflows`, { name, description: '' });
  const saved = await call('PUT', `/projects/${pid}/workflows/${w.id}`, { revision: 1, name, description: '', input: { ...w.input, text: 'مدخل التصميم' }, report: w.report, agents });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return w.id;
}
const trigger = async (kind, wid, over = {}) => { const base = newTrigger(kind); return call('POST', `/projects/${pid}/triggers`, { ...base, wid, enabled: true, ...over, settings: { ...base.settings, ...over.settings } }); };
const edit = async (t, over) => { const { id, wid, kind, createdAt, hasKey, key, ...fields } = t; return call('PUT', `/projects/${pid}/triggers/${id}`, { ...fields, ...over }); };
const events = async (t) => (await call('GET', `/projects/${pid}/triggers/${t.id}/events`)).body;
const runOf = async (wid, e) => (await call('GET', `/projects/${pid}/workflows/${wid}/runs/${e.runId}`)).body;
const settled = (t, n = 1) => until(async () => { const l = await events(t); return l.length >= n && l.every((e) => !['waiting', 'started', 'ready', 'running'].includes(e.state)) && l; }, 'انتهاء الأحداث');

test('a webhook starts a run with its own data, once, and only with its key', async () => {
  const note = make('template', { name: 'ن', text: 'العميل {{المدخل الأولي: customer.name}} طلب {{المدخل الأولي: items}}' });
  const wid = await workflow('استقبال', [agent('أ', { components: [note] })]);
  const { body: t } = await trigger('webhook', wid, { settings: { result: true } });
  assert.match(t.key, /^agx_.{43}$/); assert.equal(t.keyHash, undefined);
  const url = `/hooks/${t.id}`; const data = { customer: { name: 'سارة' }, items: [1, 2] };
  for (const headers of [{}, { 'x-api-key': 'wrong' }, { authorization: 'Bearer nope' }]) assert.equal((await hook('POST', url, data, headers)).status, 401);
  assert.equal((await hook('POST', `/hooks/${randomUUID()}`, data, { 'x-api-key': t.key })).status, 404);
  assert.equal((await hook('POST', url, '{bad', { 'x-api-key': t.key })).status, 400);
  const first = await hook('POST', url, data, { 'x-api-key': t.key, 'idempotency-key': 'same' });
  assert.equal(first.status, 202); assert.equal(first.body.status, 'accepted');
  const again = await hook('POST', url, data, { authorization: `Bearer ${t.key}`, 'idempotency-key': 'same' });
  assert.deepEqual(again.body, { event: first.body.event, status: 'already_accepted' });
  const [e] = await settled(t);
  assert.equal(e.state, 'done');
  const run = await runOf(wid, e);
  assert.equal(run.mode, 'live'); assert.equal(run.trigger.name, t.name); assert.deepEqual(JSON.parse(run.workflow.input.text), data);
  assert.equal(run.steps[run.order[0]].attempts[0].components[0].result.output.text, 'العميل سارة طلب [1,2]');
  const follow = await hook('GET', `${url}/events/${e.id}`, undefined, { 'x-api-key': t.key });
  assert.equal(follow.body.status, 'done'); assert.ok(follow.body.result.length);
  assert.equal((await hook('GET', `${url}/events/${e.id}`)).status, 401);
  // The key is nowhere on disk, and the outer door leads to nothing else.
  assert.doesNotMatch(await readFile(path.join(dataDir, 'projects', pid, 'triggers', `${t.id}.json`), 'utf8'), new RegExp(t.key));
  assert.equal((await hook('GET', '/api/projects')).status, 404);
  assert.equal((await call('POST', `/projects/${pid}/workflows/${wid}/runs`, { mode: 'test' })).body.workflow.input.text, 'مدخل التصميم');
  // A new key ends the old one; a switched off trigger takes nothing.
  const { body: { key } } = await call('POST', `/projects/${pid}/triggers/${t.id}/key`);
  assert.equal((await hook('POST', url, data, { 'x-api-key': t.key })).status, 401);
  assert.equal((await hook('POST', url, 'a=1&b=2&b=3', { 'x-api-key': key, 'content-type': 'application/x-www-form-urlencoded' })).status, 202);
  assert.deepEqual(JSON.parse((await settled(t, 2))[0].preview), { a: '1', b: ['2', '3'] });
  await edit(t, { perDay: 2 }); assert.deepEqual((await hook('POST', url, data, { 'x-api-key': key })).body, { error: 'daily_limit' });
  await edit(t, { enabled: false }); assert.equal((await hook('POST', url, data, { 'x-api-key': key })).status, 409);
  // A field that did not come stops the run with a clear reason.
  await edit(t, { enabled: true }); await hook('POST', url, { x: 1 }, { 'x-api-key': key });
  const bad = (await settled(t, 3))[0]; assert.equal(bad.state, 'failed');
});

test('a webhook with OAuth takes only a temporary token', async () => {
  const wid = await workflow('رمز', [agent('أ')]);
  const { body: t } = await trigger('webhook', wid, { settings: { auth: 'oauth' } });
  const ask = (secret, user = t.id) => hook('POST', `/hooks/${t.id}/token`, `grant_type=client_credentials&client_id=${user}&client_secret=${encodeURIComponent(secret)}`, { 'content-type': 'application/x-www-form-urlencoded' });
  assert.equal((await ask('wrong')).status, 401); assert.equal((await ask(t.key, 'other')).status, 401);
  assert.equal((await hook('POST', `/hooks/${t.id}`, {}, { 'x-api-key': t.key })).status, 401);
  const { body: { access_token: token, expires_in: life } } = await ask(t.key);
  assert.equal(life, 3600);
  assert.equal((await hook('POST', `/hooks/${t.id}`, {}, { authorization: `Bearer ${token}` })).status, 202);
  await call('POST', `/projects/${pid}/triggers/${t.id}/key`);
  assert.equal((await hook('POST', `/hooks/${t.id}`, {}, { authorization: `Bearer ${token}` })).status, 401);
});

test('Telegram messages start runs, and a reply waits for approval', async () => {
  const { body: c } = await call('POST', `/projects/${pid}/connections`, { name: 'بوت', type: 'bearer', service: 'telegram', baseUrl: origin, settings: {}, secrets: { token: BOT } });
  assert.deepEqual((await call('GET', `/projects/${pid}/connections/${c.id}/explore`)).body, { account: '@my_bot' });
  const wid = await workflow('رد', [agent('كاتب', { components: [make('message-telegram', { connectionId: c.id, to: '{{المدخل الأولي: from}}' })] })]);
  updates = [{ update_id: 10, message: { message_id: 1, chat: { id: 7 }, date: 1, text: 'قديمة' } }];
  const { body: t } = await trigger('telegram', wid, { connectionId: c.id });
  assert.equal(t.key, null);
  assert.equal((await trigger('telegram', wid, { connectionId: c.id })).status, 409);
  await sleep(100);
  updates.push({ update_id: 11, message: { message_id: 2, chat: { id: 42 }, from: { first_name: 'سارة' }, date: 1767258000, text: 'مرحبا' } });
  const [e, ...rest] = await settled(t); assert.equal(rest.length, 0); assert.equal(e.state, 'awaiting');
  assert.equal(JSON.parse(e.preview).text, 'مرحبا'); assert.equal(seen.filter((s) => /sendMessage/.test(s.url)).length, 0);
  const run = await runOf(wid, e); const [id] = run.order;
  const shown = run.steps[id].attempts[0].components[0].result.output; assert.equal(JSON.parse(shown.request.body).chat_id, '42'); assert.doesNotMatch(JSON.stringify(run), /SECRET/);
  const done = await call('POST', `/projects/${pid}/workflows/${wid}/runs/${run.id}/steps/${id}/approve`, { output: 'أهلاً', resend: false });
  assert.equal(done.body.state, 'done', JSON.stringify(done.body.steps[id].actions)); assert.deepEqual(seen.at(-1).body, { chat_id: '42', text: 'أهلاً' });
  assert.equal((await events(t))[0].state, 'done');
  await edit(t, { enabled: false });
});

test('WhatsApp and Messenger: signed messages in, approved messages out', async () => {
  const link = async (service, over = {}) => (await call('POST', `/projects/${pid}/connections`, { name: service, type: 'bearer', service, baseUrl: `${origin}/v26.0`, settings: { accountId: '555' }, secrets: { token: META, appSecret: APP }, ...over }));
  assert.equal((await link('whatsapp', { settings: {} })).status, 400);
  const { body: wa } = await link('whatsapp'); const { body: ms } = await link('messenger');
  assert.deepEqual(wa.hasSecrets, ['token', 'appSecret']); assert.match((await call('GET', `/projects/${pid}/connections/${wa.id}/explore`)).body.account, /متجر/);
  const wid = await workflow('واتساب', [agent('أ')]);
  const { body: t } = await trigger('whatsapp', wid, { connectionId: wa.id });
  assert.equal((await hook('GET', `/hooks/${t.id}?hub.mode=subscribe&hub.verify_token=no&hub.challenge=77`)).status, 403);
  assert.equal(String((await hook('GET', `/hooks/${t.id}?hub.mode=subscribe&hub.verify_token=${t.key}&hub.challenge=77`)).body), '77');
  const body = (id, account = '555') => JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: account }, contacts: [{ wa_id: '9665', profile: { name: 'سارة' } }], messages: [{ from: '9665', id, timestamp: '1767258000', type: 'text', text: { body: 'أهلا' } }] } }, { value: { metadata: { phone_number_id: account }, statuses: [{}] } }] }] });
  const sign = (b, key = APP) => ({ 'x-hub-signature-256': `sha256=${createHmac('sha256', key).update(b).digest('hex')}` });
  for (const h of [{}, sign(body('m1'), 'x'), sign(body('m2'))]) assert.equal((await hook('POST', `/hooks/${t.id}`, body('m1'), h)).status, 401);
  for (const b of [body('m1'), body('m1'), body('m9', '111')]) assert.equal((await hook('POST', `/hooks/${t.id}`, b, sign(b))).status, 200);
  const list = await settled(t); assert.equal(list.length, 1); assert.deepEqual([JSON.parse(list[0].preview).from, JSON.parse(list[0].preview).name], ['9665', 'سارة']);
  const { body: m } = await trigger('messenger', wid, { connectionId: ms.id });
  const mb = JSON.stringify({ entry: [{ messaging: [{ sender: { id: '99' }, recipient: { id: '555' }, timestamp: 1, message: { mid: 'a', text: 'hi' } }, { sender: { id: '555' }, recipient: { id: '99' }, message: { mid: 'b', is_echo: true } }] }] });
  assert.equal((await hook('POST', `/hooks/${m.id}`, mb, sign(mb))).status, 200); assert.equal((await settled(m)).length, 1);
  const send = async (key, config) => {
    const a = agent('م', { components: [make(key, config)] }); const w = await workflow('إ', [a]); const U = `/projects/${pid}/workflows/${w}/runs`;
    const run = (await call('POST', U, { mode: 'live' })).body; await call('POST', `${U}/${run.id}/advance`, { single: false });
    const answer = (await call('POST', `${U}/${run.id}/steps/${a.id}/approve`, { output: 'نص الرد', resend: false })).body;
    // A wrong number is noticed before anyone is asked to approve.
    return (answer.steps ?? (await call('GET', `${U}/${run.id}`)).body.steps)[a.id];
  };
  assert.equal((await send('message-whatsapp', { connectionId: wa.id, to: '+966 50-0000000' })).status, 'done');
  assert.deepEqual(seen.at(-1), { url: '/v26.0/555/messages', auth: `Bearer ${META}`, body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: '966500000000', type: 'text', text: { body: 'نص الرد' } } });
  await send('message-whatsapp', { connectionId: wa.id, to: '966500000000', format: 'template', template: 'late', params: [{ name: '1', value: '{{النتيجة}}' }] });
  assert.deepEqual(seen.at(-1).body.template, { name: 'late', language: { code: 'ar' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'نص الرد' }] }] });
  await send('message-messenger', { connectionId: ms.id, to: '99' });
  assert.deepEqual(seen.at(-1).body, { recipient: { id: '99' }, messaging_type: 'RESPONSE', message: { text: 'نص الرد' } });
  assert.equal((await send('message-whatsapp', { connectionId: wa.id, to: 'abc' })).status, 'failed');
  assert.equal((await send('message-telegram', { connectionId: wa.id, to: '1' })).status, 'failed');
});

test('schedules and the end of another workflow', async () => {
  const at = (s) => Date.parse(s);
  const daily = { every: 'day', time: '09:00', zone: 'Asia/Riyadh', days: [] };
  assert.equal(isDue(daily, at('2026-01-01T05:00:00Z'), at('2026-01-01T06:00:10Z')), true);
  assert.equal(isDue(daily, at('2026-01-01T06:00:10Z'), at('2026-01-01T06:00:40Z')), false);
  assert.equal(isDue(daily, at('2026-01-01T06:00:10Z'), at('2026-01-02T06:00:10Z')), true);
  assert.equal(isDue({ ...daily, every: 'week', days: [5] }, at('2026-01-01T05:00:00Z'), at('2026-01-01T06:00:00Z')), false);
  assert.equal(isDue({ every: 'minutes', minutes: 5 }, 0, 299_000), false); assert.equal(isDue({ every: 'minutes', minutes: 5 }, 0, 300_000), true);
  const one = await workflow('أولى', [agent('أ')]); const two = await workflow('ثانية', [agent('ب')]);
  assert.equal((await trigger('workflow', one, { settings: { workflowId: one } })).status, 400);
  const { body: s } = await trigger('schedule', one, { settings: { every: 'minutes', minutes: 5 } });
  const { body: next } = await trigger('workflow', two, { settings: { workflowId: one } });
  const { body: loop } = await trigger('workflow', one, { settings: { workflowId: two } });
  await app.hub.tick(Date.now() + 301_000);
  assert.equal((await settled(s))[0].state, 'done');
  assert.equal(JSON.parse((await settled(next))[0].preview).workflow, 'أولى');
  // Two workflows that start each other stop by themselves.
  await sleep(500); const total = (await events(next)).length + (await events(loop)).length; assert.equal(total, 5);
  await sleep(200); assert.equal((await events(next)).length + (await events(loop)).length, total);
  await call('DELETE', `/projects/${pid}/workflows/${two}`);
  assert.ok(!(await call('GET', `/projects/${pid}/triggers`)).body.some((t) => t.id === next.id));
});

test('Claude works for events only after a clear yes, and what it uses is counted', async () => {
  const writer = agent('كاتب', { model: 'claude-sonnet-5-6', components: [make('template', { name: 'ملخص', text: 'س' })] });
  const wid = await workflow('مكلفة', [writer]);
  const refused = await trigger('webhook', wid); assert.equal(refused.status, 400); assert.match(refused.body.message, /Claude/); assert.equal(claudeCalls.length, 0);
  const { body: t } = await trigger('webhook', wid, { external: true });
  await hook('POST', `/hooks/${t.id}`, { a: 1 }, { 'x-api-key': t.key }); await settled(t); assert.equal(claudeCalls.length, 1);
  assert.equal((await call('POST', `/projects/${pid}/triggers/${t.id}/test`)).body.mode, 'test');
  const report = async (q = '') => (await call('GET', `/projects/${pid}/usage${q}`)).body;
  const r = await report();
  assert.deepEqual([r.total.calls, r.total.input, r.total.output, r.runs], [1, 1000, 200, 1]); assert.ok(r.total.cost > 0); assert.equal(r.total.billed, r.total.cost);
  assert.deepEqual([r.workflows[0].name, r.nodes[0].name, r.components[0].name, r.days.length], ['مكلفة', 'كاتب', 'ملخص', 1]);
  assert.equal((await report('?from=2020-01-01&to=2020-01-02')).total.calls, 0); assert.equal((await report(`?wid=${randomUUID()}`)).total.calls, 0);
  // Deleting the run does not change the bill, and a project from before the record is read from its runs.
  const again = await call('POST', `/projects/${pid}/workflows/${wid}/runs`, { mode: 'live', external: true }); await call('POST', `/projects/${pid}/workflows/${wid}/runs/${again.body.id}/advance`, { single: false });
  await rm(path.join(dataDir, 'projects', pid, 'usage.jsonl')); assert.equal((await report()).total.calls, 2);
  await call('DELETE', `/projects/${pid}/workflows/${wid}/runs/${again.body.id}`); assert.equal((await report()).total.input, 2000);
});

test('values of an event stay values', () => {
  const part = (config) => fillComponent({ type: 'http', config: { url: 'https://a.b/x', query: [], form: [], body: '', bodyType: 'json', ...config } }, { input: '{"id":"../../admin?x=1","q":"\\",\\"admin\\":true"}' }).config;
  assert.equal(part({ url: 'https://a.b/x/{{المدخل الأولي: id}}' }).url, 'https://a.b/x/..%2F..%2Fadmin%3Fx%3D1');
  assert.deepEqual(JSON.parse(part({ body: '{"q":"{{المدخل الأولي: q}}"}' }).body), { q: '","admin":true' });
  assert.throws(() => part({ url: 'https://a.b/x/{{المدخل الأولي: constructor}}' }), /غير موجود/);
  assert.deepEqual(pathsIn('{"a":{"b":1},"c":[{"d":2}]}'), ['a.b', 'c', 'c.0.d']);
});
