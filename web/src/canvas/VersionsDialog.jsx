import { useState } from 'react';
import { api, useLoad } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { AGENT_WORDS, attempt, countLabel, Dialog, Field, formatDate, LoadState, showToast } from '../lib/ui.jsx';
import { Changes } from './Changes.jsx';
import { useEditor } from './store.js';

/** Versions are made from what is on disk, so pending edits go there first. */
async function settled() {
  if (await useEditor.getState().flush()) return true;
  showToast('لم تُحفظ آخر التعديلات بعد. حل مشكلة الحفظ أولاً.', { tone: 'error' });
  return false;
}

/** Keeps the design as it is now, with what changed in it since the last version. */
export function SaveVersionDialog({ url, onClose }) {
  const { data, reload, ...state } = useLoad(`${url}/changes`);
  const [name, setName] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const suggested = `النسخة ${(data?.since?.number ?? 0) + 1}`;
  const save = async (e) => {
    e.preventDefault();
    if (!(await settled())) return;
    setBusy(true);
    const saved = await attempt(() => api('POST', `${url}/versions`, { name: (name ?? '').trim() || suggested, ...(note.trim() && { note: note.trim() }) }));
    setBusy(false);
    if (saved) { showToast(`حُفظت «${saved.name}». تجدها في نسخ الآلية وترجع إليها متى أردت.`); onClose(); }
  };
  return (
    <Dialog title="حفظ نسخة جديدة" onClose={onClose}>
      {!data ? <LoadState {...state} reload={reload} /> : (
        <form onSubmit={save} className="stack">
          <Field label="اسم النسخة">{(id) => <input id={id} autoFocus maxLength={120} dir="auto" value={name ?? suggested} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="ملاحظة (اختياري)">{(id) => <textarea id={id} rows={2} maxLength={1000} dir="auto" value={note} placeholder="مثال: جرّبت تعليمات أقصر لكاتب الرد" onChange={(e) => setNote(e.target.value)} />}</Field>
          <section className="field">
            <h3>{data.since ? <>ما تغيّر منذ «<bdi>{data.since.name}</bdi>»</> : 'أول نسخة'}</h3>
            {!data.since ? <p className="hint">ابتداءً من هنا، توضّح كل نسخة ما تغيّر عن التي قبلها.</p> : data.changes.length ? <Changes list={data.changes} /> : <p className="hint">لا شيء. التصميم الحالي مطابق لآخر نسخة.</p>}
          </section>
          <div className="actions"><button className="btn primary" disabled={busy}><Icon name={busy ? 'spinner' : 'save'} spin={busy} /> حفظ النسخة</button></div>
        </form>
      )}
    </Dialog>
  );
}

export function VersionsDialog({ url, onClose, onSave, onFork }) {
  const { data: versions, reload, ...state } = useLoad(`${url}/versions`);
  const { data: now } = useLoad(`${url}/changes`);
  const [busy, setBusy] = useState(false);
  const restore = async (v) => {
    if (!(await settled())) return;
    setBusy(true);
    const workflow = await attempt(() => api('POST', `${url}/versions/${v.id}/restore`));
    setBusy(false);
    if (!workflow) return;
    useEditor.getState().open(url, workflow);
    showToast(`رجعت إلى «${v.name}». التصميم الذي كان قبلها محفوظ في النسخ.`);
    onClose();
  };
  return (
    <Dialog wide title="نسخ الآلية" onClose={onClose}>
      {!versions || !now ? <LoadState {...state} reload={reload} /> : (
        <ol className="versions">
          <li className="now">
            <header>
              <div><strong>التصميم الحالي</strong><span className="muted">{!now.since ? 'لا توجد نسخ محفوظة بعد' : now.changes.length ? 'فيه تعديلات لم تُحفظ كنسخة' : 'مطابق لآخر نسخة'}</span></div>
              <button type="button" className="btn primary" onClick={onSave}><Icon name="save" /> حفظ نسخة</button>
            </header>
            {now.changes.length > 0 && <Changes list={now.changes} />}
          </li>
          {versions.map((v) => (
            <li key={v.id}>
              <header>
                <div>
                  <strong dir="auto">{v.name}</strong>
                  <span className="muted">رقم {v.number}، {formatDate(v.createdAt)}، {countLabel(v.agentCount, AGENT_WORDS)}{v.kind === 'auto' && '، حُفظت تلقائياً'}</span>
                </div>
                <div className="actions">
                  <button type="button" className="btn small" disabled={busy} onClick={() => restore(v)}><Icon name="clock-rotate-left" /> الرجوع إليها</button>
                  <button type="button" className="btn small" disabled={busy} onClick={() => onFork(v)}><Icon name="fork" /> تفريع</button>
                </div>
              </header>
              {v.note && <p dir="auto">{v.note}</p>}
              {!v.changes ? <p className="hint">أول نسخة.</p> : !v.changes.length ? <p className="hint">مطابقة للنسخة التي قبلها.</p> : (
                <details className="fold"><summary><Icon name="pen-nib" /> ما تغيّر فيها ({v.changes.length})</summary><Changes list={v.changes} /></details>
              )}
            </li>
          ))}
        </ol>
      )}
    </Dialog>
  );
}
