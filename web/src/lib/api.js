import { LANG, say, sayAll } from './i18n.js';
import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const TOLD = ['message', 'problem', 'error', 'reason', 'note', 'doing'];
/** What the server says is written in Arabic; it is put in the user's language as it arrives. Everything the user wrote stays. */
export function inWords(value) {
  if (LANG === 'ar' || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(inWords);
  const told = [...TOLD, ...('tone' in value || 'actual' in value ? ['text'] : []), ...(value.method === 'MCP' ? ['url', 'body'] : [])];
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === 'string' ? (told.includes(k) ? say(v) : v) : inWords(v)]));
}

export async function api(method, url, body) {
  let res;
  try {
    res = await fetch(`/api${url}`, {
      method,
      ...(body instanceof FormData ? { body } : body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, 'تعذّر الاتصال بالخادم. تأكد أن الحاوية تعمل ثم أعد المحاولة.');
  }
  const reply = res.status === 204 ? null : await res.json().catch(() => null);
  const data = url === '/config' ? sayAll(reply) : inWords(reply);
  if (!res.ok) throw new ApiError(res.status, data?.message ?? 'حدث خطأ غير متوقع.');
  return data;
}

/** A reply that arrives as one JSON message per line. */
export async function* readLines(res) {
  let rest = '';
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    const lines = (rest + part.value).split('\n');
    rest = lines.pop();
    for (const line of lines) if (line) yield inWords(JSON.parse(line));
  }
}

export function useLoad(url) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    api('GET', url).then(
      (data) => live && setState({ loading: false, data, error: null }),
      (error) => live && setState({ loading: false, data: null, error }),
    );
    return () => { live = false; };
  }, [url, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, reload };
}
