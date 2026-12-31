import { byTool, LANGUAGES, workerOf } from '@domain/script.js';
import { RTL } from '../lib/i18n.js';
import { viaOf, WAYS } from '@domain/ai.js';
import { catalogueFor, componentMissing, sendsData } from '@domain/components.js';
import { titleOf } from '@domain/tables.js';
import { needsApproval } from '@domain/run.js';
import { branchesOf, conditionMissing, describeBranch, ELSE_ID } from '@domain/conditions.js';
import { INPUT_ID, missingIn, REPORT_ID, sameSettings, sourceName, sourcesOf } from '@domain/graph.js';
import { describeOutput } from '@domain/output.js';
import { Handle, Position } from '@xyflow/react';
import { memo } from 'react';
import { Icon } from '../lib/icons.jsx';
import { EFFORT_LABELS, useConfig, useProject } from '../lib/config.js';
import { fileIcon, useResources } from '../lib/resources.js';
import { formatDate } from '../lib/ui.jsx';
import { TRIGGERS } from '@domain/triggers.js';
import { useTriggers } from '../triggers/useTriggers.js';
import { branchColor } from './branches.js';
import { useEditor } from './store.js';

const In = (props) => <Handle type="target" position={RTL ? Position.Right : Position.Left} {...props} />;
const Out = (props) => <Handle type="source" position={RTL ? Position.Left : Position.Right} {...props} />;

