// Tables that flow between components: who reads what, and which columns come out. Shared by server and web client.
import { bySelf } from './browser.js';
import { catalogueFor, fieldName, isCall, isData, sendsData, showsColumn } from './components.js';
import { needsColumn } from './conditions.js';
import { isCondition, nodeOf, nodesOf, upstreamOf } from './graph.js';
import { CHANGE_COLUMN, CHECK_COLUMNS, MEASURE_COLUMNS } from './names.js';
import { hasColumns, isShaped, outputColumns, outputOf, placeColumns } from './output.js';
import { byTool, workerOf } from './script.js';
import { outputToken, partToken, sharedIn } from './templates.js';

/** What the user calls a component: the name they gave it, or its kind. */
export const titleOf = (component) => component.config.label?.trim() || component.config.name?.trim() || catalogueFor(component).name;
export const measureName = (m) => m.name.trim() || `${MEASURE_COLUMNS[m.measure]}${needsColumn({ ...m, subject: 'table' }) ? ` ${m.column}` : ''}`;
const measureColumns = (m) => [needsColumn({ ...m, subject: 'table' }) && m.column, m.where?.column].filter(Boolean);

/** Every table a component reads, with the columns it needs there. `key` is the setting that holds the reference. */
export function readsOf({ type, config: c }) {
  const one = (...columns) => [{ key: 'table', ref: c.table, columns: columns.flat().filter(Boolean) }];
  switch (type) {
    case 'rows': return one(); // here the id is the API component, and the sheet is the place of the list in its reply
    case 'extract': return c.from === 'reply' ? one() : c.from === 'step' ? [{ ...one()[0], text: true }] : [];
    case 'template': return c.values.map((v) => ({ key: 'values', ref: v.table, columns: showsColumn(v) && v.column ? [v.column] : [] }));
    case 'check': return one(c.ranges.map((r) => r.column));
    case 'filter': return one(c.rules.map((r) => r.column));
    case 'group': return one(c.by, c.measures.flatMap(measureColumns));
    case 'formula': return one(c.a, c.with === 'column' ? c.b : '');
    case 'sort': return one(c.column);
    case 'compare': return one(c.by, c.period, c.value);
    // The picture is a reference too, though not to a table.
    case 'draw': return [...(c.table.id ? one(c.place, c.write) : []), { key: 'image', ref: c.image, columns: [], image: true }];
    case 'save': return one(c.column);
    case 'script': return c.uses.map((u) => ({ key: 'uses', ref: u.table, columns: [], ...(u.kind === 'text' && { text: true }), ...(u.kind === 'files' && { image: true }) }));
    case 'workflow': return c.files.map((f) => ({ key: 'files', ref: f.table, columns: [], image: true }));
    case 'join': return [...one(c.left), { key: 'other', ref: c.other, columns: [c.right].filter(Boolean) }];
    default: return [];
  }
}
/** The same for a condition: its rules on tables. */
const readsOfCondition = (condition) => (condition.kind !== 'rules' ? [] : condition.branches.flatMap((b) => b.rules).filter((r) => ['table', 'cell'].includes(r.subject)).map((r) => ({
  ref: { id: r.fileId, sheet: r.sheet }, columns: [(r.subject === 'cell' || needsColumn(r)) && r.column, r.where?.column].filter(Boolean),
})));
const componentsOf = (workflow) => workflow.agents.flatMap((a) => a.components);
export const findComponent = (workflow, id) => componentsOf(workflow).find((c) => c.id === id);
/** An agent whose shaped result is read as a table, under the agent's own id. */
export const findShaped = (workflow, id) => workflow.agents.find((a) => a.id === id && isShaped(a));

/** Columns a data component produces from the columns it reads. */
export function columnsAfter({ type, config: c }, main, other = []) {
  switch (type) {
    case 'rows': case 'extract': return c.fields.map(fieldName);
    case 'check': return c.titles ?? CHECK_COLUMNS;
    case 'group': return unique([...c.by, ...c.measures.map(measureName)]);
    case 'formula': return unique([...main.filter((x) => x !== c.name.trim()), c.name.trim()]);
    case 'compare': return unique([...c.by, c.from, c.to, c.change ?? CHANGE_COLUMN]);
    case 'join': return [...main, ...joinedColumns(main, other, c.right).map(([, name]) => name)];
    default: return main;
  }
}
const unique = (list) => [...new Set(list)];
/** Columns added by a join as [original, name in the result]. */
export function joinedColumns(main, other, key) {
  const taken = new Set(main);
  return other.filter((c) => c !== key).map((c) => {
    let name = c;
    for (let i = 2; taken.has(name); i += 1) name = `${c} (${i})`;
    taken.add(name);
    return [c, name];
  });
}

