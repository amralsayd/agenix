// The shape of what an agent hands over. A shaped result can be read by later steps as a table. Shared by server and web client.
import { toNumber } from './conditions.js';
import { invalid } from './errors.js';
import { CHOICE } from './names.js';

export const OUTPUT_KINDS = { text: 'نص', choice: 'اختيار من قائمة', fields: 'حقول', table: 'جدول', image: 'صورة عليها علامات' };
export const COLUMN_TYPES = { text: 'نص', number: 'رقم', place: 'مكان في الصورة' };
export { CHOICE };

export const blankColumn = () => ({ name: '', type: 'text', hint: '' });
export const PLACES = [{ name: 'الاسم', type: 'text', hint: '' }, { name: 'المكان', type: 'place', hint: '' }];
export const outputOf = (agent) => agent.output ?? { kind: 'text', choices: [], columns: [] };
export const isShaped = (agent) => outputOf(agent).kind !== 'text';
export const hasColumns = (kind) => ['fields', 'table', 'image'].includes(kind);
const single = (agent) => ['choice', 'fields'].includes(outputOf(agent).kind);

const definitions = (agent) => (outputOf(agent).kind === 'choice' ? [{ name: CHOICE, type: 'text', hint: '' }] : isShaped(agent) ? outputOf(agent).columns.map((c) => ({ ...c, name: c.name.trim() })) : []);
export const outputColumns = (agent) => definitions(agent).map((c) => c.name);
export const placeColumns = (agent) => definitions(agent).filter((c) => c.type === 'place').map((c) => c.name);

/** What the shape still lacks. */
export function outputMissing(agent) {
  const { kind, choices, columns } = outputOf(agent);
  const names = (kind === 'choice' ? choices : columns.map((c) => c.name)).map((n) => n.trim());
  if (kind === 'text') return [];
  if (kind === 'choice' && names.length < 2) return ['اختياران على الأقل في نوع المخرج'];
  if (!names.length) return ['حقل واحد على الأقل في نوع المخرج'];
  if (names.includes('')) return ['اسم حقل أو اختيار في نوع المخرج'];
  if (new Set(names).size < names.length) return ['أسماء غير مكررة في نوع المخرج'];
  if (kind === 'image' && !agent.components.some((c) => c.type === 'draw')) return ['مكوّن «رسم على الصورة»'];
  return [];
}

/** In a few words, for the card. */
export function describeOutput(agent) {
  const { kind, choices } = outputOf(agent);
  if (kind === 'text') return agent.expectedOutput || 'نص';
  return `${OUTPUT_KINDS[kind]}: ${(kind === 'choice' ? choices : outputColumns(agent)).join('، ') || '…'}`;
}

