import { invalid } from '../domain/errors.js';
import { describeStep } from '../domain/browser.js';
import { fillComponent, hasToken, isGivenLink, usedIn } from '../domain/templates.js';
import { openPage } from '../net/browser.js';
import { redactor } from '../net/redact.js';
import { NEEDS_VALUES, readPage } from './run.js';

const MAX_REPLY = 200_000;
const MAX_TEXT = 30_000;
const withScheme = (url) => (/^[a-z][a-z\d+.-]*:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`);

async function loginOf({ connectionId }, { connections, pid }) {
  if (!connectionId) return { login: null, secrets: [] };
  const auth = await connections.credentials(pid, connectionId).catch((err) => { throw err.statusCode === 404 ? invalid('اتصال تسجيل الدخول حُذف. اختر اتصالاً آخر.') : err; });
  if (auth.connection.type !== 'basic') throw invalid('تسجيل الدخول يحتاج اتصالاً من نوع «اسم مستخدم وكلمة مرور»، وعنوانه هو صفحة الدخول.');
  return { login: { url: auth.connection.baseUrl, username: auth.connection.settings.username, password: auth.named.password ?? '' }, secrets: auth.secrets };
}

/** Opens a page as a person would, does the steps and brings what was asked for. The result has the shape of an API reply. */
export async function runBrowser(config, ctx) {
  const sends = config.access === 'write';
  if (!ctx.values && !sends && usedIn({ type: 'browser', config }).length) throw invalid(NEEDS_VALUES);
  const filled = fillComponent({ type: 'browser', config }, ctx.values).config;
  const { login, secrets } = await loginOf(filled, ctx);
  const hide = redactor(secrets);
  const url = withScheme(filled.url);
  const request = { method: 'MCP', url: `المتصفح: ${url}`, headers: [], body: hide([...(login ? [`تسجيل الدخول باسم ${login.username}`] : []), ...filled.steps.map((s, i) => `${i + 1}. ${describeStep(s)}`)].join('\n')) };
  if (sends && !ctx.live) return { status: 'ok', message: 'هذا ما سيُنفَّذ. لم يُنفَّذ شيء بعد.', output: { type: 'http', sent: false, request } };

  let reply;
  const remarks = [];
  try {
    reply = await openPage({ url, steps: filled.steps, login, sends, publicOnly: isGivenLink(config.url) }, async (page) => {
      const found = { url: page.url(), title: await page.title() };
      if (filled.values.length) Object.assign(found, { values: (await page.rows({ row: '', columns: filled.values }))[0] });
      if (filled.list) {
        const { row, columns, next, pages } = filled.list;
        const ask = { row, columns };
        const items = await page.rows(ask).catch(() => { throw invalid('تعذّر قراءة القائمة. افتح الصفحة من إعداد المكوّن واخترها من جديد.'); });
        let latest = JSON.stringify(items);
        for (let n = 1; next.trim() && n < pages && items.length < 1000; n += 1) {
          let more = [];
          const same = async () => { more = await page.rows(ask); return more.length > 0 && JSON.stringify(more) !== latest ? false : true; };
          if (!(await page.next(next, same))) break;
          latest = JSON.stringify(more);
          items.push(...more);
        }
        found.items = items.slice(0, 1000);
        if (!found.items.length) remarks.push('القائمة بلا عناصر. قد يكون شكل الصفحة تغيّر');
        else remarks.push(`عدد العناصر: ${found.items.length}`);
      }
      if (filled.images) {
        const { images, failed, more } = await page.images();
        found.images = images;
        remarks.push(images.length ? `عدد الصور: ${images.length}` : 'لا توجد صور في الصفحة');
        if (failed) remarks.push(`صور لم تُفتح: ${failed}`);
        if (more > 0) remarks.push(`صور لم تُقرأ لكثرتها: ${more}`);
      }
      const empty = Object.entries(found.values ?? {}).filter(([, v]) => !v).map(([k]) => k);
      if (empty.length) remarks.push(`لم توجد قيمة لـ: ${empty.join('، ')}`);
      if (filled.text) {
        const { text, links } = readPage(await page.html(), found.url);
        found.text = text.slice(0, MAX_TEXT);
        if (!filled.list) found.links = links;
        if (text.length > MAX_TEXT) remarks.push('نص الصفحة طويل فحُفظ أوله');
      }
      return found;
    });
  } catch (err) {
    if (err.statusCode) {
      err.message = hide(err.message) + (sends && err.delivered === 'unknown' ? ' قد تكون خطوات سابقة نُفّذت، فتحقق من الموقع قبل الإعادة.' : '');
      err.output = { type: 'http', sent: sends && err.delivered === 'unknown', request };
    }
    throw err;
  }
  // Whole JSON is worth more than many rows: the last ones are left out when it is too long.
  let text = hide(JSON.stringify(reply, null, 2));
  while (text.length > MAX_REPLY && (reply.items ?? reply.images ?? reply.links)?.length > 1) { const key = reply.items ? 'items' : reply.images ? 'images' : 'links'; reply[key] = reply[key].slice(0, Math.floor(reply[key].length * 0.8)); text = hide(JSON.stringify(reply, null, 2)); if (!remarks.includes('النتيجة طويلة فحُذف آخرها')) remarks.push('النتيجة طويلة فحُذف آخرها'); }
  const worry = remarks.filter((r) => !/^عدد (العناصر|الصور)/.test(r));
  return {
    status: worry.length ? 'note' : 'ok', message: `${[sends ? 'نُفّذت الخطوات' : 'قُرئت الصفحة', ...remarks].join('. ')}.`,
    output: { type: 'http', sent: true, request, response: { status: 200, size: Buffer.byteLength(text), text, truncated: false, length: text.length, headers: [] } },
  };
}

/** For the designer: the page as it stands after the steps, with what can be pressed, filled and read in it. */
export async function lookAtPage(config, ctx) {
  if (!config.url.trim()) throw invalid('الرابط فارغ.');
  if (hasToken(config.url)) throw invalid('في الرابط قيمة لا تُعرف إلا وقت التشغيل. ضع مكانها قيمة مثال لتفتح الصفحة هنا، ثم أعدها.');
  // A press may send, and a value of a run is not known yet: the look ends before them.
  const stop = config.steps.findIndex((s) => hasToken(s.value) || (config.access === 'write' && ['click', 'press'].includes(s.do)));
  const steps = stop < 0 ? config.steps : config.steps.slice(0, stop);
  const { login, secrets } = await loginOf(config, ctx);
  try {
    const seen = await openPage({ url: withScheme(config.url), steps, login }, (page) => page.look());
    return { ...seen, stoppedAt: stop < 0 ? null : stop };
  } catch (err) { if (err.statusCode) err.message = redactor(secrets)(err.message); throw err; }
}
