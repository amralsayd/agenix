import { isCall, sendsData } from '@domain/components.js';
import {
  describeBranch, isMeasured, MEASURES, needsColumn, needsValue, newRule, opsFor, SUBJECTS,
} from '@domain/conditions.js';
import { CHOICE, outputColumns, outputOf } from '@domain/output.js';
import { callLabel, outputsFor, readProblems, tablesFor, textSources } from '@domain/tables.js';
import { pathNotes } from '@domain/run.js';
import { INPUT_ID, linkProblem, nodesOf, sourceName, sourcesOf, upstreamOf } from '@domain/graph.js';
import { useId, useState } from 'react';
import { branchColor, outletsOf } from '../canvas/branches.js';
import { useEditor } from '../canvas/store.js';
import { ColumnField, Select, TestFields } from '../components/fields.jsx';
import { ValueBar } from '../components/ValueBar.jsx';
import { readReply } from '../components/reply.js';
import { useConfig } from '../lib/config.js';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { named } from '../lib/i18n.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Field, IconButton } from '../lib/ui.jsx';

/** Tables and API components that have already run when this condition is reached. */
function useSources(doc, condition) {
  const files = useResources((s) => s.files) ?? [];
  const before = upstreamOf(nodesOf(doc), condition);
  const tables = tablesFor(doc, files, condition).map((t) => ({ ...t, key: `${t.id}|${t.sheet}`, fileId: t.id }));
  const calls = doc.agents.filter((a) => before.has(a.id)).flatMap((a) => a.components.filter(isCall).map((c) => ({ component: c, label: callLabel(a, c) })));
  const values = outputsFor(doc, condition).flatMap((agent) => outputColumns(agent).map((column) => ({ key: `${agent.id}|${column}`, agent, column, label: outputOf(agent).kind === 'choice' ? `اختيار «${agent.name}»` : `${agent.name}: ${column}` })));
  return { tables, calls, values, texts: textSources(doc, condition) };
}

