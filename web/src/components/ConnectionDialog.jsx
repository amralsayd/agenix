import { CONNECTION_TYPES } from '@domain/components.js';
import { SERVICES, SSL } from '@domain/services.js';
import { useState } from 'react';
import { api } from '../lib/api.js';
import { RTL } from '../lib/i18n.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { attempt, Dialog, Field, IconButton, showToast } from '../lib/ui.jsx';

export const CONNECTION_ICONS = { none: 'globe', apiKey: 'key', bearer: 'shield-halved', basic: 'user-lock', oauthClient: 'server', oauthCode: 'right-to-bracket', database: 'database' };
export const connectionIcon = (c) => SERVICES[c.service]?.icon ?? CONNECTION_ICONS[c.type];
const HINTS = {
  none: 'للخدمات المفتوحة التي لا تطلب مفتاحاً.',
  apiKey: 'مفتاح تعطيك إياه الخدمة، ويُرسل مع كل طلب.',
  bearer: 'رمز جاهز يُرسل في ترويسة Authorization.',
  basic: 'اسم مستخدم وكلمة مرور لكل طلب.',
  oauthClient: 'يطلب النظام الرمز بنفسه ويجدده، دون تسجيل دخول.',
  oauthCode: 'تسجل الدخول مرة واحدة في صفحة الخدمة، ثم يتجدد الرمز تلقائياً.',
};
/** How to get what each service asks for. */
const GUIDES = {
  gmail: ['افتح Google Cloud Console، واختر مشروعاً أو أنشئه، ثم فعّل Gmail API و Gmail MCP API.', 'أنشئ OAuth client من نوع Web application، وفعّل خيار استخدامه لوكيل ذكاء اصطناعي، وأضف فيه عنوان العودة الظاهر أدناه.', 'إن كان التطبيق في وضع الاختبار، فأضف بريدك إلى Test users.', 'انسخ Client ID و Client Secret إلى هنا، واحفظ، ثم اضغط «ربط الحساب».'],
  slack: ['أنشئ تطبيقاً داخلياً لمساحة العمل من api.slack.com/apps، وفعّل Slack MCP Server من قسم Agents.', 'أضف صلاحيات المستخدم (User Token Scopes) التي تحتاجها، مثل search:read.public و channels:history و chat:write.', 'ثبّت التطبيق، ثم انسخ User OAuth Token الذي يبدأ بـ xoxp-.'],
  github: ['من GitHub: Settings ثم Developer settings ثم Personal access tokens، وأنشئ Fine-grained token.', 'حدد المستودعات المسموحة، وامنح القراءة فقط إن لم تكن تحتاج إلى تعديل.'],
  gitlab: ['أنشئ Fine-grained personal access token فيه صلاحية MCP tool: Execute، ومعها صلاحيات ما ستقرؤه أو تعدّله. الرموز القديمة لا تُقبل.', 'لخادم GitLab خاص بجهتك، غيّر اسم الموقع في العنوان وأبقِ ‎/api/v4/mcp‎.'],
  mcp: ['اكتب عنوان الخادم كما في وثائقه، وغالباً ينتهي بـ ‎/mcp‎. الخوادم التي تعمل بأمر على الجهاز (stdio) غير مدعومة هنا.'],
  telegram: ['في Telegram ابحث عن ‎@BotFather‎ وأرسل ‎/newbot‎، ثم اتبع الخطوات.', 'انسخ الرمز الذي يعطيك إياه، وشكله ‎123456:ABC…‎.', 'البوت لا يراسل أحداً قبل أن يبدأ هو المحادثة معه.'],
  whatsapp: ['من developers.facebook.com أنشئ تطبيقاً وأضف إليه WhatsApp.', 'من WhatsApp ثم API Setup انسخ Phone number ID. الرقم التجريبي يراسل أرقاماً تضيفها أنت فقط.', 'أنشئ رمزاً دائماً من Business Settings ثم System users بصلاحية whatsapp_business_messaging. الرمز المؤقت ينتهي خلال يوم.', 'سر التطبيق من App settings ثم Basic. يُحتاج إليه لاستقبال الرسائل فقط.'],
  messenger: ['من developers.facebook.com أنشئ تطبيقاً وأضف إليه Messenger، ثم اربط صفحتك.', 'أنشئ Page access token بصلاحية pages_messaging، وانسخ Page ID من صفحتك.', 'سر التطبيق من App settings ثم Basic. يُحتاج إليه لاستقبال الرسائل فقط.'],
  sqlite: ['ارفع ملف القاعدة، حتى 50MB. يعمل النظام على هذه النسخة، ولا يتغير الملف الأصلي على جهازك.'],
  mysql: ['الأفضل مستخدم له صلاحية القراءة فقط على ما تحتاجه. لقاعدة على جهازك اكتب host.docker.internal.'],
};
GUIDES.postgres = GUIDES.mysql;

