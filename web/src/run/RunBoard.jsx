import { mirrorCard, RTL } from '../lib/i18n.js';
import { catalogueFor } from '@domain/components.js';
import { branchOf, executionOrder, INPUT_ID, nodeOf, nodesOf, REPORT_ID, sourcesOf } from '@domain/graph.js';
import { titleOf } from '@domain/tables.js';
import { outputInShort } from '@domain/output.js';
import { isActive } from '@domain/run.js';
import { byScript, byTool, LANGUAGES, scriptOf } from '@domain/script.js';
import { Background, BaseEdge, Controls, getBezierPath, Handle, MarkerType, Position, ReactFlow, useReactFlow } from '@xyflow/react';
import { memo, useEffect, useMemo, useState } from 'react';
import { ARIA, fitOptions } from '../canvas/Canvas.jsx';
import { sourceColor } from '../canvas/branches.js';
import { Branches } from '../canvas/nodes.jsx';
import { CARD, finalAgents, passesBehindCard } from '../canvas/layout.js';
import { pathBelow } from '../canvas/LinkEdge.jsx';
import { EFFORT_LABELS, formatCost, useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { seconds, STEP_STATUS } from './status.js';

const In = () => <Handle type="target" position={RTL ? Position.Right : Position.Left} isConnectable={false} />;
const Out = () => <Handle type="source" position={RTL ? Position.Left : Position.Right} isConnectable={false} />;

export function StepBadge({ status, decides }) {
  const [icon, label] = decides && status === 'awaiting' ? ['hand', 'ينتظر قرارك'] : STEP_STATUS[status];
  return <span className={`badge ${status}`}><Icon name={icon} spin={status === 'running'} /> {label}</span>;
}

/** A card has room for a few words, not for Markdown signs. */
const asPlain = (text) => text.replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '').replace(/^\s*(#+|[-*]|\d+\.)\s+/gm, '').replace(/\*\*|`/g, '').replace(/\s*\|\s*/g, ' ');

const Terminal = memo(function Terminal({ data, selected }) {
  return (
    <div className={`node terminal ${selected ? 'selected' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>
      {data.end && <In />}
      <header><span className="node-icon"><Icon name={data.end ? 'file-lines' : 'inbox'} /></span><strong>{data.title}</strong></header>
      <p className="clamp" dir="auto">{data.text}</p>
      {!data.end && <Out />}
    </div>
  );
});

const Agent = memo(function Agent({ data: { agent, order, step, text, real }, selected }) {
  const { models } = useConfig();
  const model = real && !byTool(agent) && models.find((m) => m.id === agent.model);
  const attempt = step?.attempts.at(-1);
  const status = step?.status ?? 'pending';
  return (
    <div className={`node run-node ${status} ${selected ? 'selected' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>
      <In />
      <header>
        <span className="node-icon"><Icon name={agent.icon} /></span>
        <strong dir="auto">{agent.name || 'وكيل بلا اسم'}</strong>
        <span className="order" title="ترتيب التنفيذ">{order}</span>
      </header>
      {agent.components.length > 0 && (
        <ul className="chips">
          {agent.components.map((c) => {
            const kind = catalogueFor(c);
            return <li key={c.id} className={`chip kind-${kind.group ?? kind.key}`}><Icon name={kind.icon} /> <span className="clip">{titleOf(c)}</span></li>;
          })}
        </ul>
      )}
      <p className={status === 'running' ? 'live-text' : 'clamp'} dir="auto"><span>{status === 'failed' ? attempt.error : ((attempt?.model || attempt?.by) && text ? asPlain(text) : text) || (status === 'running' && attempt?.model ? `${attempt.model.name} يقرأ ويفكر…` : agent.role)}</span></p>
      {byScript(agent) && <p className="run-model"><Icon name="terminal" /> سكربت {LANGUAGES[scriptOf(agent)?.config.language] ?? ''}</p>}
      {Object.values(step?.links ?? {}).filter((l) => l.total).map((l) => <p key={l.rid} className="run-model"><Icon name="sitemap" /> <bdi>{l.name}</bdi>: {l.done} من {l.total}</p>)}
      {model && <p className="run-model"><Icon name="brain" /> {model.name}{model.efforts.length > 0 && `، ${EFFORT_LABELS[agent.effort]}`}</p>}
      <footer><StepBadge status={status} />{attempt?.ms != null && status !== 'running' && <small>{seconds(attempt.ms)}{attempt.cost != null && `، ${attempt.model.via === 'bridge' ? 'agent-bridge' : formatCost(attempt.cost)}`}</small>}</footer>
      <Out />
    </div>
  );
});

const Condition = memo(function Condition({ data: { condition, step }, selected }) {
  const status = step?.status ?? 'pending';
  const decision = step?.attempts.at(-1)?.decision;
  return (
    <div className={`node run-node condition ${status} ${selected ? 'selected' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>
      <In />
      <header><span className="node-icon kind-condition"><Icon name="branch" /></span><strong dir="auto">{condition.name || 'شرط بلا اسم'}</strong></header>
      <Branches condition={condition} connectable={false} chosen={status === 'done' ? decision.branchId : null} />
      {status === 'failed' && <p className="clamp" dir="auto">{step.attempts.at(-1).error}</p>}
      <footer><StepBadge status={status} decides /></footer>
    </div>
  );
});

function Flow({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, data }) {
  const [path] = data.detour
    ? pathBelow(sourceX, sourceY, targetX, targetY)
    : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  return <BaseEdge path={path} markerEnd={markerEnd} className={data.look} style={data.color && data.look !== 'off' ? { stroke: data.color } : undefined} />;
}
const nodeTypes = { terminal: Terminal, agent: Agent, condition: Condition };
const edgeTypes = { flow: Flow };

/** The same board as the design screen, for watching only: nothing can be moved, linked or edited here. */
export function RunBoard({ workflow, run, real, live, selected, onSelect }) {
  const wanted = useMemo(() => {
    const order = executionOrder(nodesOf(workflow)).filter((id) => workflow.agents.some((a) => a.id === id));
    const fixed = { type: 'terminal', draggable: false };
    return [
      { ...fixed, id: INPUT_ID, position: mirrorCard(workflow.input.position, CARD.width), ariaLabel: 'المدخل الأولي', data: { title: 'المدخل الأولي', text: workflow.input.text || (workflow.input.fileIds.length ? 'ملفات مرفقة' : 'بلا نص') } },
      ...workflow.agents.map((agent) => {
        const step = run?.steps[agent.id];
        const text = live[agent.id] ?? step?.approvedOutput ?? step?.attempts.at(-1)?.output;
        return { id: agent.id, type: 'agent', position: mirrorCard(agent.position, CARD.width), ariaLabel: `وكيل: ${agent.name}، ${STEP_STATUS[step?.status ?? 'pending'][1]}`, data: { agent, order: order.indexOf(agent.id) + 1, step, real, text: outputInShort(agent, text) } };
      }),
      ...workflow.conditions.map((condition) => ({ id: condition.id, type: 'condition', position: mirrorCard(condition.position, CARD.width), ariaLabel: `شرط: ${condition.name}، ${STEP_STATUS[run?.steps[condition.id]?.status ?? 'pending'][1]}`, data: { condition, step: run?.steps[condition.id] } })),
      { ...fixed, id: REPORT_ID, position: mirrorCard(workflow.report.position, CARD.width), ariaLabel: 'التقرير النهائي', data: { end: true, title: 'التقرير النهائي', text: run?.state === 'done' ? 'جاهز. اضغط لعرضه.' : 'يكتمل بعد انتهاء كل الوكلاء.' } },
    ].map((n) => ({ ...n, selected: n.id === selected }));
  }, [workflow, run, live, real, selected]);

  // The details panel takes room from the board; keep every card in view when it opens or closes.
  const flow = useReactFlow();
  const panelOpen = selected !== null;
  useEffect(() => {
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => flow.fitView({ ...fitOptions(), padding: '6%' })));
    return () => cancelAnimationFrame(frame);
  }, [panelOpen, flow]);

  // React Flow hides a card until it is measured, so measurements must survive every update.
  const [nodes, setNodes] = useState(wanted);
  useEffect(() => {
    setNodes((old) => { const before = new Map(old.map((n) => [n.id, n])); return wanted.map((n) => ({ ...before.get(n.id), ...n })); });
  }, [wanted]);
  const onNodesChange = (changes) => {
    setNodes((old) => changes.applyTo(old));
    for (const c of changes) if (c.type === 'select' && c.selected) onSelect(c.id);
  };

  const edges = useMemo(() => {
    const statusOf = (id) => run?.steps[id]?.status;
    const edge = (ref, target) => {
      const source = nodeOf(ref);
      const color = sourceColor(workflow, ref);
      const flowing = statusOf(target) === 'running';
      const passed = run && (source === INPUT_ID ? run.steps[target]?.attempts.length > 0 : isActive(run, ref));
      const off = run && source !== INPUT_ID && !passed && ['done', 'skipped'].includes(statusOf(source));
      const look = off ? 'off' : flowing ? 'flowing' : passed ? 'passed' : 'waiting';
      return { id: `${ref}>${target}`, source, sourceHandle: branchOf(ref), target, type: 'flow', focusable: false, data: { look, color, detour: passesBehindCard(workflow, source, target) }, markerEnd: { type: MarkerType.ArrowClosed, color: look === 'off' ? '#DCD9CF' : color ?? (look === 'waiting' ? '#C9C6BA' : '#2E6F63') } };
    };
    return [...nodesOf(workflow).flatMap((n) => sourcesOf(n).map((s) => edge(s, n.id))), ...finalAgents(workflow).map((a) => edge(a.id, REPORT_ID))];
  }, [workflow, run]);

  return (
    <div className="canvas run-canvas" dir="ltr">
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} ariaLabelConfig={ARIA}
        nodesDraggable={false} nodesConnectable={false} edgesFocusable={false} deleteKeyCode={null} elementsSelectable
        onNodesChange={onNodesChange}
        onPaneClick={() => onSelect(null)}
        fitView fitViewOptions={{ ...fitOptions(), padding: '6%' }} minZoom={0.2} maxZoom={1.6}>
        <Background gap={22} color="#DCD9CF" />
        <Controls showInteractive={false} position={RTL ? 'bottom-left' : 'bottom-right'} />
      </ReactFlow>
    </div>
  );
}
