import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ARABIC_ONLY, createLanguage } from '../domain/lang/index.js';
import { readJson, withLock, writeJson } from './json-store.js';

const DICTIONARY = path.join(import.meta.dirname, '../domain/lang/en.json');
let english = null;
const inEnglish = () => (english ??= readFile(DICTIONARY, 'utf8').then((t) => createLanguage(JSON.parse(t)), (err) => { english = null; throw err; }));

/** What belongs to the whole application: the public address of the hooks, and the language of the interface. */
export function createSettings(dataDir) {
  const file = path.join(dataDir, 'settings.json');
  const get = async () => ({ publicUrl: '', language: null, ...(await readJson(file)) });
  return {
    get,
    set: (change) => withLock('settings', async () => { const next = { ...(await get()), ...change }; await writeJson(file, next); return next; }),
    /** The dictionary of the chosen language. Runs that start by themselves have no page to ask. */
    words: async (language) => ((language ?? (await get()).language) === 'en' ? inEnglish() : ARABIC_ONLY),
  };
}
