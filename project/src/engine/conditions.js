import { branchLabel, compare, describeRule, describeSubject, ELSE_ID, needsColumn, toNumber } from '../domain/conditions.js';
import { invalid } from '../domain/errors.js';
import { LIST_COLUMN } from '../domain/names.js';

export const round = (n) => Math.round(n * 100) / 100;

/** `length` counts a list; a missing field gives undefined. */
export function pick(data, path) {
  return path.trim().split('.').filter(Boolean).reduce((value, key) => {
    if (value === null || typeof value !== 'object') return undefined;
    if (Array.isArray(value) && key === 'length') return value.length;
    return Object.hasOwn(value, key) ? value[key] : undefined;
  }, data);
}

/** Rows are plain objects. Cells that are missing or not numeric are left out and counted in `note`. */
export function measure(rule, rows) {
  const { where, column } = rule;
  const kept = where ? rows.filter((r) => compare(r[where.column], where.op, where.value) === true) : rows;
  if (rule.measure === 'rows') return { value: kept.length };
  if (rule.measure === 'percent') {
    if (!rows.length) throw invalid('الجدول فارغ، فلا يمكن حساب النسبة.');
    return { value: round((kept.length / rows.length) * 100), note: `${kept.length} من ${rows.length}` };
  }
  if (rule.measure === 'distinct') return { value: new Set(kept.map((r) => String(r[column] ?? '').trim().toLowerCase()).filter(Boolean)).size };
  const numbers = kept.map((r) => toNumber(r[column])).filter((n) => n !== null);
  if (!numbers.length) throw invalid(`لا توجد أرقام في العمود «${column}» لحساب ${describeSubject(rule)}.`);
  const sum = numbers.reduce((a, b) => a + b, 0);
  const value = {
    sum, avg: sum / numbers.length, min: numbers.reduce((a, b) => Math.min(a, b)), max: numbers.reduce((a, b) => Math.max(a, b)),
  }[rule.measure];
  const left = kept.length - numbers.length;
  return { value: round(value), ...(left > 0 && { left, note: `استُبعدت قيم ناقصة أو غير رقمية: ${left}` }) };
}

function checkColumns(rule, columns) {
  for (const c of [rule.column, rule.where?.column]) {
    if (c && !columns.has(c)) throw invalid(`العمود «${c}» غير موجود. الأعمدة المتاحة: ${[...columns].join('، ') || 'لا شيء'}.`);
  }
}

async function tableRows(rule, { tableOf }) {
  const { columns, rows } = await tableOf({ id: rule.fileId, sheet: rule.sheet });
  checkColumns({ ...rule, column: needsColumn(rule) ? rule.column : '' }, new Set(columns));
  return rows;
}

/** The JSON of a reply that was kept with the run. */
export function replyData(response) {
  if (!response) throw invalid('رد الـ API المطلوب غير متاح. تأكد أن الوكيل صاحبه يعمل قبل هذه الخطوة.');
  if (response.truncated) throw invalid('رد الـ API أطول من الحد المتاح للقراءة. اطلب عدداً أقل من السجلات.');
  try {
    return JSON.parse(response.text);
  } catch {
    throw invalid('رد الـ API ليس JSON، فلا يمكن قراءة قيمة منه.');
  }
}

async function valueOf(rule, ctx) {
  if (rule.subject === 'text') return { value: rule.from ? await ctx.textOf(rule.from) : ctx.text };
  if (rule.subject === 'table') return measure(rule, await tableRows(rule, ctx));
  if (rule.subject === 'cell') {
    const { columns, rows } = await ctx.tableOf({ id: rule.fileId, sheet: rule.sheet });
    if (!columns.includes(rule.column)) throw invalid(`«${rule.column}» غير موجود. المتاح: ${columns.join('، ')}.`);
    return { value: rows[0]?.[rule.column] ?? '', ...(rows.length > 1 && { note: 'من أول صف' }) };
  }
  const found = pick(replyData(ctx.responseOf(rule.componentId)), rule.path);
  if (rule.subject === 'field') {
    if (found === undefined && !['empty', 'notEmpty'].includes(rule.op)) throw invalid(`الحقل «${rule.path}» غير موجود في رد الـ API.`);
    return { value: found ?? '' };
  }
  if (!Array.isArray(found)) throw invalid(`«${rule.path || 'الرد'}» ليس قائمة.`);
  const rows = found.map((r) => (r && typeof r === 'object' ? r : { [LIST_COLUMN]: r }));
  if (rows.length) checkColumns({ ...rule, column: ['rows', 'percent'].includes(rule.measure) ? '' : rule.column }, new Set(rows.flatMap(Object.keys)));
  return measure(rule, rows);
}

async function check(rule, ctx) {
  const { value, note } = await valueOf(rule, ctx);
  const pass = compare(value, rule.op, rule.value);
  const shown = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (pass === null) throw invalid(`لا يمكن مقارنة «${shown.slice(0, 60)}» برقم.`);
  return { text: describeRule(rule), actual: shown.length > 120 ? `${shown.slice(0, 120)}…` : shown, note: note ?? null, pass };
}

/** The first path whose rules hold. A value that cannot be computed is an error, never a silent "otherwise". */
export async function evaluate(condition, ctx) {
  const checks = [];
  for (const branch of condition.branches) {
    const rules = [];
    for (const rule of branch.rules) rules.push(await check(rule, ctx));
    const pass = branch.match === 'all' ? rules.every((r) => r.pass) : rules.some((r) => r.pass);
    checks.push({ branchId: branch.id, label: branch.label, pass, rules });
    if (pass) return { branchId: branch.id, label: branch.label, checks };
  }
  return { branchId: ELSE_ID, label: branchLabel(condition, ELSE_ID), checks };
}
