import { componentMissing, fieldName } from '../domain/components.js';
import { invalid } from '../domain/errors.js';
import { LIST_COLUMN } from '../domain/names.js';
import { chooseSheets, mappingFor, readsOf, renamesOf, titleOf } from '../domain/tables.js';
import { usedIn } from '../domain/templates.js';
import { calculate } from '../engine/calc.js';
import { pick, replyData } from '../engine/conditions.js';
import { filesFor } from './script.js';
import { readTable } from '../storage/file-content.js';

/** A list inside a reply, as a table. A single object is one row; a value that is itself a list or an object stays as JSON text. */
export function rowsOf({ table: { sheet: place }, fields }, data, source = 'الرد') {
  const found = pick(data, place);
  const where = place.trim() ? `«${place}»` : source;
  if (found === null || typeof found !== 'object') throw invalid(found === undefined ? `${where} غير موجود في رد الـ API.` : `${where} في رد الـ API ليس قائمة.`);
  const items = (Array.isArray(found) ? found : [found]).map((r) => (r && typeof r === 'object' ? r : { [LIST_COLUMN]: r }));
  const cell = (v) => (v === undefined ? null : typeof v === 'boolean' ? String(v) : v && typeof v === 'object' ? JSON.stringify(v) : v);
  const notes = [];
  for (const { field } of fields) {
    const lacking = items.filter((r) => pick(r, field) === undefined).length;
    // A field that no record has is a wrong name, not missing data.
    if (items.length && lacking === items.length) throw invalid(`الحقل «${field}» غير موجود في سجلات ${where}. الحقول المتاحة: ${[...new Set(items.flatMap(Object.keys))].join('، ')}.`);
    if (lacking) notes.push(`سجلات بلا الحقل «${field}»: ${lacking}`);
  }
  return { columns: fields.map(fieldName), rows: items.map((r) => Object.fromEntries(fields.map((f) => [fieldName(f), cell(pick(r, f.field))]))), notes, attention: notes.length > 0, clean: false };
}

