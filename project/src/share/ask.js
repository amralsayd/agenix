// One question to Claude outside a run, answered as JSON, and counted with the rest of the project's use.
import { viaOf } from '../domain/ai.js';
import { invalid } from '../domain/errors.js';
import { costOf, NO_KEY, readUsage } from '../providers/claude.js';

/** Checks that Claude can be asked, then returns the function that asks. It gives the parsed answer, null when it is not JSON, or undefined when nobody waits any more. */
export async function prepareAsk({ repo, config, claude, bridge, usage }, pid, { model, effort, via }, refusal, about = { wid: null, workflow: '' }) {
  const project = await repo.getProject(pid);
  const chosen = config.models.find((m) => m.id === model);
  if (!chosen?.external) throw invalid(refusal);
  const way = viaOf({ via }, project);
  if (way === 'api' && !claude) throw invalid(NO_KEY);
  const provider = way === 'api' ? claude : bridge;
  return { project, chosen, async ask({ system, text, schema }, { watching, heard = () => {} }) {
    let answer = '';
    const spent = { usage: null, cost: 0, startedAt: new Date().toISOString() };
    try {
      for await (const part of provider.stream({ model: chosen.id, effort, maxTokens: chosen.maxTokens, system, content: [{ type: 'text', text }], format: { type: 'json_schema', schema } })) {
        if (!watching()) return undefined; // leaving the page also stops Claude
        if (part.restart) answer = '';
        if (part.usage) { spent.usage = readUsage(spent.usage, part.usage); spent.cost = part.cost ?? costOf(chosen, spent.usage); }
        if (typeof part !== 'string') continue;
        answer += part;
        heard(answer);
      }
    } finally {
      if (spent.usage) await usage?.record(pid, { key: `draft/${spent.startedAt}`, at: spent.startedAt, kind: 'draft', ...about, rid: null, nodeId: null, node: '', model: chosen.id, modelName: chosen.name, via: way, ...spent.usage, cost: spent.cost, components: [], trigger: null, failed: false });
    }
    try { return JSON.parse(answer); } catch { return null; }
  } };
}
