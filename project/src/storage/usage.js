// Tokens used by real models, one line per answer. Kept apart from the runs, so deleting a run does not change the bill.
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { listIds, readJson, withLock } from './json-store.js';

const keyOf = (rid, nodeId, startedAt) => `${rid}/${nodeId}/${startedAt}`;
/** The line for one attempt of a card, or null when no real model answered. */
export function entryOf(run, wid, node, attempt) {
  if (!attempt.usage || !attempt.model) return null;
  const { input, output } = attempt.usage;
  return {
    key: keyOf(run.id, node.id, attempt.startedAt), at: attempt.startedAt, kind: node.branches ? 'condition' : 'agent', wid, workflow: run.workflow.name, rid: run.id,
    nodeId: node.id, node: node.name, model: attempt.model.id, modelName: attempt.model.name, via: attempt.model.via ?? 'api', input, output, cost: attempt.cost ?? 0,
    components: attempt.components.filter((c) => c.name).map((c) => c.name), trigger: run.trigger?.name ?? null, failed: Boolean(attempt.error),
  };
}

export function createUsage(repo) {
  const fileOf = (pid) => path.join(repo.projectDir(pid), 'usage.jsonl');
  const read = async (pid) => { try { return await readFile(fileOf(pid), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; } };

  /** Runs made before this record existed are read once. */
  async function fromRuns(pid) {
    const lines = [];
    for (const wid of await listIds(path.join(repo.projectDir(pid), 'workflows'))) {
      const dir = path.join(repo.workflowDir(pid, wid), 'runs');
      for (const rid of await listIds(dir)) {
        const run = await readJson(path.join(dir, `${rid}.json`));
        for (const node of run ? [...run.workflow.agents, ...(run.workflow.conditions ?? [])] : []) {
          // Results carried over from an earlier run were counted there.
          if (run.only && run.seed && node.id !== run.only) continue;
          for (const attempt of run.steps[node.id]?.attempts ?? []) { const e = entryOf(run, wid, node, attempt); if (e) lines.push(e); }
        }
      }
    }
    return lines;
  }
  const ensure = async (pid) => {
    const text = await read(pid);
    if (text !== null) return text;
    const lines = (await fromRuns(pid)).map((e) => `${JSON.stringify(e)}\n`).join('');
    await writeFile(fileOf(pid), lines, { mode: 0o600 });
    return lines;
  };
  async function entries(pid) {
    await repo.getProject(pid);
    const text = await withLock(`usage:${pid}`, () => ensure(pid));
    const seen = new Map();
    for (const line of text.split('\n')) { if (!line) continue; try { const e = JSON.parse(line); seen.set(e.key, e); } catch { /* a line cut by a power loss */ } }
    return [...seen.values()];
  }

  const empty = () => ({ calls: 0, input: 0, output: 0, cost: 0, billed: 0 });
  const add = (sum, e) => {
    sum.calls += 1;
    for (const k of ['input', 'output', 'cost']) sum[k] += e[k] ?? 0;
    if (e.via === 'api') sum.billed += e.cost;
    return sum;
  };
  const groupBy = (list, keys, about) => {
    const groups = new Map();
    for (const e of list) for (const key of keys(e)) { if (!groups.has(key)) groups.set(key, { key, ...about(e, key), ...empty() }); add(groups.get(key), e); }
    return [...groups.values()].sort((a, b) => b.input + b.output - a.input - a.output);
  };

  return {
    record: (pid, entry) => withLock(`usage:${pid}`, async () => { await ensure(pid); await appendFile(fileOf(pid), `${JSON.stringify(entry)}\n`, { mode: 0o600 }); }),

    /** `from` and `to` are days in the reader's zone. */
    async report(pid, { from = '', to = '', wid, zone = 'UTC' }) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' });
      const all = (await entries(pid)).map((e) => ({ ...e, day: day.format(new Date(e.at)) }));
      const list = all.filter((e) => (!wid || e.wid === wid) && (!from || e.day >= from) && (!to || e.day <= to));
      const names = new Map((await repo.listWorkflows(pid)).map((w) => [w.id, w.name]));
      return {
        total: list.reduce(add, empty()), runs: new Set(list.map((e) => e.rid).filter(Boolean)).size,
        days: groupBy(list, (e) => [e.day], () => ({})).sort((a, b) => a.key.localeCompare(b.key)),
        workflows: groupBy(list, (e) => [e.wid ?? 'draft'], (e) => ({ name: e.wid ? names.get(e.wid) ?? e.workflow : null, deleted: Boolean(e.wid) && !names.has(e.wid) })),
        nodes: groupBy(list.filter((e) => e.nodeId), (e) => [e.nodeId], (e) => ({ name: e.node, kind: e.kind, workflow: names.get(e.wid) ?? e.workflow })),
        // A component spends nothing itself; what it brings is read by its agent. So this is the use of the agents that had it.
        components: groupBy(list.filter((e) => e.nodeId), (e) => [...new Set(e.components)].map((c) => `${e.nodeId}/${c}`), (e, key) => ({ name: key.slice(key.indexOf('/') + 1), node: e.node, workflow: names.get(e.wid) ?? e.workflow })),
        models: groupBy(list, (e) => [`${e.model}/${e.via}`], (e) => ({ name: e.modelName, via: e.via })),
      };
    },
    async totals(pid) { return Object.fromEntries(groupBy(await entries(pid), (e) => [e.wid ?? 'draft'], () => ({})).map((g) => [g.key, g])); },
  };
}