/** The sheets meant by a name. An operator's file may be called anything, so a lone sheet, or sheets of the same shape, always fit. */
export function chooseSheets(sheets, name) {
  const exact = name ? sheets.filter((s) => s.name === name) : [];
  if (exact.length) return exact;
  const same = sheets.length > 0 && sheets.every((s) => s.columns.join('|') === sheets[0].columns.join('|'));
  return same ? sheets : [];
}

/** Sheets a component offers while designing. A requested file is known only by its example. */
function sheetsAtDesign(workflow, component, files, seen = []) {
  if (component.type === 'ask') {
    const sheets = component.config.sampleIds.map((id) => files.find((f) => f.id === id)).find((f) => f?.sheets)?.sheets;
    if (!sheets || sheets.length === 1) return ['any', 'table'].includes(component.config.accept) ? [{ sheet: '', columns: sheets?.[0].columns ?? [] }] : [];
    return sheets.map((s) => ({ sheet: s.name, columns: s.columns }));
  }
  if (['template', 'draw', 'save'].includes(component.type)) return [];
  if (['script', 'workflow'].includes(component.type)) return component.config.output === 'table' ? [{ sheet: '', columns: component.config.columns }] : [];
  if (component.type === 'extract') return [{ sheet: '', columns: columnsAfter(component, []) }];
  const reads = readsOf(component);
  if (!reads.length || seen.includes(component.id)) return [];
  const [main, other] = reads.map((r) => columnsAtDesign(workflow, r.ref, files, [...seen, component.id]));
  return [{ sheet: '', columns: columnsAfter(component, main, other) }];
}
/** Known columns of a table, or an empty list. */
export function columnsAtDesign(workflow, ref, files, seen) {
  const component = findComponent(workflow, ref.id);
  const shaped = findShaped(workflow, ref.id);
  if (shaped) return outputColumns(shaped);
  if (component) { const all = sheetsAtDesign(workflow, component, files, seen); return (all.find((s) => s.sheet === ref.sheet) ?? all[0])?.columns ?? []; }
  const sheets = files.find((f) => f.id === ref.id)?.sheets ?? [];
  return (sheets.find((s) => s.name === ref.sheet) ?? sheets[0])?.columns ?? [];
}
const dependsOn = (workflow, component, id, seen = new Set()) => component.id === id || (!seen.has(component.id) && readsOf(component).some(({ ref }) => {
  const next = findComponent(workflow, ref.id);
  return next && dependsOn(workflow, next, id, new Set([...seen, component.id]));
}));

/** A condition passes on what reached it. */
function throughConditions(workflow, id) {
  const condition = (workflow.conditions ?? []).find((c) => c.id === id);
  return condition?.inputs.agentIds.length ? throughConditions(workflow, nodeOf(condition.inputs.agentIds[0])) : id;
}
/** Agents whose own writing ends up in a table, however many tools it passed through. */
export function writersOf(workflow, id, seen = new Set()) {
  if (!id || seen.has(id)) return [];
  seen.add(id);
  const agent = workflow.agents.find((a) => a.id === id);
  if (agent) return byTool(agent) && workerOf(agent) ? writersOf(workflow, workerOf(agent).id, seen) : [agent];
  const component = findComponent(workflow, id);
  if (!component) return [];
  if (component.type === 'workflow' || (component.type === 'extract' && component.config.from === 'received')) return [workflow.agents.find((a) => a.components.includes(component))];
  const read = readsOf(component).flatMap(({ ref }) => writersOf(workflow, ref.id, seen));
  if (component.type !== 'script' || !/received/.test(component.config.code)) return read;
  const owner = workflow.agents.find((a) => a.components.includes(component));
  return [...read, ...owner.inputs.agentIds.flatMap((s) => writersOf(workflow, throughConditions(workflow, nodeOf(s)), seen))];
}

