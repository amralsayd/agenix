import { catalogueFor, componentMissing, sendsData } from '@domain/components.js';
import { readProblems, titleOf } from '@domain/tables.js';
import { needsApproval } from '@domain/run.js';
import { byTool, workerOf } from '@domain/script.js';
import { INPUT_ID, linkProblem, nodesOf, REPORT_ID, sourceName, sourcesOf } from '@domain/graph.js';
import { FilesField } from '../components/FilesField.jsx';
import { Palette } from '../components/Palette.jsx';
import { AGENT_ICONS, Icon } from '../lib/icons.jsx';
import { outletsOf } from '../canvas/branches.js';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { ShareField } from '../ai/ShareField.jsx';
import { useConfig } from '../lib/config.js';
import { useEditor } from '../canvas/store.js';
import { ConditionPanel } from './ConditionPanel.jsx';
import { OutputForm } from './OutputForm.jsx';
import { describeTrigger, TRIGGERS } from '@domain/triggers.js';
import { openTrigger, TriggerKinds } from '../triggers/TriggerDialog.jsx';
import { useTriggers } from '../triggers/useTriggers.js';
import { Field, IconButton, showToast } from '../lib/ui.jsx';

export function SidePanel() {
  const { doc, selected } = useEditor();
  const { select } = useEditor.getState();
  const agents = doc.agents.filter((a) => selected.includes(a.id));
  const close = () => select([]);

  const condition = agents.length === 0 && doc.conditions.find((c) => selected.includes(c.id));
  const removeCondition = () => {
    useEditor.getState().remove([condition.id]);
    showToast('حُذف الشرط.', { action: { label: 'تراجع', run: useEditor.getState().undo } });
  };

  let content = null;
  if (agents.length === 1) content = <AgentPanel key={agents[0].id} agent={agents[0]} doc={doc} close={close} />;
  else if (agents.length > 1) content = <BulkPanel agents={agents} close={close} />;
  else if (condition) {
    content = (
      <>
        <Head title={condition.name || 'شرط بلا اسم'} close={close}><IconButton label="حذف الشرط" onClick={removeCondition}><Icon name="trash-can" /></IconButton></Head>
        <ConditionPanel key={condition.id} condition={condition} doc={doc} />
      </>
    );
  } else if (selected.includes(INPUT_ID)) content = <InputPanel input={doc.input} close={close} />;
  else if (selected.includes(REPORT_ID)) content = <ReportPanel close={close} />;
  return content && <aside className="side-panel" aria-label="الإعدادات">{content}</aside>;
}

function Head({ title, close, children }) {
  return (
    <header className="panel-head">
      <h2 dir="auto">{title}</h2>
      {children}
      <IconButton label="إغلاق اللوحة" onClick={close}><Icon name="xmark" /></IconButton>
    </header>
  );
}

