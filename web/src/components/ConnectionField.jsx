import { SERVICES } from '@domain/services.js';
import { useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Field, IconButton, showToast } from '../lib/ui.jsx';
import { connectionFor, ConnectionDialog } from './ConnectionDialog.jsx';

/** Chooses a connection of one service, or of those that `fits` accepts, or makes it on the spot. */
export function ConnectionField({ service, fits = (c) => c.service === service, draft, optional, value, onChange, hint }) {
  const { connections } = useResources();
  const [dialog, setDialog] = useState(null);
  const fitting = connections?.filter(fits) ?? [];
  const chosen = fitting.find((c) => c.id === value);
  // The only connection there is needs no choosing.
  useEffect(() => { if (!value && !optional && fitting.length === 1) onChange(fitting[0].id); }, [fitting.length]);
  return (
    <>
      <Field label="الاتصال" hint={hint}>
        {(id) => (
          <div className="with-button">
            <select id={id} value={chosen?.id ?? ''} onChange={(e) => onChange(e.target.value || null)}>
              <option value="">{value && connections && !chosen ? 'الاتصال السابق حُذف. اختر غيره' : optional ? 'بلا تسجيل دخول' : fitting.length ? 'اختر الاتصال' : 'لا يوجد اتصال بعد'}</option>
              {fitting.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {chosen && <IconButton label="تعديل الاتصال" onClick={() => setDialog(chosen)}><Icon name="gear" /></IconButton>}
            <button type="button" className="btn" onClick={() => setDialog(draft ?? connectionFor(service))}><Icon name="plug" /> {service ? `ربط ${SERVICES[service].name}` : 'اتصال جديد'}</button>
          </div>
        )}
      </Field>
      {dialog && <ConnectionDialog initial={dialog} onClose={() => setDialog(null)} onSaved={(c) => { onChange(c.id); setDialog(null); showToast('حُفظ الاتصال.'); }} />}
    </>
  );
}
