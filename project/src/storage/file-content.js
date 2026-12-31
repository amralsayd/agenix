import { parse } from 'csv-parse/sync';
import path from 'node:path';
import readExcel from 'read-excel-file/node';
import { toNumber } from '../domain/conditions.js';
import { invalid } from '../domain/errors.js';
import { unzip } from './files.js';

const MAX_ROWS = 50_000;
const PREVIEW_ROWS = 20;
const PREVIEW_CHARS = 20_000;

export const isZip = (b) => b.length > 3 && b.readUInt32LE(0) === 0x04034b50;

function imageMime(b) {
  if (b.length < 12) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** UTF-8 first; Arabic files exported by older Excel versions are usually windows-1256. */
export function decodeText(buffer, textLike = false) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (buffer.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return textLike ? new TextDecoder('windows-1256').decode(buffer) : null;
  }
}

function delimiterOf(text) {
  const firstLine = text.slice(0, 10_000).split(/\r?\n/, 1)[0];
  return [',', ';', '\t', '|'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
}

function uniqueNames(names) {
  const seen = new Set();
  return names.map((name) => {
    let free = name;
    for (let i = 2; seen.has(free); i += 1) free = `${name} (${i})`;
    seen.add(free);
    return free;
  });
}

function toSheet(name, rows) {
  const [header = [], ...body] = rows.filter((r) => r.some((c) => c !== null && c !== ''));
  if (body.length > MAX_ROWS) throw invalid(`الجدول «${name}» فيه ${body.length} صفاً، والحد ${MAX_ROWS}.`);
  return {
    name,
    columns: uniqueNames(header.map((c, i) => String(c ?? '').trim() || `عمود ${i + 1}`)),
    rows: body.map((r) => r.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : c))),
  };
}

const isDate = (v) => /^(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})([ T]\d{1,2}:\d{2}.*)?$/.test(String(v).trim());
/** What each column holds. A few odd values do not change the type; they are counted, since they often are mistakes. */
export function typesOf({ columns, rows }) {
  return columns.map((_, i) => {
    const values = rows.map((r) => r[i]).filter((v) => v !== null && v !== undefined && String(v).trim() !== '');
    if (!values.length) return { type: 'empty', odd: 0 };
    for (const [type, fits] of [['number', (v) => toNumber(v) !== null], ['date', isDate]]) {
      const odd = values.filter((v) => !fits(v)).length;
      if (odd <= values.length * 0.1) return { type, odd };
    }
    return { type: 'text', odd: 0 };
  });
}

/** Full sheets of a CSV or Excel file. */
export async function readTable(name, buffer) {
  if (/\.xlsx$/i.test(name)) {
    await unzip(buffer, name); // enforces the unpacked-size limits before the parser inflates anything
    let sheets;
    try {
      sheets = await readExcel(buffer);
    } catch {
      throw invalid(`تعذّرت قراءة «${name}». تأكد أنه ملف Excel سليم بصيغة xlsx.`);
    }
    return sheets.map((s) => toSheet(s.sheet, s.data));
  }
  const text = decodeText(buffer, true);
  try {
    return [toSheet(path.basename(name), parse(text, { bom: true, delimiter: delimiterOf(text), relax_column_count: true, relax_quotes: true, skip_empty_lines: true }))];
  } catch (err) {
    if (err.statusCode) throw err;
    throw invalid(`تعذّرت قراءة الجدول «${name}»: علامات الاقتباس فيه غير متوازنة.`);
  }
}

/** Kind of the file, from its bytes first and its name second. */
export async function describeFile(name, buffer) {
  const mime = imageMime(buffer);
  if (mime) return { kind: 'image', mime };
  if ((/\.xlsx$/i.test(name) && isZip(buffer)) || /\.(csv|tsv)$/i.test(name)) {
    const sheets = await readTable(name, buffer);
    return { kind: 'table', mime: 'application/octet-stream', sheets: sheets.map((s) => ({ name: s.name, columns: s.columns, types: typesOf(s), rowCount: s.rows.length })) };
  }
  const textLike = /\.(txt|md|json|xml|html?|log|ya?ml|srt|js|css|sql)$/i.test(name);
  if (buffer.length && decodeText(buffer, textLike) !== null) return { kind: 'text', mime: 'application/octet-stream' };
  return { kind: 'other', mime: 'application/octet-stream' };
}

export async function previewFile(meta, buffer) {
  if (meta.kind === 'table') {
    const sheets = await readTable(meta.name, buffer);
    return { sheets: sheets.map((s) => ({ name: s.name, columns: s.columns, types: typesOf(s), rowCount: s.rows.length, rows: s.rows.slice(0, PREVIEW_ROWS) })) };
  }
  if (meta.kind === 'text') {
    const text = decodeText(buffer, true);
    return { text: text.slice(0, PREVIEW_CHARS), truncated: text.length > PREVIEW_CHARS };
  }
  return {};
}