const InputNode = memo(function InputNode({ selected }) {
  const { text, fileIds } = useEditor((s) => s.doc.input);
  const triggers = useTriggers();
  const files = useResources((s) => s.files);
  const names = fileIds.map((id) => files?.find((f) => f.id === id)).filter(Boolean);
  return (
    <div className={`node terminal ${selected ? 'selected' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>
      <header><span className="node-icon"><Icon name="inbox" /></span><strong>المدخل الأولي</strong></header>
      <p className="clamp" dir="auto">{text || 'اضغط لكتابة وصف المشروع أو إرفاق ملفات يبدأ منها الوكلاء.'}</p>
      {names.length > 0 && (
        <ul className="chips">
          {names.slice(0, 3).map((f) => <li key={f.id} className="chip" title={f.name}><Icon name={fileIcon(f)} /> <span dir="auto">{f.name}</span></li>)}
          {names.length > 3 && <li className="chip">+{names.length - 3}</li>}
        </ul>
      )}
      {triggers.length > 0 && <ul className="chips">{triggers.map((t) => <li key={t.id} className={`chip ${t.enabled ? '' : 'off'}`} title={t.enabled ? 'المشغّل يعمل' : 'المشغّل متوقف'}><Icon name={TRIGGERS[t.kind].icon} /> <span dir="auto">{t.name}</span></li>)}</ul>}
      <Out title="اسحب للربط بوكيل" />
    </div>
  );
});

const ReportNode = memo(function ReportNode({ selected }) {
  return (
    <div className={`node terminal ${selected ? 'selected' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>
      <In isConnectableStart={false} />
      <header><span className="node-icon"><Icon name="file-lines" /></span><strong>التقرير النهائي</strong></header>
      <p>يجمع مخرجات كل الوكلاء تلقائياً.</p>
    </div>
  );
});

function ComponentChip({ agentId, component }) {
  const configure = useEditor((s) => s.configure);
  const kind = catalogueFor(component);
  const missing = componentMissing(component);
  const count = component.type === 'files' && component.config.fileIds.length > 1 ? ` (${component.config.fileIds.length})` : '';
  return (
    <li>
      <button type="button" className={`chip kind-${kind.group ?? kind.key} nodrag`} title={missing ? `${missing}. اضغط للإعداد.` : 'اضغط للإعداد والتجربة'}
        onClick={(e) => { e.stopPropagation(); configure({ agentId, componentId: component.id }); }}>
        <Icon name={missing ? 'triangle-exclamation' : kind.icon} /> <span className="clip">{titleOf(component)}</span>{count}
      </button>
    </li>
  );
}

/** How this card did when it last worked. An edit since then means the result no longer speaks for it. */
function LastResult({ node }) {
  const last = useEditor((s) => s.last[node.id]);
  if (!last) return null;
  const [look, icon, label] = !sameSettings(last.node, node) ? ['stale', 'rotate-right', 'يحتاج إعادة تجربة'] : last.status === 'failed' ? ['failed', 'circle-xmark', 'فشل آخر مرة'] : ['done', 'circle-check', 'سليم'];
  return <span className={`badge last ${look}`} title={`${last.mode === 'test' ? 'آخر اختبار آمن' : 'آخر تشغيل فعلي'}: ${formatDate(last.at)}${look === 'failed' ? `. ${last.error}` : ''}`}><Icon name={icon} /> {label}</span>;
}

const AgentNode = memo(function AgentNode({ data: { agent, order, sourceNames, problems }, selected }) {
  const { models } = useConfig();
  const patch = useEditor((s) => s.patchAgents);
  const model = models.find((m) => m.id === agent.model);
  const via = viaOf(agent, useProject());
  const missing = [...missingIn(agent), ...problems];
  const manual = needsApproval(agent);
  const locked = agent.components.some(sendsData);
  return (
    <div className={`node ${selected ? 'selected' : ''} ${missing.length ? 'incomplete' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>
      <In title="يستقبل من هنا" />
      <header>
        <span className="node-icon"><Icon name={agent.icon} /></span>
        <strong dir="auto">{agent.name || 'وكيل بلا اسم'}</strong>
        <span className="order" title="ترتيب التنفيذ">{order}</span>
      </header>
      {agent.role && <p className="clamp" dir="auto">{agent.role}</p>}
      {agent.components.length > 0 && (
        <ul className="chips">
          {agent.components.map((c) => <ComponentChip key={c.id} agentId={agent.id} component={c} />)}
        </ul>
      )}
      <dl>
        <div><dt>يستقبل</dt><dd title={sourceNames.join('، ')}>{sourceNames.join('، ') || 'لا شيء بعد'}</dd></div>
        <div><dt>يُخرج</dt><dd title={describeOutput(agent)}>{describeOutput(agent)}</dd></div>
        <div><dt>{byTool(agent) ? 'ينفّذه' : 'النموذج'}</dt><dd>{agent.by === 'workflow' ? <><Icon name="sitemap" /> آلية أخرى</> : agent.by === 'script' ? <><Icon name="terminal" /> سكربت {LANGUAGES[workerOf(agent)?.config.language] ?? ''}، بلا توكنز</> : <>{model?.external && <span className="external" title={`عبر ${WAYS[via]}. تُرسل بياناته خارج جهازك.`}><Icon name={via === 'api' ? 'key' : 'terminal'} /></span>} {model?.name ?? agent.model}{model?.efforts.length ? `، جهد ${EFFORT_LABELS[agent.effort]}` : ''}</>}</dd></div>
      </dl>
      {missing.length > 0 && <p className="missing"><Icon name="triangle-exclamation" /> <span>ينقصه: {missing.join('، ')}</span></p>}
      <div className="node-foot">
        <button type="button" className={`mode nodrag ${manual ? 'manual' : ''}`} aria-pressed={manual} disabled={locked}
          title={locked ? 'هذا الوكيل يرسل بيانات، فيتوقف دائماً لموافقتك.' : manual ? 'يتوقف بعد هذا الوكيل حتى توافق. اضغط ليصبح تلقائياً.' : 'تنتقل نتيجته مباشرة. اضغط ليتوقف وينتظر موافقتك.'}
          onClick={(e) => { e.stopPropagation(); patch([agent.id], { mode: manual ? 'auto' : 'approval' }); }}>
          {manual ? <><Icon name="hand" /> بموافقتك</> : <><Icon name="bolt" /> تلقائي</>}
        </button>
        <LastResult node={agent} />
      </div>
      <Out title="اسحب للربط بوكيل آخر" />
    </div>
  );
});

const ConditionNode = memo(function ConditionNode({ data: { condition, sourceNames }, selected }) {
  const missing = conditionMissing(condition);
  return (
    <div className={`node condition ${selected ? 'selected' : ''}`} dir={RTL ? 'rtl' : 'ltr'}>
      <In title="النتيجة التي يفحصها" />
      <header>
        <span className="node-icon kind-condition"><Icon name="branch" /></span>
        <strong dir="auto">{condition.name || 'شرط بلا اسم'}</strong>
      </header>
      <p className="muted">{sourceNames.length ? `بعد ${sourceNames[0]}` : 'غير مربوط بعد'}{{ user: '، والقرار لك', model: '، والقرار لـ Claude' }[condition.kind]}</p>
      <Branches condition={condition} describe />
      <LastResult node={condition} />
      {missing.length > 0 && <p className="missing"><Icon name="triangle-exclamation" /> <span className="clamp">ينقصه: {missing.join('، ')}</span></p>}
    </div>
  );
});

/** One row per path, each with its own link point. `chosen` dims the paths that were not taken. */
export function Branches({ condition, describe, chosen, connectable = true }) {
  return (
    <ul className="branches">
      {branchesOf(condition).map((b) => (
        <li key={b.id} style={{ '--branch': branchColor(condition, b.id) }} className={chosen ? (chosen === b.id ? 'chosen' : 'off') : ''}>
          <strong dir="auto">{b.label || 'مسار بلا اسم'}</strong>
          {describe && condition.kind === 'rules' && b.id !== ELSE_ID && b.rules.length > 0 && <small>إذا كان {describeBranch(b)}</small>}
          {describe && condition.kind === 'model' && b.when && <small dir="auto">إذا: {b.when}</small>}
          <Out id={b.id} isConnectable={connectable} title={connectable ? 'اسحب لربط هذا المسار بوكيل' : undefined} />
        </li>
      ))}
    </ul>
  );
}

export const nodeTypes = { start: InputNode, end: ReportNode, agent: AgentNode, condition: ConditionNode };

export const sourceNamesOf = (node, doc) => sourcesOf(node).map((s) => sourceName(doc, s));
export const isFixed = (id) => id === INPUT_ID || id === REPORT_ID;
