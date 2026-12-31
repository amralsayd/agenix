import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';
import { SAFE_METHODS, componentMissing, isData } from '../domain/components.js';
import { invalid } from '../domain/errors.js';
import { placeIn } from '../domain/output.js';
import { canon, fillComponent, fillTemplates, fillText, hasToken, INPUT_FIELD, inputField, isGivenLink, OUTPUT_TOKEN, PART_TOKEN, readable, TOKENS } from '../domain/templates.js';
import { runBrowser } from './browser.js';
import { runSelfBrowse } from './self-browse.js';
import { runMcp } from './mcp.js';
import { runSave } from './save.js';
import { runScript } from './script.js';
import { runMessage } from './message.js';
import { decodeResponse, fetchUrl, parseUrl } from '../net/fetcher.js';
import { redactor } from '../net/redact.js';
import { previewFile } from '../storage/file-content.js';

const MAX_TEXT = 20_000;
const MAX_RESPONSE = 200_000;
const MAX_LINKS = 100;
const FEW_CHARS = 100;
const RETRY_STATUS = new Set([502, 503, 504]);
const clip = (text, max = MAX_TEXT) => ({ text: text.slice(0, max), truncated: text.length > max, length: text.length });

/** Runs one component. Status is ok, note (worked, but look at this) or error. */
export async function runComponent(component, ctx) {
  const started = performance.now();
  let result;
  try {
    const missing = componentMissing(component);
    if (missing) throw invalid(`${missing}.`);
    result = await (component.type === 'template' ? runTemplate(component, ctx) : component.type === 'script' ? runScript(component, ctx) : isData(component) ? runData(component, ctx) : RUNNERS[component.type](component.config, ctx));
  } catch (err) {
    if (!err.statusCode) throw err;
    result = { status: 'error', message: err.message, output: err.output ?? null };
  }
  return { ...result, ms: Math.round(performance.now() - started) };
}

async function runFiles({ fileIds }, { pid, files }) {
  const output = [];
  const problems = [];
  for (const id of fileIds) {
    const meta = await files.get(pid, id).catch((err) => { if (err.statusCode !== 404) throw err; return null; });
    if (!meta) { problems.push('أحد الملفات حُذف من المشروع'); continue; }
    output.push({ ...meta, ...(await previewFile(meta, await files.read(pid, id))) });
    if (meta.kind === 'other') problems.push(`لا يمكن قراءة محتوى «${meta.name}»`);
  }
  if (!output.length) return { status: 'error', message: 'كل الملفات المرفقة حُذفت من المشروع. ارفعها من جديد.', output: null };
  return problems.length
    ? { status: 'note', message: `${problems.join('، ')}. بقية الملفات مقروءة.`, output: { type: 'files', files: output } }
    : { status: 'ok', message: output.length === 1 ? 'قُرئ الملف.' : `قُرئت كل الملفات (${output.length}).`, output: { type: 'files', files: output } };
}

export const NEEDS_VALUES = 'في الإعداد قيمة من خطوة سابقة، فلا يُجرَّب وحده. جرّبه من شاشة «التشغيل والاختبار».';
const tidy = (text) => text.replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

