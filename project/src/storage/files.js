import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import { invalid, notFound } from '../domain/errors.js';
import { describeFile, isZip } from './file-content.js';
import { assertId, listIds, readJson, writeJson } from './json-store.js';

const MB = 1024 * 1024;
/** A SQLite database says so in its first bytes. */
export const isSqlite = (buffer) => buffer.toString('latin1', 0, 15) === 'SQLite format 3';
export const LIMITS = { file: 10 * MB, archive: 50 * MB, unpacked: 100 * MB, entries: 200 };

const isJunk = (name) => name.endsWith('/') || name.startsWith('__MACOSX/') || /(^|\/)(\.DS_Store|Thumbs\.db)$/.test(name);

/** Reads a zip fully in memory. Entry names are only labels, never paths, so they cannot escape anywhere. */
export async function unzip(buffer, archiveName) {
  let zip;
  try {
    zip = await yauzl.fromBufferPromise(buffer, { lazyEntries: true });
  } catch {
    throw invalid(`«${archiveName}» ملف مضغوط تالف أو غير مدعوم. الصيغة المدعومة هي ZIP.`);
  }
  return new Promise((resolve, reject) => {
    const files = [];
    let total = 0;
    const fail = (message) => { zip.close(); reject(invalid(message)); };
    zip.on('error', () => fail(`«${archiveName}» ملف مضغوط تالف.`));
    zip.on('end', () => resolve(files));
    zip.on('entry', (entry) => {
      if (isJunk(entry.fileName)) return zip.readEntry();
      if (entry.isEncrypted()) return fail(`«${archiveName}» محمي بكلمة مرور. ارفع نسخة غير محمية.`);
      total += entry.uncompressedSize;
      if (files.length >= LIMITS.entries) return fail(`«${archiveName}» يحوي أكثر من ${LIMITS.entries} ملف.`);
      if (entry.uncompressedSize > LIMITS.file) return fail(`«${entry.fileName}» داخل «${archiveName}» أكبر من 10MB.`);
      if (total > LIMITS.unpacked) return fail(`محتوى «${archiveName}» بعد الفك أكبر من 100MB.`);
      // yauzl stops the stream when an entry inflates past its declared size, so the checks above hold.
      zip.openReadStream(entry, (err, stream) => {
        if (err) return fail(`تعذّر فك «${entry.fileName}».`);
        const chunks = [];
        stream.on('data', (c) => chunks.push(c));
        stream.on('error', () => fail(`تعذّر فك «${entry.fileName}».`));
        stream.on('end', () => { files.push({ name: entry.fileName, buffer: Buffer.concat(chunks) }); zip.readEntry(); });
      });
    });
    zip.readEntry();
  });
}

export function createFiles(repo) {
  const dirOf = (pid) => path.join(repo.projectDir(pid), 'files');
  const metaFile = (pid, id) => path.join(dirOf(pid), `${assertId(id)}.json`);
  const dataFile = (pid, id) => path.join(dirOf(pid), `${assertId(id)}.data`);

  async function get(pid, id) {
    return (await readJson(metaFile(pid, id))) ?? Promise.reject(notFound('الملف'));
  }

  return {
    get,
    read: (pid, id) => readFile(dataFile(pid, id)),
    /** For a database, which is worked on in place. */
    pathOf: dataFile,
    async measure(pid, id) { const meta = await get(pid, id); await writeJson(metaFile(pid, id), { ...meta, size: (await stat(dataFile(pid, id))).size }); },

    async list(pid) {
      await repo.getProject(pid);
      const files = await Promise.all((await listIds(dirOf(pid))).map((id) => readJson(metaFile(pid, id))));
      return files.filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name));
    },

    /** All or nothing: every upload is checked and described before the first byte is stored. */
    async save(pid, uploads) {
      await repo.getProject(pid);
      const ready = [];
      for (const { name, buffer, archive = null } of uploads) {
        if (isZip(buffer) && !/\.(xlsx|docx|pptx)$/i.test(name)) {
          const inner = await unzip(buffer, name);
          if (!inner.length) throw invalid(`«${name}» فارغ.`);
          ready.push(...inner.map((f) => ({ ...f, archive: name })));
        } else {
          if (buffer.length > (isSqlite(buffer) ? LIMITS.archive : LIMITS.file)) throw invalid(`«${name}» أكبر من ${isSqlite(buffer) ? 50 : 10}MB.`);
          ready.push({ name, buffer, archive });
        }
      }
      const described = [];
      for (const f of ready) described.push({ ...f, info: await describeFile(f.name, f.buffer) });
      await mkdir(dirOf(pid), { recursive: true });
      const saved = [];
      for (const { name, buffer, archive, info } of described) {
        const meta = { id: randomUUID(), name, archive, size: buffer.length, ...info, createdAt: new Date().toISOString() };
        await writeFile(dataFile(pid, meta.id), buffer, { mode: 0o600 });
        await writeJson(metaFile(pid, meta.id), meta);
        saved.push(meta);
      }
      return saved;
    },

    async remove(pid, id) {
      await get(pid, id);
      await rm(metaFile(pid, id));
      await rm(dataFile(pid, id), { force: true });
    },
  };
}
