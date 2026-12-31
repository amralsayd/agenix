import { viaOf } from '@domain/ai.js';
import { LANGUAGES } from '@domain/script.js';
import { useState } from 'react';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { firstChoice, useAsk } from '../ai/useAsk.js';
import { api } from '../lib/api.js';
import { useConfig, useProject } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { askConfirm, attempt, Dialog, Field, showToast } from '../lib/ui.jsx';
import { Changes } from './Changes.jsx';
import { useEditor } from './store.js';

const IDEAS = ['أضف مراجعاً قبل الإرسال يتوقف لموافقتي', 'اجعل الرسالة أقصر وبنبرة ودية', 'أضف شرطاً: إذا لم توجد نتائج فاكتب تنبيهاً وانتهِ', 'اجعل الخطوات الحسابية سكربتات لتوفير التوكنز'];

/** The designer says what to change; Claude proposes it, and nothing moves on the board before the designer agrees. */
export function EditByText({ url, onApplied, onClose }) {
  const config = useConfig();
  const project = useProject();
  const [text, setText] = useState('');
  const [choice, setChoice] = useState(() => firstChoice(project, config));
  const [proposal, setProposal] = useState(null);
  const { busy, names, error, ask, stop } = useAsk();
  const ready = config.ways[viaOf(choice, project)].ready;

  const send = async (e) => {
    e.preventDefault();
    const got = await ask(`${url}/edit`, { text, ...choice });
    if (got) setProposal(got);
  };
  const close = async () => {
    if (busy && !(await askConfirm({ title: 'إيقاف التعديل؟', body: 'لم يكتمل التعديل بعد. التصميم الحالي يبقى كما هو.', action: 'إيقاف' }))) return;
    onClose();
  };
  if (proposal) return <Proposal {...{ url, text, proposal, onApplied, onClose }} back={() => setProposal(null)} />;
  return (
    <Dialog wide title="عدّل الآلية بالنص" onClose={close}>
      <form onSubmit={send} className="stack">
        <Field label="ما الذي تريد تغييره؟" hint="اذكر الخطوة باسمها إن كان التعديل يخصها. سترى التعديلات أولاً، ولا يتغير شيء قبل موافقتك.">
          {(id) => <textarea id={id} rows={5} dir={text ? 'auto' : undefined} autoFocus required minLength={3} maxLength={20000} disabled={busy} value={text} placeholder="مثال: أضف مراجعاً بعد كاتب الرد، واجعله يتوقف لموافقتي قبل الإرسال" onChange={(e) => setText(e.target.value)} />}
        </Field>
        {!busy && !text && <div className="chips" role="group" aria-label="أمثلة">{IDEAS.map((idea) => <button key={idea} type="button" className="chip pick" onClick={() => setText(idea)}>{idea}</button>)}</div>}
        {!busy && <details className="fold" open={!ready || undefined}><summary><Icon name="brain" /> من يعدّلها: {config.models.find((m) => m.id === choice.model).name}</summary><ModelPicker only="external" {...choice} onChange={(p) => setChoice((c) => ({ ...c, ...p }))} /></details>}
        {error && <p className="verdict error" role="alert"><Icon name="circle-xmark" /> <span>{error}</span></p>}
        {busy && (
          <section className="note" role="status"><Icon name="spinner" spin />
            <div><strong>{names.length ? 'يعدّل الخطوات' : 'يقرأ Claude التصميم والطلب'}</strong><p>{names.length ? names.join('، ') : 'قد يستغرق ذلك دقيقة أو أكثر.'}</p></div>
          </section>
        )}
        <div className="actions">
          <button className="btn primary" disabled={busy || !ready || text.trim().length < 3}><Icon name={busy ? 'spinner' : 'edit-text'} spin={busy} /> {busy ? 'جارٍ التحليل…' : 'حلّل واقترح التعديل'}</button>
          {busy && <button type="button" className="btn" onClick={stop}><Icon name="stop" /> إيقاف</button>}
        </div>
        <p className="hint external"><Icon name="cloud" /> <span>يُرسل إلى Claude طلبك وتصميم الآلية: الأسماء والتعليمات والإعدادات والأكواد. لا يُرسل المدخل الأولي ولا الملفات ولا نتائج التشغيل، وما يبدو مفتاحاً أو كلمة مرور يُخفى.</span></p>
      </form>
    </Dialog>
  );
}

