import { SERVICES } from '@domain/services.js';
import { Icon } from '../lib/icons.jsx';
import { Field, IconButton } from '../lib/ui.jsx';
import { ConnectionField } from './ConnectionField.jsx';
import { ValueBar } from './ValueBar.jsx';

const TO = {
  telegram: { label: 'إلى (رقم المحادثة)', placeholder: '123456789', hint: 'رقم المحادثة، أو اسم قناة عامة مثل ‎@my_channel‎ يكون البوت مشرفاً فيها.' },
  whatsapp: { label: 'إلى (رقم الجوال)', placeholder: '9665XXXXXXXX', hint: 'الرقم مع رمز الدولة.' },
  messenger: { label: 'إلى (معرّف المحادثة PSID)', placeholder: '7012345678901234', hint: 'معرّف من راسل صفحتك. يصلك مع رسالته.' },
};
const REPLY = '{{المدخل الأولي: from}}';

export function MessageForm({ agent, component, onChange }) {
  const { config } = component;
  const { limit } = SERVICES[config.service];
  const to = TO[config.service];
  const template = config.service === 'whatsapp' && config.format === 'template';
  const setParam = (i, value) => onChange((c) => ({ params: c.params.map((p, n) => (n === i ? { ...p, value } : p)) }));
  return (
    <div className="stack">
      <ConnectionField service={config.service} value={config.connectionId} onChange={(connectionId) => onChange({ connectionId })} />
      <Field label={to.label} hint={to.hint}>
        {(id) => (
          <div className="with-button">
            <input id={id} className="grow" data-tokens dir="ltr" maxLength={500} value={config.to} placeholder={to.placeholder} onChange={(e) => onChange({ to: e.target.value })} />
            {config.to !== REPLY && <button type="button" className="btn" title="عندما تبدأ الآلية من رسالة واردة" onClick={() => onChange({ to: REPLY })}><Icon name="rotate-left" /> رد على المرسل</button>}
          </div>
        )}
      </Field>
      {config.service === 'whatsapp' && (
        <fieldset className="field">
          <legend>نوع الرسالة</legend>
          <div className="access">
            {[['text', 'comments', 'نص حر', 'خلال 24 ساعة من آخر رسالة للعميل'], ['template', 'clipboard-check', 'قالب معتمد', 'لبدء محادثة، أو بعد 24 ساعة']].map(([key, icon, label, about]) => (
              <label key={key} className="choice"><input type="radio" name="format" checked={config.format === key} onChange={() => onChange({ format: key })} /><span className="node-icon"><Icon name={icon} /></span><span>{label}<small>{about}</small></span></label>
            ))}
          </div>
        </fieldset>
      )}
      {template ? (
        <>
          <div className="field-row">
            <Field label="اسم القالب">{(id) => <input id={id} dir="ltr" maxLength={512} value={config.template} placeholder="order_update" onChange={(e) => onChange({ template: e.target.value })} />}</Field>
            <Field label="رمز اللغة">{(id) => <input id={id} dir="ltr" maxLength={20} value={config.language} placeholder="ar" onChange={(e) => onChange({ language: e.target.value })} />}</Field>
          </div>
          <div className="field">
            <span className="hint">قيم المتغيرات في نص القالب، بترتيبها:</span>
            {config.params.map((p, i) => (
              <div key={i} className="with-button">
                <input className="grow" data-tokens dir="auto" aria-label={`المتغير ${i + 1}`} placeholder={`المتغير ${i + 1}`} value={p.value} onChange={(e) => setParam(i, e.target.value)} />
                <IconButton label={`حذف المتغير ${i + 1}`} onClick={() => onChange((c) => ({ params: c.params.filter((_, n) => n !== i) }))}><Icon name="xmark" /></IconButton>
              </div>
            ))}
            <div><button type="button" className="btn small" onClick={() => onChange((c) => ({ params: [...c.params, { name: String(c.params.length + 1), value: '' }] }))}><Icon name="plus" /> متغير</button></div>
          </div>
        </>
      ) : (
        <Field label="نص الرسالة" hint={`الحد ${limit} حرف بعد إدراج القيم.`}>
          {(id) => <textarea id={id} data-tokens dir="auto" rows={5} maxLength={50000} value={config.text} onChange={(e) => onChange({ text: e.target.value })} />}
        </Field>
      )}
      <ValueBar node={agent} component={component} base={['result', 'received', 'input']} />
    </div>
  );
}
