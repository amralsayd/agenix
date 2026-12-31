// Pure workflow-graph rules, shared by the server and the web client.
// A node is an agent or a condition. A source is a node id, or `conditionId/branchId` for one path of a condition.
import { byScript, byTool, workerOf } from './script.js';
import { catalogueFor, componentMissing, sendsData } from './components.js';
import { branchesOf, branchLabel } from './conditions.js';
import { outputMissing } from './output.js';

export const INPUT_ID = 'input';
export const REPORT_ID = 'report';

export const nodesOf = (workflow) => [...workflow.agents, ...workflow.conditions];
export const isCondition = (node) => Array.isArray(node?.branches);
export const nodeOf = (source) => source.split('/')[0];
export const branchOf = (source) => source.split('/')[1] ?? null;
export const sourcesOf = (node) => [...(node.inputs.initial ? [INPUT_ID] : []), ...node.inputs.agentIds];
const readsFrom = (node, id) => node.inputs.agentIds.some((s) => nodeOf(s) === id);

/** How a source is called wherever it is shown. */
export function sourceName(workflow, source) {
  if (source === INPUT_ID) return 'المدخل الأولي';
  if (source === REPORT_ID) return 'التقرير النهائي';
  const node = nodesOf(workflow).find((n) => n.id === nodeOf(source));
  if (!node) return 'محذوف';
  if (!isCondition(node)) return node.name || 'وكيل بلا اسم';
  const name = node.name || 'شرط بلا اسم';
  return branchOf(source) ? `${name}: ${branchLabel(node, branchOf(source))}` : name;
}

/** Execution order: dependencies first, ties broken by insertion order. Null when there is a cycle. */
export function executionOrder(nodes) {
  const done = new Set();
  const order = [];
  while (order.length < nodes.length) {
    const next = nodes.find((n) => !done.has(n.id) && n.inputs.agentIds.every((s) => done.has(nodeOf(s))));
    if (!next) return null;
    done.add(next.id);
    order.push(next.id);
  }
  return order;
}

/** Everything that depends on `id`, directly or not. */
export function downstreamOf(nodes, id) {
  const found = new Set();
  const queue = [id];
  while (queue.length) {
    const current = queue.shift();
    for (const n of nodes) {
      if (readsFrom(n, current) && !found.has(n.id)) {
        found.add(n.id);
        queue.push(n.id);
      }
    }
  }
  return found;
}

/** Everything `node` depends on, directly or not. */
export function upstreamOf(nodes, node) {
  const found = new Set();
  const queue = [node];
  while (queue.length) {
    for (const s of queue.shift().inputs.agentIds) {
      const source = nodes.find((n) => n.id === nodeOf(s));
      if (source && !found.has(source.id)) { found.add(source.id); queue.push(source); }
    }
  }
  return found;
}

/** Why `source → target` cannot be linked, or null when it can. */
export function linkProblem(nodes, source, target) {
  if (target === INPUT_ID) return 'المدخل الأولي هو البداية، ولا يستقبل من وكيل.';
  if (target === REPORT_ID) return 'التقرير يجمع كل المخرجات تلقائياً، ولا يحتاج إلى ربط.';
  if (source === REPORT_ID) return 'التقرير هو النهاية، ولا يخرج منه خط.';
  const from = nodeOf(source);
  if (from === target) return 'لا يمكن ربط البطاقة بنفسها.';
  const node = nodes.find((n) => n.id === target);
  const origin = nodes.find((n) => n.id === from);
  if (!node || (source !== INPUT_ID && !origin)) return 'هذه البطاقة لم تعد موجودة.';
  if (isCondition(origin) && !branchesOf(origin).some((b) => b.id === branchOf(source))) return 'اسحب الخط من أحد مسارات الشرط.';
  if (sourcesOf(node).includes(source)) return 'هذا الربط موجود من قبل.';
  if (source !== INPUT_ID && downstreamOf(nodes, target).has(from)) {
    return 'هذا الربط يصنع دائرة: كل بطاقة ستنتظر الأخرى ولن تبدأ أي منهما.';
  }
  return null;
}

/** What an agent still needs before it can run. */
export function missingIn(agent) {
  const missing = [];
  if (!agent.name.trim()) missing.push('الاسم');
  if (byTool(agent)) { if (!workerOf(agent)) missing.push(byScript(agent) ? 'سكربت ينفّذ عمله' : 'آلية تنفّذ عمله'); } else if (!agent.systemPrompt.trim()) missing.push('التعليمات');
  if (sourcesOf(agent).length === 0 && !agent.components.some((c) => !sendsData(c))) missing.push('مدخل واحد على الأقل');
  missing.push(...outputMissing(agent));
  for (const c of agent.components) {
    if (componentMissing(c)) missing.push(c.type === 'script' && componentMissing({ ...c, config: { ...c.config, approved: true } }) === null ? 'اعتماد السكربت' : `إعداد «${catalogueFor(c).name}»`);
  }
  return missing;
}

/** Equal settings, wherever the cards stand on the board and in whatever order the settings were stored. */
const settings = (v) => (Array.isArray(v) ? v.map(settings) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter((k) => k !== 'position' && v[k] !== undefined).sort().map((k) => [k, settings(v[k])])) : v);
export const sameSettings = (a, b) => JSON.stringify(settings(a)) === JSON.stringify(settings(b));
export const sameDesign = (a, b) => ['input', 'agents', 'conditions'].every((k) => sameSettings(a[k], b[k]));

/** Structural problems that must never reach the disk. */
export function structureProblem({ agents, conditions }) {
  const nodes = [...agents, ...conditions];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (byId.size !== nodes.length) return 'توجد بطاقتان بالمعرّف نفسه.';
  for (const n of nodes) {
    const label = n.name.trim() || 'بلا اسم';
    const { agentIds, initial } = n.inputs;
    if (new Set(agentIds).size !== agentIds.length) return `«${label}» مربوط بالمصدر نفسه مرتين.`;
    for (const s of agentIds) {
      const origin = byId.get(nodeOf(s));
      const known = origin && (isCondition(origin) ? branchesOf(origin).some((b) => b.id === branchOf(s)) : branchOf(s) === null);
      if (!known) return `«${label}» مربوط بوكيل أو مسار غير موجود.`;
    }
    if (isCondition(n)) {
      if (agentIds.length + (initial ? 1 : 0) > 1) return `الشرط «${label}» يقبل مدخلاً واحداً.`;
      if (new Set(n.branches.map((b) => b.id)).size !== n.branches.length) return `الشرط «${label}» فيه مساران بالمعرّف نفسه.`;
    }
  }
  if (!executionOrder(nodes)) return 'الروابط تصنع دائرة، فلا يمكن تحديد من يبدأ.';
  return null;
}