function Proposal({ url, text, proposal: { summary, revision, workflow, changes, notes, missing, scripts }, onApplied, back, onClose }) {
  const [yes, setYes] = useState([]);
  const [asVersion, setAsVersion] = useState(true);
  const [busy, setBusy] = useState(false);
  const left = [...missing, ...notes];
  const apply = async () => {
    const { edit, flush, revision: now } = useEditor.getState();
    if (now !== revision) { showToast('تغيّر التصميم بعد طلب التعديل. أعد الطلب على آخر تصميم.', { tone: 'error' }); return; }
    setBusy(true);
    const short = text.trim().replace(/\s+/g, ' ').slice(0, 80);
    // The design before the change is kept first, so there is always a way back, even after the page is closed.
    const kept = await attempt(() => api('POST', `${url}/versions/keep`, { name: `قبل: ${short}` }));
    if (!kept) { setBusy(false); return; }
    edit(() => ({ ...workflow, agents: workflow.agents.map((a) => ({ ...a, components: a.components.map((c) => (yes.includes(c.id) ? { ...c, config: { ...c.config, approved: true } } : c)) })) }));
    const saved = (await flush()) && (!asVersion || (await attempt(() => api('POST', `${url}/versions`, { name: short, ...(summary && { note: summary.slice(0, 1000) }) }))));
    setBusy(false);
    if (saved) showToast(asVersion ? 'طُبّق التعديل وحُفظ كنسخة جديدة. التصميم السابق في نسخ الآلية.' : 'طُبّق التعديل. التصميم السابق في نسخ الآلية.', { action: { label: 'تراجع', run: useEditor.getState().undo } });
    onApplied();
  };
  if (!changes.length) {
    return (
      <Dialog title="لم يُقترح تعديل" onClose={onClose}>
        <div className="stack"><p dir="auto">{summary || 'لم يجد Claude ما يغيّره. اكتب الطلب بتفصيل أكثر.'}</p><div className="actions"><button type="button" className="btn primary" autoFocus onClick={back}>تعديل الطلب</button></div></div>
      </Dialog>
    );
  }
  return (
    <Dialog wide title="راجع التعديل المقترح" onClose={onClose}>
      <div className="stack">
        {summary && <p dir="auto">{summary}</p>}
        <section className="field"><h3>ما سيتغير ({changes.length})</h3><Changes list={changes} /></section>
        {scripts.length > 0 && (
          <section className="field"><h3>سكربتات تحتاج اعتمادك</h3>
            <p className="hint">لا يعمل أي منها قبل اعتمادك. يمكنك تركها الآن وتجربتها من اللوحة ثم اعتمادها.</p>
            {scripts.map((s) => (
              <details key={s.id} className="fold" open={scripts.length === 1 || undefined}>
                <summary><Icon name={yes.includes(s.id) ? 'circle-check' : 'terminal'} /> <span dir="auto">{s.agent}: {s.name}</span> <small className="muted">{LANGUAGES[s.language]}</small></summary>
                <pre className="output" dir="ltr" tabIndex={0}>{s.code}</pre>
                <label className="check"><input type="checkbox" checked={yes.includes(s.id)} onChange={(e) => setYes((old) => (e.target.checked ? [...old, s.id] : old.filter((x) => x !== s.id)))} /> <span>قرأت هذا السكربت وأعتمده</span></label>
              </details>
            ))}
          </section>
        )}
        {left.length > 0 && <section className="field"><h3>يبقى عليك بعد التطبيق</h3><ul className="checks-list left">{left.map((n, i) => <li key={n} className={i < missing.length ? 'no' : ''}><Icon name={i < missing.length ? 'triangle-exclamation' : 'pen-nib'} /><div dir="auto">{n}</div></li>)}</ul></section>}
        <label className="check"><input type="checkbox" checked={asVersion} onChange={(e) => setAsVersion(e.target.checked)} /> <span>احفظ النتيجة كنسخة جديدة</span></label>
        <div className="actions">
          <button type="button" className="btn primary" autoFocus disabled={busy} onClick={apply}><Icon name={busy ? 'spinner' : 'circle-check'} spin={busy} /> تطبيق التعديل</button>
          <button type="button" className="btn" disabled={busy} onClick={back}>تعديل الطلب</button>
          <button type="button" className="btn quiet" disabled={busy} onClick={onClose}>إلغاء</button>
        </div>
      </div>
    </Dialog>
  );
}
