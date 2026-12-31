import { CATALOGUE, sendsData } from '@domain/components.js';
import { newRule } from '@domain/conditions.js';
import { outputOf, isShaped, PLACES, placeColumns } from '@domain/output.js';
import { drawSources, fileSources, forgetIds, mapReads, readsOf, renamedTokens, repliesFor, tablesFor } from '@domain/tables.js';
import { renameInRules, renameTokens } from '@domain/templates.js';
import { useResources } from '../lib/resources.js';
import { downstreamOf, INPUT_ID, isCondition, linkProblem, nodeOf, nodesOf, REPORT_ID } from '@domain/graph.js';
import { create } from 'zustand';
import { api } from '../lib/api.js';
import { CARD, COLUMN, freeSpot, autoLayout } from './layout.js';

const SAVE_DELAY = 700;
const TYPING_WINDOW = 1200;
const HISTORY_LIMIT = 100;
const contentOf = ({ name, description, input, report, agents, conditions }) => ({ name, description, input, report, agents, conditions });
const mapNodes = (d, change) => ({ agents: d.agents.map(change), conditions: d.conditions.map(change) });

let saveTimer;
let lastEdit = { key: null, at: 0 };

export const useEditor = create((set, get) => ({
  url: null,
  doc: null,
  revision: 0,
  past: [],
  future: [],
  selected: [],
  save: { state: 'saved', message: null },
  /** Open "add agent" dialog: { sources, target?, position? } or null. */
  adding: null,
  /** Component whose settings are open: { agentId, componentId } or null. */
  configuring: null,
  /** How each card did the last time it worked: { id: { status, mode, at, error, node } }. */
  last: {},

  open(url, workflow) {
    clearTimeout(saveTimer);
    lastEdit = { key: null, at: 0 };
    set({
      url, doc: contentOf(workflow), revision: workflow.revision,
      past: [], future: [], selected: [], save: { state: 'saved', message: null }, adding: null, configuring: null, last: {},
    });
    api('GET', `${url}/last`).then((last) => { if (get().url === url) set({ last }); }, () => {});
  },

  /** `key` groups fast consecutive edits (typing, dragging) into one undo step. */
  edit(change, key = null) {
    const { doc, past } = get();
    const next = { ...doc, ...change(doc) };
    const continues = key !== null && key === lastEdit.key && Date.now() - lastEdit.at < TYPING_WINDOW;
    lastEdit = { key, at: Date.now() };
    set({ doc: next, past: continues ? past : [...past.slice(1 - HISTORY_LIMIT), doc], future: [] });
    scheduleSave();
  },
  undo() {
    const { doc, past, future } = get();
    if (past.length) travel({ doc: past.at(-1), past: past.slice(0, -1), future: [doc, ...future] });
  },
  redo() {
    const { doc, past, future } = get();
    if (future.length) travel({ doc: future[0], past: [...past, doc], future: future.slice(1) });
  },

  select: (selected) => set({ selected }),
  openAdd: (adding) => set({ adding }),
  configure: (configuring) => set({ configuring }),

  patchAgents(ids, patch, key) {
    get().edit((d) => {
      const agents = d.agents.map((a) => (ids.includes(a.id) ? { ...a, ...patch } : a));
      return patch.name === undefined ? { agents } : followNames(d, { ...d, agents });
    }, key && `${ids}:${key}`);
  },
  /** Changes the shape of an agent's result. A picture brings the component that marks it. */
  setOutput(id, output, key) {
    get().edit((d) => {
      const agent = d.agents.find((a) => a.id === id);
      const filled = {
        ...output,
        ...(output.kind === 'choice' && !output.choices.length && agent.output?.kind !== 'choice' && { choices: ['', ''] }),
        ...(['fields', 'table'].includes(output.kind) && !output.columns.length && !['fields', 'table'].includes(agent.output?.kind) && { columns: [{ name: '', type: 'text', hint: '' }] }),
        ...(output.kind === 'image' && agent.output?.kind !== 'image' && !output.columns.some((c) => c.type === 'place') && { columns: [...output.columns.filter((c) => c.name.trim()), ...PLACES.filter((p) => !output.columns.some((c) => c.name.trim() === p.name))] }),
      };
      const draws = output.kind === 'image' && !agent.components.some((c) => c.type === 'draw') ? [createComponent('draw')] : [];
      const next = { ...d, agents: d.agents.map((a) => (a.id === id ? { ...a, output: filled, components: [...a.components, ...draws] } : a)) };
      return draws.length ? withDrawing(next, id, draws[0].id) : next;
    }, key && `${id}:${key}`);
  },

  /** Adds a component from the library to an agent, optionally already filled in. */
  addComponent(agentId, key, config) {
    const component = createComponent(key, config);
    get().edit((d) => withFirstTable({ ...d, agents: d.agents.map((a) => (a.id === agentId ? withComponents(a, [...a.components, component]) : a)) }, agentId, component.id));
    set({ selected: [agentId], ...(!config && { configuring: { agentId, componentId: component.id } }) });
  },
  /** `patch` is an object, or a function of the current settings. */
  patchComponent(agentId, componentId, patch) {
    const apply = (c) => (c.id === componentId ? { ...c, config: { ...c.config, ...(typeof patch === 'function' ? patch(c.config) : patch) } } : c);
    get().edit((d) => {
      const agents = d.agents.map((a) => (a.id === agentId ? withComponents(a, a.components.map(apply)) : a));
      return typeof patch === 'object' && (patch.name !== undefined || patch.label !== undefined) ? followNames(d, { ...d, agents }) : { agents };
    }, `component:${componentId}`);
  },
  removeComponent(agentId, componentId) {
    get().edit((d) => forgetIds({ ...d, agents: d.agents.map((a) => (a.id === agentId ? { ...a, components: a.components.filter((c) => c.id !== componentId) } : a)) }, [componentId]));
    set({ configuring: null });
  },

  /** Returns the reason when the link is refused. */
  link(source, target) {
    const problem = linkProblem(nodesOf(get().doc), source, target);
    if (problem) return problem;
    get().edit((d) => mapNodes(d, (n) => (n.id === target ? withSource(n, source) : n)));
    return null;
  },
  unlink(source, target) {
    get().edit((d) => mapNodes(d, (n) => (n.id === target ? withoutSource(n, source) : n)));
  },

  addAgent({ template, model, effort, via = 'project' }, place) {
    const id = crypto.randomUUID();
    const { id: _, ...fields } = template;
    get().edit((d) => {
      const next = { ...d, ...insert(d, 'agents', { components: [], ...fields, id, model, effort, via }, id, place) };
      return fields.components?.length ? withFirstTable(next, id, fields.components[0].id) : next;
    });
    set({ selected: [id], adding: null });
  },
  addCondition(place) {
    const id = crypto.randomUUID();
    const branch = { id: crypto.randomUUID(), label: 'نعم', match: 'all', rules: [newRule()] };
    get().edit((d) => insert(d, 'conditions', { id, name: 'شرط', kind: 'rules', branches: [branch], elseLabel: 'غير ذلك' }, `${id}/${branch.id}`, place));
    set({ selected: [id], adding: null });
  },
  /** `patch` is an object, or a function of the condition. */
  patchCondition(id, patch, key) {
    get().edit((d) => ({ conditions: d.conditions.map((c) => (c.id === id ? { ...c, ...(typeof patch === 'function' ? patch(c) : patch) } : c)) }), key && `${id}:${key}`);
  },
  removeBranch(id, branchId) {
    get().edit((d) => {
      const conditions = d.conditions.map((c) => (c.id === id ? { ...c, branches: c.branches.filter((b) => b.id !== branchId) } : c));
      return mapNodes({ ...d, conditions }, (n) => withoutSource(n, `${id}/${branchId}`));
    });
  },
  /** A ready agent built around one component, for a component released on an empty spot. */
  addComponentAgent(key, { model, effort }, place, config) {
    const component = createComponent(key, config);
    const template = { mode: 'auto', ...CATALOGUE.find((c) => c.key === key).agent, components: [component] };
    get().addAgent({ template, model, effort }, place);
    if (!config) set((s) => ({ configuring: { agentId: s.selected[0], componentId: component.id } }));
  },
  duplicateAgent(id) {
    const copyId = crypto.randomUUID();
    get().edit((d) => {
      const source = d.agents.find((a) => a.id === id);
      const spot = freeSpot({ x: source.position.x, y: source.position.y + CARD.height + 40 }, Object.values(positions(d)));
      const ids = new Map([[id, copyId], ...source.components.map((c) => [c.id, crypto.randomUUID()])]);
      return { agents: [...d.agents, { ...source, id: copyId, components: source.components.map((c) => ({ ...mapReads(c, (x) => ids.get(x) ?? x), id: ids.get(c.id) })), name: `${source.name.slice(0, 110)} (نسخة)`, position: spot }] };
    });
    set({ selected: [copyId] });
  },
  /** One undo step for any mix of cards and links. */
  remove(ids, links = []) {
    get().edit((d) => {
      const left = { agents: d.agents.filter((a) => !ids.includes(a.id)), conditions: d.conditions.filter((c) => !ids.includes(c.id)) };
      const gone = d.agents.filter((a) => ids.includes(a.id)).flatMap((a) => [a.id, ...a.components.map((c) => c.id)]);
      return mapNodes(forgetIds(left, gone), (n) => {
        const cut = links.filter((l) => l.target === n.id).map((l) => l.source);
        return [...cut, ...n.inputs.agentIds.filter((s) => ids.includes(nodeOf(s)))].reduce(withoutSource, n);
      });
    });
    set((s) => ({ selected: s.selected.filter((x) => !ids.includes(x)) }));
  },

  move(moves) {
    get().edit((d) => ({
      input: moves[INPUT_ID] ? { ...d.input, position: moves[INPUT_ID] } : d.input,
      report: moves[REPORT_ID] ? { position: moves[REPORT_ID] } : d.report,
      ...mapNodes(d, (n) => (moves[n.id] ? { ...n, position: moves[n.id] } : n)),
    }), `move:${Object.keys(moves)}`);
  },
  tidy: (heights) => get().move(autoLayout(get().doc, heights)),

  /** Saves pending edits now; resolves true when everything is on disk. */
  async flush() {
    clearTimeout(saveTimer);
    if (inFlight) await inFlight;
    if (['dirty', 'error'].includes(get().save.state)) await save();
    return get().save.state === 'saved';
  },
}));

