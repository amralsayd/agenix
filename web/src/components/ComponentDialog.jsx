import { bySelf } from '@domain/browser.js';
import { catalogueFor, componentMissing, isData, sendsData } from '@domain/components.js';
import { useRef, useState } from 'react';
import { findShaped, readsOf } from '@domain/tables.js';
import { shapedOutputs, useEditor } from '../canvas/store.js';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { ShareField } from '../ai/ShareField.jsx';
import { api } from '../lib/api.js';
import { useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { attempt, Dialog, Field, showToast } from '../lib/ui.jsx';
import { AskForm } from './AskForm.jsx';
import { BrowserForm } from './BrowserForm.jsx';
import { Cases } from './Cases.jsx';
import { DataForm } from './DataForm.jsx';
import { FilesField } from './FilesField.jsx';
import { DrawForm } from './DrawForm.jsx';
import { HttpForm } from './HttpForm.jsx';
import { McpForm } from './McpForm.jsx';
import { MessageForm } from './MessageForm.jsx';
import { byTool, changesScript } from '@domain/script.js';
import { SaveForm } from './SaveForm.jsx';
import { ScriptApproval, ScriptForm } from './ScriptForm.jsx';
import { ValueBar } from './ValueBar.jsx';
import { WorkflowForm } from './WorkflowForm.jsx';
import { TryResult } from './TryResult.jsx';

export function ComponentDialog({ agent, component }) {
  const pid = useResources((s) => s.pid);
  const { patchAgents, patchComponent, removeComponent, configure, undo } = useEditor.getState();
  const [tried, setTried] = useState(null);
  const [busy, setBusy] = useState(false);
  const resultRef = useRef(null);
  const { config } = component;
  const modelName = useConfig().models.find((m) => m.id === agent.model)?.name ?? agent.model;
  const kind = catalogueFor(component);
  const sends = sendsData(component);
  const script = component.type === 'script';
  // Trying a script is part of judging it, so that does not wait for the approval.
  const missing = componentMissing(script ? { ...component, config: { ...config, approved: true } } : component);
  const plain = component.type === 'workflow' || (component.type === 'ask' && !config.sampleIds.length);
  // A result only speaks for the exact settings that produced it, here and in the tables it reads.
  const agentsNow = useEditor((s) => s.doc.agents);
  const onExample = agentsNow.length > 0 && readsOf(component).some((r) => findShaped({ agents: agentsNow }, r.ref.id));
  const fresh = tried?.agents === agentsNow ? tried.result : null;
  const change = (patch) => patchComponent(agent.id, component.id, script && !('approved' in patch) && changesScript(config, patch) ? { ...patch, approved: false } : patch);

  const run = async () => {
    const { agents } = useEditor.getState().doc;
    setBusy(true);
    const result = await attempt(() => api('POST', `/projects/${pid}/components/try`, { component, ...((isData(component) || ['draw', 'save', 'script'].includes(component.type)) && { related: useEditor.getState().doc.agents.flatMap((a) => a.components), outputs: shapedOutputs() }), ...(script && { input: useEditor.getState().doc.input.text }) }));
    setBusy(false);
    if (!result) return;
    // Columns are learned from the first result, for the steps that read this table.
    if (script && !config.columns.length && result.output?.type === 'table' && result.output.columns.length) change({ columns: result.output.columns.slice(0, 50) });
    setTried({ agents: useEditor.getState().doc.agents === agents || script ? useEditor.getState().doc.agents : agents, result });
    requestAnimationFrame(() => resultRef.current?.scrollIntoView({ block: 'nearest' }));
  };
  const remove = () => {
    removeComponent(agent.id, component.id);
    showToast('أُزيل المكوّن.', { action: { label: 'تراجع', run: undo } });
  };

  return (
    <Dialog wide title={<><span className={`node-icon kind-${kind.group ?? kind.key}`}><Icon name={kind.icon} /></span> {kind.name}</>} onClose={() => configure(null)}>
      <p className="muted">داخل الوكيل «{agent.name || 'بلا اسم'}». {kind.description}.</p>
      {component.type === 'ask' && <AskForm component={component} onChange={change} />}
      {isData(component) && <DataForm agent={agent} component={component} onChange={change} />}
      {component.type === 'draw' && <DrawForm agent={agent} component={component} onChange={change} />}
      {component.type === 'save' && <SaveForm agent={agent} component={component} onChange={change} />}
      {script && <ScriptForm agent={agent} component={component} tried={fresh} onChange={change} />}
      {component.type === 'workflow' && <WorkflowForm agent={agent} component={component} onChange={change} />}
      {component.type === 'files' && <FilesField fileIds={config.fileIds} onChange={(update) => change((c) => ({ fileIds: update(c.fileIds) }))} />}
      {component.type === 'web' && (
        <Field label="رابط الصفحة" hint="يُقرأ نص الصفحة وروابطها كما تصل من الموقع. الصفحات التي تطلب تسجيل دخول لا تُقرأ.">
          {(id) => <input id={id} data-tokens dir="ltr" inputMode="url" maxLength={4000} autoFocus value={config.url} placeholder="https://example.com/article" onChange={(e) => change({ url: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && !missing && !busy && run()} />}
        </Field>
      )}
      {['web', 'draw', 'filter', 'compare', 'sort', 'formula'].includes(component.type) && <ValueBar node={agent} component={component} base={component.type === 'draw' ? ['result', 'received', 'input'] : ['received', 'input']} />}
      {component.type === 'http' && <HttpForm agent={agent} component={component} onChange={change} />}
      {component.type === 'mcp' && <McpForm agent={agent} component={component} onChange={change} />}
      {component.type === 'browser' && <BrowserForm agent={agent} component={component} onChange={change} />}
      {component.type === 'message' && <MessageForm agent={agent} component={component} onChange={change} />}
      {['ask', 'files', 'http', 'mcp', 'browser'].includes(component.type) && !sends && !bySelf(component) && <ShareField type={component.type} agent={agent} share={config.share} onChange={(share) => change({ share })} />}
      {!byTool(agent) && <details className="fold">
        <summary><Icon name="brain" /> من يكتب نتيجة هذه الخطوة: {modelName}</summary>
        <ModelPicker model={agent.model} effort={agent.effort} via={agent.via ?? 'project'} onChange={(p) => patchAgents([agent.id], p)} />
        <p className="hint">يسري على الوكيل «{agent.name || 'بلا اسم'}» كله. المكوّن نفسه ينفّذه النظام، ثم يحلل النموذج ناتجه.</p>
      </details>}
      {sends && <p className="note"><Icon name="hand" /> الإرسال الفعلي يتم من شاشة «التشغيل والاختبار» بعد موافقتك، ولا يحدث من هنا.</p>}
      <div className="actions">
        {!plain && <button type="button" className="btn primary" disabled={busy || Boolean(missing)} title={missing ?? undefined} onClick={() => run()}>
          <Icon name={busy ? 'spinner' : sends ? 'eye' : 'play'} spin={busy} /> {busy ? 'جارٍ التنفيذ…' : sends ? 'معاينة ما سيُنفَّذ' : component.type === 'rows' ? 'جرّب على رد الخدمة' : ['draw', 'extract', 'template', 'save', 'script'].includes(component.type) ? 'جرّب' : isData(component) ? 'جرّب على بيانات المثال' : ['mcp', 'browser'].includes(component.type) ? 'جرّب' : component.type === 'ask' ? 'معاينة ملف المثال' : 'فحص الإعداد'}
        </button>}
        <button type="button" className={plain ? 'btn primary' : 'btn'} onClick={() => configure(null)}>تم</button>
        <button type="button" className="btn quiet end" onClick={remove}><Icon name="trash-can" /> إزالة المكوّن</button>
      </div>
      {onExample && <p className="hint">التجربة هنا على قيم مثال، لأن الوكيل لا يكتب مخرجه إلا وقت التشغيل.</p>}
      <div ref={resultRef}>{fresh && <TryResult result={fresh} />}</div>
      {script && <ScriptApproval missing={missing} approved={config.approved} onApprove={() => { change({ approved: true }); showToast('اعتُمد السكربت.'); }} />}
      {isData(component) && <Cases component={component} missing={missing} canSave={Boolean(fresh) && fresh.status !== 'error'} />}
    </Dialog>
  );
}
