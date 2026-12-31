import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { invalid, notFound } from '../domain/errors.js';
import { hasHook, triggerMissing, TRIGGERS } from '../domain/triggers.js';
import { assertId, listIds, readJson, withLock, writeJson } from './json-store.js';

const MAX_EVENTS = 200;
const hash = (text) => createHash('sha256').update(text).digest('hex');
export const matches = (given, stored) => typeof given === 'string' && Boolean(stored) && timingSafeEqual(Buffer.from(hash(given)), Buffer.from(stored));
export const hashOf = hash;

/** What starts workflows. Only the fingerprint of a key is stored, so the key itself is shown once. */
export function createTriggers(repo) {
  const dirOf = (pid) => path.join(repo.projectDir(pid), 'triggers');
  const fileOf = (pid, id) => path.join(dirOf(pid), `${assertId(id)}.json`);
  const eventsFile = (pid, id) => path.join(dirOf(pid), `${assertId(id)}.events.json`);
  const read = (pid, id) => readJson(fileOf(pid, id));
  const get = async (pid, id) => (await read(pid, id)) ?? Promise.reject(notFound('المشغّل'));
  const view = ({ keyHash, ...t }) => ({ ...t, hasKey: Boolean(keyHash) });
  const newKey = () => `agx_${randomBytes(32).toString('base64url')}`;

  async function check(pid, t) {
    await repo.getWorkflow(pid, t.wid);
    const missing = triggerMissing(t, t.wid);
    if (missing) throw invalid(`${missing}.`);
    if (t.kind === 'schedule') { try { new Intl.DateTimeFormat('en', { timeZone: t.settings.zone || 'UTC' }); } catch { throw invalid('المنطقة الزمنية غير معروفة.'); } }
    if (t.kind === 'workflow') await repo.getWorkflow(pid, t.settings.workflowId);
  }

  return {
    get, view,
    async all(pid) { return (await Promise.all((await listIds(dirOf(pid))).map((id) => read(pid, id)))).filter(Boolean); },
    async create(pid, fields) {
      await check(pid, fields);
      const key = hasHook(fields.kind) ? newKey() : null;
      const trigger = { id: randomUUID(), ...fields, keyHash: key && hash(key), createdAt: new Date().toISOString() };
      await writeJson(fileOf(pid, trigger.id), trigger);
      return { ...view(trigger), key };
    },
    async update(pid, id, fields) {
      const before = await get(pid, id);
      const next = { ...before, ...fields, kind: before.kind, wid: before.wid };
      await check(pid, next);
      await writeJson(fileOf(pid, id), next);
      return view(next);
    },
    async renewKey(pid, id) {
      const trigger = await get(pid, id);
      if (!hasHook(trigger.kind)) throw invalid('هذا المشغّل لا يحتاج مفتاحاً.');
      const key = newKey();
      await writeJson(fileOf(pid, id), { ...trigger, keyHash: hash(key) });
      return { key };
    },
    async remove(pid, id) {
      await get(pid, id);
      await rm(fileOf(pid, id));
      await rm(eventsFile(pid, id), { force: true });
    },
    events: async (pid, id) => (await readJson(eventsFile(pid, id))) ?? [],
    /** Changes the list of events, newest first. A deleted trigger stays deleted. */
    editEvents: (pid, id, change) => withLock(`events:${id}`, async () => {
      if (!(await read(pid, id))) return [];
      const next = change((await readJson(eventsFile(pid, id))) ?? []).slice(0, MAX_EVENTS);
      await writeJson(eventsFile(pid, id), next);
      return next;
    }),
    nameOf: (t) => t.name || TRIGGERS[t.kind].name,
  };
}
