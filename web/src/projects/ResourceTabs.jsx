import { CONNECTION_TYPES } from '@domain/components.js';
import { SERVICES } from '@domain/services.js';
import { useEffect, useState } from 'react';
import { connectionFor, ConnectionDialog, connectionIcon, linkAccount } from '../components/ConnectionDialog.jsx';
import { FileRow, Uploader } from '../components/FilesField.jsx';
import { api } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { askConfirm, attempt, IconButton, LoadState, showToast } from '../lib/ui.jsx';

function useProjectResources(pid) {
  useEffect(() => { useResources.getState().open(pid); }, [pid]);
  const state = useResources();
  return state.pid === pid ? state : { files: null, connections: null, error: null, refresh: state.refresh };
}
async function removeItem(kind, pid, item, body) {
  const ok = await askConfirm({ title: `حذف «${item.name}»؟`, body, action: 'حذف نهائي' });
  if (!ok || !(await attempt(async () => { await api('DELETE', `/projects/${pid}/${kind}/${item.id}`); return true; }))) return;
  showToast('تم الحذف.');
  useResources.getState().refresh(kind);
}

export function FilesTab({ pid }) {
  const { files, error, refresh } = useProjectResources(pid);
  if (!files) return <LoadState loading={!error} error={error} reload={() => refresh('files')} />;
  return (
    <section className="sheet stack">
      <Uploader onUploaded={(saved) => showToast(saved.length === 1 ? 'رُفع الملف.' : `عدد الملفات المضافة: ${saved.length}.`)} />
      {files.length === 0 ? <p className="muted">لا توجد ملفات بعد. ما ترفعه هنا يمكن إرفاقه بأي وكيل في المشروع.</p> : (
        <ul className="files">
          {files.map((f) => (
            <FileRow key={f.id} file={f}>
              <IconButton label={`حذف ${f.name}`} onClick={() => removeItem('files', pid, f, 'سيُحذف الملف نهائياً، ولن يجده أي وكيل يستخدمه.')}><Icon name="trash-can" /></IconButton>
            </FileRow>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Opens the service once, to show that the connection works. */
function Check({ pid, id }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const found = await attempt(() => api('GET', `/projects/${pid}/connections/${id}/explore`));
    setBusy(false);
    if (found) showToast(found.account !== undefined ? `الاتصال يعمل. الحساب: ${found.account || 'بلا اسم'}.` : found.tables ? `الاتصال يعمل. عدد الجداول: ${found.tables.length}.` : `الاتصال يعمل. عدد الأدوات المتاحة: ${found.tools.length}.`);
  };
  return <button type="button" className="btn" disabled={busy} onClick={run}><Icon name={busy ? 'spinner' : 'play'} spin={busy} /> فحص</button>;
}

export function ConnectionsTab({ pid }) {
  const { connections, error, refresh } = useProjectResources(pid);
  const [editing, setEditing] = useState(null);
  if (!connections) return <LoadState loading={!error} error={error} reload={() => refresh('connections')} />;
  const add = (
    <section className="connect-new">
      <h2>ربط خدمة</h2>
      <div className="service-grid">
        {Object.entries(SERVICES).map(([key, s]) => <button key={key} type="button" onClick={() => setEditing(connectionFor(key))}><span className="node-icon kind-mcp"><Icon name={s.icon} /></span>{s.name}</button>)}
        <button type="button" onClick={() => setEditing({})}><span className="node-icon"><Icon name="cloud-arrow-down" /></span>API آخر</button>
      </div>
    </section>
  );
  const needsSecret = (c) => c.type !== 'none' && c.type !== 'oauthCode' && !['basic', 'database'].includes(c.type) && !c.hasSecrets.length;
  return (
    <>
      {connections.length === 0 ? (
        <section className="empty">
          <h2>لا توجد اتصالات بعد</h2>
          <p>الاتصال يحفظ عنوان الخدمة ومفتاحها مرة واحدة، ثم يستخدمه أي وكيل في المشروع.</p>
          {add}
        </section>
      ) : (
        <>
          <ul className="rows">
            {connections.map((c) => (
              <li key={c.id} className="card resource">
                <span className="node-icon"><Icon name={connectionIcon(c)} /></span>
                <div>
                  <h2 dir="auto">{c.name}</h2>
                  <p className="muted">{SERVICES[c.service]?.name ?? CONNECTION_TYPES[c.type].name}{c.service !== 'sqlite' && <>، <bdi dir="ltr">{c.type === 'database' ? `${c.settings.host}/${c.settings.database}` : c.baseUrl}</bdi></>}</p>
                  {c.linked && <p className="tag ok"><Icon name="circle-check" /> الحساب مربوط</p>}
                  {needsSecret(c) && <p className="tag warn"><Icon name="triangle-exclamation" /> ينقصه المفتاح</p>}
                </div>
                {c.service && c.linked !== false && <Check pid={pid} id={c.id} />}
                {c.linked !== null && <button className="btn" onClick={() => linkAccount(pid, c)}><Icon name="right-to-bracket" /> {c.linked ? 'إعادة الربط' : 'ربط الحساب'}</button>}
                <IconButton label={`تعديل ${c.name}`} onClick={() => setEditing(c)}><Icon name="gear" /></IconButton>
                <IconButton label={`حذف ${c.name}`} onClick={() => removeItem('connections', pid, c, 'سيُحذف الاتصال ومفتاحه نهائياً، وستتوقف المكونات التي تستخدمه.')}><Icon name="trash-can" /></IconButton>
              </li>
            ))}
          </ul>
          {add}
        </>
      )}
      {editing && <ConnectionDialog initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); showToast('حُفظ الاتصال.'); }} />}
    </>
  );
}