function RuleEditor({ rule, sources, samples, onSample, onChange, onRemove }) {
  const listId = useId();
  const table = sources.tables.find((t) => t.fileId === rule.fileId && t.sheet === rule.sheet);
  const call = sources.calls.find((c) => c.component.id === rule.componentId);
  const sample = samples[rule.componentId];
  const value = rule.subject === 'cell' ? sources.values.find((v) => v.key === `${rule.fileId}|${rule.column}`) : null;
  const choices = value && ['eq', 'neq'].includes(rule.op) && outputOf(value.agent).kind === 'choice' ? outputOf(value.agent).choices.map((c) => c.trim()) : null;
  const usesApi = rule.subject === 'field' || rule.subject === 'list';
  const paths = sample?.filter((f) => Boolean(f.list) === (rule.subject === 'list')) ?? [];
  const columns = rule.subject === 'table' ? table?.columns ?? [] : sample?.find((f) => f.list && f.path === rule.path)?.columns ?? [];
  const setSubject = (subject) => {
    const { from, ...kept } = rule;
    const next = { ...kept, subject, where: null, column: '' };
    if (subject === 'table' && !table && sources.tables.length) Object.assign(next, { fileId: sources.tables.at(-1).fileId, sheet: sources.tables.at(-1).sheet });
    if (subject === 'cell') Object.assign(next, { fileId: sources.values.at(-1)?.agent.id ?? '', sheet: '', column: sources.values.at(-1)?.column ?? '', op: 'eq' });
    if (['field', 'list'].includes(subject) && !call && sources.calls[0]) next.componentId = sources.calls[0].component.id;
    if (!(next.op in opsFor(next))) next.op = isMeasured(next) ? 'gt' : 'contains';
    onChange(next);
  };
  const set = (patch) => onChange({ ...rule, ...patch });
  const column = (value, onValue, label) => <ColumnField label={label} columns={columns} value={value} onChange={onValue} />;

  return (
    <div className="rule">
      <div className="rule-row">
        <Select aria-label="ما الذي يُقاس" value={rule.subject} options={Object.entries(SUBJECTS)} onChange={(e) => setSubject(e.target.value)} />
        <IconButton label="حذف القاعدة" onClick={onRemove}><Icon name="xmark" /></IconButton>
      </div>
      {rule.subject === 'text' && sources.texts.length > 0 && (
        <select aria-label="أي نص" value={rule.from ?? ''} onChange={(e) => set({ from: e.target.value })}>
          <option value="">ما وصل إلى هذا الشرط</option>
          {rule.from && !sources.texts.some((t) => t.id === rule.from) && <option value={rule.from}>خطوة لم تعد متاحة</option>}
          {sources.texts.map((t) => <option key={t.id} value={t.id}>{named(t.label)}</option>)}
        </select>
      )}
      {rule.subject === 'table' && (sources.tables.length
        ? <Select aria-label="الجدول" value={table?.key ?? ''} empty="اختر الجدول" options={sources.tables.map((t) => [t.key, t.label])} onChange={(e) => { const t = sources.tables.find((x) => x.key === e.target.value); set({ fileId: t.fileId, sheet: t.sheet }); }} />
        : <p className="hint">لا يوجد جدول قبل هذا الشرط. أضف مكوّن «إدراج ملف» إلى وكيل يسبقه.</p>)}
      {rule.subject === 'cell' && (sources.values.length
        ? <Select aria-label="المخرج" value={value?.key ?? ''} empty={rule.fileId ? 'المخرج السابق لم يعد متاحاً' : 'اختر المخرج'} options={sources.values.map((v) => [v.key, v.label])} onChange={(e) => { const v = sources.values.find((x) => x.key === e.target.value); set({ fileId: v.agent.id, sheet: '', column: v.column, value: '' }); }} />
        : <p className="hint">لا يوجد قبل هذا الشرط وكيل بمخرج محدد. اختر «نوع المخرج» في إعداد الوكيل السابق.</p>)}
      {usesApi && (sources.calls.length ? (
        <>
          <Select aria-label="مصدر الرد" value={call ? rule.componentId : ''} empty="اختر مصدر الرد" options={sources.calls.map((c) => [c.component.id, c.label])} onChange={(e) => set({ componentId: e.target.value })} />
          <input aria-label={rule.subject === 'list' ? 'مكان القائمة في الرد' : 'مكان الحقل في الرد'} dir="ltr" list={listId} value={rule.path} placeholder={rule.subject === 'list' ? 'orders' : 'orders.0.status'} onChange={(e) => set({ path: e.target.value })} />
          <datalist id={listId}>{paths.map((f) => <option key={f.path} value={f.path}>{f.value}</option>)}</datalist>
          {call && !sendsData(call.component) && !sample && <button type="button" className="btn small" onClick={() => onSample(call.component)}><Icon name="cloud-arrow-down" /> اقرأ الحقول من الخدمة</button>}
          {paths.length > 0 && (
            <div className="chips" aria-label="حقول الرد">{paths.slice(0, 12).map((f) => (
              <button key={f.path} type="button" className={`chip pick ${f.path === rule.path ? 'on' : ''}`} title={f.value} onClick={() => set({ path: f.path })}><bdi dir="ltr">{f.path || 'الرد كله'}</bdi></button>
            ))}</div>
          )}
        </>
      ) : <p className="hint">لا يوجد مكوّن API في وكيل يسبق هذا الشرط.</p>)}
      {isMeasured(rule) && (
        <>
          <div className="rule-row">
            <Select aria-label="القياس" value={rule.measure} options={Object.entries(MEASURES)} onChange={(e) => set({ measure: e.target.value, where: e.target.value === 'percent' && !rule.where ? { column: '', op: 'eq', value: '' } : rule.where })} />
            {needsColumn(rule) && column(rule.column, (c) => set({ column: c }), 'العمود')}
          </div>
          <label className="check-line">
            <input type="checkbox" checked={Boolean(rule.where)} disabled={rule.measure === 'percent'} onChange={(e) => set({ where: e.target.checked ? { column: '', op: 'eq', value: '' } : null })} />
            <span>فقط الصفوف التي فيها:</span>
          </label>
          {rule.where && (
            <div className="rule-row where">
              <TestFields tokens name="التصفية" columns={columns} test={rule.where} onChange={(where) => set({ where })} />
            </div>
          )}
        </>
      )}
      <div className="rule-row">
        <Select aria-label="المقارنة" value={rule.op} options={Object.entries(opsFor(rule))} onChange={(e) => set({ op: e.target.value })} />
        {choices && <Select aria-label="قيمة المقارنة" value={choices.includes(rule.value) ? rule.value : ''} empty="اختر القيمة" options={choices.map((c) => [c, c])} onChange={(e) => set({ value: e.target.value })} />}
        {!choices && needsValue(rule.op) && <input data-tokens aria-label="قيمة المقارنة" dir="auto" inputMode={isMeasured(rule) ? 'decimal' : undefined} value={rule.value} placeholder={isMeasured(rule) ? '10' : 'القيمة'} onChange={(e) => set({ value: e.target.value })} />}
      </div>
    </div>
  );
}

