import { invalid } from '../domain/errors.js';
import { createGate } from './gate.js';
import { INSIDE, networkOf, parseUrl } from './fetcher.js';
import { inSites } from '../domain/browser.js';
import { observe, refusal, sourceOf, survey, takeImages, takeRows } from './page-scripts.js';

const STEP_MS = 10_000;
const TOTAL_MS = 100_000;
const MAX_ROWS = 1000;
const MAX_IMAGES = 300;
const MAX_HEIGHT = 5000;
const AT_ONCE = 2;
export const NO_BROWSER = 'متصفح الصفحات غير مشغّل. شغّله من مجلد المشروع بالأمر docker compose up -d browser ثم أعد المحاولة.';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

let gate = null;
const gateNow = () => (gate ??= createGate({ port: Number(process.env.GATE_PORT ?? 3402), host: process.env.GATE_BIND ?? process.env.HOST ?? '127.0.0.1' }));
function queue(atOnce) {
  let busy = 0;
  const line = [];
  return async (work) => {
    if (busy >= atOnce) await new Promise((go) => { line.push(go); });
    busy += 1;
    try { return await work(); } finally { busy -= 1; line.shift()?.(); }
  };
}
const turn = queue(AT_ONCE);
/** An agent browsing by itself keeps its page for minutes, so it never takes the place of the others. */
const longTurn = queue(1);

const UNREACHABLE = 'تعذّر الوصول إلى الموقع. تأكد من العنوان ومن اتصال الإنترنت.';
const said = (err) => String(err?.message ?? err).split('\n')[0];
function meaning(err, url, pass) {
  if (err.statusCode) return err;
  const text = said(err);
  if (pass?.blocked.has(url.hostname.toLowerCase())) return invalid('هذا العنوان داخل شبكتك أو محجوز لخدمات داخلية، فمُنع.');
  const known = { ERR_NAME_NOT_RESOLVED: 'اسم الموقع غير موجود. تأكد من العنوان.', ERR_CONNECTION_REFUSED: 'الموقع رفض الاتصال.', ERR_TUNNEL_CONNECTION_FAILED: UNREACHABLE, ERR_CERT: 'شهادة الأمان لهذا الموقع غير موثوقة.', ERR_BLOCKED_BY_CLIENT: 'مُنع الانتقال لأنه يرسل بيانات، والمكوّن مضبوط على القراءة فقط.' };
  const hit = Object.entries(known).find(([k]) => text.includes(k));
  if (hit) return invalid(hit[1]);
  if (/net::ERR_(?!TIMED_OUT|ABORTED)/.test(text)) return invalid(UNREACHABLE);
  if (/Timeout|TIMED_OUT|timed out/i.test(text)) return invalid('لم تفتح الصفحة في الوقت المحدد.');
  if (/closed|disconnected/i.test(text)) return invalid('أُغلقت الصفحة قبل أن تكتمل الخطوات. قد تكون ثقيلة جداً أو تجاوزت الوقت.');
  return null;
}

/** A target is what a person sees: the words on a button or beside a field. «css:…» is for what has no words. */
async function find(page, target, field, ms = STEP_MS) {
  const text = target.trim();
  const css = /^css:\s*(.+)$/is.exec(text)?.[1];
  const ways = css ? [page.locator(css)] : field
    ? [page.getByLabel(text, { exact: true }), page.getByPlaceholder(text, { exact: true }), page.getByRole('textbox', { name: text }), page.getByLabel(text), page.getByPlaceholder(text), page.locator(`[name=${JSON.stringify(text)}]`)]
    : [page.getByRole('button', { name: text, exact: true }), page.getByRole('link', { name: text, exact: true }), page.getByRole('tab', { name: text, exact: true }), page.getByLabel(text, { exact: true }), page.getByText(text, { exact: true }), page.getByRole('button', { name: text }), page.getByRole('link', { name: text }), page.getByText(text)];
  for (const until = Date.now() + ms; ;) {
    for (const way of ways) {
      let n;
      try { n = await way.count(); } catch (err) {
        if (css && /selector|token|engine/i.test(said(err))) throw invalid(`«${target}» ليس محدد CSS صحيحاً.`);
        if (/closed|disconnected/i.test(said(err))) throw err;
        n = 0; // The page is moving to another; look again there.
      }
      for (let i = 0; i < Math.min(n, 5); i += 1) if (await way.nth(i).isVisible().catch(() => false)) return way.nth(i);
    }
    if (Date.now() > until) throw invalid(`لم يظهر في الصفحة ${field ? 'حقل' : 'عنصر'} باسم «${target}».`);
    await wait(250);
  }
}

