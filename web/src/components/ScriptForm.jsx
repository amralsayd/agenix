import { LANGUAGES, SCRIPT_OUTPUTS, scriptOf, SOURCE_KINDS, STARTS } from '@domain/script.js';
import { fileSources, scriptTexts, tablesFor } from '@domain/tables.js';
import { useRef, useState } from 'react';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { useEditor } from '../canvas/store.js';
import { api, ApiError, inWords, readLines } from '../lib/api.js';
import { useConfig, useProject } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Field, IconButton } from '../lib/ui.jsx';

const NONE = [];
/** Everything the script may read here, each with a name that is free to use in code. */
function useSources(agent, component) {
  const doc = useEditor((s) => s.doc);
  const files = useResources((s) => s.files) ?? NONE;
  return [
    ...tablesFor(doc, files, agent, component.id).map((t) => ({ kind: 'table', table: { id: t.id, sheet: t.sheet }, label: t.label, columns: t.columns })),
    ...fileSources(doc, agent, component).map((f) => ({ kind: 'files', table: { id: f.id, sheet: '' }, label: `${f.agent}: ${f.label}`, columns: NONE })),
    ...scriptTexts(doc, agent, component).map((t) => ({ kind: 'text', table: { id: t.id, sheet: '' }, label: t.label, columns: NONE })),
  ];
}
const keyOf = (s) => `${s.kind}|${s.table.id}|${s.table.sheet}`;
const freeName = (kind, taken) => { const base = { table: 'table', files: 'files', text: 'text' }[kind]; let name = base; for (let i = 2; taken.includes(name); i += 1) name = `${base}${i}`; return name; };