/** A new connection to a service, filled with what is known about it. */
export const connectionFor = (service) => {
  const { name, types, baseUrl = '', settings, port, ssl, account } = SERVICES[service];
  return { service, name: service === 'mcp' ? '' : name, type: types[0], baseUrl, settings: { ...settings, ...(account && { accountId: '' }), ...(port && { host: '', port, database: '', ssl }), ...(service === 'sqlite' && { fileId: '' }) } };
};

const SETTINGS = { keyIn: 'header', keyName: 'X-API-Key', username: '', authorizeUrl: '', tokenUrl: '', clientId: '', scope: '', clientAuth: 'basic' };

/** Opens the service's own sign-in page. The window must open inside the click or browsers block it. */
export async function linkAccount(pid, connection) {
  const win = window.open('', '_blank');
  const res = await attempt(() => api('POST', `/projects/${pid}/connections/${connection.id}/link`));
  if (!res) return win?.close();
  if (!win) return showToast('منع المتصفح فتح نافذة تسجيل الدخول. اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة.', { tone: 'error' });
  win.opener = null;
  win.location.href = res.url;
}

function DatabaseFields({ form, setting, secret, set }) {
  const { files, upload } = useResources();
  const [busy, setBusy] = useState(false);
  if (form.service === 'sqlite') {
    const add = async (list) => {
      if (!list.length) return;
      setBusy(true);
      const saved = await attempt(() => upload(list));
      setBusy(false);
      if (saved) set({ settings: { ...form.settings, fileId: saved[0].id } });
    };
    const options = (files ?? []).filter((f) => f.id === form.settings.fileId || /\.(sqlite3?|db3?)$/i.test(f.name));
    return (
      <Field label="ملف قاعدة البيانات">
        {(id) => (
          <div className="with-button">
            <select id={id} required value={form.settings.fileId} onChange={(e) => set({ settings: { ...form.settings, fileId: e.target.value } })}>
              <option value="">اختر من ملفات المشروع</option>
              {options.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <label className="btn" tabIndex={0} role="button" onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.querySelector('input').click(); } }}><Icon name={busy ? 'spinner' : 'file-arrow-up'} spin={busy} /> رفع ملف<input type="file" hidden accept=".sqlite,.sqlite3,.db,.db3" disabled={busy} onChange={(e) => { add([...e.target.files]); e.target.value = ''; }} /></label>
          </div>
        )}
      </Field>
    );
  }
  const local = /^(localhost|127\.0\.0\.1)$/i.test((form.settings.host ?? '').trim());
  return (
    <>
      <div className="field-row">
        <Field label="الخادم">{(id) => <input id={id} required maxLength={253} placeholder="db.example.com" {...setting('host')} />}</Field>
        <Field label="المنفذ">{(id) => <input id={id} required inputMode="numeric" pattern="\d{1,5}" {...setting('port')} />}</Field>
      </div>
      {local && <div className="note warn"><p>التطبيق يعمل داخل حاوية، فعنوان <bdi>localhost</bdi> لا يصل إلى جهازك.</p><button type="button" className="btn" onClick={() => set({ settings: { ...form.settings, host: 'host.docker.internal' } })}>استخدام host.docker.internal</button></div>}
      <Field label="اسم قاعدة البيانات">{(id) => <input id={id} required maxLength={200} {...setting('database')} />}</Field>
      <div className="field-row">
        <Field label="اسم المستخدم">{(id) => <input id={id} required {...setting('username')} />}</Field>
        {secret('password', 'كلمة المرور', false)}
      </div>
      <Field label="التشفير">{(id) => <select id={id} {...setting('ssl')} dir={RTL ? 'rtl' : 'ltr'}>{Object.entries(SSL).map(([k, label]) => <option key={k} value={k}>{label}</option>)}</select>}</Field>
    </>
  );
}

