import { nodesOf } from '@domain/graph.js';
import { ReactFlowProvider } from '@xyflow/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { ProjectContext } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { ComponentDialog } from '../components/ComponentDialog.jsx';
import { useLoad } from '../lib/api.js';
import { useResources } from '../lib/resources.js';
import { Link, navigate } from '../lib/router.jsx';
import { askConfirm, Dialog, IconButton, LoadState } from '../lib/ui.jsx';
import { ViewTabs } from '../lib/ViewTabs.jsx';
import { shared, SidePanel } from '../panels/SidePanel.jsx';
import { AddAgentDialog, defaultSource } from './AddAgentDialog.jsx';
import { Canvas, fitOptions } from './Canvas.jsx';
import { TokenCounter } from '../projects/UsageTab.jsx';
import { useEditor } from './store.js';
import { ExportDialog } from './ExportDialog.jsx';
import { EditByText } from './EditByText.jsx';
import { ForkDialog } from './ForkDialog.jsx';
import { SaveVersionDialog, VersionsDialog } from './VersionsDialog.jsx';

export default function EditorPage({ pid, wid }) {
  const url = `/projects/${pid}/workflows/${wid}`;
  const project = useLoad(`/projects/${pid}`);
  const workflow = useLoad(url);
  const openUrl = useEditor((s) => s.url);
  useEffect(() => {
    if (!workflow.data) return undefined;
    useEditor.getState().open(url, workflow.data);
    // The run screen links here with the agent that needs fixing.
    const wanted = location.hash.slice(1);
    if (nodesOf(workflow.data).some((a) => a.id === wanted)) useEditor.getState().select([wanted]);
    return () => { useEditor.getState().flush(); useEditor.setState({ url: null }); };
  }, [url, workflow.data]);

  if (project.data && workflow.data && openUrl === url) {
    return <ProjectContext value={project.data}><ReactFlowProvider><Editor pid={pid} url={url} project={project.data} origin={workflow.data.origin} reload={workflow.reload} /></ReactFlowProvider></ProjectContext>;
  }
  const failed = project.error ? project : workflow.error ? workflow : null;
  return (
    <main className="page">
      <Link to={`/projects/${pid}`} className="back"><Icon name="arrow-right" /> المشروع</Link>
      <LoadState {...(failed ?? { loading: true })} />
    </main>
  );
}

const SAVE_LABELS = { saved: 'حُفظت كل التعديلات', dirty: 'جارٍ الحفظ…', saving: 'جارٍ الحفظ…', error: 'لم يُحفظ', conflict: 'لم يُحفظ' };