function travel(state) {
  lastEdit = { key: null, at: 0 };
  const alive = new Set([INPUT_ID, REPORT_ID, ...nodesOf(state.doc).map((n) => n.id)]);
  useEditor.setState((s) => ({ ...state, selected: s.selected.filter((id) => alive.has(id)) }));
  scheduleSave();
}

/** Settings name the steps whose values they hold, so they follow each step to its new name. */
function followNames(before, after) {
  const names = renamedTokens(before, after);
  return {
    agents: names.size ? after.agents.map((a) => ({ ...a, components: a.components.map((c) => renameTokens(c, names)) })) : after.agents,
    conditions: names.size ? after.conditions.map((c) => renameInRules(c, names)) : after.conditions,
  };
}

function createComponent(key, config) {
  const { type, config: defaults } = CATALOGUE.find((c) => c.key === key);
  return { id: crypto.randomUUID(), type, config: { ...structuredClone(defaults), ...config } };
}
/** A new data component starts on the nearest table, or API reply, usually the one just made. */
function withFirstTable(d, agentId, componentId) {
  const node = d.agents.find((a) => a.id === agentId);
  if (node.components.some((c) => c.id === componentId && c.type === 'draw')) return withDrawing(d, agentId, componentId);
  const isScript = node.components.find((c) => c.id === componentId && c.type === 'script');
  if (isScript) {
    const table = tablesFor(d, useResources.getState().files ?? [], node, componentId).at(-1);
    const files = fileSources(d, node, isScript).at(-1);
    const uses = table ? [{ name: 'table', kind: 'table', table: { id: table.id, sheet: table.sheet } }] : files ? [{ name: 'files', kind: 'files', table: { id: files.id, sheet: '' } }] : [];
    return { ...d, agents: d.agents.map((a) => (a.id === agentId ? { ...a, components: a.components.map((c) => (c === isScript && !c.config.uses.length ? { ...c, config: { ...c.config, uses } } : c)) } : a)) };
  }
  const isReply = node.components.some((c) => c.id === componentId && ['rows', 'extract'].includes(c.type));
  const found = isReply ? repliesFor(d, node).map((r) => ({ id: r.component.id, sheet: '' })).at(-1) : tablesFor(d, useResources.getState().files ?? [], node, componentId).at(-1);
  if (!found) return d;
  const fill = (c) => (c.id === componentId && (isReply || readsOf(c).length) && c.config.table?.id === '' ? { ...c, config: { ...c.config, table: { id: found.id, sheet: found.sheet }, ...(c.type === 'extract' && { from: 'reply' }) } } : c);
  return { ...d, agents: d.agents.map((a) => (a.id === agentId ? { ...a, components: a.components.map(fill) } : a)) };
}
/** A new drawing starts on the nearest picture, and on the nearest agent that finds places; when there is none, its own agent does. */
function withDrawing(d, agentId, componentId) {
  const node = d.agents.find((a) => a.id === agentId);
  const { images, places } = drawSources(d, node);
  const own = !places.length && outputOf(node).kind === 'text' ? { ...node, output: { kind: 'image', choices: [], columns: PLACES } } : node;
  const from = places[0] ?? (own !== node ? { id: own.id, places: placeColumns(own), columns: PLACES.map((p) => p.name) } : null);
  const config = {
    ...(images[0] && { image: { id: images[0].id, sheet: '' } }),
    ...(from && { table: { id: from.id, sheet: '' }, place: from.places[0], write: from.columns.find((c) => !from.places.includes(c)) ?? '' }),
  };
  return { ...d, agents: d.agents.map((a) => (a.id === agentId ? { ...own, components: own.components.map((c) => (c.id === componentId ? { ...c, config: { ...c.config, ...config } } : c)) } : a)) };
}
/** Agents with a shaped result, as a trial needs them. */
export const shapedOutputs = () => useEditor.getState().doc.agents.filter(isShaped).map(({ id, name, output }) => ({ id, name, output }));
/** An agent that starts sending data also starts waiting for approval. */
function withComponents(agent, components) {
  const startsSending = components.some(sendsData) && !agent.components.some(sendsData);
  return { ...agent, components, ...(startsSending && { mode: 'approval' }) };
}

