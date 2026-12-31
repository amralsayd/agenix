import { invalid } from '../domain/errors.js';
import { fileName } from '../domain/zip.js';
import { fetchUrl } from '../net/fetcher.js';
import { describeFile } from '../storage/file-content.js';

const MAX_FILES = 100;
const MAX_ONE = 10 * 1024 * 1024;
const MAX_ALL = 100 * 1024 * 1024;
const TYPES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

/** The name a picture has on its site, with the ending that fits what it really is. */
function nameOf(url, mime, taken) {
  let last = new URL(url).pathname.split('/').filter(Boolean).at(-1) ?? '';
  try { last = decodeURIComponent(last); } catch { /* kept as written */ }
  return fileName(last.replace(/\.(jpe?g|png|gif|webp|avif|svg)$/i, '') || 'صورة', TYPES[mime], taken);
}

/**
 * Downloads pictures by the links in a table, into one folder of the project. It only reads from the web, so it asks for no approval.
 * `links` says which links may be opened: { known(url), hosts }. While designing there is none, and nothing is downloaded.
 */
export async function runSave({ name, table, column }, { pid, files, tables, links }) {
  const { columns, rows } = await tables.tableOf(table);
  if (!columns.includes(column)) throw invalid(`العمود «${column}» غير موجود. الأعمدة المتاحة: ${columns.join('، ')}.`);
  const folder = name.trim();
  const all = [...new Set(rows.map((r) => String(r[column] ?? '').trim()).filter(Boolean))];
  const done = (status, message, saved = [], failed = []) => ({ status, message, output: { type: 'folder', name: folder, files: saved, failed, text: [`المجلد «${folder}». عدد الصور المحفوظة: ${saved.length}`, ...saved.map((f) => `- ${f.name}`), ...failed.map((f) => `- لم تُحفظ: ${f.url}`)].join('\n') } });
  if (!links) return { status: 'ok', message: `عدد الصور التي ستُحفظ عند التشغيل: ${Math.min(all.length, MAX_FILES)}. لم يُنزَّل شيء هنا.`, output: null };
  if (!all.length) return done('note', 'لا توجد صور لحفظها، لأن الجدول بلا روابط.');

  const wanted = all.slice(0, MAX_FILES);
  const got = new Map();
  const failed = [];
  let size = 0;
  let at = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = at++; i < wanted.length; i = at++) {
      const url = wanted[i];
      try {
        if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw invalid('ليس رابطاً صحيحاً.');
        if (!links.known(url)) throw invalid('الرابط كتبه النموذج ولم يظهر في الصفحة، فلم يُفتح.');
        if (size >= MAX_ALL) throw invalid('تجاوز مجموع الصور 100MB.');
        const res = await fetchUrl(url, { publicOnly: !links.hosts.includes(new URL(url).hostname), max: MAX_ONE, headers: { 'user-agent': 'Mozilla/5.0 (compatible; Agenix)', accept: 'image/png,image/jpeg,image/webp,image/gif' } });
        if (res.status >= 400) throw invalid(`الموقع رد بالرمز ${res.status}.`);
        const { kind, mime } = await describeFile('x', res.buffer);
        if (kind !== 'image') throw invalid('ما وصل ليس صورة PNG أو JPG أو GIF أو WebP.');
        size += res.buffer.length;
        got.set(i, { url, mime, buffer: res.buffer });
      } catch (err) {
        if (!err.statusCode) throw err;
        failed.push({ url: url.slice(0, 500), reason: err.message });
      }
    }
  }));
  if (!got.size) { const err = invalid(`لم تُحفظ أي صورة. ${failed[0].reason}`); err.output = done('error', '', [], failed).output; throw err; }
  const taken = new Set();
  const uploads = [...got].sort((a, b) => a[0] - b[0]).map(([, g]) => ({ name: nameOf(g.url, g.mime, taken), buffer: g.buffer, archive: folder }));
  const saved = await files.save(pid, uploads);
  const remarks = [failed.length && `صور لم تُحفظ: ${failed.length}`, all.length > MAX_FILES && `حُفظت أول ${MAX_FILES} صورة فقط`].filter(Boolean);
  return done(remarks.length ? 'note' : 'ok', `${[`عدد الصور المحفوظة: ${saved.length}`, ...remarks].join('. ')}.`, saved, failed);
}
