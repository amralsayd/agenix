import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { lookAtPage } from '../src/components/browser.js';
import { runComponent } from '../src/components/run.js';
import { createGate } from '../src/net/gate.js';
import { browserMissing } from '../src/domain/browser.js';

// The gate works without a browser; the rest needs one: BROWSER_URL, and GATE_ADDRESS as the browser sees this machine.
const live = { skip: !process.env.BROWSER_URL && 'no browser here' };
const SELF = process.env.GATE_ADDRESS ?? '127.0.0.1';
const page = (body) => `<!doctype html><html lang="ar"><title>متجر</title><meta charset="utf-8"><body>${body}</body></html>`;
const items = (from) => [0, 1, 2].map((i) => `<li class="card"><h3><a href="/p/${from + i}">منتج ${from + i}</a></h3><span class="price">${(from + i) * 10} ريال</span></li>`).join('');
/** A real PNG of any size. */
function png(w, h) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } const o = Buffer.alloc(4); o.writeUInt32BE(~c >>> 0); return o; };
  const part = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const n = Buffer.alloc(4); n.writeUInt32BE(data.length); return Buffer.concat([n, body, crc(body)]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('IDAT', deflateSync(Buffer.alloc((w + 1) * h))), part('IEND', Buffer.alloc(0))]);
}
const posts = [];
let site;
let origin;
const server = () => http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; }).on('end', () => {
    const url = new URL(req.url, 'http://x');
    const html = (t, headers = {}) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(page(t)); };
    if (req.method === 'POST') posts.push(`${url.pathname} ${body}`);
    if (url.pathname === '/late') return html('<div id="app">…</div><label>بحث <input name="q"></label><button onclick="document.getElementById(\'app\').innerHTML=\'<p>نتيجة: \'+document.querySelector(\'input\').value+\'</p>\'">ابحث</button>');
    if (url.pathname === '/shop') { const p = Number(url.searchParams.get('p') ?? 1); return html(`<h1>المنتجات</h1><b id="total">الإجمالي 9</b><ul class="grid">${items((p - 1) * 3 + 1)}</ul>${p < 3 ? `<a href="/shop?p=${p + 1}">التالي</a>` : ''}`); }
    if (url.pathname === '/table') return html('<table><tr><th>الاسم</th><th>الدرجة</th></tr><tr><td>سارة</td><td>90</td></tr><tr><td>علي</td><td>70</td></tr></table>');
    if (url.pathname === '/form') return html('<form method="post" action="/sent"><label>الاسم <input name="n"></label><button>أرسل</button></form>');
    if (url.pathname === '/sent') return html('<p>وصل طلبك</p>');
    if (url.pathname === '/login') { if (req.method === 'POST') { const ok = new URLSearchParams(body).get('p') === 's3cret-pass'; res.writeHead(302, { location: ok ? '/mine' : '/login', ...(ok && { 'set-cookie': 'in=1' }) }); return res.end(); } return html('<form method="post"><input name="u" type="email"><input name="p" type="password"><button>دخول</button></form>'); }
    if (url.pathname === '/mine') return html(req.headers.cookie?.includes('in=1') ? '<p>رصيدك 500</p>' : '<p>ممنوع</p>');
    const size = /^\/i\/.*?(\d+)x(\d+)\.png$/.exec(url.pathname);
    if (size) { res.writeHead(200, { 'content-type': 'image/png' }); return res.end(png(Number(size[1]), Number(size[2]))); }
    if (url.pathname === '/photos') return html('<img src="/i/small-40x30.png" srcset="/i/small-40x30.png 40w, /i/big-900x850.png 900w" alt="كبيرة"><a href="/i/full-1000x1000.png"><img src="/i/thumb-50x50.png"></a><img src="/i/small-20x10.png"><img src="/i/small-20x10.png"><div style="height:5000px"></div><img loading="lazy" src="/i/late-900x850.png"><img src="/missing.png"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">');
    if (url.pathname === '/inside') { res.writeHead(302, { location: 'http://10.255.255.1/x' }); return res.end(); }
    res.writeHead(404); return res.end();
  });
});
before(async () => {
  site = server();
  await new Promise((r) => { site.listen(0, '0.0.0.0', r); });
  origin = `http://${SELF}:${site.address().port}`;
});
after(() => { site.closeAllConnections(); site.close(); });

const base = { name: 'صفحة', url: '', connectionId: null, access: 'read', steps: [], text: true, list: null, values: [] };
const connections = { credentials: async (_, id) => ({ connection: { type: 'basic', baseUrl: `${origin}/login`, settings: { username: 'me@x.test' } }, named: { password: id }, secrets: [id] }) };
const run = (config, ctx = {}) => runComponent({ id: 'b', type: 'browser', config: { ...base, ...config, url: origin + config.url } }, { pid: 'p', live: false, connections, ...ctx });
const reply = (r) => { assert.ok(r.output.response, r.message); return JSON.parse(r.output.response.text); };

test('the gate opens only with a pass, and the local network only for the hosts it names', async () => {
  const gate = createGate();
  const port = await gate.open();
  const ask = (user, target) => new Promise((done, fail) => { http.get({ host: '127.0.0.1', port, path: target, headers: user && { 'proxy-authorization': `Basic ${Buffer.from(`${user.username}:${user.password}`).toString('base64')}` } }, (res) => { let t = ''; res.on('data', (c) => { t += c; }).on('end', () => done([res.statusCode, t])); }).on('error', fail); });
  const target = `http://127.0.0.1:${site.address().port}/table`;
  const good = gate.pass(['127.0.0.1']);
  assert.equal((await ask(null, target))[0], 407);
  assert.equal((await ask({ ...good, password: 'x' }, target))[0], 407);
  assert.equal((await ask(good, target))[0], 200);
  const other = gate.pass(['example.com']);
  assert.equal((await ask(other, target))[0], 403);
  assert.deepEqual([...other.blocked], ['127.0.0.1']);
  assert.equal((await ask(good, 'http://169.254.169.254/latest'))[0], 403);
  assert.equal((await ask(gate.pass(['127.0.0.1']), 'http://127.0.0.1:3400/api/projects'))[0], 403, 'the app itself is never reachable');
  good.end();
  assert.equal((await ask(good, target))[0], 407);
  await gate.close();
});

