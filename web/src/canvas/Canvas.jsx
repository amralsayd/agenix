import { mirrorCard, mirrorPoint, RTL } from '../lib/i18n.js';
import { branchOf, executionOrder, INPUT_ID, linkProblem, nodeOf, nodesOf, REPORT_ID, sourceName, sourcesOf } from '@domain/graph.js';
import { Background, Controls, MarkerType, MiniMap, Panel, ReactFlow, useConnection, useNodesInitialized, useReactFlow } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { DRAG_TYPE, Palette } from '../components/Palette.jsx';
import { openTrigger } from '../triggers/TriggerDialog.jsx';
import { useResources } from '../lib/resources.js';
import { attempt, showToast } from '../lib/ui.jsx';
import { defaultSource } from './AddAgentDialog.jsx';
import { CATALOGUE } from '@domain/components.js';
import { readProblems } from '@domain/tables.js';
import { sourceColor } from './branches.js';
import { edgeTypes } from './LinkEdge.jsx';
import { CARD, finalAgents, passesBehindCard } from './layout.js';
import { isFixed, nodeTypes, sourceNamesOf } from './nodes.jsx';
import { useEditor } from './store.js';

export const ARIA = {
  'node.a11yDescription.default': 'اضغط Enter لاختيار البطاقة، ثم الأسهم لتحريكها، وDelete لحذفها.',
  'node.a11yDescription.keyboardDisabled': 'اضغط Enter لاختيار البطاقة.',
  'node.a11yDescription.ariaLiveMessage': ({ x, y }) => `انتقلت البطاقة إلى ${x}، ${y}`,
  'edge.a11yDescription.default': 'اضغط Enter لاختيار الخط، ثم Delete لفك الربط.',
  'controls.ariaLabel': 'أدوات العرض',
  'controls.zoomIn.ariaLabel': 'تكبير',
  'controls.zoomOut.ariaLabel': 'تصغير',
  'controls.fitView.ariaLabel': 'إظهار اللوحة كاملة',
  'controls.interactive.ariaLabel': 'قفل التحريك',
  'minimap.ariaLabel': 'خريطة مصغّرة',
  'handle.ariaLabel': 'نقطة ربط',
};
// Leaves room for the component library, which floats over the board.
const libraryWidth = () => (document.querySelector('.library')?.offsetWidth ?? 205) + 50;
const fit = () => ({ padding: innerWidth > 760 ? { x: '5%', y: '5%', [RTL ? 'right' : 'left']: `${libraryWidth()}px` } : { x: '5%', bottom: '5%', top: '76px' }, maxZoom: 1 });
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const fitOptions = () => ({ ...fit(), duration: calm() ? 0 : 350 });

function buildNodes(doc) {
  const order = executionOrder(nodesOf(doc)).filter((id) => doc.agents.some((a) => a.id === id));
  return [
    { id: INPUT_ID, type: 'start', position: mirrorCard(doc.input.position, CARD.width), data: {}, deletable: false, ariaLabel: 'المدخل الأولي' },
    ...doc.agents.map((agent) => ({
      id: agent.id, type: 'agent', position: mirrorCard(agent.position, CARD.width), ariaLabel: `وكيل: ${agent.name}`,
      data: { agent, order: order.indexOf(agent.id) + 1, sourceNames: sourceNamesOf(agent, doc), problems: readProblems(doc, agent) },
    })),
    ...doc.conditions.map((condition) => ({
      id: condition.id, type: 'condition', position: mirrorCard(condition.position, CARD.width), ariaLabel: `شرط: ${condition.name}`,
      data: { condition, sourceNames: sourceNamesOf(condition, doc) },
    })),
    { id: REPORT_ID, type: 'end', position: mirrorCard(doc.report.position, CARD.width), data: {}, deletable: false, ariaLabel: 'التقرير النهائي' },
  ];
}