function AgentPanel({ agent, doc, close }) {
  const { patchAgents, link, unlink, remove, duplicateAgent, undo, addComponent, configure } = useEditor.getState();
  const text = (field) => ({ value: agent[field], onChange: (e) => patchAgents([agent.id], { [field]: e.target.value }, field), dir: 'auto' });
  const sources = sourcesOf(agent);
  const options = [INPUT_ID, ...outletsOf(doc)].filter((s) => s !== agent.id).map((id) => ({ id, name: sourceName(doc, id) }));
  const removeAgent = () => {
    remove([agent.id]);
    showToast('حُذف الوكيل.', { action: { label: 'تراجع', run: undo } });
  };
  return (
    <>
      <Head title={agent.name || 'وكيل بلا اسم'} close={close}>
        <IconButton label="نسخ الوكيل" onClick={() => duplicateAgent(agent.id)}><Icon name="copy" /></IconButton>
        <IconButton label="حذف الوكيل" onClick={removeAgent}><Icon name="trash-can" /></IconButton>
      </Head>
      <div className="stack">
        {readProblems(doc, agent).map((p) => <p key={p} className="note warn"><span>{p}</span></p>)}
        <Field label="الاسم">{(id) => <input id={id} maxLength={120} {...text('name')} />}</Field>
        <details className="fold">
          <summary><Icon name={agent.icon} /> تغيير الأيقونة</summary>
          <div className="icon-grid" role="radiogroup" aria-label="أيقونة الوكيل">
            {Object.entries(AGENT_ICONS).map(([name, [, label]]) => (
              <label key={name} title={label}>
                <input type="radio" name="icon" aria-label={label} checked={agent.icon === name} onChange={() => patchAgents([agent.id], { icon: name })} />
                <span><Icon name={name} /></span>
              </label>
            ))}
          </div>
        </details>
        <Field label="الدور">{(id) => <input id={id} maxLength={300} placeholder="ما الذي يفعله في جملة واحدة" {...text('role')} />}</Field>
        <Field label="التعليمات" hint="ما يجب أن يفعله الوكيل بالضبط، وما يجب أن يتجنبه.">
          {(id) => <textarea id={id} rows={7} maxLength={50000} {...text('systemPrompt')} />}
        </Field>
        <WhoWorks agent={agent} />
        <OutputForm agent={agent} />
        <Field label="وصف المخرج المتوقع">{(id) => <textarea id={id} rows={2} maxLength={5000} placeholder="مثال: جدول بالتكاليف وفقرة تفسير" {...text('expectedOutput')} />}</Field>
        <section className="field">
          <h3>المكونات</h3>
          {agent.components.length > 0 && (
            <ul className="files">
              {agent.components.map((c) => {
                const kind = catalogueFor(c);
                return (
                  <li key={c.id}>
                    <button type="button" className="component-row" onClick={() => configure({ agentId: agent.id, componentId: c.id })}>
                      <span className={`node-icon kind-${kind.group ?? kind.key}`}><Icon name={kind.icon} /></span>
                      <span>{titleOf(c)}<small>{titleOf(c) !== kind.name && `${kind.name}، `}{componentMissing(c) ?? 'اضغط للإعداد والتجربة'}</small></span>
                      <Icon name="gear" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="hint">أضف مكوّناً لهذا الوكيل:</p>
          <Palette compact onPick={(key) => addComponent(agent.id, key)} />
        </section>
        <fieldset className="field checks">
          <legend>يستقبل من</legend>
          {options.map((o) => {
            const on = sources.includes(o.id);
            const problem = on ? null : linkProblem(nodesOf(doc), o.id, agent.id);
            return (
              <label key={o.id} className={problem ? 'off' : ''} title={problem ?? undefined}>
                <input type="checkbox" checked={on} disabled={Boolean(problem)} onChange={() => (on ? unlink(o.id, agent.id) : link(o.id, agent.id))} />
                <span dir="auto">{o.name || 'وكيل بلا اسم'}{problem && <small>يعمل بعد هذا الوكيل</small>}</span>
              </label>
            );
          })}
        </fieldset>
        <fieldset className="field">
          <legend>بعد أن ينتهي</legend>
          <div className="segments">
            {[['auto', 'تنتقل النتيجة تلقائياً'], ['approval', 'ينتظر موافقتك']].map(([value, label]) => (
              <label key={value}>
                <input type="radio" name="mode" checked={(needsApproval(agent) ? 'approval' : 'auto') === value} disabled={value === 'auto' && agent.components.some(sendsData)} onChange={() => patchAgents([agent.id], { mode: value })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {agent.components.some(sendsData) && <p className="hint">هذا الوكيل يرسل بيانات، فيتوقف دائماً لموافقتك.</p>}
        </fieldset>
        {!byTool(agent) && <ModelPicker model={agent.model} effort={agent.effort} via={agent.via ?? 'project'} onChange={(p) => patchAgents([agent.id], p)} />}
      </div>
    </>
  );
}

const WORKERS = {
  model: ['brain', 'نموذج', 'إذا كان العمل عدّاً أو مقارنة أو ترتيباً أو تقسيم ملفات، فالسكربت أدق ولا يستهلك توكنز. يمكن لـ Claude أن يقترحه من تعليمات الوكيل.'],
  script: ['terminal', 'سكربت', 'ينفّذه السكربت بلا نموذج ولا توكنز. تبقى التعليمات محفوظة إن عدت إلى النموذج.'],
  workflow: ['sitemap', 'آلية أخرى', 'تعمل آلية من هذا المشروع كاملة، ونتيجتها هي نتيجة هذا الوكيل كما هي.'],
};
/** A model, or a script or another workflow that does it instead. The instructions stay, so going back loses nothing. */
function WhoWorks({ agent }) {
  const { patchAgents, addComponent, configure } = useEditor.getState();
  const now = agent.by ?? 'model';
  const worker = workerOf(agent);
  const open = (id) => configure({ agentId: agent.id, componentId: id });
  const choose = (by) => {
    const next = workerOf({ ...agent, by });
    patchAgents([agent.id], { by });
    if (by === 'model') return;
    if (!next) addComponent(agent.id, by);
    else if (componentMissing(next)) open(next.id);
  };
  return (
    <fieldset className="field">
      <legend>من ينفّذ العمل</legend>
      <div className="segments">
        {Object.entries(WORKERS).map(([value, [icon, label]]) => <label key={value}><input type="radio" name="by" checked={now === value} onChange={() => choose(value)} /><span><Icon name={icon} /> {label}</span></label>)}
      </div>
      <p className="hint">{WORKERS[now][2]}</p>
      {worker && <button type="button" className="btn small" onClick={() => open(worker.id)}><Icon name={WORKERS[now][0]} /> {now === 'workflow' ? (componentMissing(worker) ? 'اختر الآلية' : 'إعداد الآلية المستخدمة') : worker.config.approved ? 'فتح السكربت' : 'راجع السكربت واعتمده'}</button>}
    </fieldset>
  );
}

/** The value all agents have in common, or '' when they differ. */
export const shared = (agents, field) => {
  const values = new Set(agents.map((a) => a[field] ?? 'project')); // only `via` can be missing
  return values.size === 1 ? [...values][0] : '';
};

function BulkPanel({ agents, close }) {
  const { patchAgents } = useEditor.getState();
  return (
    <>
      <Head title={`${agents.length === 2 ? 'وكيلان محددان' : `المحدد: ${agents.length}`}`} close={close} />
      <div className="stack">
        <p className="muted">{agents.map((a) => a.name || 'بلا اسم').join('، ')}</p>
        <ModelPicker model={shared(agents, 'model')} effort={shared(agents, 'effort')} via={shared(agents, 'via')} onChange={(p) => patchAgents(agents.map((a) => a.id), p)} />
      </div>
    </>
  );
}

function InputPanel({ input, close }) {
  const { models } = useConfig();
  const triggers = useTriggers();
  const [, , pid, , wid] = useEditor((s) => s.url).split('/');
  const reader = useEditor((s) => s.doc.agents.find((a) => a.inputs.initial && !byTool(a) && models.find((m) => m.id === a.model)?.external));
  const { edit } = useEditor.getState();
  return (
    <>
      <Head title="المدخل الأولي" close={close} />
      <Field label="وصف المشروع" hint="يصل هذا النص والملفات المرفقة إلى كل وكيل مربوط بالمدخل الأولي.">
        {(id) => (
          <textarea id={id} rows={12} maxLength={100000} dir="auto" value={input.text}
            placeholder="مثال: أريد افتتاح مقهى صغير قرب الجامعة يستهدف الطلاب…"
            onChange={(e) => edit((d) => ({ input: { ...d.input, text: e.target.value } }), 'input')} />
        )}
      </Field>
      <section className="field panel-section">
        <h3>ما يبدأ هذه الآلية</h3>
        <p className="hint">{triggers.length ? 'عند كل حدث تحل بياناته محل النص أعلاه.' : 'تبدأ الآن بيدك. أضف مشغّلاً لتبدأ وحدها، فتحل بيانات الحدث محل النص أعلاه.'}</p>
        {triggers.map((t) => <button key={t.id} type="button" className={`trigger-row ${t.enabled ? '' : 'off'}`} onClick={() => openTrigger({ pid, trigger: t })}><span className="node-icon kind-trigger"><Icon name={TRIGGERS[t.kind].icon} /></span><span><strong dir="auto">{t.name}</strong><small>{t.enabled ? 'يعمل' : 'متوقف'}، {describeTrigger(t)}</small></span><Icon name="gear" /></button>)}
        <details className="fold" open={!triggers.length || undefined}><summary><Icon name="bolt" /> إضافة مشغّل</summary><TriggerKinds onPick={(kind) => openTrigger({ pid, wid, kind })} /></details>
      </section>
      <section className="field panel-section">
        <h3>الملفات المرفقة</h3>
        <FilesField fileIds={input.fileIds} onChange={(update) => edit((d) => ({ input: { ...d.input, fileIds: update(d.input.fileIds) } }))} />
        {reader && input.fileIds.length > 0 && <ShareField type="files" agent={reader} share={input.share} onChange={(share) => edit((d) => ({ input: { ...d.input, share } }))} />}
      </section>
    </>
  );
}

function ReportPanel({ close }) {
  return (
    <>
      <Head title="التقرير النهائي" close={close} />
      <p className="muted">يجمع مخرجات كل الوكلاء بترتيب عملهم: النصوص والجداول والصور. لا يحتاج إلى ربط أو إعداد.</p>
    </>
  );
}