export function ScriptForm({ agent, component, tried, onChange }) {
  const sources = useSources(agent, component);
  const { config: c } = component;
  const { patchAgents } = useEditor.getState();
  const replaces = agent.by === 'script';
  const last = scriptOf(agent)?.id === component.id;
  const setUse = (i, patch) => onChange({ uses: c.uses.map((u, j) => (j === i ? { ...u, ...patch } : u)) });
  const setLanguage = (language) => onChange({ language, ...(!c.code.trim() || Object.values(STARTS).includes(c.code) ? { code: STARTS[language] } : {}) });
  const tab = (e) => {
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    e.target.setRangeText(c.language === 'python' ? '    ' : '  ', e.target.selectionStart, e.target.selectionEnd, 'end');
    onChange({ code: e.target.value });
  };
  const shell = ['bash', 'sh'].includes(c.language);
  return (
    <>
      <Suggest {...{ agent, component, sources, tried, onChange }} />
      <Field label="اسم الناتج">{(id) => <input id={id} dir="auto" maxLength={120} value={c.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
      <fieldset className="field"><legend>اللغة</legend><div className="segments in-row">
        {Object.entries(LANGUAGES).map(([key, name]) => <label key={key}><input type="radio" name="language" checked={c.language === key} onChange={() => setLanguage(key)} /><span>{name}</span></label>)}
      </div></fieldset>
      <section className="field">
        <h3>ما يقرؤه السكربت</h3>
        {c.uses.map((u, i) => (
          <div key={i} className="rule"><div className="rule-row script-use">
            <input aria-label="الاسم داخل السكربت" dir="ltr" maxLength={40} value={u.name} onChange={(e) => setUse(i, { name: e.target.value.trim() })} />
            <select aria-label="المصدر" value={sources.some((s) => keyOf(s) === keyOf(u)) ? keyOf(u) : ''} onChange={(e) => { const s = sources.find((x) => keyOf(x) === e.target.value); setUse(i, { kind: s.kind, table: s.table }); }}>
              <option value="" disabled>{u.table.id ? 'المصدر السابق لم يعد متاحاً' : 'اختر المصدر'}</option>
              {Object.entries(SOURCE_KINDS).map(([kind, name]) => { const list = sources.filter((s) => s.kind === kind); return list.length > 0 && <optgroup key={kind} label={name}>{list.map((s) => <option key={keyOf(s)} value={keyOf(s)}>{s.label}</option>)}</optgroup>; })}
            </select>
            <IconButton label="حذف المصدر" onClick={() => onChange({ uses: c.uses.filter((_, j) => j !== i) })}><Icon name="xmark" /></IconButton>
          </div></div>
        ))}
        <button type="button" className="btn small" disabled={!sources.length || c.uses.length >= 20} onClick={() => { const s = sources.find((x) => !c.uses.some((u) => keyOf(u) === keyOf(x))) ?? sources[0]; onChange({ uses: [...c.uses, { name: freeName(s.kind, c.uses.map((u) => u.name)), kind: s.kind, table: s.table }] }); }}><Icon name="plus" /> إضافة مصدر</button>
        <p className="hint">المدخل الأولي وما استلمه الوكيل متاحان دائماً باسمي <bdi dir="ltr">data.input</bdi> و <bdi dir="ltr">data.received</bdi>.</p>
      </section>
      <Field label="السكربت" hint={shell ? 'المدخلات JSON في الملف $DATA، والنتيجة ما يُطبع. الملفات الناتجة تُكتب في المجلد $OUT.' : 'الدالة main تستقبل data وتعيد النتيجة. الملفات الناتجة تُكتب في المجلد out.'}>
        {(id) => <textarea id={id} className="code" dir="ltr" rows={14} maxLength={100000} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" value={c.code} onKeyDown={tab} onChange={(e) => onChange({ code: e.target.value })} />}
      </Field>
      <fieldset className="field"><legend>ما يُخرجه</legend><div className="segments in-row">
        {Object.entries(SCRIPT_OUTPUTS).map(([key, name]) => <label key={key}><input type="radio" name="script-output" checked={c.output === key} onChange={() => onChange({ output: key })} /><span>{name}</span></label>)}
      </div></fieldset>
      {c.output === 'table' && <Field label="أعمدة الجدول الناتج" hint="تُملأ تلقائياً بعد أول تجربة ناجحة. تحتاجها الخطوات التي تقرأ هذا الجدول.">{(id) => <input key={c.columns.join('|')} id={id} dir="auto" defaultValue={c.columns.join('، ')} onBlur={(e) => { const columns = [...new Set(e.target.value.split(/[،,]/).map((x) => x.trim()).filter(Boolean))].slice(0, 50); if (columns.join('|') !== c.columns.join('|')) onChange({ columns }); }} />}</Field>}
      {last && <label className="check"><input type="checkbox" checked={replaces} onChange={() => patchAgents([agent.id], { by: replaces ? 'model' : 'script' })} /> <span>نتيجة السكربت هي نتيجة الوكيل، فلا يعمل نموذج ولا تُستهلك توكنز</span></label>}
      <p className="hint">يعمل في حاوية معزولة بلا شبكة ولا وصول إلى ملفات جهازك أو مفاتيحك، ومدته القصوى دقيقة. ناتجه يصل إلى الوكلاء بعده، حتى لو قرأ محتوى لم تسمح بإرساله إلى Claude.</p>
    </>
  );
}

/** Asks Claude for the code. What comes back is a draft: nothing runs in a workflow before the designer approves it. */
function Suggest({ agent, component, sources, tried, onChange }) {
  const pid = useResources((s) => s.pid);
  const { models, ways, defaultModel } = useConfig();
  const project = useProject();
  const { config: c } = component;
  const blank = !c.code.trim() || Object.values(STARTS).includes(c.code);
  // Decided once: a fold that closes when the code arrives would hide what Claude said about it.
  const [startsOpen] = useState(blank && !c.approved);
  const [task, setTask] = useState(() => agent.systemPrompt || agent.role);
  const [auto, setAuto] = useState(true);
  const [choice, setChoice] = useState(() => ({ model: [project?.defaultModel, defaultModel].find((id) => models.find((m) => m.id === id)?.external) ?? models.find((m) => m.external).id, effort: 'medium', via: 'project' }));
  const [state, setState] = useState({ busy: false });
  const stop = useRef(null);
  const way = choice.via === 'project' ? project?.aiVia ?? 'bridge' : choice.via;
  const problem = !blank && tried?.status === 'error' ? tried.message : '';

  const ask = async () => {
    const taken = [];
    const offered = sources.slice(0, 100).map((s) => { const used = c.uses.find((u) => keyOf(u) === keyOf(s)); const name = used && !taken.includes(used.name) ? used.name : freeName(s.kind, [...taken, ...c.uses.map((u) => u.name)]); taken.push(name); return { ...s, name }; });
    setState({ busy: true });
    stop.current = new AbortController();
    try {
      const res = await fetch(`/api/projects/${pid}/scripts/suggest`, { method: 'POST', signal: stop.current.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        task, language: auto ? 'auto' : c.language, ...(!blank && { code: c.code }), ...(problem && { problem: problem.slice(0, 2000) }), agentOutput: agent.by === 'script' ? agent.output ?? null : null,
        sources: offered.map(({ name, kind, label, columns }) => ({ name, kind, label: label.slice(0, 500), columns: columns.slice(0, 200) })), ...choice,
      }) });
      if (!res.ok) throw new ApiError(res.status, inWords(await res.json().catch(() => null))?.message ?? 'حدث خطأ غير متوقع.');
      let got = null;
      for await (const m of readLines(res)) { if (m.type === 'error') throw new ApiError(400, m.message); if (m.type === 'done') got = m; }
      if (!got) throw new ApiError(0, 'انقطع الاتصال بالخادم. أعد المحاولة.');
      if (got.possible) onChange({ name: got.name || c.name, language: got.language, code: got.code, output: got.output, columns: got.output === 'table' ? got.columns : [], uses: offered.filter((s) => got.uses.includes(s.name)).map(({ name, kind, table }) => ({ name, kind, table })), approved: false });
      setState({ busy: false, got });
    } catch (err) {
      setState({ busy: false, error: err.name === 'AbortError' ? null : err instanceof ApiError ? err.message : 'تعذّر الاتصال بالخادم. تأكد أن الحاوية تعمل ثم أعد المحاولة.' });
    }
  };
  return (
    <details className="fold suggest" open={startsOpen || undefined}>
      <summary><Icon name="wand" /> اقترح السكربت بدلاً من كتابته</summary>
      <Field label="ما المطلوب من السكربت">{(id) => <textarea id={id} rows={4} dir="auto" maxLength={20000} disabled={state.busy} value={task} placeholder="مثال: احسب عدد الصور، وقسّمها في مجلدات: كبيرة ومتوسطة وصغيرة حسب عرضها" onChange={(e) => setTask(e.target.value)} />}</Field>
      <label className="check"><input type="checkbox" checked={auto} onChange={() => setAuto(!auto)} /> <span>اختر اللغة الأنسب للمهمة</span></label>
      <details className="fold"><summary><Icon name="brain" /> من يكتب الاقتراح: {models.find((m) => m.id === choice.model).name}</summary><ModelPicker only="external" {...choice} onChange={(p) => setChoice((old) => ({ ...old, ...p }))} /></details>
      <div className="actions">
        <button type="button" className="btn" disabled={state.busy || !task.trim() || !ways[way].ready} onClick={ask}><Icon name={state.busy ? 'spinner' : 'wand'} spin={state.busy} /> {state.busy ? 'يكتب Claude السكربت…' : problem ? 'أصلح الخطأ' : blank ? 'اقترح سكربتاً' : 'عدّل السكربت'}</button>
        {state.busy && <button type="button" className="btn" onClick={() => stop.current.abort()}><Icon name="stop" /> إيقاف</button>}
      </div>
      {!ways[way].ready && <p className="note warn"><span>{ways[way].reason}</span></p>}
      {state.error && <p className="verdict error" role="alert"><Icon name="circle-xmark" /> <span>{state.error}</span></p>}
      {state.got && <p className={`verdict ${state.got.possible ? 'ok' : 'note'}`} role="status"><Icon name={state.got.possible ? 'circle-check' : 'triangle-exclamation'} /> <span><strong>{state.got.possible ? 'كُتب السكربت. راجعه وجرّبه ثم اعتمده.' : 'هذا العمل يحتاج نموذجاً، ولا يكفيه سكربت.'}</strong> {state.got.reason}</span></p>}
      <p className="hint external"><Icon name="cloud" /> <span>يُرسل إلى Claude هذا الوصف وأسماء المصادر وأعمدتها، والسكربت الحالي ورسالة خطئه إن وُجدا. لا تُرسل البيانات ولا الملفات.</span></p>
    </details>
  );
}

/** The designer's yes to this very code. */
export function ScriptApproval({ missing, approved, onApprove }) {
  if (approved) return <p className="verdict ok"><Icon name="circle-check" /> <span>اعتمدت هذا السكربت. أي تعديل على الكود يطلب اعتماده من جديد.</span></p>;
  return (
    <div className="note warn problems"><div><strong>لن يعمل هذا السكربت في الآلية قبل اعتمادك.</strong> اقرأ الكود وجرّبه أولاً.</div>
      <button type="button" className="btn small" disabled={Boolean(missing)} title={missing ?? undefined} onClick={onApprove}><Icon name="circle-check" /> اعتماد السكربت</button></div>
  );
}
