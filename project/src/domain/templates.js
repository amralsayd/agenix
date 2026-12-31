// Values that can be placed inside a request: «{{النتيجة}}» and friends.
import { invalid } from './errors.js';
import { alike, canon, OTHER, PREFIXES, VALUE_NAMES } from './names.js';
import { readPath } from './triggers.js';

export { alike, canon } from './names.js';

export const TOKENS = Object.fromEntries(Object.entries(VALUE_NAMES).map(([k, [name]]) => [k, name]));
/** What an earlier agent wrote, «{{مخرج الاسم}}» or one field of it, and what a component brought, «{{ناتج الوكيل: المكوّن}}». */
export const [OUTPUT_TOKEN] = PREFIXES.output;
export const [PART_TOKEN] = PREFIXES.part;
/** One field of the first input, when it is JSON: «{{المدخل الأولي: customer.name}}». */
export const INPUT_FIELD = `${TOKENS.input}: `;
const safeName = (name) => name.replace(/[{}]/g, '').trim();
export const outputToken = (agentName, column) => `${OUTPUT_TOKEN}${safeName(agentName)}${column ? `: ${safeName(column)}` : ''}`;
export const partToken = (agentName, title) => canon(`${PART_TOKEN}${safeName(agentName)}: ${safeName(title)}`);
const isShared = (label) => label.startsWith(OUTPUT_TOKEN) || label.startsWith(PART_TOKEN);
const PATTERN = new RegExp(`\\{\\{\\s*((?:${OTHER.flat().join('|')})[^{}]+?|${Object.values(VALUE_NAMES).flat().join('|')})\\s*\\}\\}`, 'g');
const keyOf = Object.fromEntries(Object.entries(TOKENS).map(([k, label]) => [label, k]));

/** Names between double braces, each once. */
export const tokensIn = (text) => [...new Set([...text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map((m) => m[1]))];
export const fillText = (text, valueOf) => text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, name) => valueOf(name));
export const tokenFor = (key) => `{{${TOKENS[key]}}}`;
export const hasToken = (text) => [...text.matchAll(PATTERN)].length > 0;

/** Every setting of a component that may hold such values. `change` gets the text and where it stands. */
export function mapTexts({ type, config: c, ...rest }, change) {
  const pairs = (list) => list.map((p) => ({ ...p, value: change(p.value, 'plain') }));
  const next = {
    // Values never become part of an SQL text; they are bound to it by `bindSql`.
    mcp: () => ({ sql: change(c.sql, 'sql'), args: c.args.map((a) => ({ ...a, value: change(a.value, a.kind === 'json' ? 'json' : 'plain') })) }),
    http: () => ({ url: change(c.url, 'url'), query: pairs(c.query), form: pairs(c.form), body: change(c.body, c.bodyType === 'json' ? 'json' : 'plain') }),
    message: () => ({ to: change(c.to, 'plain'), text: change(c.text, 'plain'), params: pairs(c.params) }),
    browser: () => ({ url: change(c.url, 'page'), steps: c.steps.map((s) => ({ ...s, value: change(s.value, 'plain') })), ...(c.self && { self: { ...c.self, task: change(c.self.task, 'plain') } }) }),
    workflow: () => ({ input: change(c.input, 'plain') }),
    web: () => ({ url: change(c.url, 'page') }), draw: () => ({ caption: change(c.caption, 'plain') }), template: () => ({ text: change(c.text, 'plain') }),
    filter: () => ({ rules: pairs(c.rules) }), compare: () => ({ from: change(c.from, 'plain'), to: change(c.to, 'plain') }),
    sort: () => ({ limit: change(c.limit, 'plain') }), formula: () => ({ number: change(c.number, 'plain') }),
  }[type];
  return next ? { ...rest, type, config: { ...c, ...next() } } : { ...rest, type, config: c };
}
const mapRules = (condition, change) => ({
  ...condition, branches: condition.branches.map((b) => ({ ...b, rules: b.rules.map((r) => ({ ...r, value: change(r.value), where: r.where && { ...r.where, value: change(r.where.value) } })) })),
});
function collect(map) {
  const texts = [];
  map((text) => { texts.push(text); return text; });
  return [...new Set(texts.flatMap((t) => [...t.matchAll(PATTERN)].map((m) => canon(m[1]))))];
}
/** Known values that a component, or the rules of a condition, asks for. */
export const usedIn = (component) => collect((change) => mapTexts(component, change));
export const usedInRules = (condition) => collect((change) => mapRules(condition, change));
export const sharedIn = (node) => (node.branches ? usedInRules(node) : usedIn(node)).filter(isShared);
/** Follows agents and components to their new names: `names` maps an old label to the new one. */
export function renameTokens(component, names) {
  return mapTexts(component, (text) => text.replace(PATTERN, (whole, label) => (names.has(canon(label)) ? `{{${alike(names.get(canon(label)), label)}}}` : whole)));
}
export const renameInRules = (condition, names) => mapRules(condition, (text) => text.replace(PATTERN, (whole, label) => (names.has(canon(label)) ? `{{${alike(names.get(canon(label)), label)}}}` : whole)));

