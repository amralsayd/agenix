import { useEffect, useRef, useState } from 'react';
import { shapedOutputs, useEditor } from '../canvas/store.js';
import { api } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { attempt, IconButton, showToast } from '../lib/ui.jsx';

/** Results the user accepted, checked again after every edit of the tool. */
export function Cases({ component, missing, canSave }) {
  const url = `${useEditor((s) => s.url)}/cases`;
  const [cases, setCases] = useState([]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const settings = JSON.stringify(component);
  const latest = useRef(settings);
  latest.current = settings;

  const check = async () => {
    const asked = latest.current;
    const found = await api('POST', `${url}/check`, { component: JSON.parse(asked) }).catch(() => null);
    if (found && asked === latest.current) setCases(found);
  };
  useEffect(() => {
    if (missing) return undefined;
    const timer = setTimeout(check, 500);
    return () => clearTimeout(timer);
  }, [settings, missing]);

  const act = async (task, done) => {
    setBusy(true);
    const ok = await attempt(async () => { await task(); return true; });
    setBusy(false);
    if (ok) { if (done) showToast(done); await check(); }
    return ok;
  };
  const save = async () => {
    const related = useEditor.getState().doc.agents.flatMap((a) => a.components);
    if (await act(() => api('POST', url, { name: name.trim() || `حالة ${cases.length + 1}`, component, related, outputs: shapedOutputs() }), 'حُفظت الحالة. ستُعاد بعد كل تعديل على هذا المكوّن.')) setName('');
  };
  if (!cases.length && !canSave) return null;
  const broken = cases.filter((c) => !c.pass).length;
  return (
    <section className="field cases" aria-label="الحالات المحفوظة">
      <h3><Icon name="list-check" /> الحالات المحفوظة</h3>
      {cases.length > 0 && <p className={`hint ${broken ? 'bad' : ''}`} role="status">{broken ? `تغيّرت النتيجة في ${broken} من ${cases.length} بعد تعديلك.` : 'كل الحالات ما زالت تعطي النتيجة نفسها.'}</p>}
      <ul className="checks-list">
        {cases.map((c) => (
          <li key={c.id} className={c.pass ? 'yes' : 'no'}>
            <Icon name={c.pass ? 'circle-check' : 'circle-xmark'} />
            <div>
              <strong dir="auto">{c.name}</strong>
              {c.changes.map((x) => <small key={x} dir="auto">{x}</small>)}
              {!c.pass && <button type="button" className="btn small" disabled={busy || Boolean(missing)} onClick={() => act(() => api('PUT', `${url}/${c.id}`, { component }), 'اعتُمدت النتيجة الجديدة.')}>النتيجة الجديدة هي الصحيحة</button>}
            </div>
            <IconButton label={`حذف ${c.name}`} disabled={busy} onClick={() => act(async () => { await api('DELETE', `${url}/${c.id}`); setCases((old) => old.filter((x) => x.id !== c.id)); })}><Icon name="xmark" /></IconButton>
          </li>
        ))}
      </ul>
      {canSave && (
        <div className="inline-form">
          <input aria-label="اسم الحالة" dir="auto" maxLength={120} value={name} placeholder={`حالة ${cases.length + 1}`} onChange={(e) => setName(e.target.value)} />
          <button type="button" className="btn" disabled={busy} onClick={save}><Icon name="plus" /> احفظ هذه النتيجة حالة</button>
        </div>
      )}
      {canSave && !cases.length && <p className="hint">احفظ نتيجة تأكدت من صحتها، لينبهك النظام إذا غيّرها تعديل لاحق.</p>}
    </section>
  );
}
