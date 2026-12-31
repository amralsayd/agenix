import { LANGUAGES } from '@domain/script.js';
import { viaOf } from '@domain/ai.js';
import { useState } from 'react';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { firstChoice, useAsk } from '../ai/useAsk.js';
import { api } from '../lib/api.js';
import { ProjectContext, useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { navigate } from '../lib/router.jsx';
import { askConfirm, attempt, Dialog, Field, showToast } from '../lib/ui.jsx';

const WAYS = [['text', 'wand', 'من شرح', 'اكتب ما تريده، ويبنيه Claude'], ['blank', 'plus', 'فارغة', 'صمّمها بنفسك على اللوحة'], ['file', 'file-arrow-up', 'من ملف', 'آلية صُدّرت من أجينيكس']];

/** Three ways to begin. Every one ends on the design board. */
export function NewWorkflow({ project, onClose, onCreated }) {
  const [way, setWay] = useState('text');
  const [made, setMade] = useState(null);
  const [busy, setBusy] = useState(false);
  const url = `/projects/${project.id}/workflows`;
  const open = (id) => navigate(`${url}/${id}`);
  const done = (result) => { onCreated(); if (result.notes.length || result.missing.length || result.steps) setMade(result); else open(result.id); };
  const close = async () => {
    if (busy && !(await askConfirm({ title: 'إيقاف بناء الآلية؟', body: 'لم يكتمل المخطط بعد، ولن يُحفظ منه شيء.', action: 'إيقاف' }))) return;
    onClose();
  };
  if (made) return <Made result={made} url={url} open={() => open(made.id)} onClose={onClose} />;
  return (
    <Dialog wide title="آلية جديدة" onClose={close}>
      <div className="ways" role="group" aria-label="طريقة الإنشاء">
        {WAYS.map(([key, icon, label, hint]) => <button key={key} type="button" aria-pressed={way === key} disabled={busy} onClick={() => setWay(key)}><Icon name={icon} /><strong>{label}</strong><small>{hint}</small></button>)}
      </div>
      {way === 'text' && <ProjectContext value={project}><FromText {...{ project, url, busy, setBusy, done }} /></ProjectContext>}
      {way === 'blank' && <Blank url={url} open={open} />}
      {way === 'file' && <FromFile {...{ url, busy, setBusy, done }} />}
    </Dialog>
  );
}

function Blank({ url, open }) {
  const create = async (e) => {
    e.preventDefault();
    const { name, description } = Object.fromEntries(new FormData(e.target));
    const w = await attempt(() => api('POST', url, { name, description }));
    if (w) open(w.id);
  };
  return (
    <form onSubmit={create} className="stack">
      <Field label="اسم الآلية">{(id) => <input id={id} name="name" autoFocus required pattern=".*\S.*" maxLength={120} placeholder="مثال: دراسة جدوى" />}</Field>
      <Field label="الوصف (اختياري)">{(id) => <textarea id={id} name="description" rows={2} maxLength={1000} />}</Field>
      <div className="actions"><button className="btn primary">إنشاء وفتح اللوحة</button></div>
    </form>
  );
}

const DRAFT = 'agenix:draft-text';
function FromText({ project, url, busy, setBusy, done }) {
  const { models, ways, defaultModel } = useConfig();
  const [text, setText] = useState(() => sessionStorage.getItem(DRAFT) ?? '');
  const [choice, setChoice] = useState(() => firstChoice(project, { models, defaultModel }));
  const { names, error, ask, stop } = useAsk();
  const ready = ways[viaOf(choice, project)].ready;
  const write = (value) => { setText(value); sessionStorage.setItem(DRAFT, value); };

  const build = async (e) => {
    e.preventDefault();
    setBusy(true);
    const result = await ask(`${url}/draft`, { text, ...choice });
    setBusy(false);
    if (!result) return;
    sessionStorage.removeItem(DRAFT);
    done(result);
  };
  return (
    <form onSubmit={build} className="stack">
      <Field label="شرح الآلية" hint="اذكر من أين تأتي البيانات، وما الذي يُفحص أو يُحسب، ومتى يختلف المسار، والنتيجة التي تريدها. كلما كان الشرح أوضح قلّ ما تكمله بعده.">
        {(id) => <textarea id={id} rows={8} dir={text ? 'auto' : undefined} autoFocus required minLength={10} maxLength={20000} disabled={busy} value={text} placeholder={'مثال: يرفع المشغّل ملف درجات المتعلمين. احسب متوسط كل متعلم، ثم إن وُجد من متوسطه أقل من 60 فاكتب خطة دعم وتوقف لمراجعتي، وإلا فاكتب رسالة تهنئة.'} onChange={(e) => write(e.target.value)} />}
      </Field>
      {!busy && <details className="fold" open={!ready || undefined}><summary><Icon name="brain" /> من يبني الآلية: {models.find((m) => m.id === choice.model).name}</summary><ModelPicker only="external" {...choice} onChange={(p) => setChoice((c) => ({ ...c, ...p }))} /></details>}
      {error && <p className="verdict error" role="alert"><Icon name="circle-xmark" /> <span>{error}</span></p>}
      {busy && (
        <section className="note" role="status">
          <Icon name="spinner" spin />
          <div><strong>{names.length ? 'يبني الخطوات' : 'يقرأ Claude الشرح ويخطط'}</strong><p>{names.length ? names.join('، ') : 'قد يستغرق ذلك دقيقة أو أكثر.'}</p></div>
        </section>
      )}
      <div className="actions">
        <button className="btn primary" disabled={busy || !ready || text.trim().length < 10}><Icon name={busy ? 'spinner' : 'wand'} spin={busy} /> {busy ? 'جارٍ البناء…' : 'ابنِ الآلية'}</button>
        {busy && <button type="button" className="btn" onClick={stop}><Icon name="stop" /> إيقاف</button>}
      </div>
      <p className="hint external"><Icon name="cloud" /> <span>يُرسل هذا الشرح وحده إلى Claude، ولا يُرسل شيء من ملفات المشروع أو إعداداته. لا تكتب فيه مفاتيح أو كلمات مرور.</span></p>
    </form>
  );
}

function FromFile({ url, busy, setBusy, done }) {
  const send = async (file) => {
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    setBusy(true);
    const result = await attempt(() => api('POST', `${url}/import`, form));
    setBusy(false);
    if (result) { showToast(`استُوردت «${result.name}».`); done(result); }
  };
  return (
    <div className="stack">
      <label className="drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!busy) send(e.dataTransfer.files[0]); }}>
        <Icon name={busy ? 'spinner' : 'file-arrow-up'} spin={busy} />
        <strong>{busy ? 'جارٍ الاستيراد…' : 'اختر ملف الآلية أو اسحبه إلى هنا'}</strong>
        <small>ملف ينتهي بـ <bdi dir="ltr">.agenix.zip</bdi></small>
        <input type="file" accept=".zip" aria-label="ملف الآلية" disabled={busy} onChange={(e) => { send(e.target.files[0]); e.target.value = ''; }} />
      </label>
      <p className="hint">تُضاف آلية جديدة إلى هذا المشروع، ولا تتغير آلياته الأخرى. راجع عناوين الطلبات والتعليمات قبل تشغيل آلية جاءتك من غيرك.</p>
    </div>
  );
}

/** What came out, and what is left for the user before it can run. */
function Made({ result: { id, name, steps, notes, missing, scripts = [] }, url, open, onClose }) {
  const [answers, setAnswers] = useState({});
  const [busy, setBusy] = useState(false);
  const left = [...missing, ...notes];
  const decide = async (script, yes) => {
    setBusy(true);
    const saved = await attempt(async () => {
      const w = await api('GET', `${url}/${id}`);
      const agents = w.agents.map((a) => (a.id !== script.agentId ? a : yes
        ? { ...a, components: a.components.map((c) => (c.id === script.id ? { ...c, config: { ...c.config, approved: true } } : c)) }
        : { ...a, by: 'model', components: a.components.filter((c) => c.id !== script.id) }));
      return api('PUT', `${url}/${id}`, { revision: w.revision, name: w.name, description: w.description, input: w.input, report: w.report, agents, conditions: w.conditions });
    });
    setBusy(false);
    if (saved) setAnswers((old) => ({ ...old, [script.id]: yes ? 'yes' : 'no' }));
  };
  return (
    <Dialog wide={scripts.length > 0} title="الآلية جاهزة على اللوحة" onClose={onClose}>
      <div className="stack">
        <p><strong dir="auto">{name}</strong>{steps && <><br /><span className="muted">{steps.join('، ')}</span></>}</p>
        {scripts.length > 0 && (
          <section className="field"><h3>سكربتات مقترحة توفّر التوكنز</h3>
            <p className="hint">هذه الخطوات حسابية، فكُتب لها كود ينفّذها بلا نموذج. لا يعمل أي منها قبل اعتمادك، ويمكنك تجربته وتعديله من اللوحة قبل ذلك.</p>
            {scripts.map((s) => (
              <details key={s.id} className="fold" open={scripts.length === 1 || undefined}>
                <summary><Icon name={answers[s.id] === 'yes' ? 'circle-check' : 'terminal'} /> <span dir="auto">{s.agent}: {s.name}</span> <small className="muted">{LANGUAGES[s.language]}</small>{answers[s.id] && <small className="muted"> {answers[s.id] === 'yes' ? '(اعتُمد)' : '(ينفّذه النموذج)'}</small>}</summary>
                <pre className="output" dir="ltr" tabIndex={0}>{s.code}</pre>
                {!answers[s.id] && <div className="actions">
                  <button type="button" className="btn small" disabled={busy} onClick={() => decide(s, true)}><Icon name="circle-check" /> اعتماد السكربت</button>
                  {s.replaces && <button type="button" className="btn small" disabled={busy} onClick={() => decide(s, false)}><Icon name="brain" /> استخدم النموذج بدلاً منه</button>}
                </div>}
              </details>
            ))}
          </section>
        )}
        {left.length > 0
          ? <section className="field"><h3>راجع قبل التشغيل</h3><ul className="checks-list left">{left.map((n, i) => <li key={n} className={i < missing.length ? 'no' : ''}><Icon name={i < missing.length ? 'triangle-exclamation' : 'pen-nib'} /><div dir="auto">{n}</div></li>)}</ul></section>
          : (!scripts.length || scripts.every((s) => answers[s.id])) && <p className="verdict ok"><Icon name="circle-check" /> <span>لا ينقصها إعداد. جرّبها باختبار آمن.</span></p>}
        <div className="actions"><button type="button" className="btn primary" autoFocus onClick={open}>فتح اللوحة</button></div>
      </div>
    </Dialog>
  );
}