const asText = (v) => (typeof v === 'string' ? v : v === null ? '' : JSON.stringify(v));
/** Puts text inside JSON safely: escaped within quotes, quoted when it stands alone. */
function fillJson(text, value) {
  let out = '';
  const here = new RegExp(PATTERN.source, 'y'); // its own: the shared one must never keep a position
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    here.lastIndex = i;
    const m = text.startsWith('{{', i) ? here.exec(text) : null;
    if (m) {
      const found = value(m[1]);
      out += inString ? JSON.stringify(asText(found)).slice(1, -1) : JSON.stringify(found);
      i += m[0].length - 1;
      continue;
    }
    if (inString && text[i] === '\\') { out += text[i] + (text[i + 1] ?? ''); i += 1; continue; }
    if (text[i] === '"') inString = !inString;
    out += text[i];
  }
  return out;
}

export function inputField(label, input) {
  const path = label.slice(INPUT_FIELD.length).trim();
  let data;
  try { data = JSON.parse(input); } catch { throw invalid(`«${label}» غير متاح، لأن المدخل الأولي ليس بيانات JSON. ابدأ الآلية بمشغّل، أو اكتب المدخل بصيغة JSON.`); }
  const v = readPath(data, path);
  if (v === undefined) throw invalid(`الحقل «${path}» غير موجود في البيانات التي بدأت بها الآلية.`);
  return v;
}

function lookUp(written, values) {
  const label = canon(written);
  if (isShared(label)) {
    if (values.outputs?.[label] === undefined) throw invalid(`«${label}» غير متاح: لم تعمل تلك الخطوة في هذا التشغيل، أو تغيّر اسمها أو حقولها.`);
    return values.outputs[label];
  }
  if (label.startsWith(INPUT_FIELD)) return inputField(label, values.input);
  const v = values[keyOf[label]];
  if (v === undefined) throw invalid(`«${label}» غير متاحة قبل أن يكتب الوكيل نتيجته. استخدمها في مكوّن «إرسال إلى API» أو «رسم على الصورة».`);
  return v;
}
const inTable = (v) => asText(v ?? null).replace(/\|/g, '\\|').replace(/\s+/g, ' ');
/** A value as people read it: rows become a table. */
export function readable(v) {
  if (!Array.isArray(v) || !v.length || !v.every((r) => r && typeof r === 'object' && !Array.isArray(r))) return asText(v ?? null);
  const columns = [...new Set(v.slice(0, 100).flatMap(Object.keys))];
  return [columns, columns.map(() => '---'), ...v.slice(0, 100).map((r) => columns.map((c) => r[c]))].map((r) => `| ${r.map(inTable).join(' | ')} |`).join('\n');
}