export function readPage(html, url) {
  // <html> and <body> are optional in HTML, but the parser needs a single root.
  const { document } = parseHTML(/<html[\s>]/i.test(html) ? html : `<html>${html.replace(/^\s*<!doctype[^>]*>/i, '')}</html>`);
  const title = document.querySelector('title')?.textContent.trim() || document.querySelector('h1')?.textContent.trim() || '';
  const seen = new Set();
  const links = [];
  for (const a of document.querySelectorAll('a[href]')) {
    const href = URL.parse(a.getAttribute('href'), url)?.href;
    if (!href || !/^https?:/.test(href) || seen.has(href) || links.length === MAX_LINKS) continue;
    seen.add(href);
    links.push({ href, text: tidy(a.textContent).slice(0, 200) });
  }
  for (const el of document.querySelectorAll('script, style, noscript, template, svg, title')) el.remove();
  // Block boundaries carry meaning that plain textContent would glue together.
  for (const el of document.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6, section, article, br, dt, dd')) el.append('\n');
  for (const el of document.querySelectorAll('td, th')) el.append(' ');
  const whole = tidy(document.documentElement.textContent);
  const article = tidy(new Readability(document).parse()?.textContent ?? '');
  // Readability is for articles; on listings and home pages it can drop most of the content.
  return { title, links, text: article.length > whole.length * 0.25 ? article : whole };
}

async function runWeb(config, { values }) {
  if (!values && hasToken(config.url)) throw invalid(NEEDS_VALUES);
  const { url } = fillComponent({ type: 'web', config }, values).config;
  const publicOnly = isGivenLink(config.url);
  const target = /^[a-z][a-z\d+.-]*:/i.test(url.trim()) && !/^[\w.-]+:\d/.test(url.trim()) ? url : `https://${url.trim()}`;
  const res = await fetchUrl(target, { publicOnly, headers: { 'user-agent': 'Mozilla/5.0 (compatible; Agenix)', accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5', 'accept-language': 'ar,en;q=0.8' } });
  if (res.status >= 400) throw invalid(`الموقع رد بالرمز ${res.status}: ${statusMeaning(res.status)}`);
  const type = res.headers.get('content-type') ?? '';
  if (/html/i.test(type) || (!type && /^\s*</.test(res.buffer.toString('latin1', 0, 100)))) {
    const page = readPage(decodeResponse(res), res.url);
    const output = { type: 'web', url: res.url, title: page.title, links: page.links, ...clip(page.text) };
    return page.text.length < FEW_CHARS
      ? { status: 'note', message: 'النص المقروء قليل جداً. قد يعرض الموقع محتواه بعد التحميل أو يطلب تسجيل دخول، ولا تُقرأ هذه الصفحات بهذا المكوّن.', output }
      : { status: 'ok', message: 'قُرئت الصفحة.', output };
  }
  if (/^text\/|json|xml/i.test(type)) return { status: 'ok', message: 'قُرئ المحتوى.', output: { type: 'web', url: res.url, title: '', links: [], ...clip(decodeResponse(res)) } };
  throw invalid(`الرابط ليس صفحة نصية (نوعه ${type.split(';')[0] || 'غير معروف'}). إن كان ملفاً، فحمّله وارفعه بمكوّن «ملفات».`);
}

export function statusMeaning(status) {
  const known = {
    400: 'الطلب غير صحيح. راجع المحتوى والحقول.', 401: 'المصادقة مرفوضة أو ناقصة. راجع المفتاح في الاتصال.', 403: 'لا تملك صلاحية لهذا الطلب.',
    404: 'العنوان غير موجود.', 405: 'هذه الخدمة لا تقبل هذا النوع من الطلبات.', 409: 'يتعارض مع بيانات موجودة.',
    415: 'نوع المحتوى غير مقبول.', 422: 'المحتوى وصل لكن قيمه غير مقبولة.', 429: 'طلبات كثيرة. انتظر قليلاً ثم أعد المحاولة.',
  };
  if (known[status]) return known[status];
  if (status >= 500) return 'خطأ من جهة الخادم.';
  return status >= 300 ? 'يحوّل إلى عنوان آخر.' : 'نجح الطلب.';
}

function buildUrl(config, connection) {
  const text = config.url.trim();
  if (!connection) return parseUrl(text);
  const base = parseUrl(connection.baseUrl);
  if (/^https?:/i.test(text)) {
    const url = parseUrl(text);
    if (url.origin !== base.origin) throw invalid(`العنوان خارج الاتصال «${connection.name}» (${base.host}). المفتاح لا يُرسل إلى خادم آخر.`);
    return url;
  }
  if (!text) return base;
  // The path is appended as text, so it can never be read as another host.
  const [pathPart, ...query] = text.replace(/^\/+/, '').split('?');
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/${pathPart}`;
  if (query.length) base.search = query.join('?');
  return base;
}

export async function buildRequest(config, { pid, connections }) {
  const auth = config.connectionId
    ? await connections.credentials(pid, config.connectionId).catch((err) => {
      throw err.statusCode === 404 ? invalid('الاتصال المختار حُذف. اختر اتصالاً آخر.') : err;
    })
    : { connection: null, headers: {}, query: {}, secrets: [] };
  const url = buildUrl(config, auth.connection);
  for (const { name, value } of config.query) if (name.trim()) url.searchParams.append(name.trim(), value);
  for (const [k, v] of Object.entries(auth.query)) url.searchParams.set(k, v);

  const headers = new Headers();
  const setHeader = (name, value) => {
    try { headers.set(name.trim(), value); } catch { throw invalid(`الترويسة «${name}» فيها رموز غير مسموحة.`); }
  };
  for (const { name, value } of config.headers) if (name.trim()) setHeader(name, value);
  let body;
  if (!['GET', 'HEAD'].includes(config.method) && config.bodyType !== 'none') {
    let type = 'text/plain; charset=utf-8';
    body = config.body;
    if (config.bodyType === 'form') {
      body = new URLSearchParams(config.form.filter((f) => f.name).map((f) => [f.name, f.value])).toString();
      type = 'application/x-www-form-urlencoded';
    } else if (config.bodyType === 'json') {
      type = 'application/json';
      try { JSON.parse(body); } catch { throw invalid('المحتوى ليس JSON صحيحاً. راجع الأقواس والفواصل وعلامات الاقتباس.'); }
    }
    if (!headers.has('content-type')) headers.set('content-type', type);
  }
  for (const [k, v] of Object.entries(auth.headers)) setHeader(k, v);
  return { method: config.method, url, headers, body, hide: redactor(auth.secrets), authenticated: auth.secrets.length > 0 };
}

async function runHttp(config, ctx) {
  if (!ctx.values && SAFE_METHODS.includes(config.method) && hasToken(config.url)) throw invalid(NEEDS_VALUES);
  const req = await buildRequest(fillTemplates(config, ctx.values), ctx);
  const { hide } = req;
  const request = {
    method: req.method, url: hide(req.url.href), body: req.body === undefined ? null : hide(req.body).slice(0, MAX_TEXT),
    headers: [...req.headers].map(([name, value]) => ({ name, value: hide(value) })),
  };
  const safe = SAFE_METHODS.includes(config.method);
  if (!safe && !ctx.live) return { status: 'ok', message: 'هذا ما سيُرسل. لم يُرسل شيء بعد.', output: { type: 'http', sent: false, request } };

  const send = () => fetchUrl(req.url, { method: req.method, headers: req.headers, body: req.body, sameOrigin: req.authenticated });
  let res;
  try {
    res = await send().catch((err) => { if (safe && err.delivered) return send(); throw err; });
    if (safe && RETRY_STATUS.has(res.status)) res = await send();
  } catch (err) {
    if (err.statusCode) {
      err.message = hide(err.message) + (!safe && err.delivered === 'unknown' ? ' قد يكون الطلب وصل ونُفِّذ، فتحقق من الخدمة قبل إعادة الإرسال.' : '');
      err.output = { type: 'http', sent: !(safe || err.delivered === 'no'), request };
    }
    throw err;
  }
  const type = res.headers.get('content-type') ?? '';
  const textual = !type || /^text\/|json|xml|javascript|x-www-form/i.test(type);
  let text = textual ? decodeResponse(res) : '';
  if (textual) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* not JSON: shown as is */ } }
  const ok = res.status < 300;
  return {
    status: ok ? (textual ? 'ok' : 'note') : 'error',
    message: `${res.status}: ${ok && !textual ? 'نجح الطلب، لكن الرد ليس نصاً ولا يمكن عرضه.' : statusMeaning(res.status)}`,
    output: {
      type: 'http', sent: true, request,
      response: {
        status: res.status, size: res.buffer.length, ...clip(hide(text), MAX_RESPONSE),
        headers: [...res.headers].filter(([n]) => n !== 'set-cookie').map(([name, value]) => ({ name, value: hide(value) })),
      },
    },
  };
}

const PREVIEW_ROWS = 100;
async function runData(component, { tables }) {
  const { name, columns, rows, notes, attention, clean } = await tables.compute(component);
  const said = clean ? ['لا توجد مشكلات.', ...notes] : !rows.length ? ['النتيجة بلا صفوف. راجع الشروط إن لم يكن هذا متوقعاً', ...notes] : [...(component.type === 'check' ? [] : [`عدد الصفوف الناتجة: ${rows.length}`]), ...notes];
  return {
    status: attention || (!rows.length && !clean) ? 'note' : 'ok', message: `${said.join('. ').replace('..', '.')}.`,
    output: { type: 'table', name, columns, rowCount: rows.length, rows: rows.slice(0, PREVIEW_ROWS).map((r) => columns.map((c) => r[c] ?? null)) },
  };
}

const shown = (v) => String(v ?? '');
const inTable = (v) => shown(v).replace(/\|/g, '\\|').replace(/\s+/g, ' ');
/** Fills a text from tables and inputs. While designing, inputs show their own name. */
async function runTemplate({ config }, { tables, values }) {
  const filled = new Map([[TOKENS.input, values ? values.input : `‹${TOKENS.input}›`], [TOKENS.received, values ? values.received : `‹${TOKENS.received}›`]]);
  const shared = (name) => { if (!values) return `‹${name}›`; if (name.startsWith(INPUT_FIELD)) return readable(inputField(name, values.input)); const v = values.outputs?.[name]; if (v === undefined) throw invalid(`«${name}» غير متاح: لم تعمل تلك الخطوة في هذا التشغيل، أو تغيّر اسمها.`); return readable(v); };
  const remarks = [];
  for (const { name, table, show, column } of config.values) {
    const { columns, rows } = await tables.tableOf(table);
    if (column && ['cell', 'list'].includes(show) && !columns.includes(column)) throw invalid(`المتغير «${name}»: العمود «${column}» غير موجود. الأعمدة المتاحة: ${columns.join('، ')}.`);
    if (!rows.length && show !== 'count') remarks.push(`المتغير «${name}» فارغ لأن جدوله بلا صفوف`);
    if (rows.length > PREVIEW_ROWS && ['list', 'table'].includes(show)) remarks.push(`المتغير «${name}» يعرض أول ${PREVIEW_ROWS} من ${rows.length} صفاً`);
    const first = rows.slice(0, PREVIEW_ROWS);
    filled.set(name.trim(), {
      count: () => String(rows.length), cell: () => shown(rows[0]?.[column]), list: () => first.map((r) => shown(r[column])).filter(Boolean).join('، '),
      table: () => (rows.length ? [columns, columns.map(() => '---'), ...first.map((r) => columns.map((c) => r[c]))].map((r) => `| ${r.map(inTable).join(' | ')} |`).join('\n') : ''),
    }[show]());
  }
  return { status: remarks.length ? 'note' : 'ok', message: remarks.length ? `${remarks.join('. ')}.` : 'جُهّز النص.', output: { type: 'text', name: config.name.trim(), text: fillText(config.text, (written) => { const name = canon(written); return filled.get(written) ?? filled.get(name) ?? (name.startsWith(INPUT_FIELD) || name.startsWith(OUTPUT_TOKEN) || name.startsWith(PART_TOKEN) ? shared(name) : ''); }) } };
}

/** The files given for this request; while designing, its examples. */
async function runAsk({ required, sampleIds }, ctx) {
  const ids = ctx.provided ?? sampleIds;
  if (ids.length) return runFiles({ fileIds: ids }, ctx);
  if (!ctx.provided) return { status: 'ok', message: 'سيُطلب الملف من مشغّل الآلية وقت التشغيل. أرفق ملف مثال إن أردت معاينة محتواه هنا.', output: null };
  if (required) throw invalid('لم يصل الملف المطلوب.');
  return { status: 'note', message: 'تابع المشغّل دون ملف.', output: { type: 'files', files: [] } };
}

/** Says where the marks go; the picture itself is never changed. The page draws them, and can save the two as one picture. */
async function runDraw(config, { tables, values }) {
  const { name, image, table, place, write, shape, color, caption } = fillComponent({ type: 'draw', config }, values).config;
  const file = await tables.imageOf(image);
  if (file.missing) {
    if (values) throw invalid(`لم تصل صورة من «${file.missing}».`);
    return { status: 'ok', message: `أضف صورة مثال إلى «${file.missing}» لترى المعاينة هنا.`, output: null };
  }
  const { columns, rows } = table.id ? await tables.tableOf(table) : { columns: [], rows: [] };
  for (const c of [place, write]) if (table.id && c && !columns.includes(c)) throw invalid(`العمود «${c}» غير موجود. الأعمدة المتاحة: ${columns.join('، ')}.`);
  const marks = rows.map((r) => ({ at: placeIn(r[place]), label: write ? shown(r[write]) : '' })).filter((m) => m.at).map((m) => ({ ...m.at, label: m.label }));
  const lost = rows.length - marks.length;
  const remarks = [table.id && !rows.length && 'لا توجد أماكن لوضع علامات عليها', lost > 0 && `صفوف بلا مكان واضح: ${lost}`].filter(Boolean);
  return {
    status: remarks.length ? 'note' : 'ok', message: remarks.length ? `${remarks.join('. ')}.` : 'جُهّزت الصورة.',
    output: { type: 'image', name: name.trim(), file, shape, color, caption: caption.trim().slice(0, 300), marks },
  };
}

/** Another workflow works as a run of its own, so there is nothing to try here. `linked` brings what it handed over. */
async function runWorkflow(_, { linked }) {
  if (!linked) throw invalid('الآلية الأخرى تعمل ضمن التشغيل فقط. جرّبها من شاشة «التشغيل والاختبار».');
  return linked;
}

const RUNNERS = { workflow: runWorkflow, save: runSave, browser: (config, ctx) => (config.self ? runSelfBrowse : runBrowser)(config, ctx), message: runMessage, mcp: runMcp, draw: runDraw, ask: runAsk, files: runFiles, web: runWeb, http: runHttp };
