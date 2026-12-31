import { bySelf, describeStep, NEW_SELF, PAGE_STEPS } from '@domain/browser.js';
import { hasToken, isGivenLink, tokenFor } from '@domain/templates.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { attempt, Field, IconButton, showToast } from '../lib/ui.jsx';
import { ConnectionField } from './ConnectionField.jsx';
import { SelfBrowseForm } from './SelfBrowseForm.jsx';
import { ValueBar } from './ValueBar.jsx';

const WHAT = { text: 'النص', link: 'الرابط', image: 'رابط الصورة', value: 'ما كُتب في الحقل' };
const freeName = (name, taken) => { let n = name.trim().slice(0, 60) || 'قيمة'; for (let i = 2; taken.includes(n); i += 1) n = `${name} ${i}`; return n; };
const NEW_LOGIN = { type: 'basic', name: 'دخول الموقع' };

/** Either the designer sets the steps, or the agent decides them while it works. What was written for one way is kept while choosing. */
export function BrowserForm(props) {
  const { component, onChange } = props;
  const last = useRef(NEW_SELF);
  const self = bySelf(component);
  if (self) last.current = component.config.self;
  const choose = (on) => onChange(on ? { self: last.current, access: 'read', connectionId: null } : { self: null });
  return (
    <div className="stack">
      <fieldset className="field">
        <legend>من يقرر الخطوات</legend>
        <div className="access">
          {[[false, 'list-check', 'خطوات أحددها', 'تتكرر كما هي في كل تشغيل، بلا نموذج'], [true, 'bot', 'الوكيل يتصفح بنفسه', 'تكتب المهمة، وهو يبحث وينتقل ويلتقط الصور']].map(([on, icon, label, about]) => (
            <label key={icon} className="choice"><input type="radio" name="page-steps" checked={self === on} onChange={() => choose(on)} /><span className="node-icon"><Icon name={icon} /></span><span>{label}<small>{about}</small></span></label>
          ))}
        </div>
      </fieldset>
      {self ? <SelfBrowseForm {...props} /> : <StepsForm {...props} />}
    </div>
  );
}