/** Tables a card, or one component inside it, may read: attached files, and components that ran before it. */
export function tablesFor(workflow, files, node, componentId) {
  const before = upstreamOf(nodesOf(workflow), node);
  const nodes = [...nodesOf(workflow).filter((n) => before.has(n.id)), node];
  const agents = nodes.filter((n) => !isCondition(n));
  const attached = unique([...(nodes.some((n) => n.inputs.initial) ? workflow.input.fileIds : []), ...agents.flatMap((a) => a.components.filter((c) => c.type === 'files').flatMap((c) => c.config.fileIds))]);
  return [
    ...files.filter((f) => attached.includes(f.id) && f.sheets).flatMap((f) => f.sheets.map((s) => ({ id: f.id, sheet: s.name, columns: s.columns, label: f.sheets.length > 1 ? `${f.name}: ${s.name}` : f.name }))),
    ...agents.flatMap((a) => a.components.filter((c) => !componentId || !dependsOn(workflow, c, componentId)).flatMap((c) => sheetsAtDesign(workflow, c, files).map((s) => ({
      id: c.id, sheet: s.sheet, columns: s.columns, label: `${titleOf(c)}${s.sheet ? `: ${s.sheet}` : ''}`,
    })))),
    ...outputsFor(workflow, node).map((a) => ({ id: a.id, sheet: '', columns: outputColumns(a), label: `مخرج «${a.name || 'وكيل'}»` })),
  ];
}
/** Agents before a card that hand over a shaped result. */
export function outputsFor(workflow, node) {
  const before = upstreamOf(nodesOf(workflow), node);
  return workflow.agents.filter((a) => before.has(a.id) && isShaped(a));
}
/** The order components work in: what brings data in, what calculates from it, what saves files by it, then what waits for the agent's own text. */
const turn = (c) => (c.type === 'save' ? 2 : Number(isData(c) || ['script', 'workflow'].includes(c.type)));
/** Keeps that order, but whatever a component reads in the same agent comes before it: a script may work on saved files. */
function sourcesFirst(list) {
  const done = [];
  const add = (c, path) => {
    if (done.includes(c) || path.includes(c)) return;
    for (const { ref } of readsOf(c)) { const source = list.find((x) => x.id === ref.id); if (source) add(source, [...path, c]); }
    done.push(c);
  };
  for (const c of list) add(c, []);
  return done;
}
export const workOrder = (agent) => [
  ...sourcesFirst(agent.components.filter((c) => !sendsData(c) && c.type !== 'draw').sort((a, b) => turn(a) - turn(b))),
  ...agent.components.filter((c) => c.type === 'draw' || sendsData(c)),
];
/** Content as it came from outside: it reaches a real model only when its own component allows that. */
export const isRaw = (c) => ['ask', 'files', 'http', 'mcp', 'message', 'browser'].includes(c.type) && !c.config.share && !bySelf(c);
const numbered = (names) => names.map((n, i) => { const nth = names.slice(0, i).filter((x) => x === n).length; return nth ? `${n} (${nth + 1})` : n; });

/**
 * The shared context as named values: everything the steps before `node` wrote or brought, and what the components
 * before `component` brought in the same agent. Each is { label, agent, column?, component? }.
 */
export function sharedValues(workflow, node, component) {
  const before = upstreamOf(nodesOf(workflow), node);
  const names = numbered(workflow.agents.map((a) => a.name.trim() || 'وكيل'));
  const nameOf = (agent) => names[workflow.agents.indexOf(agent)] ?? agent.name;
  const partsOf = (agent, until) => {
    const all = workOrder(agent);
    const titles = numbered(all.map(titleOf));
    const end = until ? all.findIndex((c) => c.id === until.id) : all.length;
    return all.map((c, i) => ({ c, i })).filter(({ c, i }) => i < (end < 0 ? all.length : end) && c.type !== 'draw' && !sendsData(c) && !(until && dependsOn(workflow, c, until.id)))
      .map(({ c, i }) => ({ label: partToken(nameOf(agent), titles[i]), agent, component: c }));
  };
  return [
    ...workflow.agents.filter((a) => before.has(a.id)).flatMap((agent) => [
      { label: outputToken(nameOf(agent)), agent, column: null },
      ...(outputOf(agent).kind === 'fields' ? outputColumns(agent).map((column) => ({ label: outputToken(nameOf(agent), column), agent, column })) : []),
      ...partsOf(agent),
    ]),
    ...(component && !isCondition(node) ? partsOf(node, component) : []),
  ];
}
/** Its result is shown to the model, so raw content may not slip through it. */
const reachesModel = (component) => isData(component) || component.type === 'web';
/** The values a component, or a condition, may really use. */
export const usableValues = (workflow, node, component) => sharedValues(workflow, node, component).filter((v) => !(component && reachesModel(component) && v.component && isRaw(v.component)));
/** Texts of earlier steps that can be searched or read as JSON: [{ id, label }]. */
export const textSources = (workflow, node, component) => usableValues(workflow, node, component)
  .filter((v) => !v.column && (v.component ? !isData(v.component) || v.component.type === 'template' : true)).map((v) => ({ id: v.component?.id ?? v.agent.id, label: v.label }));
