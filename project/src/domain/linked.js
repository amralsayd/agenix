// A workflow used as a component of another one: what it asks for, what it hands over, and which workflows it leads to.
// Shared by server and web client. `others` is always the list of the project's workflows.
import { bySelf } from './browser.js';
import { downstreamOf, nodesOf } from './graph.js';
import { isShaped, outputColumns, outputOf } from './output.js';
import { workerOf } from './script.js';

export const linksIn = (workflow) => workflow.agents.flatMap((agent) => agent.components.filter((c) => c.type === 'workflow').map((component) => ({ agent, component })));
/** Ids of the workflows it uses directly, each once. */
export const usedWorkflows = (workflow) => [...new Set(linksIn(workflow).map((l) => l.component.config.workflowId).filter(Boolean))];

/** Agents at the end of a workflow: nobody works on their result, so it is what the workflow hands over. */
export const resultAgents = (workflow) => workflow.agents.filter((a) => { const later = downstreamOf(nodesOf(workflow), a.id); return !workflow.agents.some((x) => later.has(x.id)); });

const savesFiles = (c) => c.type === 'save' || bySelf(c) || (['script', 'workflow'].includes(c.type) && c.config.output === 'folder');
function shapeOf(agent) {
  if (isShaped(agent)) return outputOf(agent).kind === 'choice' ? { output: 'text', columns: [] } : { output: 'table', columns: outputColumns(agent) };
  const worker = workerOf(agent);
  if (worker?.config.output === 'table') return { output: 'table', columns: worker.config.columns };
  return { output: agent.components.some(savesFiles) ? 'folder' : 'text', columns: [] };
}
/** What a workflow hands over: { output: table | folder | text, columns }. Results of different kinds are joined as text. */
export function resultShape(workflow, ends = resultAgents(workflow)) {
  const shapes = ends.map(shapeOf);
  return shapes.length && shapes.every((s) => JSON.stringify(s) === JSON.stringify(shapes[0])) ? shapes[0] : { output: 'text', columns: [] };
}

/** The files a workflow asks its operator for. */
export const asksOf = (workflow) => workflow.agents.flatMap((agent) => agent.components.filter((c) => c.type === 'ask').map((c) => ({ id: c.id, label: c.config.label, accept: c.config.accept, multiple: c.config.multiple, required: c.config.required, agent: agent.name })));

/** Every workflow reached from this one, directly or through others, each once. */
export function reachedFrom(workflow, others) {
  const found = [];
  const queue = usedWorkflows(workflow);
  while (queue.length) {
    const id = queue.shift();
    const next = others.find((w) => w.id === id);
    if (!next || next.id === workflow.id || found.includes(next)) continue;
    found.push(next);
    queue.push(...usedWorkflows(next));
  }
  return found;
}
/** Whether using `id` inside `wid` would make a workflow work inside itself. */
export function wouldLoop(id, wid, others) {
  const target = others.find((w) => w.id === id);
  return id === wid || Boolean(target && [target, ...reachedFrom(target, others)].some((w) => w.id === wid || usedWorkflows(w).includes(target.id)));
}