/** The page is opened once here, so what is needed from it can be pointed at instead of described. */
function StepsForm({ agent, component, onChange }) {
  const { config } = component;
  const pid = useResources((s) => s.pid);
  const [seen, setSeen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const now = useRef(config);
  now.current = config;
  const { steps, list, values } = config;
  const given = isGivenLink(config.url);
  const stale = seen && seen.stamp !== JSON.stringify([config.url, config.connectionId, steps]);

  const look = async (next = now.current) => {
    setBusy(true); setError(null);
    try { setSeen({ ...(await api('POST', `/projects/${pid}/pages/look`, { component: { ...component, config: next } })), stamp: JSON.stringify([next.url, next.connectionId, next.steps]) }); } catch (err) { setError(err.message); }
    setBusy(false);
  };
  const setSteps = (change) => onChange((c) => ({ steps: change(c.steps) }));
  const patchStep = (i, patch) => setSteps((all) => all.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  const addStep = (step) => { const next = { ...now.current, steps: [...now.current.steps, step] }; onChange({ steps: next.steps }); return next; };
  const act = (e) => {
    const next = addStep({ do: e.kind, target: e.target, value: e.kind === 'select' ? e.options?.find(Boolean) ?? '' : '' });
    if (e.kind !== 'click') { showToast(e.kind === 'type' ? 'أُضيفت الخطوة. اكتب النص المطلوب فيها.' : 'أُضيفت الخطوة. راجع الخيار المطلوب.'); return; }
    if (config.access === 'read') look(next); else showToast('أُضيفت الخطوة. تتوقف الصورة قبل الضغط، لأنه قد يرسل شيئاً.');
  };
  const read = (e) => {
    if (values.some((v) => v.css === e.target)) return showToast('هذه القيمة مضافة من قبل.');
    onChange((c) => ({ values: [...c.values, { name: freeName(e.name.split(/[:：\d]/)[0].slice(0, 30), c.values.map((v) => v.name)), css: e.target, what: 'text' }] }));
    return showToast('أُضيفت القيمة. غيّر اسمها إن أردت.');
  };
  const takeList = (l) => onChange({ list: { row: l.row, columns: l.columns.map(({ name, css, what }) => ({ name, css, what })), next: '', pages: 1 }, text: false });
  const setList = (patch) => onChange((c) => ({ list: { ...c.list, ...patch } }));
  const clicks = seen?.elements.filter((e) => e.kind === 'click').map((e) => e.target).filter((t) => !t.startsWith('css:')) ?? [];

  return (
    <div className="stack">
      <Field label="رابط الصفحة">
        {(id) => (
          <div className="with-button">
            <input id={id} className="grow" data-tokens dir="ltr" inputMode="url" maxLength={4000} autoFocus value={config.url} placeholder="https://example.com/products" onChange={(e) => onChange({ url: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && config.url.trim() && !given && !busy && look()} />
            <button type="button" className="btn primary" disabled={busy || !config.url.trim() || given} onClick={() => look()}><Icon name={busy ? 'spinner' : seen ? 'rotate-right' : 'eye'} spin={busy} /> {busy ? 'يفتح الصفحة…' : seen ? 'تحديث الصورة' : 'افتح الصفحة هنا'}</button>
          </div>
        )}
      </Field>
      <label className="check-line"><input type="checkbox" checked={given} onChange={(e) => { setSeen(null); onChange({ url: e.target.checked ? tokenFor('input') : '' }); }} /><span>الرابط يكتبه المشغّل عند كل تشغيل</span></label>
      {given && <p className="hint">يُؤخذ من المدخل الأولي. لاختيار أزرار أو قائمة من صفحة مثال، أزل العلامة واكتب رابطها، ثم أعد العلامة. لا تُفتح هكذا عناوين شبكتك المحلية.</p>}
      {error && <p className="note warn" role="alert"><span>{error}</span></p>}
      {seen && <PagePicker seen={seen} stale={stale} busy={busy} onAct={act} onRead={read} onList={takeList} current={list?.row} />}

      <section className="field panel-section">
        <h3>الخطوات في الصفحة</h3>
        {steps.length === 0 && <p className="hint">لا خطوات: تُفتح الصفحة وتُقرأ كما هي. افتحها أعلاه واضغط على زر أو حقل فيها لإضافة خطوة.</p>}
        <ol className="page-steps">
          {steps.map((s, i) => {
            const kind = PAGE_STEPS[s.do];
            return (
              <li key={i}>
                <span className="node-icon"><Icon name={kind.icon} /></span>
                <select aria-label={`نوع الخطوة ${i + 1}`} value={s.do} onChange={(e) => patchStep(i, { do: e.target.value })}>{Object.entries(PAGE_STEPS).map(([k, p]) => <option key={k} value={k}>{p.name}</option>)}</select>
                <div className="grow pair">
                  {kind.target && <input dir="auto" list="page-targets" aria-label={kind.target} title={s.target} placeholder={kind.target} maxLength={1000} value={s.target} onChange={(e) => patchStep(i, { target: e.target.value })} />}
                  {kind.value && <input data-tokens dir="auto" aria-label={kind.value} placeholder={kind.value} maxLength={20000} value={s.value} onChange={(e) => patchStep(i, { value: e.target.value })} />}
                </div>
                <IconButton label={`حذف الخطوة: ${describeStep(s)}`} onClick={() => setSteps((all) => all.filter((_, n) => n !== i))}><Icon name="xmark" /></IconButton>
              </li>
            );
          })}
        </ol>
        <datalist id="page-targets">{[...new Set(seen?.elements.filter((e) => e.kind !== 'read').map((e) => e.target) ?? [])].map((t) => <option key={t} value={t} />)}</datalist>
        <div><button type="button" className="btn small" onClick={() => addStep({ do: 'click', target: '', value: '' })}><Icon name="plus" /> خطوة</button></div>
        {steps.some((s) => s.do === 'type' && !hasToken(s.value) && /passw|كلمة (ال)?مرور/i.test(s.target)) && <p className="note warn"><span>لا تكتب كلمة المرور هنا، فهي تُحفظ ضمن التصميم. استخدم «تسجيل الدخول» أدناه.</span></p>}
      </section>

      <section className="field panel-section">
        <h3>ما يُجلب منها</h3>
        <label className="check-line"><input type="checkbox" checked={config.text} onChange={(e) => onChange({ text: e.target.checked })} /><span>نص الصفحة{list ? '' : ' وروابطها'}</span></label>
        <label className="check-line"><input type="checkbox" checked={Boolean(config.images)} onChange={(e) => onChange({ images: e.target.checked })} /><span>صور الصفحة بأكبر مقاس متاح، مع العرض والارتفاع</span></label>
        {config.images && <p className="hint">لحسابها أو تصفيتها أضف «تحويل الرد إلى جدول» واختر منها images، ثم «حفظ الصور في مجلد» لتنزيلها.</p>}
        {list ? (
          <div className="match stack tight">
            <div className="with-button"><strong><Icon name="table" /> قائمة عناصر</strong><button type="button" className="btn small end" onClick={() => onChange({ list: null, text: values.length === 0 || config.text })}><Icon name="trash-can" /> إزالة</button></div>
            <Picks items={list.columns} onChange={(columns) => setList({ columns })} label="العمود" />
            <div className="field-row">
              <Field label="زر الصفحة التالية، إن وُجد">{(id) => <><input id={id} dir="auto" list="page-next" maxLength={1000} placeholder="التالي" value={list.next} onChange={(e) => setList({ next: e.target.value, ...(e.target.value && list.pages < 2 && { pages: 3 }) })} /><datalist id="page-next">{[...new Set(clicks)].map((t) => <option key={t} value={t} />)}</datalist></>}</Field>
              <Field label="أقصى عدد صفحات">{(id) => <input id={id} type="number" min={1} max={30} disabled={!list.next.trim()} value={list.pages} onChange={(e) => setList({ pages: Math.min(30, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />}</Field>
            </div>
            <p className="hint">لحساب القائمة أو تصفيتها أضف مكوّن «تحويل الرد إلى جدول» واختر منها items.</p>
          </div>
        ) : !seen && <p className="hint">لجلب قائمة منتجات أو جدول، افتح الصفحة أعلاه واختر القائمة منها.</p>}
        {values.length > 0 && <div className="match stack tight"><strong>قيم منفردة</strong><Picks items={values} onChange={(next) => onChange({ values: next })} label="القيمة" /></div>}
      </section>
      <Field label="اسم النتيجة" hint="تختارها به بقية المكونات والشروط.">{(id) => <input id={id} dir="auto" maxLength={120} value={config.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
      <ValueBar node={agent} component={component} base={config.access === 'write' ? ['result', 'received', 'input'] : ['received', 'input']} />
      <fieldset className="field">
        <legend>أثر الخطوات</legend>
        <div className="access">
          {[['read', 'eye', 'قراءة فقط', 'بحث وتنقّل. إرسال النماذج ممنوع'], ['write', 'hand', 'ترسل أو تغيّر شيئاً', 'تعمل بعد موافقتي فقط']].map(([key, icon, label, about]) => (
            <label key={key} className="choice"><input type="radio" name="page-access" checked={config.access === key} onChange={() => onChange({ access: key })} /><span className="node-icon"><Icon name={icon} /></span><span>{label}<small>{about}</small></span></label>
          ))}
        </div>
      </fieldset>
      <details className="fold" open={Boolean(config.connectionId) || undefined}>
        <summary><Icon name="user-lock" /> تسجيل الدخول، إن احتاجته الصفحة</summary>
        <ConnectionField fits={(c) => c.type === 'basic' && !c.service} draft={NEW_LOGIN} optional value={config.connectionId} onChange={(connectionId) => onChange({ connectionId })}
          hint="اتصال من نوع «اسم مستخدم وكلمة مرور»، وعنوانه هو صفحة الدخول نفسها. لا تُكتب بياناته إلا فيها. الدخول برمز تحقق أو على خطوتين غير مدعوم." />
      </details>
    </div>
  );
}

function Picks({ items, onChange, label }) {
  const patch = (i, p) => onChange(items.map((c, n) => (n === i ? { ...c, ...p } : c)));
  return items.map((c, i) => (
    <div key={i} className="with-button">
      <input className="grow" dir="auto" aria-label={`${label} ${i + 1}`} maxLength={120} value={c.name} onChange={(e) => patch(i, { name: e.target.value })} />
      <select className="what" aria-label={`ما يُؤخذ من ${c.name}`} value={c.what} onChange={(e) => patch(i, { what: e.target.value })}>{Object.entries(WHAT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
      <IconButton label={`حذف ${c.name}`} onClick={() => onChange(items.filter((_, n) => n !== i))}><Icon name="xmark" /></IconButton>
    </div>
  ));
}

function PagePicker({ seen, stale, busy, onAct, onRead, onList, current }) {
  const [mode, setMode] = useState('act');
  const [big, setBig] = useState(false);
  const shown = seen.elements.filter((e) => (mode === 'read') === (e.kind === 'read'));
  const box = useRef(null);
  useEffect(() => { box.current?.scrollTo({ top: 0 }); }, [seen]);
  return (
    <section className="page-view stack tight" aria-label="الصفحة كما تظهر">
      <div className="with-button">
        <div className="segments-pill" role="radiogroup" aria-label="ماذا تفعل بالضغط">
          {[['act', 'pointer', 'أضف خطوة'], ['read', 'highlighter', 'خذ قيمة']].map(([k, icon, t]) => <button key={k} type="button" role="radio" aria-checked={mode === k} onClick={() => setMode(k)}><Icon name={icon} /> {t}</button>)}
        </div>
        <span className="hint">{mode === 'act' ? 'اضغط على زر أو حقل في الصورة' : 'اضغط على النص الذي تريد قيمته'}</span>
        <button type="button" className="btn small end" onClick={() => setBig(!big)}>{big ? 'تصغير' : 'تكبير'}</button>
      </div>
      {seen.stoppedAt !== null && <p className="hint">الصورة قبل الخطوة {seen.stoppedAt + 1}، لأنها قد ترسل شيئاً أو تحتاج قيمة من التشغيل.</p>}
      {stale && !busy && <p className="hint"><Icon name="triangle-exclamation" /> تغيّرت الخطوات بعد هذه الصورة. اضغط «تحديث الصورة» لترى الصفحة بعدها.</p>}
      <div className={`shot ${busy ? 'busy' : ''}`} dir="ltr" ref={box} tabIndex={0} aria-label="صورة الصفحة">
        <div style={{ width: big ? seen.width : '100%' }}>
          <img src={`data:image/jpeg;base64,${seen.shot}`} alt={seen.title} width={seen.width} height={seen.height} />
          {shown.map((e, i) => <button key={i} type="button" tabIndex={-1} disabled={busy} className={e.kind} title={e.name} aria-label={e.name} onClick={() => (mode === 'read' ? onRead(e) : onAct(e))} style={{ left: `${(e.box[0] / seen.width) * 100}%`, top: `${(e.box[1] / seen.height) * 100}%`, width: `${(e.box[2] / seen.width) * 100}%`, height: `${(e.box[3] / seen.height) * 100}%` }} />)}
        </div>
      </div>
      {seen.lists.length > 0 && (
        <div className="stack tight">
          <strong>قوائم وُجدت في الصفحة</strong>
          <ul className="found-lists">
            {seen.lists.map((l) => (
              <li key={l.row}>
                <span><strong>{l.table ? 'جدول' : 'قائمة'}، {l.count} عناصر</strong><small dir="auto">{l.columns.filter((c) => c.what === 'text').slice(0, 4).map((c) => c.example.slice(0, 50)).join('  •  ')}</small></span>
                <button type="button" className="btn small" disabled={current === l.row} onClick={() => onList(l)}><Icon name={current === l.row ? 'circle-check' : 'table'} /> {current === l.row ? 'مختارة' : 'اجلبها'}</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
