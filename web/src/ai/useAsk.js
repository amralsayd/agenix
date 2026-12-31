import { useEffect, useRef, useState } from 'react';
import { ApiError, inWords, readLines } from '../lib/api.js';

/** A long question to Claude through the server: the steps it names on the way, then one result. Leaving the page stops it. */
export function useAsk() {
  const [state, setState] = useState({ busy: false, names: [], error: null });
  const stop = useRef(null);
  useEffect(() => () => stop.current?.abort(), []);
  /** Returns the result, or null when it was stopped or failed; the reason is then in `error`. */
  const ask = async (url, body) => {
    setState({ busy: true, names: [], error: null });
    stop.current = new AbortController();
    try {
      const res = await fetch(`/api${url}`, { method: 'POST', signal: stop.current.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new ApiError(res.status, inWords(await res.json().catch(() => null))?.message ?? 'حدث خطأ غير متوقع.');
      let result = null;
      for await (const m of readLines(res)) {
        if (m.type === 'steps') setState((s) => ({ ...s, names: m.names }));
        if (m.type === 'error') throw new ApiError(400, m.message);
        if (m.type === 'done') result = m;
      }
      if (!result) throw new ApiError(0, 'انقطع الاتصال بالخادم قبل أن يكتمل العمل. أعد المحاولة.');
      setState({ busy: false, names: [], error: null });
      return result;
    } catch (err) {
      setState({ busy: false, names: [], error: err.name === 'AbortError' ? null : err instanceof ApiError ? err.message : 'تعذّر الاتصال بالخادم. تأكد أن الحاوية تعمل ثم أعد المحاولة.' });
      return null;
    }
  };
  return { ...state, ask, stop: () => stop.current?.abort() };
}

/** The Claude model a question starts with: the project's own when it is one, otherwise the usual one. */
export const firstChoice = (project, { models, defaultModel }) => {
  const claude = models.filter((m) => m.external);
  return { model: [project?.defaultModel, defaultModel].find((id) => claude.some((m) => m.id === id)) ?? claude[0].id, effort: 'medium', via: 'project' };
};
