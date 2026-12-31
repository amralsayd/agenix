import { TRIGGERS } from '@domain/triggers.js';
import { useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { api, useLoad } from '../lib/api.js';
import { Link } from '../lib/router.jsx';
import { AGENT_WORDS, askConfirm, attempt, countLabel, formatDate, IconButton, LoadState, showToast } from '../lib/ui.jsx';
import { ExportDialog } from '../canvas/ExportDialog.jsx';
import { ForkDialog } from '../canvas/ForkDialog.jsx';
import { NewWorkflow } from './NewWorkflow.jsx';
import { ProjectForm } from './ProjectForm.jsx';
import { MODES, RUN_STATE } from '../run/status.js';
import { TriggersTab } from '../triggers/TriggersTab.jsx';
import { ConnectionsTab, FilesTab } from './ResourceTabs.jsx';
import { formatTokens, UsageTab } from './UsageTab.jsx';

const TABS = [
  ['workflows', '', 'workflow', 'الآليات'], ['files', '/files', 'folder-open', 'الملفات'],
  ['connections', '/connections', 'plug', 'الاتصالات'], ['triggers', '/triggers', 'bolt', 'المشغّلات'],
  ['usage', '/usage', 'gauge', 'الاستهلاك'], ['settings', '/settings', 'gear', 'الإعدادات'],
];

export function ProjectPage({ pid, tab }) {
  const { data: project, reload, ...state } = useLoad(`/projects/${pid}`);
  if (!project) {
    return (
      <main className="page">
        <Link to="/" className="back"><Icon name="arrow-right" /> كل المشاريع</Link>
        <LoadState {...state} reload={reload} />
      </main>
    );
  }
  const save = async (form) => {
    if (await attempt(() => api('PATCH', `/projects/${pid}`, form))) { showToast('حُفظت إعدادات المشروع.'); reload(); }
  };
  return (
    <main className="page" style={{ '--project': project.color }}>
      <Link to="/" className="back"><Icon name="arrow-right" /> كل المشاريع</Link>
      <header className="page-head">
        <div>
          <h1 className="project-title" dir="auto">{project.name}</h1>
          {project.description && <p className="muted" dir="auto">{project.description}</p>}
        </div>
        <nav className="tabs" aria-label="أقسام المشروع">
          {TABS.map(([key, path, icon, label]) => (
            <Link key={key} to={`/projects/${pid}${path}`} aria-current={tab === key ? 'page' : undefined}><Icon name={icon} /> {label}</Link>
          ))}
        </nav>
      </header>
      {tab === 'workflows' && <Workflows project={project} />}
      {tab === 'files' && <FilesTab pid={pid} />}
      {tab === 'connections' && <ConnectionsTab pid={pid} />}
      {tab === 'triggers' && <TriggersTab pid={pid} />}
      {tab === 'usage' && <UsageTab pid={pid} />}
      {tab === 'settings' && (
        <section className="sheet"><ProjectForm full initial={project} submitLabel="حفظ الإعدادات" onSubmit={save} /></section>
      )}
    </main>
  );
}

/** How the latest full run of a workflow ended, and whether it still speaks for the design. */
function Outcome({ state, mode, at, failedPaths, changed }) {
  const [look, icon, label] = changed ? ['stale', 'rotate-right', 'عُدّلت بعد آخر تجربة'] : state === 'failed' || failedPaths ? ['failed', 'circle-xmark', failedPaths ? `مسارات فيها خطأ: ${failedPaths}` : RUN_STATE.failed] : state === 'done' ? ['done', 'circle-check', 'سليمة'] : ['awaiting', 'clock', RUN_STATE[state]];
  return <span><span className={`badge ${look}`}><Icon name={icon} /> {label}</span> <small className="muted">{MODES[mode].name}، {formatDate(at)}</small></span>;
}

function Workflows({ project }) {
  const pid = project.id;
  const url = `/projects/${pid}/workflows`;
  const { data: workflows, reload, ...state } = useLoad(url);
  const { data: outcomes } = useLoad(`/projects/${pid}/outcomes`);
  const { data: used } = useLoad(`/projects/${pid}/usage/totals`);
  const { data: triggers } = useLoad(`/projects/${pid}/triggers`);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(null);
  const [forking, setForking] = useState(null);
  if (!workflows) return <LoadState {...state} reload={reload} />;

  const remove = async (w) => {
    const users = workflows.filter((x) => x.uses.includes(w.id)).map((x) => `«${x.name}»`).join('، ');
    const ok = await askConfirm({ title: `حذف «${w.name}»؟`, body: <><p>ستُحذف الآلية وكل نسخها المحفوظة نهائياً، ولا يمكن التراجع.</p>{users && <p className="note warn"><span>تستخدمها آليات أخرى ستتوقف عن العمل: <bdi>{users}</bdi></span></p>}</>, action: 'حذف نهائي' });
    if (ok && (await attempt(async () => { await api('DELETE', `${url}/${w.id}`); return true; }))) { showToast('حُذفت الآلية.'); reload(); }
  };

  return (
    <>
      {workflows.length === 0 ? (
        <section className="empty">
          <h2>لا توجد آليات بعد</h2>
          <p>الآلية سلسلة من الوكلاء، يستلم كل منهم نتيجة من قبله ويضيف عمله عليها.</p>
          <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" /> آلية جديدة</button>
        </section>
      ) : (
        <>
          <ul className="rows">
            {workflows.map((w) => (
              <li key={w.id} className="card">
                <Link to={`${url}/${w.id}`} className="card-link">
                  <h2 dir="auto">{w.name}</h2>
                  {w.description && <p dir="auto">{w.description}</p>}
                  {!w.description && w.agentNames.length > 0 && <p dir="auto">{w.agentNames.map((n) => n || 'بلا اسم').join('، ')}</p>}
                  <span className="muted">{countLabel(w.agentNames.length, AGENT_WORDS)}، آخر تعديل {formatDate(w.updatedAt)}</span>
                  {w.origin && <span className="muted"><Icon name="fork" /> متفرّعة من «<bdi>{workflows.find((x) => x.id === w.origin.wid)?.name ?? w.origin.name}</bdi>»{w.origin.version && <>، <bdi>{w.origin.version}</bdi></>}</span>}
                  {w.uses.length > 0 && <span className="muted"><Icon name="sitemap" /> تستخدم: <bdi>{w.uses.map((id) => workflows.find((x) => x.id === id)?.name ?? 'آلية محذوفة').join('، ')}</bdi></span>}
                  {workflows.some((x) => x.uses.includes(w.id)) && <span className="muted"><Icon name="sitemap" /> مستخدمة في: <bdi>{workflows.filter((x) => x.uses.includes(w.id)).map((x) => x.name).join('، ')}</bdi></span>}
                  {outcomes?.[w.id] && <Outcome {...outcomes[w.id]} />}
                  {(used?.[w.id] || triggers?.some((t) => t.wid === w.id)) && (
                    <span className="chips">
                      {triggers?.filter((t) => t.wid === w.id).map((t) => <span key={t.id} className={`chip ${t.enabled ? '' : 'off'}`} title={t.enabled ? 'يعمل' : 'متوقف'}><Icon name={TRIGGERS[t.kind].icon} /> <span dir="auto">{t.name}</span></span>)}
                      {used?.[w.id] && <span className="chip" title="مجموع ما استهلكته هذه الآلية من النماذج الحقيقية"><Icon name="coins" /> {formatTokens(used[w.id].input + used[w.id].output)}</span>}
                    </span>
                  )}
                </Link>
                <div className="card-tools">
                  <IconButton label={`تفريع ${w.name} لتطويرها وحدها (Fork)`} onClick={() => setForking(w)}><Icon name="fork" /></IconButton>
                  <IconButton label={`تصدير ${w.name}`} onClick={() => setExporting(w)}><Icon name="download" /></IconButton>
                  <IconButton label={`حذف ${w.name}`} onClick={() => remove(w)}><Icon name="trash-can" /></IconButton>
                </div>
              </li>
            ))}
          </ul>
          <button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" /> آلية جديدة</button>
        </>
      )}
      {creating && <NewWorkflow project={project} onClose={() => setCreating(false)} onCreated={reload} />}
      {forking && <ForkDialog pid={pid} workflow={forking} onClose={() => setForking(null)} />}
      {exporting && <ExportDialog url={`${url}/${exporting.id}`} name={exporting.name} onClose={() => setExporting(null)} />}
    </>
  );
}