/** The JSON inside a text: alone, in a code block, or between other words. */
export function jsonIn(text) {
  const from = text.search(/[[{]/);
  const to = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  for (const part of [text, text.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1], from >= 0 && to > from ? text.slice(from, to + 1) : null]) {
    try {
      const data = part ? JSON.parse(part) : null;
      if (data && typeof data === 'object') return data;
    } catch { /* try the next reading */ }
  }
  return null;
}

/** Outside a run there is nothing to put in. */
const needsRun = async (component) => { throw invalid(`«${titleOf(component)}» يستخدم قيمة من خطوة سابقة، فلا يُجرَّب وحده. جرّبه من شاشة «التشغيل والاختبار».`); };

/**
 * Finds the rows behind a table reference: a stored file, a file given by the operator, or the result of another component.
 * Results are computed again from the files and API replies rather than stored: neither changes, and components are pure.
 * `responseOf` gives the reply of an API component by its id, or null.
 * `resultOf` gives the shaped result of an agent by its id, as a table, or null when the id is not such an agent.
 * `fill` puts values of earlier steps into the settings of a component.
 * `runScript` runs the code of a script; `startOf`, `textOf` and `folderOf` give it the first input, earlier texts and saved files.
 * `linkedOf` gives the table that another workflow handed over.
 * `receivedOf` gives { text, sample } for a component that reads what its agent received.
 */
export function createTables({ pid, files, find, provided, responseOf, receivedOf, resultOf = () => null, mappingOf = () => undefined, fill = needsRun, runScript, startOf = () => ({ input: '', received: '' }), textOf, folderOf = () => null, linkedOf = needsRun }) {
  const cache = new Map();
  const once = (key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };
  const readFile = (id) => once(id, async () => {
    const meta = await files.get(pid, id).catch((err) => { throw err.statusCode === 404 ? invalid('ملف الجدول حُذف من المشروع.') : err; });
    return { meta, sheets: meta.kind === 'table' ? await readTable(meta.name, await files.read(pid, id)) : [] };
  });
  async function fromFiles(ids, sheet, name, mapping) {
    const all = (await Promise.all(ids.map(readFile))).flatMap((f) => f.sheets);
    const entry = mappingFor(mapping, sheet);
    const chosen = chooseSheets(all, entry?.use || sheet);
    if (!chosen.length) throw invalid(all.length ? `الورقة «${sheet}» غير موجودة في «${name}». الموجود: ${all.map((s) => s.name).join('، ')}.` : `«${name}» ليس فيه جدول.`);
    const renames = renamesOf(chosen[0].columns, entry);
    const columns = chosen[0].columns.map((c) => renames.get(c) ?? c);
    return { name, columns, rows: chosen.flatMap((s) => s.rows).map((r) => Object.fromEntries(columns.map((c, i) => [c, r[i]]))) };
  }
  async function extract({ name, config }) {
    const done = (data, source) => rowsOf({ table: { sheet: '' }, fields: config.fields }, data, source);
    if (config.from === 'reply') return { name, ...done(replyData(await responseOf(config.table.id))) };
    const { text, sample } = await receivedOf(config);
    const found = jsonIn(text);
    if (found) return { name, ...done(found, config.from === 'step' ? 'النص المختار' : 'النص المستلم') };
    const instead = jsonIn(sample ?? '');
    if (!instead) throw invalid(sample === undefined ? 'النص المستلم ليس فيه JSON. اطلب من الوكيل السابق أن يكتب نتيجته بصيغة JSON فقط.' : 'أضف نص مثال بصيغة JSON في إعداد المكوّن، لأن الاختبار لا يستخدم نموذجاً حقيقياً يكتبه.');
    const result = done(instead, 'نص المثال');
    return { name, ...result, notes: ['استُخدم نص المثال من إعداد المكوّن', ...result.notes] };
  }
  async function filesOf(ref) {
    const saved = folderOf(ref.id);
    if (saved) return saved;
    const component = find(ref.id);
    if (!component) throw invalid('مصدر الملفات حُذف. اختر مصدراً آخر.');
    if (!['ask', 'files'].includes(component.type)) throw invalid(`«${titleOf(component)}» لا يحفظ ملفات إلا وقت التشغيل. جرّب السكربت من شاشة «التشغيل والاختبار».`);
    const ids = component.type === 'files' ? component.config.fileIds : provided(component);
    return Promise.all((ids ?? []).map(async (id) => (await readFile(id)).meta));
  }
  /** What the script gives back, worked out once however many steps read it. */
  const script = (component, path = []) => once(`script/${component.id}`, async () => {
    const missing = componentMissing(component);
    if (missing) throw invalid(`«${titleOf(component)}»: ${missing}.`);
    const { input, received } = startOf(component);
    const data = { input, ...(/received/.test(component.config.code) && { received }) };
    const sent = [];
    for (const [i, { name, kind, table: ref }] of component.config.uses.entries()) {
      if (kind === 'table') data[name] = (await tableOf(ref, [...path, component.id])).rows;
      else if (kind === 'files') { const got = await filesFor(await filesOf(ref), (id) => files.read(pid, id), i + 1); data[name] = got.seen; sent.push(...got.sent); }
      else data[name] = textOf ? await textOf(ref.id) : await needsRun(component);
    }
    return runScript(component, { data, files: sent });
  });
  const compute = (asked, path = []) => once(`=${asked.id}`, async () => {
    if (asked.type === 'workflow') return { notes: [], clean: false, ...(await linkedOf(asked)), name: titleOf(asked) };
    const component = usedIn(asked).length ? await fill(asked) : asked;
    const missing = component !== asked && componentMissing(component);
    if (missing) throw invalid(`${missing}. راجع القيمة التي وصلت من الخطوة السابقة.`);
    if (component.type === 'script') {
      if (component.config.output !== 'table') throw invalid(`«${titleOf(component)}» لا يُخرج جدولاً.`);
      return { name: titleOf(component), clean: false, ...(await script(component, path)) };
    }
    if (component.type === 'rows') return { name: titleOf(component), ...rowsOf(component.config, replyData(await responseOf(component.config.table.id))) };
    if (component.type === 'extract') return extract({ name: titleOf(component), config: component.config });
    const tables = [];
    for (const { ref } of readsOf(component)) tables.push(await tableOf(ref, [...path, component.id]));
    return { name: titleOf(component), ...calculate(component, tables) };
  });
  async function tableOf(ref, path = []) {
    if (path.includes(ref.id)) throw invalid('أحد المكونات يقرأ من نتيجته نفسها.');
    const written = resultOf(ref.id);
    if (written) return written;
    const component = find(ref.id);
    if (!component) return fromFiles([ref.id], ref.sheet, (await readFile(ref.id)).meta.name);
    if (component.type !== 'ask') return compute(component, path);
    const ids = provided(component);
    if (!ids?.length) throw invalid(`لم يصل ملف «${titleOf(component)}»، فلا يمكن الحساب منه.`);
    return fromFiles(ids, ref.sheet, titleOf(component), mappingOf(component));
  }
  /** The picture a «draw» component works on, or null when only an example could show one and there is none. */
  async function imageOf(ref) {
    const component = find(ref.id);
    if (!component) throw invalid('مصدر الصورة حُذف. اختر صورة أخرى.');
    const ids = component.type === 'files' ? component.config.fileIds : provided(component);
    for (const id of ids ?? []) {
      const { meta } = await readFile(id);
      if (meta.kind === 'image') return { id: meta.id, name: meta.name, mime: meta.mime };
    }
    return { missing: titleOf(component) };
  }
  return { tableOf, compute, imageOf, script, filesOf };
}
