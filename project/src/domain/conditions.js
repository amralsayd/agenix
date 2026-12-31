// Condition rules: what can be measured, how it is compared, and how it reads as a sentence.
import { hasToken } from './templates.js';

export const ELSE_ID = 'else';
export const NUMBER_OPS = { gt: 'أكبر من', gte: 'أكبر من أو يساوي', lt: 'أقل من', lte: 'أقل من أو يساوي', eq: 'يساوي', neq: 'لا يساوي' };
export const TEXT_OPS = { contains: 'يحتوي', notContains: 'لا يحتوي', eq: 'يساوي', neq: 'لا يساوي', empty: 'فارغ', notEmpty: 'غير فارغ' };
export const ALL_OPS = { ...TEXT_OPS, ...NUMBER_OPS };
export const MEASURES = { rows: 'عدد الصفوف', distinct: 'عدد القيم المختلفة في', percent: 'نسبة الصفوف %', sum: 'مجموع', avg: 'متوسط', min: 'أصغر قيمة في', max: 'أكبر قيمة في' };
export const SUBJECTS = { text: 'نص النتيجة', cell: 'قيمة من مخرج وكيل', table: 'رقم من جدول', field: 'قيمة من رد API', list: 'رقم من قائمة في رد API' };

export const isMeasured = (rule) => rule.subject === 'table' || rule.subject === 'list';
export const needsColumn = (rule) => isMeasured(rule) && !['rows', 'percent'].includes(rule.measure);
export const needsValue = (op) => !['empty', 'notEmpty'].includes(op);
const isOrdering = (op) => ['gt', 'gte', 'lt', 'lte'].includes(op);
export const opsFor = (rule) => (rule.subject === 'text' ? TEXT_OPS : isMeasured(rule) ? NUMBER_OPS : ALL_OPS);

export const newRule = () => ({
  subject: 'text', fileId: '', sheet: '', componentId: '', path: '', measure: 'rows', column: '', where: null, op: 'contains', value: '',
});

const MONEY = String.raw`\p{Sc}|ر\.س\.?|ج\.م\.?|د\.إ\.?|ريال|جنيه|درهم|دينار|دولار|يورو|SAR|EGP|AED|KWD|QAR|USD|EUR|GBP`;
const CURRENCY = new RegExp(`^(${MONEY})\\s*(?=[-+.\\d])|(?<=[\\d.])\\s*(${MONEY})$`, 'giu');
/** Accepts Arabic digits, thousands separators, a percent sign and a currency; null when it is not a number. */
export function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim()
    .replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[۰-۹]/g, (d) => d.charCodeAt(0) - 0x6f0)
    .replace(/٫/g, '.').replace(/[,٬]/g, '').replace(/\s*[%٪]$/, '').replace(CURRENCY, '');
  return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(text) ? Number(text) : null;
}
const asText = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim().toLowerCase();

/** Null means "cannot be compared": the caller decides whether that is an error or a row to leave out. */
export function compare(actual, op, expected) {
  const a = asText(actual);
  const b = asText(expected);
  if (op === 'empty') return a === '';
  if (op === 'notEmpty') return a !== '';
  if (op === 'contains') return a.includes(b);
  if (op === 'notContains') return !a.includes(b);
  const [x, y] = [toNumber(actual), toNumber(expected)];
  const numeric = x !== null && y !== null;
  if (op === 'eq') return numeric ? x === y : a === b;
  if (op === 'neq') return numeric ? x !== y : a !== b;
  if (!numeric) return null;
  return { gt: x > y, gte: x >= y, lt: x < y, lte: x <= y }[op];
}

const comparison = (op, value) => (needsValue(op) ? `${ALL_OPS[op]} ${value || '…'}` : ALL_OPS[op]);
export function describeSubject(rule) {
  if (rule.subject === 'text') return rule.from ? 'نص خطوة سابقة' : 'نص النتيجة';
  if (rule.subject === 'field') return `«${rule.path || '…'}»`;
  if (rule.subject === 'cell') return `«${rule.column || '…'}»`;
  const where = rule.where ? ` (فيها «${rule.where.column || '…'}» ${comparison(rule.where.op, rule.where.value)})` : '';
  return `${MEASURES[rule.measure]}${needsColumn(rule) ? ` «${rule.column || '…'}»` : ''}${where}`;
}
export const describeRule = (rule) => `${describeSubject(rule)} ${comparison(rule.op, rule.value)}`;
export const describeBranch = (branch) => branch.rules.map(describeRule).join(branch.match === 'all' ? ' و' : ' أو ');