/** Adds a card after its sources; on an existing link it makes room and reconnects both sides through `outlet`. */
function insert(d, list, fields, outlet, { sources, target, position }) {
  const at = positions(d);
  const from = sources.map((s) => at[nodeOf(s)]).filter(Boolean);
  const wanted = position ?? {
    x: Math.min(...from.map((p) => p.x), at[INPUT_ID].x) - COLUMN,
    y: from.length ? from.reduce((sum, p) => sum + p.y, 0) / from.length : at[INPUT_ID].y,
  };
  let { report } = d;
  let nodes = { agents: d.agents, conditions: d.conditions };
  if (target && sources.length > 0) {
    // Make room for the new card by pushing the rest of the chain onwards.
    const moved = downstreamOf(nodesOf(d), target).add(target);
    const deficit = Math.max(0, at[target].x - (wanted.x - COLUMN));
    const push = (p) => ({ x: p.x - deficit, y: p.y });
    nodes = mapNodes(nodes, (n) => (moved.has(n.id) ? { ...n, position: push(n.position) } : n));
    report = { position: push(report.position) };
  }
  if (target && target !== REPORT_ID) nodes = mapNodes(nodes, (n) => (n.id === target ? withSource(sources.reduce(withoutSource, n), outlet) : n));
  const spot = freeSpot(wanted, Object.values(positions({ ...d, ...nodes, report: { position: { x: Infinity, y: 0 } } })));
  const { inputs } = sources.reduce(withSource, { inputs: { initial: false, agentIds: [] } });
  if (report.position.x > spot.x - COLUMN) report = { position: { x: spot.x - COLUMN, y: report.position.y } };
  return { ...nodes, [list]: [...nodes[list], { ...fields, inputs, position: spot }], report };
}