/** A place is kept as «left, top, width, height», each a percentage of the picture. */
export function placeIn(value) {
  const parts = String(value ?? '').split(/[,،]/).map(toNumber);
  if (parts.length !== 4 || parts.some((n) => n === null || n < 0 || n > 100)) return null;
  const [x, y, w, h] = parts;
  return w > 0 && h > 0 ? { x, y, w: Math.min(w, 100 - x), h: Math.min(h, 100 - y) } : null;
}
const cell = ({ type }, v) => (v === null || v === undefined || v === '' ? null : type === 'number' ? toNumber(v) : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Rows as the text that travels between agents: a choice alone, otherwise JSON under the designer's own names. */
export function writeOutput(agent, rows) {
  if (outputOf(agent).kind === 'choice') return String(rows[0]?.[CHOICE] ?? '');
  return JSON.stringify(single(agent) ? rows[0] ?? {} : rows, null, 2);
}

/** The table inside a result, checked against the shape. */
export function readOutput(agent, text) {
  const name = agent.name || 'وكيل بلا اسم';
  const columns = outputColumns(agent);
  if (outputOf(agent).kind === 'choice') {
    const found = outputOf(agent).choices.map((c) => c.trim()).find((c) => c === text.trim());
    if (!found) throw invalid(`نتيجة «${name}» ليست من اختياراته: ${outputOf(agent).choices.join('، ')}.`);
    return { name, columns, rows: [{ [CHOICE]: found }] };
  }
  let data;
  try { data = JSON.parse(text); } catch { /* handled below */ }
  const items = single(agent) && data && !Array.isArray(data) ? [data] : data;
  if (!Array.isArray(items) || items.some((r) => !r || typeof r !== 'object' || Array.isArray(r))) throw invalid(`نتيجة «${name}» ليست بالشكل المحدد في نوع مخرجه. أعد تنفيذه.`);
  return { name, columns, rows: items.map((r) => Object.fromEntries(definitions(agent).map((c) => [c.name, cell(c, r[c.name])]))) };
}

/** Example rows for a test, which has no model to write real ones. */
export function sampleRows(agent) {
  if (outputOf(agent).kind === 'choice') return [{ [CHOICE]: outputOf(agent).choices[0]?.trim() ?? '' }];
  const row = (i) => Object.fromEntries(definitions(agent).map((c) => [c.name, { text: `${c.name} ${i + 1}`, number: i + 1, place: `${10 + i * 45}, 25, 35, 50` }[c.type]]));
  return single(agent) ? [row(0)] : [row(0), row(1)];
}

const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });
const closed = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const percent = { type: 'number' };
/** What the model must return. Columns go under short codes, so any name the user chose is safe. */
export function outputSchema(agent) {
  if (outputOf(agent).kind === 'choice') return closed({ choice: { type: 'string', enum: outputOf(agent).choices.map((c) => c.trim()) } });
  const row = closed(Object.fromEntries(definitions(agent).map((c, i) => [`c${i + 1}`, {
    ...{ text: { type: 'string' }, number: nullable({ type: 'number' }), place: nullable(closed({ x: percent, y: percent, w: percent, h: percent })) }[c.type],
    description: `${c.name}${c.hint.trim() ? `: ${c.hint.trim()}` : ''}`,
  }])));
  return single(agent) ? row : closed({ rows: { type: 'array', items: row } });
}
/** The model's answer as text in the designer's own names. */
export function fromAnswer(agent, text) {
  let answer;
  try { answer = JSON.parse(text); } catch { /* handled below */ }
  const items = outputOf(agent).kind === 'choice' ? answer && [{ [CHOICE]: answer.choice }] : single(agent) ? answer && [answer] : answer?.rows;
  if (!Array.isArray(items)) throw invalid('لم يُرجع Claude النتيجة بالشكل المطلوب. أعد المحاولة.');
  if (outputOf(agent).kind === 'choice') return writeOutput(agent, items);
  return writeOutput(agent, items.map((r) => Object.fromEntries(definitions(agent).map((c, i) => {
    const v = r?.[`c${i + 1}`] ?? null;
    return [c.name, c.type === 'place' && v ? [v.x, v.y, v.w, v.h].map((n) => Math.round(n * 10) / 10).join(', ') : v];
  }))));
}
/** The shape in words, for the instructions of the model. */
export function shapeInWords(agent) {
  const { kind, choices } = outputOf(agent);
  if (kind === 'choice') return `أعد اختياراً واحداً فقط من: ${choices.map((c) => `«${c.trim()}»`).join('، ')}.`;
  const defs = definitions(agent);
  return [
    `${single(agent) ? 'أعد سجلاً واحداً' : 'أعد صفاً لكل عنصر، أو قائمة فارغة إن لم يوجد شيء'}، بهذه الحقول:`,
    ...defs.map((c, i) => `- c${i + 1} = «${c.name}» (${COLUMN_TYPES[c.type]})${c.hint.trim() ? `: ${c.hint.trim()}` : ''}`),
    ...(defs.some((c) => c.type === 'place') ? ['المكان مستطيل يحيط بالعنصر: x و y زاويته العليا اليسرى، و w و h عرضه وارتفاعه، وكلها نسب مئوية من عرض الصورة وارتفاعها (0 إلى 100).'] : []),
    'اترك القيمة غير المعروفة فارغة ولا تخمّنها.',
  ].join('\n');
}

/** A result in one line, for a card. Text that does not fit the shape is shown as it is. */
export function outputInShort(agent, text) {
  if (!isShaped(agent) || !text) return text;
  try {
    const { columns, rows } = readOutput(agent, text);
    if (outputOf(agent).kind === 'choice') return text;
    if (single(agent)) return columns.map((c) => `${c}: ${rows[0]?.[c] ?? 'غير معروف'}`).join('، ');
    return rows.length ? `عدد الصفوف ${rows.length}: ${rows.slice(0, 5).map((r) => r[columns[0]] ?? '…').join('، ')}` : 'لا يوجد أي عنصر';
  } catch { return text; }
}