/** `initial` is a saved connection (with id) or a draft, which may carry secrets found in a cURL command. */
export function ConnectionDialog({ initial, onClose, onSaved }) {
  const pid = useResources((s) => s.pid);
  const [form, setForm] = useState({
    name: '', type: 'apiKey', baseUrl: '', ...initial, settings: { ...SETTINGS, ...initial?.settings }, secrets: { ...initial?.secrets },
  });
  const [busy, setBusy] = useState(false);
  const stored = initial?.type === form.type ? initial.hasSecrets ?? [] : [];
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const setting = (key) => ({ value: form.settings[key] ?? '', onChange: (e) => set({ settings: { ...form.settings, [key]: e.target.value } }), dir: 'ltr', autoComplete: 'off' });
  const redirect = `${location.origin}/oauth/callback`;
  const service = SERVICES[form.service];
  const types = Object.entries(CONNECTION_TYPES).filter(([type]) => (service ? service.types.includes(type) : type !== 'database'));

  const secret = (key, label, required = true) => (
    <Field label={label}>
      {(id) => (
        <input id={id} type="password" dir="ltr" autoComplete="new-password" required={required && !stored.includes(key)} value={form.secrets[key] ?? ''}
          placeholder={stored.includes(key) ? 'محفوظ. اكتب قيمة جديدة لاستبداله' : ''} onChange={(e) => set({ secrets: { ...form.secrets, [key]: e.target.value } })} />
      )}
    </Field>
  );
  // A known service comes with its addresses, so they stay out of the way.
  const preset = Boolean(service?.settings?.tokenUrl);
  const authorize = <Field label="عنوان تسجيل الدخول (Authorize URL)">{(id) => <input id={id} type="url" required {...setting('authorizeUrl')} />}</Field>;
  const token = <Field label="عنوان الرمز (Token URL)">{(id) => <input id={id} type="url" required {...setting('tokenUrl')} />}</Field>;
  const scope = (
    <div className="field-row">
      <Field label="الصلاحيات (Scope)، إن وُجدت">{(id) => <input id={id} {...setting('scope')} placeholder="read write" />}</Field>
      <Field label="إرسال السر">{(id) => <select id={id} {...setting('clientAuth')} dir={RTL ? 'rtl' : 'ltr'}><option value="basic">في الترويسة (المعتاد)</option><option value="body">في المحتوى</option></select>}</Field>
    </div>
  );
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    const { name, type, baseUrl, settings, secrets } = form;
    const body = { name, type, baseUrl: baseUrl.trim(), settings, secrets, ...(form.service && { service: form.service }) };
    const base = `/projects/${pid}/connections`;
    const saved = await attempt(() => (initial?.id ? api('PUT', `${base}/${initial.id}`, body) : api('POST', base, body)));
    setBusy(false);
    if (!saved) return;
    await useResources.getState().refresh('connections');
    onSaved(saved);
  };

  return (
    <Dialog wide title={initial?.id ? `تعديل «${initial.name}»` : service ? `ربط ${service.name}` : 'اتصال جديد'} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {GUIDES[form.service] && <details className="fold" open={!initial?.id || undefined}><summary><Icon name="lightbulb" /> ما تحتاجه</summary><ol className="steps">{GUIDES[form.service].map((g) => <li key={g} dir="auto">{g}</li>)}</ol></details>}
        {types.length > 1 && <fieldset className="field">
          <legend>طريقة المصادقة</legend>
          <div className="choice-grid">
            {types.map(([type, { name, detail }]) => (
              <label key={type} className="choice">
                <input type="radio" name="auth" checked={form.type === type} onChange={() => set({ type })} />
                <span className="node-icon"><Icon name={CONNECTION_ICONS[type]} /></span>
                <span>{name}{detail && <small dir="ltr">{detail}</small>}</span>
              </label>
            ))}
          </div>
          <p className="hint">{HINTS[form.type]}</p>
        </fieldset>}
        <Field label="اسم الاتصال">{(id) => <input id={id} required pattern=".*\S.*" maxLength={120} dir="auto" value={form.name} placeholder="مثال: نظام الطلبات" onChange={(e) => set({ name: e.target.value })} />}</Field>
        {form.type === 'database' ? <DatabaseFields {...{ form, setting, secret, set }} /> : <Field label={service?.channel ? 'عنوان الخدمة' : service ? 'عنوان خادم MCP' : 'العنوان الأساسي'} hint="تُرسل بيانات المصادقة مع الطلبات إلى هذا الخادم وحده.">
          {(id) => <input id={id} type="url" required dir="ltr" value={form.baseUrl} placeholder="https://api.example.com/v1" onChange={(e) => set({ baseUrl: e.target.value })} />}
        </Field>}
        {form.type === 'apiKey' && (
          <>
            <div className="field-row">
              <Field label="اسم المفتاح">{(id) => <input id={id} required {...setting('keyName')} />}</Field>
              <Field label="مكانه">{(id) => <select id={id} {...setting('keyIn')} dir={RTL ? 'rtl' : 'ltr'}><option value="header">في الترويسة</option><option value="query">في العنوان</option></select>}</Field>
            </div>
            {secret('apiKey', 'المفتاح')}
          </>
        )}
        {service?.account && <Field label={service.account}>{(id) => <input id={id} required maxLength={60} inputMode="numeric" {...setting('accountId')} />}</Field>}
        {form.type === 'bearer' && secret('token', 'الرمز')}
        {service?.extra?.includes('appSecret') && secret('appSecret', 'سر التطبيق (App Secret)، لاستقبال الرسائل', false)}
        {form.type === 'basic' && <><Field label="اسم المستخدم">{(id) => <input id={id} required {...setting('username')} />}</Field>{secret('password', 'كلمة المرور', false)}</>}
        {form.type.startsWith('oauth') && (
          <>
            {form.type === 'oauthCode' && (
              <>
                <div className="note">
                  <p>سجّل هذا العنوان في إعدادات تطبيقك لدى الخدمة (Redirect URI):</p>
                  <div className="copy-line"><code dir="ltr">{redirect}</code>
                    <IconButton label="نسخ العنوان" onClick={() => navigator.clipboard.writeText(redirect).then(() => showToast('نُسخ العنوان.'), () => showToast('تعذّر النسخ. حدد العنوان وانسخه يدوياً.', { tone: 'error' }))}><Icon name="copy" /></IconButton></div>
                </div>
                {!preset && authorize}
              </>
            )}
            {!preset && token}
            <Field label="معرّف العميل (Client ID)">{(id) => <input id={id} required {...setting('clientId')} />}</Field>
            {secret('clientSecret', form.type === 'oauthCode' ? 'سر العميل (Client Secret)، إن وُجد' : 'سر العميل (Client Secret)', form.type === 'oauthClient')}
            {preset ? <details className="fold"><summary><Icon name="gear" /> عناوين الخدمة والصلاحيات (معبّأة مسبقاً)</summary><div className="stack tight">{authorize}{token}{scope}</div></details> : scope}
          </>
        )}
        {form.type !== 'none' && form.service !== 'sqlite' && <p className="hint">تُحفظ الأسرار على جهازك في ملف منفصل غير مشفّر لا يقرؤه إلا حسابك، ولا تظهر بعد الحفظ.</p>}
        <div className="actions"><button className="btn primary" disabled={busy}>حفظ الاتصال</button></div>
      </form>
    </Dialog>
  );
}
