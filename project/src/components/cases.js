// Saved cases: a tool, the inputs it had, and the result the user accepted. They show when a later edit changes a result.
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { runComponent } from './run.js';
import { trialTables } from './trial.js';
import { isData } from '../domain/components.js';
import { invalid, notFound } from '../domain/errors.js';
import { readsOf } from '../domain/tables.js';
import { assertId, listIds, readJson, writeJson } from '../storage/json-store.js';

const MAX_CASES = 20;
const MAX_SHOWN = 5;
const show = (v) => (v === null || v === undefined || v === '' ? 'فارغ' : String(v));

/** What changed between two outputs, in words. */
export function differences(before, after) {
  if (before.type === 'text') return before.text === after.text ? [] : ['النص الناتج تغيّر'];
  const found = [];
  const gone = before.columns.filter((c) => !after.columns.includes(c));
  const added = after.columns.filter((c) => !before.columns.includes(c));
  if (gone.length) found.push(`أعمدة اختفت: ${gone.join('، ')}`);
  if (added.length) found.push(`أعمدة جديدة: ${added.join('، ')}`);
  if (before.rowCount !== after.rowCount) found.push(`عدد الصفوف: ${after.rowCount} بدل ${before.rowCount}`);
  let more = 0;
  before.rows.slice(0, after.rows.length).forEach((row, i) => before.columns.forEach((c, j) => {
    const k = after.columns.indexOf(c);
    if (k < 0 || row[j] === after.rows[i][k]) return;
    if (found.length < MAX_SHOWN) found.push(`الصف ${i + 1}، «${c}»: ${show(after.rows[i][k])} بدل ${show(row[j])}`); else more += 1;
  }));
  if (more) found.push(`واختلافات أخرى: ${more}`);
  return found;
}

/** The components this one reads from, directly or not, itself left out. */
function sourcesOf(component, related) {
  const found = new Map();
  const queue = [component];
  while (queue.length) {
    for (const { ref } of readsOf(queue.shift())) {
      const next = related.find((c) => c.id === ref.id);
      if (next && next.id !== component.id && !found.has(next.id)) { found.set(next.id, next); queue.push(next); }
    }
  }
  return [...found.values()];
}

/** False when the component now reads from a component that this case never saw. */
const known = (saved, component) => readsOf(component).every(({ ref }) => saved.inputs.reads.includes(ref.id));

export function createCases({ repo, files, connections, scripts }) {
  const dirOf = ({ pid, wid }) => path.join(repo.workflowDir(pid, wid), 'cases');
  const fileOf = (key, id) => path.join(dirOf(key), `${assertId(id)}.json`);
  const get = async (key, id) => (await readJson(fileOf(key, id))) ?? Promise.reject(notFound('الحالة'));
  const summary = ({ id, componentId, name, createdAt }) => ({ id, componentId, name, createdAt });
  async function all(key) {
    await repo.getWorkflow(key.pid, key.wid);
    const cases = await Promise.all((await listIds(dirOf(key))).map((id) => readJson(fileOf(key, id))));
    return cases.filter(Boolean).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** The result, and a digest of all of it: what is kept for display is only its first rows. */
  async function work({ pid }, component, { related, replies, outputs }, offline) {
    const tables = trialTables({ pid, files, connections, related, outputs, replies, offline, scripts });
    const { status, message, output } = await runComponent(component, { pid, live: false, files, connections, tables });
    if (status === 'error') return { error: message };
    const whole = component.type === 'template' ? output.text : await tables.compute(component).then((t) => [t.columns, t.rows]);
    return { output, digest: createHash('sha256').update(JSON.stringify(whole)).digest('hex') };
  }

  return {
    list: async (key) => (await all(key)).map(summary),

    async save(key, { name, component, related, outputs = [] }) {
      if (!isData(component)) throw invalid('تُحفظ الحالات لأدوات البيانات والنصوص فقط، لأن نتائج غيرها تتغير من نفسها.');
      if ((await all(key)).filter((c) => c.componentId === component.id).length >= MAX_CASES) throw invalid(`الحد ${MAX_CASES} حالة لكل مكوّن. احذف حالة قديمة أولاً.`);
      const sources = sourcesOf(component, related);
      const read = [component, ...sources].flatMap(readsOf).map((r) => r.ref.id);
      const inputs = { related: sources, outputs: outputs.filter((a) => read.includes(a.id)), reads: readsOf(component).map((r) => r.ref.id), replies: {} };
      const { error, ...expected } = await work(key, component, inputs, false);
      if (error) throw invalid(`لا تُحفظ تجربة فيها خطأ: ${error}`);
      const saved = { id: randomUUID(), componentId: component.id, name: name.trim() || 'حالة', createdAt: new Date().toISOString(), inputs, expected };
      await writeJson(fileOf(key, saved.id), saved);
      return summary(saved);
    },

    /** Works on the inputs each case was saved with, so only this component's own settings can change the result. */
    async check(key, component) {
      const mine = (await all(key)).filter((c) => c.componentId === component.id);
      return Promise.all(mine.map(async (c) => {
        const now = await work(key, component, c.inputs, true);
        const pass = !now.error && now.digest === c.expected.digest;
        const changes = pass ? [] : now.error ? [now.error] : differences(c.expected.output, now.output);
        if (now.error && !known(c, component)) changes.push('المكوّن يقرأ الآن من مصدر لم يكن في هذه الحالة. احذفها واحفظ حالة جديدة.');
        return { ...summary(c), pass, changes: changes.length || pass ? changes : ['اختلفت صفوف بعد أول 100 صف'] };
      }));
    },

    /** The changed result is what the user wants now. */
    async accept(key, id, component) {
      const saved = await get(key, id);
      if (saved.componentId !== component.id) throw invalid('هذه الحالة لمكوّن آخر.');
      const { error, ...expected } = await work(key, component, saved.inputs, true);
      if (error) throw invalid(error);
      await writeJson(fileOf(key, id), { ...saved, expected });
      return summary(saved);
    },

    async remove(key, id) {
      await get(key, id);
      await repo.removeFile(fileOf(key, id));
    },
  };
}
