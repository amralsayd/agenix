// Rules of a run, shared by the server and the web client.
import { viaOf } from './ai.js';
import { bySelf } from './browser.js';
import { sendsData } from './components.js';
import { branchesOf, conditionMissing, hiddenBy } from './conditions.js';
import { branchOf, missingIn, nodeOf, nodesOf } from './graph.js';
import { linksIn, reachedFrom, resultShape, wouldLoop } from './linked.js';
import { byTool } from './script.js';
import { readProblems, readsOf, titleOf } from './tables.js';

/** Sending always waits for the user, whatever the agent's own setting says. */
export const needsApproval = (agent) => agent.mode === 'approval' || agent.components.some(sendsData);

/** Cards whose work is left to a model, real or not. */
const byModel = ({ agents, conditions }) => [...agents.filter((a) => !byTool(a)), ...conditions.filter((c) => c.kind === 'model')];

/** Cards that a real model would work on in a live run. With `others`, those of the workflows it uses too, each with the name of its own in `within`. */
export function externalNodes(workflow, models, others = []) {
  const real = new Set(models.filter((m) => m.external).map((m) => m.id));
  const own = (w) => byModel(w).filter((n) => real.has(n.model));
  return [...own(workflow), ...reachedFrom(workflow, others).flatMap((w) => own(w).map((n) => ({ ...n, within: w.name })))];
}

/** What stops the workflows that this one uses, told on the card that uses them. */
function linkProblems(workflow, agent, models, mode, others) {
  return linksIn({ agents: [agent] }).filter(({ component }) => component.config.workflowId).flatMap(({ component: { id, config, ...rest } }) => {
    const title = `«${titleOf({ config, ...rest })}»`;
    const used = others.find((w) => w.id === config.workflowId);
    if (!used) return [`الآلية التي يستخدمها ${title} حُذفت. اختر آلية أخرى`];
    if (wouldLoop(used.id, workflow.id, others)) return [`الآلية «${used.name}» تعود إلى هذه الآلية نفسها، فلا تنتهي أي منهما`];
    const shape = resultShape(used);
    const read = workflow.agents.flatMap((a) => a.components).flatMap(readsOf).some((r) => r.ref.id === id);
    if (read && (shape.output !== config.output || (shape.output === 'table' && shape.columns.join('|') !== config.columns.join('|')))) return [`تغيّر ناتج الآلية «${used.name}». افتح إعداد ${title} ليُحدَّث`];
    const [first] = setupProblems(used, models, mode, null, null, others);
    return first ? [`في الآلية «${used.name}»: ${first.name ? `«${first.name}» ` : ''}${first.problem}`] : [];
  });
}

/** The ways of reaching Claude that this workflow needs and that do not work now, each once. */
function wayProblems(workflow, models, { project, ways }, others) {
  const needed = new Set(externalNodes(workflow, models, others).map((n) => viaOf(n, project)));
  return [...needed].filter((via) => !ways[via].ready).map((via) => ({ agentId: null, name: '', way: via, problem: ways[via].reason }));
}

/**
 * Everything that must be fixed before it can run. A test never calls a real model, so it needs none.
 * `ai` is { project, ways }: how the project reaches Claude, and which ways work now.
 * `only` limits the check to the cards that will really work.
 * `others` are the workflows of the project; without them, workflows used here are not looked into.
 */
export function setupProblems(workflow, models, mode, ai, only, others) {
  const inScope = (n) => !only || only.includes(n.id);
  const agents = workflow.agents.filter(inScope);
  const conditions = workflow.conditions.filter(inScope);
  if (!agents.length) return [{ agentId: null, name: '', problem: 'لا يوجد وكلاء بعد' }];
  const report = (node, fallback, problems) => problems.map((problem) => ({ agentId: node.id, name: node.name || fallback, problem }));
  const needs = (missing) => (missing.length ? [`ينقصه: ${missing.join('، ')}`] : []);
  const unavailable = (id) => {
    const model = models.find((m) => m.id === id);
    return mode === 'test' || model ? [] : [`النموذج «${id}» غير موجود في قائمة النماذج`];
  };
  // Browsing by itself means that a model decides each step.
  const undecided = (a) => a.components.filter(bySelf).filter(() => byTool(a) || (mode === 'live' && !models.find((m) => m.id === a.model)?.external))
    .map((c) => `«${titleOf(c)}» يتصفح بنفسه، فيحتاج أن ينفّذ الوكيل نموذج Claude`);
  return [
    ...agents.flatMap((a) => report(a, 'وكيل بلا اسم', [...undecided(a), ...needs(missingIn(a)), ...readProblems(workflow, a), ...(byTool(a) ? [] : unavailable(a.model)), ...(others ? linkProblems(workflow, a, models, mode, others) : [])])),
    ...conditions.flatMap((c) => report(c, 'شرط بلا اسم', [...needs(conditionMissing(c)), ...readProblems(workflow, c), ...(c.kind === 'model' && c.model ? unavailable(c.model) : [])])),
    ...(mode === 'live' && ai ? wayProblems({ id: workflow.id, agents, conditions }, models, ai, others) : []),
  ];
}