function buildEdges(doc) {
  const edge = (ref, target, extra) => {
    const [from, to, color] = [sourceName(doc, ref), sourceName(doc, target), sourceColor(doc, ref)];
    return {
      id: `${ref}>${target}`, source: nodeOf(ref), sourceHandle: branchOf(ref), target, type: 'link', data: { ref, from, to, color, detour: passesBehindCard(doc, nodeOf(ref), target) },
      ariaLabel: `ربط من ${from} إلى ${to}`, markerEnd: { type: MarkerType.ArrowClosed, color: color ?? '#7FA79C' }, ...extra,
    };
  };
  return [
    ...nodesOf(doc).flatMap((n) => sourcesOf(n).map((s) => edge(s, n.id))),
    ...finalAgents(doc).map((a) => edge(a.id, REPORT_ID, { deletable: false })),
  ];
}
const refOf = (id, handle) => (handle ? `${id}/${handle}` : id);

/** Says what will happen if the dragged line is released here. */
function ConnectionHint() {
  const doc = useEditor((s) => s.doc);
  const connection = useConnection((c) => (c.inProgress ? [c.fromHandle.type, c.fromNode.id, c.fromHandle.id ?? '', c.toNode?.id ?? '', c.toHandle?.id ?? ''].join('|') : null));
  if (!connection) return null;
  const [type, from, fromHandle, to, toHandle] = connection.split('|');
  const nodes = nodesOf(doc);
  const problem = to && from !== to ? (type === 'source' ? linkProblem(nodes, refOf(from, fromHandle), to) : linkProblem(nodes, refOf(to, toHandle), from)) : null;
  return (
    <Panel position="top-center">
      <p className={`hint-pill ${problem ? 'bad' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>{problem ?? 'أفلت على بطاقة لربطها، أو في مكان فارغ لإضافة وكيل جديد.'}</p>
    </Panel>
  );
}

export function Canvas({ onReady, project }) {
  const doc = useEditor((s) => s.doc);
  const selected = useEditor((s) => s.selected);
  const { select, openAdd, link, move, remove, undo, edit, addComponent, addComponentAgent, addCondition } = useEditor.getState();
  const flow = useReactFlow();
  const ready = useNodesInitialized();
  const wrapper = useRef(null);

  // The document is the source of truth; React Flow only owns measurements and in-progress drags.
  const [nodes, setNodes] = useState(() => buildNodes(doc));
  const [edges, setEdges] = useState(() => buildEdges(doc));
  useEffect(() => {
    setNodes((old) => {
      const before = new Map(old.map((n) => [n.id, n]));
      return buildNodes(doc).map((n) => ({ ...before.get(n.id), ...n, selected: selected.includes(n.id) }));
    });
  }, [doc, selected]);
  useEffect(() => {
    setEdges((old) => {
      const picked = new Set(old.filter((e) => e.selected).map((e) => e.id));
      return buildEdges(doc).map((e) => ({ ...e, selected: picked.has(e.id) }));
    });
  }, [doc]);

  useEffect(() => { if (ready) onReady(flow); }, [ready, flow, onReady]);

  // Show a new card with its neighbours at a readable size, instead of shrinking the whole board.
  const count = nodesOf(doc).length;
  const lastCount = useRef(count);
  const known = useRef(new Set(nodesOf(doc).map((n) => n.id)));
  useEffect(() => {
    if (!ready || count === lastCount.current) return;
    if (count > lastCount.current) {
      const added = nodesOf(doc).find((n) => !known.current.has(n.id));
      const near = [added.id, ...sourcesOf(added).map(nodeOf), ...nodesOf(doc).filter((n) => n.inputs.agentIds.some((s) => nodeOf(s) === added.id)).map((n) => n.id)];
      // A card that has no measured size yet would be left out, and the board would settle on its neighbours only.
      const show = (tries) => {
        if (tries && !near.every((id) => flow.getNode(id)?.measured?.width)) requestAnimationFrame(() => show(tries - 1));
        else flow.fitView({ ...fitOptions(), minZoom: 0.6, nodes: near.map((id) => ({ id })) });
      };
      show(120);
    }
    lastCount.current = count;
    known.current = new Set(nodesOf(doc).map((n) => n.id));
  }, [ready, count, flow, doc]);

  const onNodesChange = useCallback((changes) => {
    setNodes((old) => changes.applyTo(old));
    const moves = {};
    let picked = null;
    for (const c of changes) {
      if (c.type === 'position' && c.position && !c.dragging) { const p = mirrorCard(c.position, CARD.width); moves[c.id] = { x: Math.round(p.x), y: Math.round(p.y) }; }
      if (c.type === 'select') {
        picked ??= new Set(useEditor.getState().selected);
        if (c.selected) picked.add(c.id); else picked.delete(c.id);
      }
    }
    if (Object.keys(moves).length) move(moves);
    if (picked) select([...picked]);
  }, [move, select]);
  const onEdgesChange = useCallback((changes) => setEdges((old) => changes.applyTo(old)), []);

  const tryLink = useCallback((source, target) => {
    const problem = link(source, target);
    if (problem) showToast(problem, { tone: 'error' });
  }, [link]);

  const onConnectEnd = useCallback((event, state) => {
    if (!state.fromNode || state.isValid) return;
    const from = state.fromNode.id;
    const fromRef = refOf(from, state.fromHandle.id);
    const forward = state.fromHandle.type === 'source';
    const point = 'changedTouches' in event ? event.changedTouches[0] : event;
    const under = document.elementFromPoint(point.clientX, point.clientY);
    // Anywhere on a card counts, not just its small handle.
    const to = state.toNode?.id ?? under?.closest('.react-flow__node')?.dataset.id;
    if (to === from) return;
    if (to) return tryLink(forward ? fromRef : refOf(to, state.toHandle?.id), forward ? to : from);
    if (!wrapper.current.contains(under)) return;
    const p = mirrorPoint(flow.screenToFlowPosition({ x: point.clientX, y: point.clientY }));
    const position = { x: forward ? p.x - CARD.width : p.x, y: p.y - CARD.height / 2 };
    openAdd(forward ? { sources: [fromRef], position } : { sources: [], target: from, position });
  }, [flow, openAdd, tryLink]);

  const onBeforeDelete = useCallback(async ({ nodes: gone, edges: cut }) => {
    const agents = gone.filter((n) => !isFixed(n.id)).map((n) => n.id);
    const links = cut.filter((e) => e.target !== REPORT_ID && e.selected).map((e) => ({ source: e.data.ref, target: e.target }));
    if (agents.length || links.length) {
      remove(agents, links);
      showToast(agents.length > 1 ? `حُذفت البطاقات (${agents.length}).` : agents.length ? 'حُذفت البطاقة.' : 'فُك الربط.', { action: { label: 'تراجع', run: undo } });
    }
    return false;
  }, [remove, undo]);

  // A component, or files from the desktop, lands on a card or creates a ready agent on an empty spot.
  const [dropTarget, setDropTarget] = useState(null);
  const place = (key, target, position, config) => {
    const { doc: d } = useEditor.getState();
    const agent = d.agents.some((a) => a.id === target);
    if (key === 'condition' && (agent || !target || target === INPUT_ID)) return addCondition({ sources: [target ?? defaultSource(d, useEditor.getState().selected)], position: target ? undefined : position });
    if (agent) return addComponent(target, key, config);
    if (target === INPUT_ID && key === 'files') {
      select([INPUT_ID]);
      if (config) edit((x) => ({ input: { ...x.input, fileIds: [...x.input.fileIds, ...config.fileIds] } }));
      return undefined;
    }
    const { group } = CATALOGUE.find((c) => c.key === key);
    if (target && !(target === INPUT_ID && key === 'ask')) return showToast(d.conditions.some((c) => c.id === target) ? 'الشرط لا يقبل مكونات. أفلت على وكيل أو في مكان فارغ.' : target === REPORT_ID ? 'التقرير لا يحتاج إلى مكونات. أفلت المكوّن على وكيل أو في مكان فارغ.' : 'المدخل الأولي يقبل «إدراج ملف» فقط. أفلت المكوّن على وكيل أو في مكان فارغ.', { tone: 'error' });
    const sources = [key === 'http-send' || group === 'data' ? defaultSource(d, []) : INPUT_ID];
    return addComponentAgent(key, { model: project.defaultModel, effort: project.defaultEffort }, { sources, position: target ? undefined : position }, config);
  };
  const pick = (key) => {
    const usable = (id) => doc.agents.some((a) => a.id === id) || (id === INPUT_ID && ['files', 'condition'].includes(key));
    const chosen = selected.length === 1 && usable(selected[0]) ? selected[0] : null;
    place(key, chosen);
  };
  const cardUnder = (e) => e.target.closest('.react-flow__node')?.dataset.id ?? null;
  const onDragOver = (e) => {
    if (!e.dataTransfer.types.some((t) => t === DRAG_TYPE || t === 'Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setDropTarget(cardUnder(e) ?? 'board');
  };
  const onDrop = async (e) => {
    e.preventDefault();
    setDropTarget(null);
    const target = cardUnder(e);
    const p = mirrorPoint(flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
    const position = { x: p.x - CARD.width / 2, y: p.y - 40 };
    const key = e.dataTransfer.getData(DRAG_TYPE);
    if (key) return place(key, target, position);
    const files = [...e.dataTransfer.files];
    if (!files.length) return undefined;
    showToast('جارٍ رفع الملفات…');
    const saved = await attempt(() => useResources.getState().upload(files));
    if (!saved) return undefined;
    showToast(saved.length === 1 ? 'رُفع الملف وأُرفق.' : `رُفعت الملفات وأُرفقت (${saved.length}).`);
    return place('files', target, position, { fileIds: saved.map((f) => f.id) });
  };

  const isValidConnection = useCallback((c) => linkProblem(nodesOf(useEditor.getState().doc), refOf(c.source, c.sourceHandle), c.target) === null, []);

  return (
    <div className={`canvas ${dropTarget === 'board' ? 'dropping' : ''}`} dir="ltr" ref={wrapper} onDragOver={onDragOver} onDrop={onDrop}
      onDragLeave={(e) => { if (!wrapper.current.contains(e.relatedTarget)) setDropTarget(null); }}>
      {dropTarget && dropTarget !== 'board' && <style>{`.react-flow__node[data-id="${dropTarget}"] .node { border-color: var(--primary); box-shadow: 0 0 0 5px var(--primary-mid); }`}</style>}
      <ReactFlow
        nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
        onConnect={(c) => tryLink(refOf(c.source, c.sourceHandle), c.target)} onConnectEnd={onConnectEnd}
        isValidConnection={isValidConnection} onBeforeDelete={onBeforeDelete}
        connectionRadius={45} selectNodesOnDrag={false} deleteKeyCode={['Delete', 'Backspace']}
        fitView fitViewOptions={fit()} minZoom={0.2} maxZoom={1.6} ariaLabelConfig={ARIA}
      >
        <Background gap={22} color="#DCD9CF" />
        <Controls showInteractive={false} position={RTL ? 'bottom-left' : 'bottom-right'} />
        {count > 4 && <MiniMap pannable zoomable position={RTL ? 'bottom-right' : 'bottom-left'} nodeColor="#9FC0B6" maskColor="rgb(247 246 242 / 0.75)" />}
        <Panel position={RTL ? 'top-right' : 'top-left'} className="library"><Palette onPick={pick} onTrigger={(kind) => openTrigger({ pid: project.id, wid: useEditor.getState().url.split('/')[4], kind })} /></Panel>
        <ConnectionHint />
        {count === 0 && (
          <Panel position="bottom-center">
            <div className="start-card" dir={RTL ? 'rtl' : 'ltr'}>
              <p>أضف أول وكيل ليستلم المدخل ويبدأ العمل عليه.</p>
              <button className="btn primary" onClick={() => openAdd({ sources: [INPUT_ID] })}><Icon name="plus" /> إضافة أول وكيل</button>
            </div>
          </Panel>
        )}
      </ReactFlow>
    </div>
  );
}