function withSource(agent, source) {
  if (isCondition(agent)) return { ...agent, inputs: { initial: source === INPUT_ID, agentIds: source === INPUT_ID ? [] : [source] } };
  const { initial, agentIds } = agent.inputs;
  return { ...agent, inputs: source === INPUT_ID ? { initial: true, agentIds } : { initial, agentIds: [...agentIds, source] } };
}
function withoutSource(agent, source) {
  const { initial, agentIds } = agent.inputs;
  return { ...agent, inputs: source === INPUT_ID ? { initial: false, agentIds } : { initial, agentIds: agentIds.filter((id) => id !== source) } };
}
const positions = (d) => ({
  [INPUT_ID]: d.input.position, [REPORT_ID]: d.report.position,
  ...Object.fromEntries(nodesOf(d).map((n) => [n.id, n.position])),
});

let inFlight = null;
function scheduleSave() {
  if (useEditor.getState().save.state === 'conflict') return;
  useEditor.setState({ save: { state: 'dirty', message: null } });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(save, SAVE_DELAY);
}

async function save() {
  if (!useEditor.getState().url) return undefined;
  if (inFlight) return inFlight;
  const { url, doc, revision } = useEditor.getState();
  useEditor.setState({ save: { state: 'saving', message: null } });
  inFlight = (async () => {
    try {
      // The server refuses an empty name; keep the rest of the work safe while it is being retyped.
      const saved = await api('PUT', url, { ...doc, name: doc.name.trim() || 'آلية بلا اسم', revision });
      const s = useEditor.getState();
      if (s.url !== url) return;
      useEditor.setState({ revision: saved.revision, save: { state: s.doc === doc ? 'saved' : 'dirty', message: null } });
    } catch (err) {
      if (useEditor.getState().url !== url) return;
      useEditor.setState({ save: { state: err.status === 409 ? 'conflict' : 'error', message: err.message } });
    }
  })();
  await inFlight;
  inFlight = null;
  if (useEditor.getState().save.state === 'dirty') scheduleSave();
}