function Editor({ pid, url, project, origin, reload }) {
  const { doc, past, future, save, adding, configuring, selected } = useEditor();
  const openAgent = configuring && doc.agents.find((a) => a.id === configuring.agentId);
  const openComponent = openAgent?.components.find((c) => c.id === configuring.componentId);
  const { edit, undo, redo, tidy, openAdd, flush } = useEditor.getState();
  const [showModels, setShowModels] = useState(false);
  const [exporting, setExporting] = useState(false);
  /** versions | save | edit | { fork: version or null } */
  const [copies, setCopies] = useState(null);
  const wid = url.split('/')[4];
  const openCopies = async (which) => { if (await flush()) setCopies(which); };
  const flow = useRef(null);
  useEffect(() => { useResources.getState().open(pid); }, [pid]);
  const onReady = useCallback((instance) => { flow.current = instance; }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.target.closest('input, textarea, select, dialog')) return;
      const redoing = e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey);
      if (redoing) { e.preventDefault(); redo(); } else if (e.code === 'KeyZ') { e.preventDefault(); undo(); }
    };
    const onLeave = (e) => { if (useEditor.getState().save.state !== 'saved') { flush(); e.preventDefault(); } };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onLeave);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onLeave); };
  }, [undo, redo, flush]);

  const leaveTo = async (to) => {
    const safe = (await flush()) || (await askConfirm({ title: 'مغادرة دون حفظ؟', body: 'آخر تعديلاتك لم تُحفظ وستضيع إذا غادرت الآن.', action: 'مغادرة دون حفظ' }));
    if (safe) navigate(to);
  };
  const arrange = () => {
    const heights = Object.fromEntries((flow.current?.getNodes() ?? []).map((n) => [n.id, n.measured?.height]));
    tidy(heights);
    requestAnimationFrame(() => requestAnimationFrame(() => flow.current?.fitView(fitOptions())));
  };
  const failed = save.state === 'error' || save.state === 'conflict';

  return (
    <div className="editor" style={{ '--project': project.color }}>
      <header className="topbar">
        <a href={`/projects/${pid}`} onClick={(e) => { e.preventDefault(); leaveTo(`/projects/${pid}`); }} className="icon-btn" aria-label={`العودة إلى ${project.name}`} title={`العودة إلى ${project.name}`}><Icon name="arrow-right" /></a>
        <input className="title-input" aria-label="اسم الآلية" dir="auto" maxLength={120} value={doc.name} onChange={(e) => edit(() => ({ name: e.target.value }), 'name')} />
        <span className={`save-state ${failed ? 'bad' : ''}`} role="status">{SAVE_LABELS[save.state]}</span>
        {origin && <Link className="chip roomy" to={`/projects/${pid}/workflows/${origin.wid}`} title={`متفرّعة من «${origin.name}»${origin.version ? `، ${origin.version}` : ''}`}><Icon name="fork" /> <span className="clip" dir="auto">{origin.name}</span></Link>}
        <ViewTabs url={url} view="design" onLeave={leaveTo} />
        <div className="topbar-tools">
          <TokenCounter pid={pid} wid={wid} />
          <IconButton label="تراجع (Ctrl+Z)" disabled={!past.length} onClick={undo}><Icon name="rotate-left" /></IconButton>
          <IconButton label="إعادة (Ctrl+Shift+Z)" disabled={!future.length} onClick={redo}><Icon name="rotate-right" /></IconButton>
          <IconButton label="ترتيب اللوحة" onClick={arrange}><Icon name="wand" /></IconButton>
          <IconButton label="نموذج كل الوكلاء" disabled={!doc.agents.length} onClick={() => setShowModels(true)}><Icon name="brain" /></IconButton>
          <IconButton label="نسخ الآلية وما تغيّر فيها" onClick={() => openCopies('versions')}><Icon name="clock-rotate-left" /></IconButton>
          <IconButton label="تفريع الآلية لتطويرها وحدها (Fork)" onClick={() => openCopies({ fork: null })}><Icon name="fork" /></IconButton>
          <IconButton label="تصدير الآلية" onClick={async () => { if (await flush()) setExporting(true); }}><Icon name="download" /></IconButton>
          <button className="btn" aria-label="عدّل بالنص" title="اكتب ما تريد تغييره، ويقترحه Claude على التصميم الحالي" disabled={!doc.agents.length} onClick={() => openCopies('edit')}><Icon name="edit-text" /> <span className="roomy">عدّل بالنص</span></button>
          <button className="btn" aria-label="حفظ نسخة" title="حفظ التصميم الحالي كنسخة ترجع إليها" onClick={() => openCopies('save')}><Icon name="save" /> <span className="roomy">حفظ نسخة</span></button>
          <button className="btn primary" aria-label="إضافة وكيل" onClick={() => openAdd({ sources: [defaultSource(doc, selected)] })}><Icon name="plus" /> <span className="roomy">إضافة وكيل</span></button>
        </div>
      </header>
      {failed && (
        <div className="banner" role="alert">
          <span>{save.message}</span>
          {save.state === 'conflict' ? <button className="btn" onClick={reload}>تحميل آخر نسخة</button> : <button className="btn" onClick={flush}>إعادة المحاولة</button>}
        </div>
      )}
      <div className="workspace">
        <Canvas onReady={onReady} project={project} />
        <SidePanel />
      </div>
      {adding && <AddAgentDialog request={adding} project={project} />}
      {openComponent && <ComponentDialog key={openComponent.id} agent={openAgent} component={openComponent} />}
      {showModels && (
        <Dialog title="نموذج كل الوكلاء" onClose={() => setShowModels(false)}>
          <div className="stack">
            <p>يُطبَّق اختيارك فوراً على كل وكلاء هذه الآلية ({doc.agents.length})، ويمكنك التراجع عنه.</p>
            <ModelPicker model={shared(doc.agents, 'model')} effort={shared(doc.agents, 'effort')} via={shared(doc.agents, 'via')} onChange={(p) => useEditor.getState().patchAgents(doc.agents.map((a) => a.id), p)} />
            <div className="actions"><button type="button" className="btn primary" onClick={() => setShowModels(false)}>تم</button></div>
          </div>
        </Dialog>
      )}
      {exporting && <ExportDialog url={url} name={doc.name} onClose={() => setExporting(false)} />}
      {copies === 'versions' && <VersionsDialog url={url} onClose={() => setCopies(null)} onSave={() => setCopies('save')} onFork={(version) => setCopies({ fork: version })} />}
      {copies === 'edit' && <EditByText url={url} onApplied={() => { setCopies(null); requestAnimationFrame(() => requestAnimationFrame(() => flow.current?.fitView(fitOptions()))); }} onClose={() => setCopies(null)} />}
      {copies === 'save' && <SaveVersionDialog url={url} onClose={() => setCopies(null)} />}
      {copies && 'fork' in Object(copies) && <ForkDialog pid={pid} workflow={{ id: wid, name: doc.name || 'آلية بلا اسم' }} version={copies.fork} onClose={() => setCopies(null)} />}
    </div>
  );
}