test('what is missing in a browser component', () => {
  assert.equal(browserMissing(base), 'الرابط فارغ');
  assert.equal(browserMissing({ ...base, url: 'x', steps: [{ do: 'click', target: '', value: '' }] }), 'الخطوة 1 غير مكتملة');
  assert.equal(browserMissing({ ...base, url: 'x', text: false }), 'لم يُحدد ما يُقرأ من الصفحة');
  assert.equal(browserMissing({ ...base, url: 'x' }), null);
});

test('types, presses, and reads what appears after', live, async () => {
  const r = await run({ url: '/late', steps: [{ do: 'type', target: 'بحث', value: '{{المدخل الأولي: q}}' }, { do: 'click', target: 'ابحث', value: '' }] }, { values: { input: '{"q":"قهوة"}', received: '' } });
  assert.equal(r.status, 'ok', r.message);
  assert.match(reply(r).text, /نتيجة: قهوة/);
  assert.match((await run({ url: '/late', steps: [{ do: 'click', target: 'غير موجود', value: '' }] })).message, /^الخطوة 1: لم يظهر/);
});

test('the look finds lists; its choice brings the rows of every page', live, async () => {
  const seen = await lookAtPage({ ...base, url: `${origin}/shop` }, { pid: 'p', connections });
  assert.ok(seen.shot.length > 1000);
  assert.ok(seen.elements.some((e) => e.kind === 'click' && e.target === 'التالي'));
  const total = seen.elements.find((e) => e.name === 'الإجمالي 9');
  const [list] = seen.lists;
  assert.equal(list.count, 3);
  assert.deepEqual(list.columns.map((c) => c.example), ['منتج 1', `${origin}/p/1`, '10 ريال']);
  const r = await run({ url: '/shop', text: false, values: [{ name: 'الإجمالي', css: total.target, what: 'text' }], list: { row: list.row, columns: list.columns.map(({ example, ...c }) => c), next: 'التالي', pages: 5 } });
  const { items: rows, values, text } = reply(r);
  assert.equal(rows.length, 9, r.message);
  assert.equal(rows[8][list.columns[0].name], 'منتج 9');
  assert.deepEqual([values, text], [{ الإجمالي: 'الإجمالي 9' }, undefined]);
  const table = (await lookAtPage({ ...base, url: `${origin}/table` }, { pid: 'p', connections })).lists[0];
  assert.deepEqual([table.count, table.columns.map((c) => c.name)], [2, ['الاسم', 'الدرجة']]);
});

test('a form is not sent while reading; it is after approval only', live, async () => {
  const send = { url: '/form', steps: [{ do: 'type', target: 'الاسم', value: 'سارة' }, { do: 'click', target: 'أرسل', value: '' }] };
  posts.length = 0;
  assert.match((await run(send)).message, /القراءة فقط/);
  const before = await run({ ...send, access: 'write' });
  assert.deepEqual([before.status, before.output.sent, posts.length], ['ok', false, 0]);
  assert.match(before.output.request.body, /اكتب في «الاسم»: سارة/);
  const seen = await lookAtPage({ ...base, ...send, access: 'write', url: origin + send.url }, { pid: 'p', connections });
  assert.deepEqual([seen.stoppedAt, posts.length], [1, 0]);
  const done = await run({ ...send, access: 'write' }, { live: true });
  assert.match(reply(done).text, /وصل طلبك/);
  assert.equal(posts.length, 1);
});

test('signs in with a connection, and never shows the password', live, async () => {
  const good = await run({ url: '/mine', connectionId: 's3cret-pass' });
  assert.match(reply(good).text, /رصيدك 500/);
  const bad = await run({ url: '/mine', connectionId: 'wrong-pass' });
  assert.match(bad.message, /لم ينجح تسجيل الدخول/);
  assert.ok(!JSON.stringify([good, bad]).includes('s3cret-pass') && !JSON.stringify(bad).includes('wrong-pass'));
});

test('a page may not lead into the local network', live, async () => {
  const r = await run({ url: '/inside' });
  assert.equal(r.status, 'error');
  assert.match(r.message, /شبكتك|الوصول/);
});

test('brings the pictures of a page in their largest form, with real sizes', live, async () => {
  const r = await run({ url: '/photos', text: false, images: true });
  assert.equal(r.status, 'note', r.message);
  assert.match(r.message, /عدد الصور: 4\. صور لم تُفتح: 1/);
  assert.deepEqual(reply(r).images.map((i) => [i.url.replace(origin, ''), i.size]), [['/i/big-900x850.png', '900×850'], ['/i/full-1000x1000.png', '1000×1000'], ['/i/small-20x10.png', '20×10'], ['/i/late-900x850.png', '900×850']]);
});

test('a link given at the start may not be on the local network', live, async () => {
  const r = await runComponent({ id: 'b', type: 'browser', config: { ...base, url: '{{المدخل الأولي}}' } }, { pid: 'p', live: false, connections, values: { input: `${origin}/photos`, received: '' } });
  assert.match(r.message, /شبكتك المحلية/);
});