/** The thing that got this number in the last look, or null. */
async function numbered(page, n) {
  const handle = await page.evaluateHandle((i) => { const el = window.__agenix?.[i - 1]; return el?.isConnected ? el : null; }, n);
  return handle.asElement();
}
const REFUSALS = {
  secret: 'هذا حقل سري، والكتابة فيه غير مسموحة.',
  form: 'هذا يرسل نموذجاً، والإرسال غير مسموح. لم يُرسل شيء.',
  risky: 'هذا الزر يشتري أو يحذف أو يرسل أو يسجّل دخولاً، وهو غير مسموح. لم يُضغط.',
};

export const STEPS = {
  click: (el) => el.click({ timeout: STEP_MS }), type: (el, v) => el.fill(v, { timeout: STEP_MS }),
  select: (el, v) => el.selectOption({ label: v }, { timeout: STEP_MS }).catch(() => el.selectOption(v, { timeout: 1000 })),
};

/**
 * Opens a page in a browser of its own, does the steps, and hands the page to `work`. Nothing is kept afterwards.
 * `publicOnly` is for an address that was not typed in the design. `login` is { url, username, password }: typed only on the site it belongs to.
 * With `sites`, an agent goes on from there by itself: nothing is sent, and no page outside those sites is opened.
 */
export function openPage({ url: address, steps, login = null, sends = false, publicOnly = false, sites = null, limit = TOTAL_MS, onStep = () => {} }, work) {
  return (sites ? longTurn : turn)(async () => {
    const endpoint = process.env.BROWSER_URL;
    if (!endpoint) throw invalid(NO_BROWSER);
    const url = parseUrl(address);
    const door = login && parseUrl(login.url);
    for (const u of [url, door].filter(Boolean)) await networkOf(u).catch((err) => { throw err.statusCode ? err : invalid('اسم الموقع غير موجود. تأكد من العنوان ومن اتصال الإنترنت.'); });
    if (publicOnly && await networkOf(url) === 'local') throw invalid(INSIDE);
    const { chromium } = await import('playwright-core');
    const browser = await chromium.connect(endpoint, { timeout: 15_000 }).catch(() => { throw invalid(NO_BROWSER); });
    const pass = gateNow().pass([!publicOnly && url, door].filter(Boolean).map((u) => u.hostname));
    const timer = setTimeout(() => browser.close().catch(() => {}), limit);
    let step = null;
    try {
      const port = await gateNow().open();
      const context = await browser.newContext({
        proxy: { server: `http://${process.env.GATE_ADDRESS ?? '127.0.0.1'}:${port}`, username: pass.username, password: pass.password, bypass: '<-loopback>' },
        viewport: { width: 1280, height: 900 }, locale: 'ar', acceptDownloads: false, serviceWorkers: 'block', permissions: [],
      });
      context.setDefaultTimeout(STEP_MS);
      let mayPost = sends;
      let refused = false;
      let strayed = null;
      // A new tab asks for its page before it has a frame: that is a page of its own too.
      const ofPage = (req) => { if (!req.isNavigationRequest()) return false; try { return !req.frame().parentFrame(); } catch { return true; } };
      // Reading may search and turn pages, but a form that posts to a new page is how things get sent.
      await context.route('**/*', (route) => {
        const req = route.request();
        if (sites && ofPage(req) && !inSites(new URL(req.url()).hostname, sites)) { strayed = new URL(req.url()).hostname; return route.abort('aborted'); }
        if (!mayPost && req.isNavigationRequest() && !['GET', 'HEAD'].includes(req.method())) { refused = true; return route.abort(sites ? 'aborted' : 'blockedbyclient'); }
        return route.continue();
      });
      let page = await context.newPage();
      // A link may open a new tab; the work goes on there.
      const quiet = (p) => p.on('dialog', (d) => d.dismiss().catch(() => {}));
      context.on('page', (p) => { page = p; quiet(p); });
      quiet(page);
      const settle = async () => { await page.waitForLoadState('domcontentloaded').catch(() => {}); await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {}); if (refused && !sites) throw invalid('حاولت الخطوة إرسال نموذج، والمكوّن مضبوط على القراءة فقط. إن كان الإرسال مطلوباً فاختر «ترسل أو تغيّر شيئاً».'); };
      const go = async (u) => {
        const res = await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        if (res?.headers()['x-agenix-gate']) throw invalid(UNREACHABLE);
        if (res && res.status() >= 400) { const f = invalid(`الموقع رد بالرمز ${res.status()}${res.status() === 403 && pass.blocked.has(new URL(page.url()).hostname) ? '، لأن العنوان داخل شبكتك' : ''}.`); throw f; }
        await settle();
      };

      if (door) {
        await go(door);
        const secret = page.locator('input[type=password]').first();
        await secret.waitFor({ state: 'visible' }).catch(() => { throw invalid('لا يوجد حقل كلمة مرور في صفحة الدخول. تأكد من عنوانها في الاتصال. الدخول على خطوتين أو برمز تحقق غير مدعوم.'); });
        if (new URL(page.url()).origin !== door.origin) throw invalid('صفحة الدخول حوّلت إلى موقع آخر، فلم تُكتب بيانات الدخول.');
        const form = page.locator('form:has(input[type=password])').first();
        const scope = (await form.count()) ? form : page;
        await scope.locator('input[type=email], input[type=text], input[type=tel], input:not([type])').first().fill(login.username);
        await secret.fill(login.password);
        mayPost = true;
        await secret.press('Enter');
        await wait(500); await settle();
        mayPost = sends;
        if (await page.locator('input[type=password]').first().isVisible().catch(() => false)) throw invalid('لم ينجح تسجيل الدخول. راجع اسم المستخدم وكلمة المرور في الاتصال.');
      }
      await go(url);
      for (const [i, s] of steps.entries()) {
        step = i;
        onStep(i);
        if (s.do === 'wait') { if (s.target.trim()) await find(page, s.target); else await wait(Math.min(15, Math.max(0, Number(s.value) || 1)) * 1000); continue; }
        if (s.do === 'scroll') { for (let n = 0; n < Math.min(20, Math.max(1, Number(s.value) || 1)); n += 1) { await page.mouse.wheel(0, 900); await wait(400); } await settle(); continue; }
        if (s.do === 'press') { await page.keyboard.press(s.value.trim() || 'Enter').catch((err) => { throw /Unknown key/i.test(said(err)) ? invalid(`المفتاح «${s.value}» غير معروف. من أسمائه: Enter و Tab و Escape.`) : err; }); await wait(300); await settle(); continue; }
        await STEPS[s.do](await find(page, s.target, s.do !== 'click'), s.value);
        if (s.do === 'click') { await wait(300); await settle(); }
      }
      step = null;
      const actOn = async (kind, n, value, enter) => {
        if (kind === 'open') {
          let u;
          try { u = parseUrl(/^[a-z][a-z\d+.-]*:\/\//i.test(value.trim()) ? value.trim() : new URL(value.trim(), page.url()).href); } catch { return 'هذا ليس رابطاً صحيحاً.'; }
          if (!inSites(u.hostname, sites)) return `الموقع ${u.hostname} ليس من المواقع المسموح بها، فلم يُفتح.`;
          const res = await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30_000 });
          return res && res.status() >= 400 ? `الموقع رد بالرمز ${res.status()}.` : null;
        }
        if (kind === 'scroll') { await page.evaluate((up) => scrollBy(0, innerHeight * 2.2 * (up ? -1 : 1)), /up|أعلى/i.test(value)); return null; }
        if (kind === 'back') { await page.goBack({ waitUntil: 'domcontentloaded', timeout: 20_000 }); return null; }
        if (kind === 'wait') { await wait(Math.min(10, Math.max(1, Number(value) || 2)) * 1000); return null; }
        const el = await numbered(page, n);
        if (!el) return `لا يوجد عنصر برقم ${n} في الصفحة الحالية.`;
        const why = await el.evaluate(refusal, { what: kind, enter });
        if (why) return REFUSALS[why];
        if (kind === 'type') { await el.fill(value, { timeout: STEP_MS }); if (enter) await el.press('Enter', { timeout: STEP_MS }); return null; }
        await STEPS[kind](el, value);
        return null;
      };
      return await work({
        url: () => page.url(), title: () => page.title(), html: () => page.content(),
        rows: (q) => page.evaluate(takeRows, { max: MAX_ROWS, ...q }),
        /** Every picture of the page in its largest form, with its real size. Scrolling first wakes those that load late. */
        images: () => page.evaluate(takeImages, { max: MAX_IMAGES }),
        /** Presses «next» and waits for other rows. False when there is no next page. */
        async next(target, before) {
          const el = await find(page, target, false, 1500).catch((err) => { if (err.statusCode) return null; throw err; });
          if (!el || await el.isDisabled().catch(() => false) || (await el.getAttribute('aria-disabled').catch(() => null)) === 'true') return false;
          await el.click({ timeout: STEP_MS });
          await wait(300); await settle();
          for (const until = Date.now() + 5000; Date.now() < until; await wait(300)) if ((await before()) === false) return true;
          return false;
        },
        /** For an agent that browses by itself: what it can read now, and a picture of it for whoever watches. */
        async observe() {
          await settle();
          const seen = await page.evaluate(observe, { screens: 2.5, maxText: 9000, maxItems: 150 });
          const shot = await page.screenshot({ type: 'jpeg', quality: 45, timeout: 15_000 }).catch(() => null);
          return { ...seen, url: page.url(), width: 1280, height: 900, shot: shot?.toString('base64') ?? null };
        },
        /** A picture to keep: what shows now, or the whole page. */
        capture: async (whole) => page.screenshot({ type: 'jpeg', quality: 80, timeout: 20_000, ...(whole && { fullPage: true, clip: { x: 0, y: 0, width: 1280, height: Math.min(MAX_HEIGHT, await page.evaluate(() => document.documentElement.scrollHeight)) } }) }),
        /** Where a numbered thing is on the screen now. */
        boxOf: async (n) => { const el = await numbered(page, n); const b = await el?.boundingBox().catch(() => null); return b && [b.x, b.y, b.width, b.height].map(Math.round); },
        async source(n) { const el = await numbered(page, n); return el ? el.evaluate(sourceOf) : null; },
        /** One act of an agent. Resolves to what went wrong, in words for the agent, or null. Never sends and never leaves the sites. */
        async act({ do: kind, n, value, enter }) {
          const [from, before] = [page, page.url()];
          refused = false;
          strayed = null;
          const problem = await actOn(kind, n, value, enter).catch((err) => { if (/closed|disconnected/i.test(said(err))) throw err; return err.statusCode ? err.message : 'لم ينجح ذلك. قد يكون العنصر مغطى بنافذة، أو لم تكتمل الصفحة.'; });
          await wait(400); await settle();
          // A redirect may still lead out, and a new tab may be of another site.
          const away = strayed ?? (/^https?:/.test(page.url()) && !inSites(new URL(page.url()).hostname, sites) ? new URL(page.url()).hostname : null);
          if (away || /^(about|chrome-error):/.test(page.url())) {
            if (page !== from) { await page.close().catch(() => {}); page = from; }
            if (page.url() !== before) { await page.goto(before, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {}); await settle(); }
          }
          if (away) return `الموقع ${away} ليس من المواقع المسموح بها، فلم يُفتح.`;
          if (refused) return 'هذا يرسل نموذجاً، والإرسال غير مسموح. لم يُرسل شيء.';
          return problem;
        },
        async look() {
          const seen = await page.evaluate(survey);
          const height = Math.min(seen.height, MAX_HEIGHT);
          const shot = await page.screenshot({ type: 'jpeg', quality: 60, fullPage: true, clip: { x: 0, y: 0, width: seen.width, height } });
          return { ...seen, height, elements: seen.elements.filter((e) => e.box[1] < height), shot: shot.toString('base64'), url: page.url() };
        },
      });
    } catch (err) {
      const known = meaning(err, url, pass) ?? (step !== null || /strict mode|intercepts|not (visible|enabled|editable)|did not find/i.test(said(err)) ? invalid('تعذّر تنفيذ الخطوة على هذا العنصر. قد يكون مغطى بنافذة أو غير قابل للاستخدام الآن.') : null);
      if (!known) throw err;
      if (step !== null) known.message = `الخطوة ${step + 1}: ${known.message}`;
      known.delivered = step === null ? 'no' : 'unknown';
      throw known;
    } finally {
      clearTimeout(timer);
      pass.end();
      await browser.close().catch(() => {});
    }
  });
}
