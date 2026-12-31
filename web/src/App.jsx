import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { AiHost } from './ai/AiDialog.jsx';
import { useLoad } from './lib/api.js';
import { TriggerHost } from './triggers/TriggerDialog.jsx';
import { ConfigContext } from './lib/config.js';
import { usePath } from './lib/router.jsx';
import { ConfirmHost, LoadState, ToastHost } from './lib/ui.jsx';
import { HomePage } from './projects/HomePage.jsx';
import { ProjectPage } from './projects/ProjectPage.jsx';

const RunPage = lazy(() => import('./run/RunPage.jsx'));
const EditorPage = lazy(() => import('./canvas/EditorPage.jsx'));

function Page() {
  const [, section, pid, sub, wid, view] = usePath().split('/');
  if (section === 'projects' && pid && sub === 'workflows' && wid && view === 'run') return <RunPage key={wid} pid={pid} wid={wid} />;
  if (section === 'projects' && pid && sub === 'workflows' && wid) return <EditorPage key={wid} pid={pid} wid={wid} />;
  if (section === 'projects' && pid) return <ProjectPage key={pid} pid={pid} tab={['files', 'connections', 'triggers', 'usage', 'settings'].includes(sub) ? sub : 'workflows'} />;
  return <HomePage />;
}

export function App() {
  const { data, reload, ...state } = useLoad('/config');
  // agent-bridge is started and stopped outside the page.
  useEffect(() => { addEventListener('focus', reload); return () => removeEventListener('focus', reload); }, [reload]);
  // A refresh that fails, for example while the server restarts, must not take the open page away.
  const last = useRef(null);
  if (data) last.current = data;
  const known = data ?? last.current;
  const config = useMemo(() => known && { ...known, refresh: reload }, [known, reload]);
  return (
    <>
      {config ? (
        <ConfigContext value={config}>
          <Suspense fallback={<LoadState loading />}><Page /></Suspense>
          <AiHost />
          <TriggerHost />
        </ConfigContext>
      ) : <LoadState {...state} reload={reload} />}
      <ToastHost />
      <ConfirmHost />
    </>
  );
}