/** Paths worth a second look. They never stop a run: a path may end the workflow on purpose. */
export function pathNotes({ agents, conditions }) {
  const used = new Set([...agents, ...conditions].flatMap((n) => n.inputs.agentIds));
  return conditions.flatMap((c) => {
    const note = (problem) => ({ agentId: c.id, name: c.name || 'شرط بلا اسم', problem });
    const loose = branchesOf(c).filter((b) => !used.has(`${c.id}/${b.id}`));
    return [
      ...(loose.length === branchesOf(c).length ? [note('لا يصل أي مسار منه إلى وكيل، فلا أثر لقراره')] : loose.map((b) => note(`المسار «${b.label || 'بلا اسم'}» غير موصول، فتنتهي الآلية عنده`))),
      ...c.branches.flatMap((b) => { const first = hiddenBy(c, b); return first ? [note(`المسار «${b.label}» لن يُختار أبداً، لأن «${first.label}» قبله ينطبق دائماً على الحالات نفسها. غيّر ترتيبهما أو قيمهما`)] : []; }),
    ];
  });
}

const settled = (step) => step.status === 'done' || step.status === 'skipped';

/** Cards that may be given another model for one run: agents without a script of their own, and conditions that Claude decides. */
export const choosers = byModel;
/** The workflow with other models and efforts for some cards: `choices` is { id: { model, effort, via } }, no `via` meaning the project's. */
export const withChoices = (workflow, choices = {}) => {
  const change = ({ via, ...n }) => ({ ...n, ...(choices[n.id] ?? (via && { via })) });
  return { ...workflow, agents: workflow.agents.map(change), conditions: workflow.conditions.map((c) => (c.kind === 'model' ? change(c) : c)) };
};
/** Whether a choice newly sends data out, or moves the bill from the plan to a paid key. Both need a yes. */
export const needsYes = (before, after, models, project) => {
  const out = (n) => Boolean(models.find((m) => m.id === n.model)?.external);
  return out(after) && (!out(before) || (viaOf(after, project) === 'api' && viaOf(before, project) !== 'api'));
};

/** The first card, in execution order, that has no final state yet. */
export const nextAgentId = (run) => run.order.find((id) => !settled(run.steps[id])) ?? null;

/** True when a link carried a result: its source finished and, for a condition, took that very path. */
export function isActive(run, source) {
  const step = run.steps[nodeOf(source)];
  return step.status === 'done' && (branchOf(source) === null || step.branchId === branchOf(source));
}

/** A card on a path that was not taken, or fed only by such cards, does not run. */
export function shouldSkip(run, node) {
  const { agentIds, initial } = node.inputs;
  const paths = agentIds.filter((s) => branchOf(s) !== null);
  if (paths.length) return !paths.some((s) => isActive(run, s));
  return agentIds.length > 0 && !initial && !agentIds.some((s) => isActive(run, s));
}

/** ready | running | input | awaiting | linked | failed | done. `linked`: a workflow it uses waits for its operator, or was stopped. */
export function runState(run) {
  if (run.paths?.finished) return 'done';
  if (run.order.some((id) => run.steps[id].status === 'running')) return 'running';
  const next = nextAgentId(run);
  if (!next) return 'done';
  const { status } = run.steps[next];
  return ['input', 'awaiting', 'linked', 'failed'].includes(status) ? status : 'ready';
}

/** An action already delivered, or possibly delivered, must not be repeated without an explicit decision. */
export const mayHaveSent = (step) => Object.values(step.actions).some((a) => a.state === 'sent' || a.state === 'unknown');

/** The path to choose, as `conditionId/branchId`, so that work can reach `node`. Null when nothing needs to change. */
export function wayTo(run, node) {
  for (const s of node.inputs.agentIds) {
    const step = run.steps[nodeOf(s)];
    if (branchOf(s) !== null && step.status === 'done') {
      if (step.branchId !== branchOf(s)) return s;
      continue;
    }
    const deeper = wayTo(run, nodesOf(run.workflow).find((n) => n.id === nodeOf(s)));
    if (deeper) return deeper;
  }
  return null;
}
