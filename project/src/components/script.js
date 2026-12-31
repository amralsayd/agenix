// Prepares what a script gets, sends it to the runner, and reads what comes back.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { invalid } from '../domain/errors.js';
import { LIST_COLUMN } from '../domain/names.js';
import { fileName } from '../domain/zip.js';

export const RUNNER_OFF = 'حاوية السكربتات لا تعمل. شغّلها من مجلد أجينيكس بالأمر: docker compose up -d runner';
const MAX_ROWS = 50_000;
const MAX_FILES = 50 * 1024 * 1024;
const MAX_TEXT = 200_000;
const REASONS = {
  timeout: 'تجاوز السكربت دقيقة واحدة فأُوقف.', killed: 'أُوقف السكربت لأنه استهلك ذاكرة أكثر من المسموح.', 'too-large': 'ناتج السكربت أكبر من المسموح: 20MB للنتيجة، و10MB للملف، و50MB لكل الملفات.', 'too-many': 'كتب السكربت أكثر من 100 ملف.',
};

/** The container that runs scripts, reached through a socket both of them see. */
export function createScripts({ socketPath }) {
  return (job) => new Promise((resolve, reject) => {
    const off = () => reject(invalid(RUNNER_OFF));
    if (!socketPath) { off(); return; }
    const body = JSON.stringify(job);
    const req = http.request({ socketPath, path: '/run', method: 'POST', headers: { 'content-length': Buffer.byteLength(body) } }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c)).on('error', off).on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { off(); } });
    });
    req.on('error', off);
    req.end(body);
  });
}

/** Width and height of a picture from its first bytes, or null. */
export function sizeOf(b) {
  if (b.length < 30) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString('latin1', 0, 4) === 'GIF8') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
    if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const n = b.readUInt32LE(21); return { width: (n & 0x3fff) + 1, height: ((n >>> 14) & 0x3fff) + 1 }; }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length && b[i] === 0xff;) {
      const mark = b[i + 1];
      if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** The files of one source, as the script sees them, and their content for the runner. `at` keeps names apart. */
export async function filesFor(metas, read, at) {
  const seen = [];
  const sent = [];
  for (const [i, m] of metas.entries()) {
    const buffer = await read(m.id);
    const last = m.name.split('/').at(-1);
    const name = `${at}-${i + 1}-${fileName(last.replace(/\.[^.]*$/, ''), /\.[^.]{1,10}$/.exec(last)?.[0] ?? '')}`;
    seen.push({ name: last, path: `in/${name}`, type: m.mime, size: buffer.length, ...(m.kind === 'image' && (sizeOf(buffer) ?? {})) });
    sent.push({ name, data: buffer.toString('base64'), length: buffer.length });
  }
  return { seen, sent };
}

const cell = (v) => (v === undefined ? null : typeof v === 'boolean' ? String(v) : v && typeof v === 'object' ? JSON.stringify(v) : v);
const fromPrinted = (text) => {
  try { return JSON.parse(text); } catch { /* perhaps one value per line */ }
  try { return text.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return undefined; }
};
function tableFrom(value, wanted) {
  const items = Array.isArray(value) ? value : value && typeof value === 'object' ? [value] : undefined;
  if (!items) throw invalid('المطلوب من السكربت جدول، أي قائمة كائنات مثل [{"name": "أ", "size": 5}]، وما أعاده ليس كذلك.');
  if (items.length > MAX_ROWS) throw invalid(`أعاد السكربت ${items.length} صفاً، والحد ${MAX_ROWS}.`);
  const rows = items.map((r) => (r && typeof r === 'object' && !Array.isArray(r) ? r : { [LIST_COLUMN]: r }));
  const found = [...new Set(rows.flatMap(Object.keys))];
  const lacking = rows.length ? wanted.filter((c) => !found.includes(c)) : [];
  const columns = [...new Set([...wanted, ...found])].slice(0, 200);
  return { columns, rows: rows.map((r) => Object.fromEntries(columns.map((c) => [c, cell(r[c])]))), notes: lacking.length ? [`أعمدة لم يُعدها السكربت: ${lacking.join('، ')}`] : [], attention: lacking.length > 0 };
}
const textFrom = (value) => (value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2));

