// Data components. Each takes tables ({ columns, rows: objects }) and returns { columns, rows, notes }.
import { compare, toNumber } from '../domain/conditions.js';
import { CHANGE_COLUMN, CHECK_COLUMNS } from '../domain/names.js';
import { invalid } from '../domain/errors.js';
import english from '../domain/lang/en.json' with { type: 'json' };
import { ARABIC_ONLY, createLanguage, isArabic } from '../domain/lang/index.js';
import { columnsAfter, joinedColumns, measureName, readsOf } from '../domain/tables.js';
import { measure, round } from './conditions.js';

/** What a tool writes into the cells follows the language of its columns, not of the page, so a design gives the same result everywhere. */
let inEnglish = null;
const wordsFor = (columns) => (columns.some(isArabic) ? ARABIC_ONLY : (inEnglish ??= createLanguage(english)));

const keyOf = (row, columns) => JSON.stringify(columns.map((c) => String(row[c] ?? '').trim().toLowerCase()));
const isEmpty = (v) => v === null || v === undefined || String(v).trim() === '';
function groupsOf(rows, by) {
  const groups = new Map();
  for (const row of rows) {
    const key = keyOf(row, by);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()];
}
/** A group without numbers has no value; it must not stop the other groups. */
function valueIn(rule, rows, columnNotes) {
  try {
    const { value, left } = measure({ subject: 'table', ...rule }, rows);
    if (left) columnNotes.set(rule.column, (columnNotes.get(rule.column) ?? 0) + left);
    return value;
  } catch (err) {
    if (!err.statusCode) throw err;
    if (rows.length) columnNotes.set(rule.column, (columnNotes.get(rule.column) ?? 0) + rows.length);
    return null;
  }
}
const leftOut = (notes) => [...notes].map(([column, n]) => `قيم ناقصة أو غير رقمية في «${column}» لم تدخل في الحساب: ${n}`);