const MAX_IN_URL = 1000;
/** A value may fill a place inside an address, never decide which site or which other path it leads to. */
function fillUrl(text, value) {
  if (!hasToken(text)) return text;
  // The site must already be complete, in the designer's own words, before the first value.
  const start = text.slice(0, text.indexOf('{{')).trimStart();
  if (!/^(https?:\/\/[^/?#\\\s@]+[/?#]|[^:/?#\\\s@]+(:\d+)?[/?#]|\/(?![/\\])|\?)/i.test(start)) throw invalid('لا يمكن أن تبدأ القيمة العنوانَ أو تحدد اسم الموقع. اكتب الموقع بنفسك، وضع القيمة في المسار أو بعد علامة الاستفهام.');
  return text.replace(PATTERN, (_, label, at) => {
    const v = asText(value(label)).trim();
    const inPath = !text.slice(0, at).includes('?');
    if (inPath && !v) throw invalid(`«${label}» فارغ، فلا يكتمل العنوان.`);
    if (v.length > MAX_IN_URL) throw invalid(`«${label}» أطول من أن يوضع في العنوان. الحد ${MAX_IN_URL} حرف.`);
    if (inPath && /^\.{1,2}$/.test(v)) throw invalid(`قيمة «${label}» لا تصلح في العنوان.`);
    return encodeURIComponent(v);
  });
}
const ALONE = new RegExp(`^\\s*${PATTERN.source}\\s*$`);
/** Whether the whole address of a page is what the workflow starts with: a link its operator, or an event, gives. */
export function isGivenLink(url) {
  const label = canon(ALONE.exec(url)?.[1] ?? '');
  return label === TOKENS.input || label.startsWith(INPUT_FIELD);
}
/** The one link in a text, with or without words around it. */
function linkIn(text) {
  const all = [...new Set(text.match(/https?:\/\/[^\s<>"'«»،]+/gi) ?? [])].map((u) => u.replace(/[.,;:!?)\]}]+$/, ''));
  if (all.length > 1) throw invalid('في المدخل الأولي أكثر من رابط. اكتب رابطاً واحداً.');
  const link = all[0] ?? text.trim();
  if (!link) throw invalid('لم يُكتب الرابط. ضعه في المدخل الأولي عند بدء التشغيل.');
  if (link.length > 4000 || (!all.length && !/^[^\s@]+\.[^\s@]+$/.test(link))) throw invalid('المدخل الأولي ليس فيه رابط صحيح. اكتبه كاملاً، مثل https://example.com');
  return link;
}
/** Without `values` (checking a design) each token shows its own name. Headers never take values. */
export function fillComponent(component, values) {
  const value = (label) => (values ? lookUp(label, values) : `‹${label}›`);
  const ways = { sql: (t) => t, url: (t) => fillUrl(t, value), page: (t) => (values && isGivenLink(t) ? linkIn(asText(value(ALONE.exec(t)[1]))) : isGivenLink(t) ? t : fillUrl(t, value)), json: (t) => fillJson(t, value), plain: (t) => t.replace(PATTERN, (_, label) => asText(value(label))) };
  return mapTexts(component, (text, where) => ways[where](text));
}
/**
 * Takes the values out of an SQL text: each becomes a parameter, so whatever it holds it can never act as SQL.
 * `mark` writes the place of parameter n. Returns { sql, params: [{ label, value, number }] }.
 */
export function bindSql(text, values, mark) {
  const params = [];
  const here = new RegExp(PATTERN.source, 'y');
  let sql = '';
  let i = 0;
  const skipTo = (end, from) => { const at = text.indexOf(end, from); return at < 0 ? text.length : at + end.length; };
  while (i < text.length) {
    // A value alone between quotes was meant as a text, which a parameter already is.
    const quoted = text[i] === "'" && /^'\s*\{\{[^{}]+\}\}\s*'(?!')/.exec(text.slice(i));
    here.lastIndex = quoted ? text.indexOf('{{', i) : i;
    const found = here.exec(text);
    if (found) {
      const value = asText(values ? lookUp(found[1], values) : `‹${found[1]}›`);
      // Databases take the number of rows only as a number.
      const number = /\b(limit|offset)\s+$/i.test(sql) && /^\s*\d{1,9}\s*$/.test(value);
      params.push({ label: found[1], value: number ? value.trim() : value, number });
      sql += mark(params.length);
      i = quoted ? i + quoted[0].length : here.lastIndex;
      continue;
    }
    let end = i + 1;
    if (`'"\``.includes(text[i])) end = skipTo(text[i], i + 1);
    else if (text.startsWith('--', i)) end = skipTo('\n', i);
    else if (text.startsWith('/*', i)) end = skipTo('*/', i + 2);
    const part = text.slice(i, end);
    if (end > i + 1 && hasToken(part)) throw invalid('ضع القيمة وحدها خارج النص المكتوب بين علامتي اقتباس. لدمجها مع نص استخدم دالة CONCAT في MySQL، أو العلامة || في PostgreSQL وSQLite.');
    sql += part;
    i = end;
  }
  return { sql, params };
}
export const fillRules = (condition, values) => mapRules(condition, (t) => t.replace(PATTERN, (_, label) => asText(lookUp(label, values))));

export function fillTemplates(config, values) {
  const sendsBody = !['GET', 'HEAD'].includes(config.method);
  const used = { ...config, url: config.url ?? '', form: sendsBody && config.bodyType === 'form' ? config.form : [], body: sendsBody && ['json', 'text'].includes(config.bodyType) ? config.body : '' };
  const { config: { url, query, form, body } } = fillComponent({ type: 'http', config: used }, values);
  return { ...config, url, query, form: used.form.length ? form : config.form, body: used.body ? body : config.body };
}
