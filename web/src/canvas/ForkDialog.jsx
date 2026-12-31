import { useState } from 'react';
import { api } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { navigate } from '../lib/router.jsx';
import { attempt, Dialog, Field, showToast } from '../lib/ui.jsx';

/** Starts a workflow of its own from this one, or from one of its versions: { id, name }. */
export function ForkDialog({ pid, workflow, version, onClose }) {
  const [name, setName] = useState(`${workflow.name.slice(0, 100)} (تطوير)`);
  const [busy, setBusy] = useState(false);
  const fork = async (e) => {
    e.preventDefault();
    setBusy(true);
    const made = await attempt(() => api('POST', `/projects/${pid}/workflows/${workflow.id}/fork`, { name: name.trim(), ...(version && { vid: version.id }) }));
    setBusy(false);
    if (!made) return;
    onClose();
    showToast(`هذه الآن «${made.name}». الأصل بقي كما هو.`);
    navigate(`/projects/${pid}/workflows/${made.id}`);
  };
  return (
    <Dialog title="تفريع الآلية (Fork)" onClose={onClose}>
      <form onSubmit={fork} className="stack">
        <p>آلية جديدة تبدأ من {version ? <>النسخة «<bdi>{version.name}</bdi>» من</> : 'التصميم الحالي لـ'} «<bdi>{workflow.name}</bdi>»، وتطوّرها وحدها. ما تغيّره فيها لا يمس الأصل، ونسخها توضّح ما اختلف عنه.</p>
        <Field label="اسم الآلية الجديدة">{(id) => <input id={id} autoFocus required pattern=".*\S.*" maxLength={120} dir="auto" value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />}</Field>
        <p className="hint">المشغّلات وعمليات التشغيل السابقة تبقى مع الأصل.</p>
        <div className="actions"><button className="btn primary" disabled={busy || !name.trim()}><Icon name={busy ? 'spinner' : 'fork'} spin={busy} /> تفريع وفتح اللوحة</button></div>
      </form>
    </Dialog>
  );
}