export function ConditionPanel({ condition, doc }) {
  const { patchCondition, removeBranch, link, unlink } = useEditor.getState();
  const pid = useResources((s) => s.pid);
  const { defaultModel } = useConfig();
  const [samples, setSamples] = useState({});
  const sources = useSources(doc, condition);
  const chooser = condition.kind === 'rules' && outputsFor(doc, condition).filter((a) => outputOf(a).kind === 'choice' && outputOf(a).choices.every((c) => c.trim())).at(-1);
  /** One path for each choice. Paths of the same name stay where they are, with their links. */
  const fromChoices = chooser && (() => {
    const rule = (value) => ({ ...newRule(), subject: 'cell', fileId: chooser.id, column: CHOICE, op: 'eq', value });
    const names = outputOf(chooser).choices.map((c) => c.trim());
    const covered = (name) => condition.branches.some((b) => b.rules.some((r) => r.subject === 'cell' && r.fileId === chooser.id && r.op === 'eq' && r.value === name));
    const open = names.filter((n) => !covered(n) && n !== condition.elseLabel.trim());
    if (!open.length) return null;
    const kept = condition.branches.map((b) => (open.includes(b.label.trim()) ? { ...b, match: 'all', rules: [rule(b.label.trim())] } : b));
    // The empty path a new condition starts with gives way.
    const useful = kept.filter((b) => b.rules.some((r) => r.subject !== 'text' || r.value.trim()) || doc.agents.concat(doc.conditions).some((n) => n.inputs.agentIds.includes(`${condition.id}/${b.id}`)));
    const added = open.filter((n) => !useful.some((b) => b.label.trim() === n)).map((n) => ({ id: crypto.randomUUID(), label: n, match: 'all', rules: [rule(n)] }));
    return [...useful, ...added].slice(0, 10);
  })();
  const patch = (change, key) => patchCondition(condition.id, change, key);
  const patchBranch = (id, change, key) => patch((c) => ({ branches: c.branches.map((b) => (b.id === id ? { ...b, ...change } : b)) }), key && `${id}:${key}`);
  const current = sourcesOf(condition)[0] ?? '';
  const options = [INPUT_ID, ...outletsOf(doc)].filter((s) => s === current || !linkProblem(nodesOf(doc), s, condition.id));
  const loadSample = async (component) => {
    const found = await readReply(pid, component);
    if (found) setSamples((old) => ({ ...old, [component.id]: found }));
  };
  return (
    <div className="stack">
      {readProblems(doc, condition).map((p) => <p key={p} className="note warn"><span>{p}</span></p>)}
      {pathNotes(doc).filter((n) => n.agentId === condition.id).map((n) => <p key={n.problem} className="note"><Icon name="branch" /> <span>{n.problem}.</span></p>)}
      <Field label="اسم الشرط">{(id) => <input id={id} dir="auto" maxLength={120} value={condition.name} onChange={(e) => patch({ name: e.target.value }, 'name')} />}</Field>
      <Field label="يُفحص بعد">
        {(id) => (
          <select id={id} value={current} onChange={(e) => (e.target.value ? link(e.target.value, condition.id) : unlink(current, condition.id))}>
            <option value="">غير مربوط</option>
            {options.map((s) => <option key={s} value={s}>{sourceName(doc, s)}</option>)}
          </select>
        )}
      </Field>
      <fieldset className="field">
        <legend>من يقرر المسار</legend>
        <div className="segments">
          {[['rules', 'قواعد تُحسب تلقائياً'], ['user', 'أنت، أثناء التشغيل'], ['model', 'Claude، حسب المعنى']].map(([value, label]) => (
            <label key={value}><input type="radio" name="kind" checked={condition.kind === value} onChange={() => patch({ kind: value, ...(value === 'model' && !condition.model && { model: defaultModel, effort: 'low', via: 'project' }) })} /><span>{label}</span></label>
          ))}
        </div>
      </fieldset>
      {condition.kind === 'model' && (
        <>
          <p className="hint">يقرأ Claude النتيجة ويختار أحد مساراتك، ويذكر السبب. مناسب لما لا تقيسه القواعد، مثل نبرة رسالة أو موضوعها. للأرقام استخدم القواعد، فهي أدق وأسرع.</p>
          <ModelPicker only="external" model={condition.model ?? ''} effort={condition.effort ?? 'low'} via={condition.via ?? 'project'} onChange={(p) => patch({ effort: condition.effort ?? 'low', ...p })} />
        </>
      )}
      <section className="field">
        <h3>المسارات</h3>
        <p className="hint">{{ rules: 'تُفحص بالترتيب، ويعمل أول مسار تنطبق قواعده.', user: 'تظهر لك أزراراً عند الوصول إلى هذا الشرط.', model: 'صف متى يُختار كل مسار.' }[condition.kind]}</p>
        {condition.kind === 'rules' && <ValueBar node={condition} base={[]} />}
        {fromChoices && <button type="button" className="btn small" onClick={() => patch({ branches: fromChoices })}><Icon name="wand" /> مسار لكل اختيار من «{chooser.name}»</button>}
        {condition.branches.map((b, i) => (
          <article key={b.id} className="branch-box" style={{ '--branch': branchColor(condition, b.id) }}>
            <div className="rule-row">
              <input aria-label={`اسم المسار ${i + 1}`} dir="auto" maxLength={80} value={b.label} onChange={(e) => patchBranch(b.id, { label: e.target.value }, 'label')} />
              {condition.branches.length > 1 && <IconButton label={`حذف المسار ${b.label}`} onClick={() => removeBranch(condition.id, b.id)}><Icon name="trash-can" /></IconButton>}
            </div>
            {condition.kind === 'model' && <textarea rows={2} aria-label={`متى يُختار المسار ${b.label}`} dir="auto" maxLength={500} value={b.when ?? ''} placeholder="مثال: العميل غير راضٍ أو يطلب استرداد المبلغ" onChange={(e) => patchBranch(b.id, { when: e.target.value }, 'when')} />}
            {condition.kind === 'rules' && (
              <>
                {b.rules.map((r, j) => (
                  <RuleEditor key={j} rule={r} sources={sources} samples={samples} onSample={loadSample}
                    onChange={(next) => patchBranch(b.id, { rules: b.rules.map((x, k) => (k === j ? next : x)) }, `rule${j}`)}
                    onRemove={() => patchBranch(b.id, { rules: b.rules.filter((_, k) => k !== j) })} />
                ))}
                {b.rules.length > 1 && <Select aria-label="جمع القواعد" value={b.match} options={[['all', 'يجب أن تنطبق كل القواعد'], ['any', 'تكفي قاعدة واحدة']]} onChange={(e) => patchBranch(b.id, { match: e.target.value })} />}
                {b.rules.length > 0 && <p className="hint">إذا كان {describeBranch(b)}</p>}
                <button type="button" className="btn small" disabled={b.rules.length >= 10} onClick={() => patchBranch(b.id, { rules: [...b.rules, newRule()] })}><Icon name="plus" /> قاعدة</button>
              </>
            )}
          </article>
        ))}
        <button type="button" className="btn small" disabled={condition.branches.length >= 10}
          onClick={() => patch((c) => ({ branches: [...c.branches, { id: crypto.randomUUID(), label: `مسار ${c.branches.length + 1}`, match: 'all', rules: [newRule()] }] }))}><Icon name="plus" /> مسار آخر</button>
        <article className="branch-box" style={{ '--branch': branchColor(condition, 'else') }}>
          <Field label={condition.kind === 'user' ? 'المسار الأخير' : 'إذا لم ينطبق أي مسار'}>{(id) => <input id={id} dir="auto" maxLength={80} value={condition.elseLabel} onChange={(e) => patch({ elseLabel: e.target.value }, 'else')} />}</Field>
        </article>
      </section>
    </div>
  );
}
