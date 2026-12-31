import { METHODS, SAFE_METHODS } from '@domain/components.js';
import { parseCurl } from '@domain/curl.js';
import { useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Field, IconButton, showToast } from '../lib/ui.jsx';
import { ConnectionDialog, linkAccount } from './ConnectionDialog.jsx';
import { ValueBar } from './ValueBar.jsx';

function Pairs({ label, items, onChange, names, tokens }) {
  const change = (i, patch) => onChange(items.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  return (
    <div className="pairs">
      {items.map((p, i) => (
        <div key={i} className="pair">
          <input dir="ltr" aria-label={`${label}: الاسم`} placeholder={names[0]} value={p.name} onChange={(e) => change(i, { name: e.target.value })} />
          <input dir="auto" data-tokens={tokens} aria-label={`${label}: القيمة`} placeholder={names[1]} value={p.value} onChange={(e) => change(i, { value: e.target.value })} />
          <IconButton label="حذف السطر" onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon name="xmark" /></IconButton>
        </div>
      ))}
      <button type="button" className="btn small" onClick={() => onChange([...items, { name: '', value: '' }])}><Icon name="plus" /> إضافة سطر</button>
    </div>
  );
}

function CurlImport({ onImport }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const run = () => {
    try {
      onImport(parseCurl(text));
      setText('');
      setError(null);
    } catch (err) { setError(err.message); }
  };
  return (
    <details className="fold">
      <summary><Icon name="terminal" /> لديك أمر cURL جاهز؟ الصقه هنا</summary>
      <div className="stack tight">
        <textarea rows={5} dir="ltr" className="code" aria-label="أمر cURL" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} placeholder={'curl https://api.example.com/orders \\\n  -H "Authorization: Bearer …"'} />
        {error && <p className="field-error" role="alert">{error}</p>}
        <p className="hint">يُقرأ الأمر لتعبئة الحقول فقط ولا يُنفَّذ. إن كان فيه مفتاح، نقترح حفظه في اتصال آمن.</p>
        <button type="button" className="btn" disabled={!text.trim()} onClick={run}><Icon name="wand" /> تعبئة الحقول</button>
      </div>
    </details>
  );
}

const LOCAL = /^(https?:\/\/)(localhost|127\.0\.0\.1)(?=[:/]|$)/i;

export function HttpForm({ agent, component, onChange }) {
  const { config } = component;
  const { pid, connections: all } = useResources();
  const connections = all?.filter((c) => !c.service);
  const [dialog, setDialog] = useState(null);
  const connection = connections?.find((c) => c.id === config.connectionId);
  const sends = !SAFE_METHODS.includes(config.method);

  const imported = ({ config: next, auth, warnings }) => {
    const { origin, host } = new URL(next.url);
    onChange({ ...next, connectionId: null });
    if (auth) setDialog({ name: host, baseUrl: origin, ...auth });
    showToast([auth ? 'عُبئت الحقول. احفظ المفتاح في اتصال ليعمل الطلب.' : 'عُبئت الحقول من الأمر.', ...warnings].join(' '));
  };
  const count = (list) => (list.length ? ` (${list.length})` : '');

  return (
    <div className="stack">
      <CurlImport onImport={imported} />
      <Field label="الاتصال والمصادقة">
        {(id) => (
          <div className="with-button">
            <select id={id} value={config.connectionId ?? ''} onChange={(e) => onChange({ connectionId: e.target.value || null })}>
              <option value="">بلا مصادقة (عنوان كامل)</option>
              {config.connectionId && connections && !connection && <option value={config.connectionId}>اتصال محذوف</option>}
              {connections?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {connection && <IconButton label="تعديل الاتصال" onClick={() => setDialog(connection)}><Icon name="gear" /></IconButton>}
            <button type="button" className="btn" onClick={() => setDialog({})}><Icon name="plug" /> اتصال جديد</button>
          </div>
        )}
      </Field>
      {connection?.linked === false && (
        <div className="note warn"><p>هذا الاتصال ينتظر تسجيل دخولك.</p><button type="button" className="btn" onClick={() => linkAccount(pid, connection)}><Icon name="right-to-bracket" /> ربط الحساب</button></div>
      )}
      <Field label={connection ? 'المسار' : 'العنوان'} hint={connection ? <>يُضاف بعد <bdi dir="ltr">{connection.baseUrl}</bdi></> : undefined}>
        {(id) => (
          <div className="url-line" dir="ltr">
            <select aria-label="نوع الطلب" className={sends ? 'sends' : ''} value={config.method} onChange={(e) => onChange({ method: e.target.value })}>
              {METHODS.map((m) => <option key={m}>{m}</option>)}
            </select>
            <input id={id} data-tokens dir="ltr" maxLength={4000} spellCheck={false} value={config.url} placeholder={connection ? '/orders' : 'https://api.example.com/orders'} onChange={(e) => onChange({ url: e.target.value })} />
          </div>
        )}
      </Field>
      {LOCAL.test(config.url) && (
        <div className="note warn">
          <p>التطبيق يعمل داخل حاوية، فعنوان <bdi>localhost</bdi> لا يصل إلى جهازك.</p>
          <button type="button" className="btn" onClick={() => onChange({ url: config.url.replace(LOCAL, '$1host.docker.internal') })}>استخدام host.docker.internal</button>
        </div>
      )}
      <ValueBar node={agent} component={component} base={sends ? ['result', 'received', 'input'] : ['received', 'input']} />
      <details className="fold" open={config.query.length > 0 || undefined}>
        <summary>معاملات العنوان (Query){count(config.query)}</summary>
        <Pairs tokens label="معامل" names={['page', '1']} items={config.query} onChange={(query) => onChange({ query })} />
      </details>
      <details className="fold" open={config.headers.length > 0 || undefined}>
        <summary>الترويسات (Headers){count(config.headers)}</summary>
        <Pairs label="ترويسة" names={['Accept-Language', 'ar']} items={config.headers} onChange={(headers) => onChange({ headers })} />
      </details>
      {!['GET', 'HEAD'].includes(config.method) && (
        <div className="stack tight">
          <Field label="المحتوى المرسل">
            {(id) => (
              <select id={id} value={config.bodyType} onChange={(e) => onChange({ bodyType: e.target.value })}>
                <option value="none">بلا محتوى</option><option value="json">JSON</option><option value="form">نموذج (حقول وقيم)</option><option value="text">نص</option>
              </select>
            )}
          </Field>
          {config.bodyType === 'form' && <Pairs tokens label="حقل" names={['name', 'القيمة']} items={config.form} onChange={(form) => onChange({ form })} />}
          {['json', 'text'].includes(config.bodyType) && (
            <textarea rows={7} data-tokens aria-label="نص المحتوى" className={config.bodyType === 'json' ? 'code' : ''} dir={config.bodyType === 'json' ? 'ltr' : 'auto'} spellCheck={false}
              placeholder={config.bodyType === 'json' ? '{\n  "status": "late"\n}' : ''} value={config.body} onChange={(e) => onChange({ body: e.target.value })} />
          )}
        </div>
      )}
      {dialog && (
        <ConnectionDialog initial={dialog} onClose={() => setDialog(null)}
          onSaved={(c) => { onChange({ connectionId: c.id }); setDialog(null); showToast(c.linked === false ? 'حُفظ الاتصال. اضغط «ربط الحساب» لتسجيل الدخول.' : 'حُفظ الاتصال.'); }} />
      )}
    </div>
  );
}