/** Files a script may open: those the operator gives, fixed ones, and folders that earlier steps saved. */
export function fileSources(workflow, node, component) {
  const before = upstreamOf(nodesOf(workflow), node);
  return workflow.agents.filter((a) => a.id === node.id || before.has(a.id)).flatMap((agent) => agent.components
    .filter((c) => (['ask', 'files', 'save'].includes(c.type) || (['script', 'workflow'].includes(c.type) && c.config.output === 'folder') || bySelf(c)) && !(component && dependsOn(workflow, c, component.id)))
    .map((c) => ({ id: c.id, label: titleOf(c), agent: agent.name })));
}
/** Texts a script may read. It works in place of a model, so content kept from the model is open to it. */
export const scriptTexts = (workflow, node, component) => sharedValues(workflow, node, component)
  .filter((v) => !v.column && (!v.component || (!isData(v.component) || v.component.type === 'template') && !['ask', 'files', 'save'].includes(v.component.type)))
  .map((v) => ({ id: v.component?.id ?? v.agent.id, label: v.label }));
/** Old label to new label for everything whose name differs between two states of a design. */
export function renamedTokens(before, after) {
  const labels = (w) => {
    const end = { id: '', name: '', inputs: { initial: false, agentIds: w.agents.map((a) => a.id) }, components: [] };
    return new Map(sharedValues({ ...w, conditions: [] , agents: w.agents.map((a) => ({ ...a, inputs: { initial: true, agentIds: [] } })) }, end).map((v) => [`${v.agent.id}/${v.component?.id ?? ''}/${v.column ?? ''}`, v.label]));
  };
  const next = labels(after);
  return new Map([...labels(before)].filter(([key, label]) => next.has(key) && next.get(key) !== label).map(([key, label]) => [label, next.get(key)]));
}
/** What «draw» may work on: tables with a place in them, its own agent's result first, and pictures that came earlier. */
export function drawSources(workflow, node) {
  const before = upstreamOf(nodesOf(workflow), node);
  return {
    places: [node, ...outputsFor(workflow, node).reverse()].filter((a) => hasColumns(outputOf(a).kind) && placeColumns(a).length)
      .map((a) => ({ id: a.id, sheet: '', columns: outputColumns(a), places: placeColumns(a), label: a.id === node.id ? 'ما يحدده هذا الوكيل' : `مخرج «${a.name || 'وكيل'}»` })),
    images: workflow.agents.filter((a) => a.id === node.id || before.has(a.id)).flatMap((a) => a.components.filter((c) => (c.type === 'ask' && ['image', 'any'].includes(c.config.accept)) || c.type === 'files')).reverse(),
  };
}

/** API replies a card may read: its own requests and those of cards before it. A request that sends is not made in a test, so it has no reply to read. */
export function repliesFor(workflow, node) {
  const before = upstreamOf(nodesOf(workflow), node);
  return workflow.agents.filter((a) => a.id === node.id || before.has(a.id)).flatMap((a) => a.components.filter((c) => isCall(c) && !sendsData(c)).map((component) => ({ component, label: callLabel(a, component) })));
}
export const callLabel = (agent, c) => `${agent.name || 'وكيل'}: ${c.type === 'http' ? `${c.config.method} ${c.config.url || '…'}` : titleOf(c)}`;

/** Everything read directly from a requested file: what the operator's file must contain. */
export const neededFrom = (workflow, askId) => [...componentsOf(workflow).flatMap(readsOf), ...workflow.conditions.flatMap(readsOfCondition)].filter((r) => r.ref.id === askId && !r.image);