/** Runs the code once. `inputs` is { data, files }. Returns the result in the shape the designer chose. */
export async function runCode({ config }, { data, files }, scripts) {
  if (files.reduce((sum, f) => sum + f.length, 0) > MAX_FILES) throw invalid('مجموع الملفات المرسلة إلى السكربت أكبر من 50MB.');
  const { language, code } = config;
  const ready = language === 'js' && !/^\s*export\b/m.test(code) ? `${code}\nexport { main };\n` : code;
  const got = await scripts({ language, code: ready, input: JSON.stringify(data), files: files.map(({ name, data: d }) => ({ name, data: d })) });
  const log = (got.log ?? '').trim();
  const fail = (message) => { const err = invalid(message); err.output = log ? { type: 'text', name: config.name, text: '', log } : null; throw err; };
  if (got.error) fail(REASONS[got.error] ?? `توقف السكربت بخطأ${got.line ? ` في السطر ${got.line}` : ''}: ${String(got.reason).slice(0, 500)}`);
  const printed = ['bash', 'sh'].includes(language);
  try {
    if (config.output === 'table') {
      const table = tableFrom(printed ? fromPrinted(got.value) : got.value, config.columns);
      if (got.files.length) table.notes.push(`كتب السكربت ملفات لم تُحفظ (${got.files.length})، لأن ناتجه جدول. اختر «ملفات في مجلد» لحفظها`);
      return { type: 'table', log, ...table, attention: table.notes.length > 0 };
    }
    const text = textFrom(printed ? got.value.trimEnd() : got.value);
    if (text.length > MAX_TEXT) throw invalid(`النص الذي أعاده السكربت أطول من ${MAX_TEXT} حرف.`);
    return { type: config.output, log, text, files: got.files.map((f) => ({ name: f.name, buffer: Buffer.from(f.data, 'base64') })) };
  } catch (err) { return fail(err.message); }
}

/** Keeps the table of a script while a run goes on, so every step that reads it sees the same rows. */
export function createMemory(limit = 20) {
  const kept = new Map();
  return async (scope, { config }, inputs, make) => {
    const key = createHash('sha256').update(JSON.stringify([scope, config.language, config.code, config.output, config.columns, inputs.data])).digest('hex');
    if (kept.has(key)) return kept.get(key);
    const result = await make();
    if (result.type === 'table') { kept.set(key, result); if (kept.size > limit) kept.delete(kept.keys().next().value); }
    return result;
  };
}

/** `keep` is true in a run. While designing, files a script writes are listed and not stored. */
export async function runScript(component, { pid, files, tables, keep }) {
  const name = component.config.name.trim();
  const result = await tables.script(component);
  const { log } = result;
  const said = (list) => `${list.filter(Boolean).join('. ')}.`;
  if (result.type === 'table') {
    const { columns, rows, notes, attention } = result;
    return { status: attention || !rows.length ? 'note' : 'ok', message: said([rows.length ? `عدد الصفوف الناتجة: ${rows.length}` : 'النتيجة بلا صفوف', ...notes]), output: { type: 'table', name, columns, rowCount: rows.length, rows: rows.slice(0, 100).map((r) => columns.map((c) => r[c])), log } };
  }
  if (result.type === 'text') return { status: result.text.trim() ? 'ok' : 'note', message: result.text.trim() ? 'اكتمل السكربت.' : 'اكتمل السكربت دون أن يُعيد نصاً.', output: { type: 'text', name, text: result.text, log } };
  const listed = result.files.map((f) => `- ${f.name}`);
  if (!keep) return { status: listed.length ? 'ok' : 'note', message: `عدد الملفات التي ستُحفظ عند التشغيل: ${listed.length}. لم يُحفظ شيء هنا.`, output: { type: 'text', name, text: [result.text, ...listed].filter(Boolean).join('\n'), log } };
  // Stored one by one: a ZIP would otherwise be opened into several files.
  const saved = [];
  for (const f of result.files) saved.push(...await files.save(pid, [{ name: f.name, buffer: f.buffer, archive: name }]));
  return { status: saved.length ? 'ok' : 'note', message: saved.length ? `عدد الملفات المحفوظة: ${saved.length}.` : 'لم يكتب السكربت أي ملف في مجلد الناتج.', output: { type: 'folder', name, files: saved, failed: [], text: [result.text.trim(), [`المجلد «${name}». عدد الملفات المحفوظة: ${saved.length}`, ...saved.map((f) => `- ${f.name}`)].join('\n')].filter(Boolean).join('\n\n'), log } };
}
