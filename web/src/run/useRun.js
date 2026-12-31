import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, inWords, readLines } from '../lib/api.js';
import { attempt } from '../lib/ui.jsx';

/** One run: its saved state, the text being written right now, and the actions on it. */
export function useRun(base) {
  const [run, setRun] = useState(null);
  const [live, setLive] = useState({});
  const [browse, setBrowse] = useState(null); // the page an agent has open right now
  const [busy, setBusy] = useState(false);
  const current = useRef(null);
  const show = useCallback((next) => { current.current = next?.id ?? null; setRun(next); setLive({}); setBrowse(next?.browse ?? null); }, []);
  useEffect(() => () => { current.current = null; }, []);

  const update = (next) => {
    if (current.current !== next.id) return;
    setRun(next);
    setLive((old) => Object.fromEntries(Object.entries(old).filter(([id]) => next.steps[id].status === 'running')));
    setBrowse((old) => (old && next.steps[old.agentId]?.status === 'running' ? old : null));
  };
  const guard = async (task) => {
    setBusy(true);
    const result = await attempt(task);
    setBusy(false);
    return result;
  };

  const advance = (target, single = false) => guard(async () => {
    let res;
    let latest = target;
    try {
      res = await fetch(`/api${base}/${target.id}/advance`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ single }) });
    } catch {
      throw new ApiError(0, 'تعذّر الاتصال بالخادم. تأكد أن الحاوية تعمل ثم أعد المحاولة.');
    }
    if (!res.ok) throw new ApiError(res.status, inWords(await res.json().catch(() => null))?.message ?? 'حدث خطأ غير متوقع.');
    try {
      for await (const m of readLines(res)) {
        if (current.current !== target.id) continue;
        if (m.type === 'run') { latest = m.run; update(m.run); }
        else if (m.type === 'delta') setLive((old) => ({ ...old, [m.agentId]: (old[m.agentId] ?? '') + m.text }));
        else if (m.type === 'restart') setLive((old) => ({ ...old, [m.agentId]: '' }));
        else if (m.type === 'browse') setBrowse(m.browse);
        else throw new ApiError(500, m.message);
      }
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw new ApiError(0, 'انقطع الاتصال بالخادم أثناء التشغيل. حدّث الصفحة لترى آخر حالة.');
    }
    return latest;
  });

  const start = async (options, single) => {
    const created = await guard(() => api('POST', base, options));
    if (!created) return null;
    show(created);
    return { created, finished: advance(created, single) };
  };
  const step = (agentId, action, body) => guard(async () => { const next = await api('POST', `${base}/${run.id}/steps/${agentId}/${action}`, body); update(next); return next; });

  /** A choice for a card may be made while another works, so it never waits for it. */
  const tune = async (agentId, body) => { const next = await attempt(() => api('POST', `${base}/${run.id}/steps/${agentId}/model`, body)); if (next) update(next); return next; };

  // The run may be working without this page watching, for example after a reload.
  useEffect(() => {
    if (!run?.active || busy) return undefined;
    const timer = setTimeout(async () => {
      const next = await api('GET', `${base}/${run.id}`).catch(() => null);
      if (next) { update(next); if (current.current === next.id) setBrowse(next.browse ?? null); } else setRun((r) => r && { ...r });
    }, 1000);
    return () => clearTimeout(timer);
  }, [run, busy, base]);

  return { run, live, browse, busy, show, start, advance, step, tune };
}