const CALC = {
  check({ ranges, titles = CHECK_COLUMNS }, { columns, rows }) {
    const { say } = wordsFor(titles);
    const found = [];
    const add = (i, column, value, problem) => found.push(Object.fromEntries([i + 2, column, value ?? '', say(problem)].map((v, n) => [titles[n], v])));
    const seen = new Set();
    const count = { empty: 0, range: 0, repeated: 0 };
    rows.forEach((row, i) => {
      for (const c of columns) if (isEmpty(row[c])) { add(i, c, '', 'قيمة فارغة'); count.empty += 1; }
      for (const { column, min, max } of ranges) {
        if (isEmpty(row[column])) continue;
        const n = toNumber(row[column]);
        const [low, high] = [toNumber(min), toNumber(max)];
        const problem = n === null ? 'ليست رقماً' : low !== null && n < low ? `أقل من ${low}` : high !== null && n > high ? `أكبر من ${high}` : null;
        if (problem) { add(i, column, row[column], problem); count.range += 1; }
      }
      const key = keyOf(row, columns);
      if (seen.has(key)) { add(i, say('الصف كله'), '', 'صف مكرر'); count.repeated += 1; }
      seen.add(key);
    });
    return {
      rows: found, clean: !found.length,
      notes: [`الصفوف المفحوصة: ${rows.length}. قيم فارغة: ${count.empty}، قيم خارج المدى أو غير رقمية: ${count.range}، صفوف مكررة: ${count.repeated}`],
    };
  },
  filter({ match, rules }, { rows }) {
    const passes = (row) => rules[match === 'all' ? 'every' : 'some']((r) => compare(row[r.column], r.op, r.value) === true);
    return { rows: rows.filter(passes) };
  },
  group({ by, measures }, { rows }) {
    const notes = new Map();
    const groups = by.length ? groupsOf(rows, by) : [rows];
    return {
      rows: groups.map((members) => ({
        ...Object.fromEntries(by.map((c) => [c, members[0]?.[c]])),
        ...Object.fromEntries(measures.map((m) => [measureName(m), valueIn(m, members, notes)])),
      })),
      notes: leftOut(notes), attention: notes.size > 0,
    };
  },
  formula(c, { rows }) {
    let skipped = 0;
    const times = toNumber(c.times) ?? 1;
    const result = rows.map((row) => {
      const [x, y] = [toNumber(row[c.a]), c.with === 'column' ? toNumber(row[c.b]) : toNumber(c.number)];
      const known = x !== null && y !== null && !(c.op === 'div' && y === 0);
      if (!known) skipped += 1;
      return { ...row, [c.name.trim()]: known ? round({ add: x + y, sub: x - y, mul: x * y, div: x / y }[c.op] * times) : null };
    });
    return { rows: result, notes: skipped ? [`صفوف بلا نتيجة لنقص أحد الرقمين أو للقسمة على صفر: ${skipped}`] : [], attention: skipped > 0 };
  },
  sort({ column, direction, limit }, { rows }) {
    const sign = direction === 'asc' ? 1 : -1;
    const sorted = rows.toSorted((a, b) => {
      const [x, y] = [a[column], b[column]];
      if (isEmpty(x) || isEmpty(y)) return isEmpty(x) - isEmpty(y);
      const [n, m] = [toNumber(x), toNumber(y)];
      return sign * (n !== null && m !== null ? n - m : String(x).localeCompare(String(y), 'ar'));
    });
    return { rows: toNumber(limit) ? sorted.slice(0, toNumber(limit)) : sorted };
  },
  compare({ by, period, from, to, value, change = CHANGE_COLUMN }, { rows }) {
    const notes = new Map();
    const at = (members, wanted) => valueIn({ measure: 'avg', column: value, where: null }, members.filter((r) => compare(r[period], 'eq', wanted)), notes);
    for (const wanted of [from, to]) if (!rows.some((r) => compare(r[period], 'eq', wanted))) throw invalid(`القيمة «${wanted}» غير موجودة في العمود «${period}».`);
    let incomplete = 0;
    const result = groupsOf(rows, by).map((members) => {
      const [a, b] = [at(members, from), at(members, to)];
      if (a === null || b === null) incomplete += 1;
      return { ...Object.fromEntries(by.map((c) => [c, members[0][c]])), [from]: a, [to]: b, [change]: a === null || b === null ? null : round(b - a) };
    });
    return { rows: result, notes: [...leftOut(notes), ...(incomplete ? [`بلا مقارنة لغياب إحدى الفترتين: ${incomplete}`] : [])], attention: notes.size > 0 || incomplete > 0 };
  },
  join({ left, right }, main, other) {
    const byKey = new Map();
    let repeated = 0;
    for (const row of other.rows) {
      const key = keyOf(row, [right]);
      if (byKey.has(key)) repeated += 1; else byKey.set(key, row);
    }
    const added = joinedColumns(main.columns, other.columns, right);
    let unmatched = 0;
    const rows = main.rows.map((row) => {
      const match = byKey.get(keyOf(row, [left]));
      if (!match) unmatched += 1;
      return { ...row, ...Object.fromEntries(added.map(([from, name]) => [name, match?.[from] ?? null])) };
    });
    return {
      rows, attention: unmatched + repeated > 0,
      notes: [...(unmatched ? [`صفوف بلا مقابل في الجدول الثاني: ${unmatched}`] : []), ...(repeated ? [`مفاتيح مكررة في الجدول الثاني أُخذ أول صف لكل منها: ${repeated}`] : [])],
    };
  },
};

export function calculate(component, tables) {
  readsOf(component).forEach(({ columns }, i) => {
    const missing = columns.filter((c) => !tables[i].columns.includes(c));
    if (missing.length) throw invalid(`أعمدة غير موجودة: ${[...new Set(missing)].join('، ')}. الأعمدة المتاحة: ${tables[i].columns.join('، ')}.`);
  });
  const { notes = [], attention = false, clean = false, rows } = CALC[component.type](component.config, ...tables);
  return { columns: columnsAfter(component, tables[0].columns, tables[1]?.columns), rows, notes, clean, attention: attention || (component.type === 'check' && !clean) };
}