export const ACCEPT = { table: 'جدول (CSV أو Excel)', image: 'صورة', text: 'ملف نصي', any: 'أي ملف' };
/**
 * An operator's file may name things differently. A mapping says, for each sheet the design reads, which sheet of the
 * file to `use` and which of its columns stands for each wanted one: [{ sheet, use, columns: { wanted: actual } }].
 */
export const mappingFor = (mapping, sheet) => mapping?.find((m) => m.sheet === sheet);
/** Actual column name to wanted name. A wanted column that is really there is never replaced. */
export const renamesOf = (columns, entry) => new Map(Object.entries(entry?.columns ?? {}).filter(([wanted, actual]) => !columns.includes(wanted) && columns.includes(actual)).map(([wanted, actual]) => [actual, wanted]));

/** For each sheet the design reads: the sheet that answers it, and the wanted columns it still lacks. */
export function matchColumns(files, needs, mapping) {
  const sheets = files.flatMap((f) => f.sheets ?? []);
  return unique(needs.map((n) => n.ref.sheet)).map((sheet) => {
    const wanted = unique(needs.filter((n) => n.ref.sheet === sheet).flatMap((n) => n.columns));
    const entry = mappingFor(mapping, sheet);
    const chosen = chooseSheets(sheets, entry?.use || sheet)[0] ?? null;
    const renames = renamesOf(chosen?.columns ?? [], entry);
    const have = chosen?.columns.map((c) => renames.get(c) ?? c) ?? [];
    return { sheet, sheets, wanted, chosen, missing: wanted.filter((c) => !have.includes(c)) };
  });
}

const bare = (name) => name.normalize('NFKC').toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
  .split(/[^\p{L}\p{N}]+/u).map((w) => (w.length > 4 ? w.replace(/^ال/, '') : w)).join('');
/** The one column whose name is nearly the wanted one, or null when none or several are. */
export function guessColumn(wanted, columns) {
  const w = bare(wanted);
  const same = columns.filter((c) => bare(c) === w);
  const near = same.length ? same : columns.filter((c) => { const x = bare(c); return Math.min(x.length, w.length) > 2 && (x.includes(w) || w.includes(x)); });
  return near.length === 1 ? near[0] : null;
}

/** Why the operator's files do not fit what the designer asked for, or null. */
export function fileProblem({ accept, multiple, required }, files, needs, mapping) {
  if (!files.length) return required ? 'هذا الملف مطلوب للمتابعة.' : null;
  if (!multiple && files.length > 1) return 'المطلوب ملف واحد فقط.';
  const wrong = accept !== 'any' && files.find((f) => f.kind !== accept);
  if (wrong) return `«${wrong.name}» ليس من النوع المطلوب: ${ACCEPT[accept]}.`;
  for (const { sheet, sheets, chosen, missing } of matchColumns(files, needs, mapping)) {
    if (!chosen) return sheet ? `الورقة «${sheet}» غير موجودة. الموجود: ${sheets.map((s) => s.name).join('، ') || 'لا يوجد جدول'}.` : 'لم يُعرف أي جدول هو المقصود، لأن أوراق الملف مختلفة الأعمدة.';
    if (missing.length) return `أعمدة غير موجودة في الملف: ${missing.join('، ')}. الأعمدة الموجودة: ${chosen.columns.join('، ')}.`;
  }
  return null;
}

