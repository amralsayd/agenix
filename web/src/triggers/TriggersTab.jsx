import { describeTrigger, TRIGGERS } from '@domain/triggers.js';
import { useEffect, useState } from 'react';
import { api, useLoad } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Link } from '../lib/router.jsx';
import { askConfirm, attempt, Dialog, formatDate, IconButton, LoadState, showToast } from '../lib/ui.jsx';
import { RUN_STATE } from '../run/status.js';
import { openTrigger, TriggerKinds, tryTrigger } from './TriggerDialog.jsx';

const EVENT_STATE = { ...RUN_STATE, waiting: 'في الانتظار', refused: 'لم يبدأ', started: 'بدأ', deleted: 'حُذف تشغيله' };

/** What a switch or a dialog sends back: the settings without what the server adds. */
const settingsOf = ({ name, enabled, mode, external, perDay, connectionId, sample, settings }) => ({ name, enabled, mode, external, perDay, connectionId, sample, settings });
export async function switchTrigger(pid, t) {
  const saved = await attempt(() => api('PUT', `/projects/${pid}/triggers/${t.id}`, { ...settingsOf(t), enabled: !t.enabled }));
  await useResources.getState().refresh('triggers');
  // What it lacks is asked for in its own dialog.
  if (!saved && !t.enabled) openTrigger({ pid, trigger: { ...t, enabled: true } });
}

export function TriggersTab({ pid }) {
  useEffect(() => { useResources.getState().open(pid); const again = setInterval(() => useResources.getState().refresh('triggers'), 5000); return () => clearInterval(again); }, [pid]);
  const { pid: loaded, triggers, error, refresh } = useResources();
  const { data: workflows } = useLoad(`/projects/${pid}/workflows`);
  const [log, setLog] = useState(null);
  if (loaded !== pid || !triggers || !workflows) return <LoadState loading={!error} error={error} reload={() => refresh('triggers')} />;
  const nameOf = (wid) => workflows.find((w) => w.id === wid)?.name ?? '';
  const remove = async (t) => {
    const ok = await askConfirm({ title: `حذف «${t.name}»؟`, body: 'سيتوقف رابطه ويُحذف سجل أحداثه نهائياً. عمليات التشغيل السابقة تبقى.', action: 'حذف نهائي' });
    if (ok && (await attempt(async () => { await api('DELETE', `/projects/${pid}/triggers/${t.id}`); return true; }))) { showToast('حُذف المشغّل.'); refresh('triggers'); }
  };
  const add = <section className="connect-new"><h2>مشغّل جديد</h2><TriggerKinds onPick={(kind) => openTrigger({ pid, kind })} /></section>;
  return (
    <>
      {triggers.length === 0 ? (
        <section className="empty">
          <h2>لا توجد مشغّلات بعد</h2>
          <p>المشغّل يبدأ الآلية وحدها: عند وصول بيانات إلى رابط، أو رسالة، أو في موعد، أو بعد آلية أخرى.</p>
          {add}
        </section>
      ) : (
        <>
          <ul className="rows">
            {triggers.map((t) => (
              <li key={t.id} className="card resource">
                <span className="node-icon kind-trigger"><Icon name={TRIGGERS[t.kind].icon} /></span>
                <div>
                  <h2 dir="auto">{t.name}</h2>
                  <p className="muted">{describeTrigger(t)}، يبدأ «<bdi>{nameOf(t.wid)}</bdi>»{t.mode === 'test' && '، اختبار آمن'}</p>
                  {t.problem && t.enabled && <p className="tag warn"><Icon name="triangle-exclamation" /> {t.problem}</p>}
                  <button type="button" className="link" onClick={() => setLog(t)}>{t.eventCount ? `الأحداث: ${t.eventCount}، آخرها ${formatDate(t.lastAt)}` : 'لا أحداث بعد'}</button>
                </div>
                <label className="check-line"><input type="checkbox" role="switch" aria-label={`تشغيل ${t.name}`} checked={t.enabled} onChange={() => switchTrigger(pid, t)} /><span>{t.enabled ? 'يعمل' : 'متوقف'}</span></label>
                <IconButton label={`تجربة ${t.name} بالمثال`} onClick={() => tryTrigger(pid, t)}><Icon name="flask" /></IconButton>
                <IconButton label={`إعدادات ${t.name}`} onClick={() => openTrigger({ pid, trigger: t })}><Icon name="gear" /></IconButton>
                <IconButton label={`حذف ${t.name}`} onClick={() => remove(t)}><Icon name="trash-can" /></IconButton>
              </li>
            ))}
          </ul>
          {add}
        </>
      )}
      {log && <EventLog pid={pid} trigger={log} onClose={() => setLog(null)} />}
    </>
  );
}

const LOOK = { done: 'done', failed: 'failed', refused: 'failed', awaiting: 'awaiting', input: 'awaiting', linked: 'awaiting', ready: 'awaiting', running: 'running', started: 'running' };
function EventLog({ pid, trigger, onClose }) {
  const { data: events, reload, ...state } = useLoad(`/projects/${pid}/triggers/${trigger.id}/events`);
  const [kept, setKept] = useState(null);
  useEffect(() => { if (events) setKept(events); }, [events]);
  useEffect(() => { const again = setInterval(reload, 3000); return () => clearInterval(again); }, [reload]);
  return (
    <Dialog wide title={`أحداث «${trigger.name}»`} onClose={onClose}>
      {!kept ? <LoadState {...state} reload={reload} /> : kept.length === 0 ? <p className="muted">لم يصل شيء بعد. يظهر هنا كل ما يستقبله المشغّل، وما نتج عنه.</p> : (
        <ul className="events">
          {kept.map((e) => (
            <li key={e.id}>
              <div className="with-button">
                <span className={`badge ${LOOK[e.state] ?? ''}`}>{EVENT_STATE[e.state] ?? e.state}</span>
                <small className="muted">{formatDate(e.at)}</small>
                {e.runId && e.state !== 'deleted' && <Link className="btn small end" to={`/projects/${pid}/workflows/${trigger.wid}/run#${e.runId}`}><Icon name="eye" /> {['awaiting', 'input', 'linked'].includes(e.state) ? 'راجعه الآن' : 'فتح التشغيل'}</Link>}
              </div>
              {e.reason && <p className="tag warn">{e.reason}</p>}
              <pre dir="auto">{e.preview}</pre>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">يُحفظ آخر 200 حدث، ويظهر هنا آخر 50.</p>
    </Dialog>
  );
}