const badValue = (op, value) => needsValue(op) && (!value.trim() || (isOrdering(op) && !hasToken(value) && toNumber(value) === null));
export function ruleMissing(rule) {
  if (rule.subject === 'table' && !rule.fileId) return 'الجدول';
  if (rule.subject === 'cell' && (!rule.fileId || !rule.column)) return 'المخرج';
  if (['field', 'list'].includes(rule.subject) && !rule.componentId) return 'مصدر الرد';
  if (rule.subject === 'field' && !rule.path.trim()) return 'اسم الحقل';
  if (needsColumn(rule) && !rule.column) return 'العمود';
  if (isMeasured(rule) && rule.measure === 'percent' && !rule.where) return 'شرط الصفوف';
  if (isMeasured(rule) && rule.where && (!rule.where.column || badValue(rule.where.op, rule.where.value))) return 'شرط الصفوف';
  if (badValue(rule.op, rule.value) || (isMeasured(rule) && !hasToken(rule.value) && toNumber(rule.value) === null)) return 'قيمة المقارنة';
  return null;
}

const aboutSame = (a, b) => ['subject', 'fileId', 'sheet', 'componentId', 'path', 'measure', 'column'].every((k) => a[k] === b[k]) && (a.from ?? '') === (b.from ?? '') && JSON.stringify(a.where) === JSON.stringify(b.where);
/** Whatever passes `narrow` always passes `wide`. Only sure cases count. */
function covers(wide, narrow) {
  if (!aboutSame(wide, narrow)) return false;
  if (wide.op === narrow.op && wide.value.trim() === narrow.value.trim()) return true;
  const [w, n] = [toNumber(wide.value), toNumber(narrow.value)];
  if (w === null || n === null) return false;
  if (['gt', 'gte'].includes(wide.op)) return (narrow.op === 'gt' && n >= w) || (['gte', 'eq'].includes(narrow.op) && (wide.op === 'gte' ? n >= w : n > w));
  if (['lt', 'lte'].includes(wide.op)) return (narrow.op === 'lt' && n <= w) || (['lte', 'eq'].includes(narrow.op) && (wide.op === 'lte' ? n <= w : n < w));
  return false;
}
/** An earlier path that always wins over this one, so this one can never be taken. */
export function hiddenBy(condition, branch) {
  if (condition.kind !== 'rules' || !branch.rules.length) return null;
  const always = (rules, match, test) => (match === 'all' ? rules.every(test) : rules.some(test));
  return condition.branches.slice(0, condition.branches.indexOf(branch)).find((b) => b.rules.length > 0
    && always(b.rules, b.match, (w) => always(branch.rules, branch.match === 'all' ? 'any' : 'all', (n) => covers(w, n)))) ?? null;
}

/** Every path of a condition, the fixed "otherwise" last. */
export const branchesOf = (condition) => [...condition.branches, { id: ELSE_ID, label: condition.elseLabel, rules: [] }];
export const branchLabel = (condition, id) => branchesOf(condition).find((b) => b.id === id)?.label || 'مسار بلا اسم';

export function conditionMissing(condition) {
  const missing = [];
  if (!condition.name.trim()) missing.push('الاسم');
  if (!condition.inputs.initial && !condition.inputs.agentIds.length) missing.push('مدخل');
  if (condition.kind === 'model' && !condition.model) missing.push('النموذج');
  for (const b of condition.branches) {
    const name = b.label.trim();
    if (!name) missing.push('اسم أحد المسارات');
    if (condition.kind === 'model' && !b.when?.trim()) missing.push(`متى يُختار المسار «${name}»`);
    if (condition.kind !== 'rules') continue;
    if (!b.rules.length) missing.push(`قاعدة للمسار «${name}»`);
    for (const r of b.rules) { const m = ruleMissing(r); if (m) missing.push(`${m} في مسار «${name}»`); }
  }
  return [...new Set(missing)];
}
