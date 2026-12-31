import { zip } from '@domain/zip.js';
import { fileUrl } from './resources.js';

export function saveBlob(blob, name) {
  const href = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
/** One file as it is; several as a ZIP. `files` is [{ name, data: Uint8Array }]. */
export function saveFiles(files, zipName) {
  if (files.length === 1) saveBlob(new Blob([files[0].data]), files[0].name);
  else saveBlob(new Blob([zip(files)], { type: 'application/zip' }), zipName);
}
/** The files of a saved folder as [{ name, data }]. One that was deleted since is left out. */
export async function folderFiles(pid, { files }) {
  const all = [];
  for (const f of files) { const res = await fetch(fileUrl(pid, f.id)); if (res.ok) all.push({ name: f.name, data: new Uint8Array(await res.arrayBuffer()) }); }
  if (!all.length) throw new Error('صور هذا المجلد حُذفت من ملفات المشروع.');
  return all;
}
export const folderZip = async (pid, output) => new Blob([zip(await folderFiles(pid, output))], { type: 'application/zip' });
