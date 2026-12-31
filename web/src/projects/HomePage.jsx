import { changeLanguage, LANG, OTHER_NAME } from '../lib/i18n.js';
import { useState } from 'react';
import { AiButton } from '../ai/AiDialog.jsx';
import { useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { api, useLoad } from '../lib/api.js';
import { Link, navigate } from '../lib/router.jsx';
import { askConfirm, attempt, countLabel, Dialog, formatDate, IconButton, LoadState, showToast, WORKFLOW_WORDS } from '../lib/ui.jsx';
import { emptyProject, ProjectForm } from './ProjectForm.jsx';

const EXAMPLES = [
  ['basics', 'graduation-cap', 'التحليل والحساب', 'خمس آليات: ملف ونتيجة، نتائج المتعلمين، لاعبو كرة القدم، دراسة جدوى، وطلبات API'],
  ['connected', 'plug', 'الربط والمشغّلات', 'خمس آليات: طلب من رابط Webhook، وملخص يومي من SQLite، وأسعار من موقع، ورد على Telegram، وتنبيه عند التعطل'],
];

/** Shows the other language in its own words, so anyone can find the way back. */
function LanguageButton() {
  const change = () => attempt(() => changeLanguage((language) => api('PUT', '/settings', { language })));
  return <button type="button" className="btn" lang={LANG === 'ar' ? 'en' : 'ar'} onClick={change}><Icon name="language" /> {LANG === 'ar' ? 'English' : OTHER_NAME}</button>;
}

export function HomePage() {
  const { data: projects, reload, ...state } = useLoad('/projects');
  const { defaultModel } = useConfig();
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState(false);
  const [picking, setPicking] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  if (!projects) return <LoadState {...state} reload={reload} />;

  const archivedCount = projects.filter((p) => p.archived).length;
  const archivedView = showArchived && archivedCount > 0;
  const shown = projects.filter((p) => p.archived === archivedView);

  const create = async (form) => {
    const project = await attempt(() => api('POST', '/projects', form));
    if (project) navigate(`/projects/${project.id}`);
  };
  const addExamples = async (kind) => {
    setAdding(true);
    const project = await attempt(() => api('POST', '/examples', { kind, language: LANG }));
    setAdding(false);
    if (project) navigate(`/projects/${project.id}`);
  };
  const examples = <button className="btn" disabled={adding} onClick={() => setPicking(true)}><Icon name={adding ? 'spinner' : 'graduation-cap'} spin={adding} /> إضافة أمثلة</button>;
  const act = async (task, message) => {
    if ((await attempt(async () => { await task(); return true; }))) { showToast(message); reload(); }
  };
  const remove = async (p) => {
    const ok = await askConfirm({
      title: `حذف «${p.name}»؟`,
      body: `سيُحذف المشروع وكل ما فيه (${countLabel(p.workflowCount, WORKFLOW_WORDS)}) نهائياً، ولا يمكن التراجع. إن كنت قد تحتاجه، أرشفه بدلاً من ذلك.`,
      action: 'حذف نهائي',
    });
    if (ok) act(() => api('DELETE', `/projects/${p.id}`), 'حُذف المشروع.');
  };

  return (
    <main className="page">
      {picking && (
        <Dialog wide title="إضافة أمثلة" onClose={() => setPicking(false)}>
          <p className="muted">يُنشأ لكل مجموعة مشروع مستقل ببيانات خيالية، ويمكنك تعديله أو حذفه.</p>
          <div className="ways two">
            {EXAMPLES.map(([kind, icon, label, about]) => <button key={kind} type="button" disabled={adding} onClick={() => { setPicking(false); addExamples(kind); }}><Icon name={icon} /><strong>{label}</strong><small>{about}</small></button>)}
          </div>
        </Dialog>
      )}
      <header className="page-head">
        <div>
          <h1>مشاريعك</h1>
          <p className="muted">لكل مشروع آلياته ووكلاؤه وإعداداته.</p>
        </div>
        <div className="actions"><LanguageButton /><AiButton />{projects.length > 0 && <>{examples}<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" /> مشروع جديد</button></>}</div>
      </header>

      {projects.length === 0 && (
        <section className="empty">
          <h2>ابدأ بمشروعك الأول</h2>
          <p>المشروع يجمع آليات العمل المتعلقة بموضوع واحد، مثل «دراسات الجدوى» أو «نتائج المتعلمين».</p>
          <p>جديد على النظام؟ في الأمثلة آليات جاهزة للتحليل، وللربط مع قواعد البيانات والمواقع والرسائل.</p>
          <div className="actions">{examples}<button className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" /> مشروع جديد</button></div>
        </section>
      )}
      {projects.length > 0 && shown.length === 0 && <p className="muted">كل مشاريعك مؤرشفة.</p>}

      <ul className="cards">
        {shown.map((p) => (
          <li key={p.id} className="card" style={{ '--project': p.color }}>
            <Link to={`/projects/${p.id}`} className="card-link">
              <h2 dir="auto">{p.name}</h2>
              {p.description && <p dir="auto">{p.description}</p>}
              <span className="muted">{countLabel(p.workflowCount, WORKFLOW_WORDS)}، آخر تعديل {formatDate(p.updatedAt)}</span>
            </Link>
            <div className="card-tools">
              <IconButton label={`نسخ ${p.name}`} onClick={() => act(() => api('POST', `/projects/${p.id}/duplicate`), 'أُنشئت نسخة من المشروع.')}><Icon name="copy" /></IconButton>
              <IconButton label={p.archived ? `استعادة ${p.name}` : `أرشفة ${p.name}`}
                onClick={() => act(() => api('PATCH', `/projects/${p.id}`, { archived: !p.archived }), p.archived ? 'عاد المشروع إلى القائمة.' : 'أُرشف المشروع.')}>
                {p.archived ? <Icon name="box-open" /> : <Icon name="box-archive" />}
              </IconButton>
              <IconButton label={`حذف ${p.name}`} onClick={() => remove(p)}><Icon name="trash-can" /></IconButton>
            </div>
          </li>
        ))}
      </ul>
      {archivedCount > 0 && (
        <button className="btn quiet" onClick={() => setShowArchived((v) => !v)}>
          {archivedView ? 'عرض المشاريع النشطة' : `عرض المؤرشفة (${archivedCount})`}
        </button>
      )}

      {creating && (
        <Dialog title="مشروع جديد" onClose={() => setCreating(false)}>
          <ProjectForm initial={{ ...emptyProject, defaultModel }} submitLabel="إنشاء المشروع" onSubmit={create} />
        </Dialog>
      )}
    </main>
  );
}
