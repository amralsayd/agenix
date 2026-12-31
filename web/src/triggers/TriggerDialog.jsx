import { externalNodes, needsApproval } from '@domain/run.js';
import { AUTHS, DAYS, hasHook, newTrigger, triggerMissing, TRIGGERS } from '@domain/triggers.js';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { ConnectionField } from '../components/ConnectionField.jsx';
import { api, useLoad } from '../lib/api.js';
import { useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { navigate } from '../lib/router.jsx';
import { askConfirm, attempt, Dialog, Field, IconButton, showToast } from '../lib/ui.jsx';
import { useEditor } from '../canvas/store.js';

const useRequest = create(() => ({ request: null }));
/** Opens the settings of a trigger: `{ pid, trigger }` for a saved one, `{ pid, kind, wid? }` for a new one. */
export const openTrigger = (request) => useRequest.setState({ request });
export function TriggerHost() {
  const { request } = useRequest();
  return request && <TriggerDialog key={request.trigger?.id ?? request.kind} {...request} onClose={() => openTrigger(null)} />;
}

export function CopyLine({ text, label = 'نسخ' }) {
  const copy = () => navigator.clipboard.writeText(text).then(() => showToast('تم النسخ.'), () => showToast('تعذّر النسخ. حدد النص وانسخه يدوياً.', { tone: 'error' }));
  return <div className="copy-line"><code dir="ltr">{text}</code><IconButton label={label} onClick={copy}><Icon name="copy" /></IconButton></div>;
}

export function TriggerKinds({ onPick }) {
  return (
    <div className="service-grid">
      {Object.entries(TRIGGERS).map(([kind, t]) => <button key={kind} type="button" title={t.description} onClick={() => onPick(kind)}><span className="node-icon kind-trigger"><Icon name={t.icon} /></span>{t.name}</button>)}
    </div>
  );
}

/** Runs the workflow once as a safe test, with the example of the trigger, and opens it. */
export async function tryTrigger(pid, trigger) {
  if (useEditor.getState().url && !(await useEditor.getState().flush())) return;
  const run = await attempt(() => api('POST', `/projects/${pid}/triggers/${trigger.id}/test`));
  if (run) { openTrigger(null); navigate(`/projects/${pid}/workflows/${trigger.wid}/run#${run.id}:go`); }
}

const FIELDS = ['name', 'enabled', 'mode', 'external', 'perDay', 'connectionId', 'sample', 'settings'];

function TriggerDialog({ pid, wid: fixed, kind, trigger, onClose }) {
  const { models } = useConfig();
  const [saved, setSaved] = useState(trigger ?? null);
  const [form, setForm] = useState(() => {
    const t = trigger ?? newTrigger(kind);
    return { ...t, wid: trigger?.wid ?? fixed ?? '', ...(!trigger && kind === 'schedule' && { settings: { ...t.settings, zone: Intl.DateTimeFormat().resolvedOptions().timeZone } }) };
  });
  const [key, setKey] = useState(null);
  const [busy, setBusy] = useState(false);
  const { data: workflows } = useLoad(`/projects/${pid}/workflows`);
  const [design, setDesign] = useState(null);
  const [linked, setLinked] = useState([]);
  useEffect(() => { useResources.getState().open(pid); }, [pid]);
  useEffect(() => {
    if (!form.wid) return undefined;
    let live = true;
    (async () => {
      if (useEditor.getState().url) await useEditor.getState().flush();
      const w = await attempt(() => api('GET', `/projects/${pid}/workflows/${form.wid}`));
      const used = w && await attempt(() => api('GET', `/projects/${pid}/workflows/${form.wid}/linked`));
      if (live && used) { setLinked(used); setDesign(w); }
    })();
    return () => { live = false; };
  }, [pid, form.wid]);

  const about = TRIGGERS[form.kind];
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setting = (patch) => setForm((f) => ({ ...f, settings: { ...f.settings, ...patch } }));
  const claude = design ? externalNodes(design, models, linked) : [];
  const stops = design ? design.agents.filter(needsApproval).length + design.conditions.filter((c) => c.kind === 'user').length : 0;
  const asks = design ? design.agents.some((a) => a.components.some((c) => c.type === 'ask' && c.config.required)) : false;
  const unsure = form.enabled && form.mode === 'live' && claude.length > 0 && !form.external;
  const missing = !form.wid ? 'اختر الآلية أولاً' : triggerMissing(form, form.wid) ?? (unsure ? 'أكّد عمل Claude التلقائي، أو أوقف المشغّل' : null);

  const save = async (then) => {
    setBusy(true);
    const body = Object.fromEntries(FIELDS.map((k) => [k, form[k]]));
    const base = `/projects/${pid}/triggers`;
    const res = await attempt(() => (saved ? api('PUT', `${base}/${saved.id}`, body) : api('POST', base, { ...body, kind: form.kind, wid: form.wid })));
    setBusy(false);
    if (!res) return;
    await useResources.getState().refresh('triggers');
    const { key: secret, ...rest } = res;
    setSaved(rest);
    if (then) return then(rest);
    if (secret) { setKey(secret); showToast('أُنشئ الرابط. انسخ المفتاح الآن.'); return undefined; }
    showToast(rest.enabled ? 'حُفظ المشغّل، وهو يعمل الآن.' : 'حُفظ المشغّل، وهو متوقف.');
    return onClose();
  };
  const renew = async () => {
    if (!(await askConfirm({ title: 'إنشاء مفتاح جديد؟', body: 'سيتوقف المفتاح الحالي فوراً، وعليك تحديث الخدمة التي تستخدمه.', action: 'إنشاء مفتاح جديد' }))) return;
    const res = await attempt(() => api('POST', `/projects/${pid}/triggers/${saved.id}/key`));
    if (res) setKey(res.key);
  };

  return (
    <Dialog wide title={<><span className="node-icon kind-trigger"><Icon name={about.icon} /></span> {about.name}</>} onClose={onClose}>
      <p className="muted">{about.description}.</p>
      {!fixed && !trigger && (
        <Field label="الآلية التي تبدأ">
          {(id) => <select id={id} value={form.wid} disabled={Boolean(saved)} onChange={(e) => set({ wid: e.target.value })}><option value="">اختر الآلية</option>{(workflows ?? []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}
        </Field>
      )}
      <Field label="اسم المشغّل">{(id) => <input id={id} dir="auto" maxLength={120} value={form.name} onChange={(e) => set({ name: e.target.value })} />}</Field>
      {about.channel && <ConnectionField service={form.kind} value={form.connectionId} onChange={(connectionId) => set({ connectionId })} />}
      {form.kind === 'schedule' && <Schedule value={form.settings} onChange={setting} />}
      {form.kind === 'workflow' && (
        <div className="field-row">
          <Field label="بعد أي آلية">{(id) => <select id={id} value={form.settings.workflowId} onChange={(e) => setting({ workflowId: e.target.value })}><option value="">اختر الآلية</option>{(workflows ?? []).filter((w) => w.id !== form.wid).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}</Field>
          <Field label="متى">{(id) => <select id={id} value={form.settings.when} onChange={(e) => setting({ when: e.target.value })}><option value="done">إذا اكتملت</option><option value="failed">إذا فشلت</option><option value="any">في الحالتين</option></select>}</Field>
        </div>
      )}
      {form.kind === 'webhook' && (
        <fieldset className="field">
          <legend>كيف يثبت المرسل هويته</legend>
          <div className="access">
            {Object.entries(AUTHS).map(([k, a]) => <label key={k} className="choice"><input type="radio" name="hook-auth" checked={form.settings.auth === k} onChange={() => setting({ auth: k })} /><span className="node-icon"><Icon name={k === 'oauth' ? 'server' : 'key'} /></span><span>{a.name}<small dir="ltr">{a.detail}</small></span></label>)}
          </div>
          <label className="check-line"><input type="checkbox" checked={form.settings.result} onChange={(e) => setting({ result: e.target.checked })} /><span>السماح للمرسل بقراءة آخر نتيجة بالمفتاح نفسه</span></label>
        </fieldset>
      )}
      {hasHook(form.kind) && (saved ? <Address {...{ form, saved, secret: key, renew }} /> : <p className="note"><Icon name="key" /> يظهر الرابط والمفتاح بعد الحفظ.</p>)}
      <details className="fold" open={!saved || undefined}>
        <summary><Icon name="code" /> مثال للبيانات الواردة</summary>
        <Field label="المثال (JSON)" hint="يُستخدم في الاختبار، ومنه تظهر حقول «بيانات الحدث» عند إعداد المكونات. الصق هنا رسالة حقيقية من خدمتك.">
          {(id) => <textarea id={id} className="code" dir="ltr" rows={6} spellCheck={false} maxLength={100000} value={form.sample} onChange={(e) => set({ sample: e.target.value })} />}
        </Field>
      </details>
      <details className="fold">
        <summary><Icon name="gear" /> طريقة العمل والحدود</summary>
        <div className="field-row">
          <Field label="عند كل حدث">{(id) => <select id={id} value={form.mode} onChange={(e) => set({ mode: e.target.value })}><option value="live">تشغيل فعلي</option><option value="test">اختبار آمن (لا يرسل شيئاً)</option></select>}</Field>
          <Field label="أقصى عدد في اليوم">{(id) => <input id={id} type="number" min={1} max={5000} value={form.perDay} onChange={(e) => set({ perDay: Math.min(5000, Math.max(1, Math.round(Number(e.target.value)) || 1)) })} />}</Field>
        </div>
      </details>
      {asks && <p className="note warn"><span>في الآلية مكوّن «إدراج ملف» إلزامي، فسيتوقف كل تشغيل حتى تدرج الملف بنفسك.</span></p>}
      {form.mode === 'live' && stops > 0 && <p className="hint"><Icon name="hand" /> ستتوقف الآلية عند {stops === 1 ? 'نقطة موافقة واحدة' : `نقاط الموافقة (${stops})`}، وتجدها بانتظارك في تبويب «المشغّلات».</p>}
      {form.mode === 'live' && claude.length > 0 && (
        <label className="check-line note"><input type="checkbox" checked={form.external} onChange={(e) => set({ external: e.target.checked })} /><span>أوافق أن يعمل Claude وحده مع كل حدث، دون سؤالي كل مرة. تُرسل إليه بيانات الحدث، ويُحسب الاستهلاك على حسابي.<small>البطاقات: {claude.map((n) => (n.within ? `${n.name} (${n.within})` : n.name)).join('، ')}</small></span></label>
      )}
      <label className="check-line switch-line"><input type="checkbox" role="switch" checked={form.enabled} onChange={(e) => set({ enabled: e.target.checked })} /><span><strong>المشغّل يعمل</strong><small>لا يستقبل شيئاً وهو متوقف.</small></span></label>
      <div className="actions">
        <button type="button" className="btn primary" disabled={busy || Boolean(missing)} title={missing ?? undefined} onClick={() => save()}><Icon name={busy ? 'spinner' : 'circle-check'} spin={busy} /> حفظ</button>
        <button type="button" className="btn" disabled={busy || Boolean(missing)} onClick={() => save((t) => tryTrigger(pid, t))}><Icon name="flask" /> حفظ وتجربة بالمثال</button>
      </div>
      {missing && <p className="hint">{missing}.</p>}
    </Dialog>
  );
}

function Schedule({ value: s, onChange }) {
  const zones = Intl.supportedValuesOf?.('timeZone') ?? [];
  return (
    <>
      <div className="field-row">
        <Field label="التكرار">{(id) => <select id={id} value={s.every} onChange={(e) => onChange({ every: e.target.value })}><option value="minutes">كل عدد من الدقائق</option><option value="day">كل يوم</option><option value="week">أيام من الأسبوع</option></select>}</Field>
        {s.every === 'minutes'
          ? <Field label="كل كم دقيقة">{(id) => <input id={id} type="number" min={5} max={10080} value={s.minutes} onChange={(e) => onChange({ minutes: Math.round(Number(e.target.value)) || 0 })} />}</Field>
          : <Field label="الساعة">{(id) => <input id={id} type="time" required value={s.time} onChange={(e) => e.target.value && onChange({ time: e.target.value })} />}</Field>}
      </div>
      {s.every === 'week' && <div className="chips" role="group" aria-label="الأيام">{DAYS.map((d, i) => <button key={d} type="button" className={`chip pick ${s.days.includes(i) ? 'on' : ''}`} aria-pressed={s.days.includes(i)} onClick={() => onChange({ days: s.days.includes(i) ? s.days.filter((x) => x !== i) : [...s.days, i].sort() })}>{d}</button>)}</div>}
      {s.every !== 'minutes' && <Field label="المنطقة الزمنية">{(id) => <select id={id} dir="ltr" value={s.zone} onChange={(e) => onChange({ zone: e.target.value })}>{[...new Set([s.zone, ...zones])].filter(Boolean).map((z) => <option key={z}>{z}</option>)}</select>}</Field>}
      <p className="hint">يعمل الموعد ما دام التطبيق يعمل على جهازك. الموعد الذي يفوت أثناء إيقافه لا يُعوَّض.</p>
    </>
  );
}

const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const oneLine = (text) => { try { return JSON.stringify(JSON.parse(text)); } catch { return text; } };

function Address({ form, saved, secret, renew }) {
  const { data: settings, reload } = useLoad('/settings');
  const [address, setAddress] = useState(null);
  if (!settings) return null;
  const local = `${settings.hooksUrl}/hooks/${saved.id}`;
  const url = settings.publicUrl ? `${settings.publicUrl}/hooks/${saved.id}` : local;
  const meta = form.kind !== 'webhook';
  const shown = secret ?? 'YOUR_KEY';
  const send = `curl -X POST ${quote(url)} \\\n  -H 'Content-Type: application/json' \\\n  -H ${quote(form.settings.auth === 'oauth' ? 'Authorization: Bearer ACCESS_TOKEN' : `X-API-Key: ${shown}`)} \\\n  -d ${quote(oneLine(form.sample))}`;
  const token = `curl -X POST ${quote(`${url}/token`)} \\\n  -d grant_type=client_credentials \\\n  -d client_id=${saved.id} \\\n  -d client_secret=${shown}`;
  const savePublic = async () => {
    if (await attempt(() => api('PUT', '/settings', { publicUrl: address }))) { showToast('حُفظ العنوان العام.'); setAddress(null); reload(); }
  };
  return (
    <section className="hook-box stack tight">
      <div><strong>الرابط</strong><CopyLine text={url} label="نسخ الرابط" /></div>
      {form.settings.auth === 'oauth' && <div><strong>معرّف العميل (Client ID)</strong><CopyLine text={saved.id} label="نسخ معرّف العميل" /></div>}
      <div>
        <strong>{meta ? 'رمز التحقق (Verify token)' : form.settings.auth === 'oauth' ? 'سر العميل (Client Secret)' : 'مفتاح API'}</strong>
        {secret ? <><CopyLine text={secret} label="نسخ المفتاح" /><p className="note warn"><span>انسخه الآن. لا يُحفظ عندنا إلا بصمته، فلن يظهر مرة أخرى.</span></p></> : <div className="with-button"><span className="muted">محفوظ ولا يظهر.</span><button type="button" className="btn small" onClick={renew}><Icon name="rotate-right" /> مفتاح جديد</button></div>}
      </div>
      {meta ? (
        <details className="fold" open={Boolean(secret) || undefined}>
          <summary><Icon name="lightbulb" /> خطوات الربط في Meta</summary>
          <ol className="steps">
            <li>احفظ أدناه عنواناً عاماً يبدأ بـ https، لأن Meta لا تصل إلى جهازك مباشرة.</li>
            <li>من developers.facebook.com افتح تطبيقك، ثم {form.kind === 'whatsapp' ? 'WhatsApp ثم Configuration' : 'Messenger ثم Webhooks'}.</li>
            <li>ضع الرابط في Callback URL، والرمز في Verify token، ثم اضغط Verify and save.</li>
            <li>اشترك في الحقل messages{form.kind === 'messenger' ? '، واربط صفحتك بالاشتراك' : ''}.</li>
          </ol>
        </details>
      ) : (
        <details className="fold" open={Boolean(secret) || undefined}>
          <summary><Icon name="terminal" /> مثال للاستدعاء</summary>
          {form.settings.auth === 'oauth' && <><p className="hint">1. اطلب رمزاً صالحاً لساعة:</p><CopyLine text={token} label="نسخ أمر الرمز" /><p className="hint">2. أرسل البيانات به:</p></>}
          <CopyLine text={send} label="نسخ أمر الإرسال" />
          <p className="hint">الرد يصل فوراً وفيه رقم الحدث، ثم تتابع حالته بالمفتاح نفسه من <bdi dir="ltr">/events/EVENT_ID</bdi> بعد الرابط. لمنع التكرار أضف الترويسة Idempotency-Key.</p>
        </details>
      )}
      <details className="fold" open={(meta && !settings.publicUrl) || address !== null || undefined}>
        <summary><Icon name="globe" /> الوصول من الإنترنت: {settings.publicUrl ? <bdi dir="ltr">{settings.publicUrl}</bdi> : 'غير مفعّل'}</summary>
        <p className="hint">الرابط يعمل الآن من هذا الجهاز وحده. لاستقباله من الإنترنت شغّل نفقاً (مثل Cloudflare Tunnel أو ngrok) يوجَّه إلى المنفذ 3401 فقط، ثم ضع عنوانه هنا. لا توجّه أي نفق إلى 3400، لأنه يفتح التطبيق كله.</p>
        <div className="with-button">
          <input className="grow" type="url" dir="ltr" aria-label="العنوان العام" placeholder="https://hooks.example.com" value={address ?? settings.publicUrl} onChange={(e) => setAddress(e.target.value)} />
          <button type="button" className="btn" disabled={address === null} onClick={savePublic}>حفظ العنوان</button>
        </div>
      </details>
    </section>
  );
}
