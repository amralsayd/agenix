import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function assertId(id) {
  if (!UUID.test(id)) throw new Error(`Invalid id: ${id}`);
  return id;
}

/** Returns null when the file does not exist; a corrupt file is an error, never "missing". */
export async function readJson(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  return JSON.parse(text);
}

/** Atomic: readers see the old document or the new one, never half of one. */
export async function writeJson(file, value) {
  const dir = path.dirname(file);
  await mkdir(dir, { recursive: true });
  const temp = path.join(dir, `.${path.basename(file)}.${randomUUID()}.tmp`);
  try {
    const handle = await open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(value, null, 2));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, file);
  } catch (err) {
    await rm(temp, { force: true });
    throw err;
  }
}

/** Ids stored in a folder: sub-folders and `<id>.json` files; anything else is ignored. */
export async function listIds(dir) {
  try {
    const names = await readdir(dir);
    return names.map((n) => n.replace(/\.json$/, '')).filter((n) => UUID.test(n));
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
}

const tails = new Map();

/** Runs tasks with the same key one after another, so read-then-write is safe. */
export async function withLock(key, task) {
  const previous = tails.get(key) ?? Promise.resolve();
  const current = previous.then(task, task);
  const tail = current.catch(() => {});
  tails.set(key, tail);
  try {
    return await current;
  } finally {
    if (tails.get(key) === tail) tails.delete(key);
  }
}