/** Tables read from a card that does not run before this one. */
export function readProblems(workflow, node) {
  const before = upstreamOf(nodesOf(workflow), node);
  const reads = isCondition(node) ? readsOfCondition(node).map((r) => ({ ...r, title: 'الشرط' })) : node.components.flatMap((c) => readsOf(c).map((r) => ({ ...r, title: `«${titleOf(c)}»`, component: c })));
  const users = isCondition(node) ? (node.kind === 'rules' ? [{ part: null, title: 'الشرط', wants: sharedIn(node) }] : []) : node.components.map((c) => {
    const own = c.type === 'template' ? c.config.values.map((v) => v.name.trim()) : []; // the designer's own names win
    return { part: c, title: `«${titleOf(c)}»`, wants: sharedIn(c).filter((t) => !own.includes(t)) };
  });
  const lost = users.flatMap(({ part, title, wants }) => {
    if (!wants.length) return [];
    const [all, usable] = [sharedValues, usableValues].map((list) => list(workflow, node, part).map((v) => v.label));
    return wants.filter((t) => !usable.includes(t)).map((t) => (all.includes(t)
      ? `${title} يستخدم «${t}»، ومكوّنه لا يسمح بإرسال محتواه إلى Claude. اسمح بذلك من إعداد ذلك المكوّن`
      : `${title} يستخدم «${t}»، وهو غير متاح قبل هذه الخطوة`));
  });
  const searched = !isCondition(node) || node.kind !== 'rules' ? [] : node.branches.flatMap((b) => b.rules).filter((r) => r.subject === 'text' && r.from);
  const texts = textSources(workflow, node).map((t) => t.id);
  if (searched.some((r) => !texts.includes(r.from))) lost.push('الشرط يفحص نص خطوة لم تعد تسبقه');
  // A choice that was renamed would send every run down the last path without a word.
  const odd = !isCondition(node) || node.kind !== 'rules' ? [] : node.branches.flatMap((b) => b.rules).filter((r) => r.subject === 'cell' && ['eq', 'neq'].includes(r.op)).flatMap((r) => {
    const writer = findShaped(workflow, r.fileId);
    return !writer || outputOf(writer).kind !== 'choice' || outputOf(writer).choices.some((c) => c.trim() === r.value.trim()) ? [] : [`يقارن بـ «${r.value}»، وهو ليس من اختيارات «${writer.name}»`];
  });
  return unique([...lost, ...odd, ...reads.flatMap(({ ref, columns, title, component, text }) => {
    const writer = workflow.agents.find((a) => a.id === ref.id);
    if (writer) {
      if (writer.id === node.id ? component.type !== 'draw' : !before.has(writer.id)) return [writer.id === node.id ? `${title} يقرأ مخرج وكيله قبل أن يُكتب. انقله إلى وكيل يليه` : `${title} يقرأ مخرج «${writer.name}»، ولا يوجد ربط يجعله يعمل قبله`];
      if (text) return [];
      if (!isShaped(writer)) return [`${title} يقرأ مخرج «${writer.name}»، ونوع مخرجه الآن نص`];
      const gone = columns.filter((c) => !outputColumns(writer).includes(c));
      return gone.length ? [`${title} يحتاج ما لم يعد في مخرج «${writer.name}»: ${gone.join('، ')}`] : [];
    }
    const owner = workflow.agents.find((a) => a.components.some((c) => c.id === ref.id));
    if (!owner) return [];
    if (owner.id !== node.id) return before.has(owner.id) ? [] : [`${title} يقرأ جدولاً من «${owner.name}»، ولا يوجد ربط يجعله يعمل قبله`];
    return component && dependsOn(workflow, findComponent(workflow, ref.id), component.id) ? [`${title} يقرأ من نتيجته نفسها`] : [];
  })]);
}

/** Clears every reference to cards and components that are gone, so what read them asks for a new choice. */
export function forgetIds(design, ids) {
  if (!ids.length) return design;
  const lost = (id) => (ids.includes(id) ? '' : id);
  return {
    ...design, agents: design.agents.map((a) => ({ ...a, components: a.components.map((c) => mapReads(c, lost)) })),
    conditions: design.conditions.map((c) => ({ ...c, branches: c.branches.map((b) => ({ ...b, rules: b.rules.map((x) => ({ ...x, fileId: lost(x.fileId), componentId: lost(x.componentId), ...(x.from && { from: lost(x.from) }) })) })) })),
  };
}

/** Rewrites table references: `change` gets an id and returns the new one. */
export function mapReads(component, change) {
  if (component.type === 'template') return { ...component, config: { ...component.config, values: component.config.values.map((v) => ({ ...v, table: { ...v.table, id: change(v.table.id) } })) } };
  if (component.type === 'script') return { ...component, config: { ...component.config, uses: component.config.uses.map((u) => ({ ...u, table: { ...u.table, id: change(u.table.id) } })) } };
  if (component.type === 'workflow') return { ...component, config: { ...component.config, files: component.config.files.map((f) => ({ ...f, table: { ...f.table, id: change(f.table.id) } })) } };
  const config = { ...component.config };
  for (const { key, ref } of readsOf(component)) config[key] = { ...ref, id: change(ref.id) };
  return { ...component, config };
}
