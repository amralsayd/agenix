import { LIST_COLUMN } from '@domain/names.js';
import { api } from '../lib/api.js';
import { attempt, showToast } from '../lib/ui.jsx';

/** Fields found in a sample response, as paths the engine understands. */
function fieldsOf(data, path = '', depth = 0, out = []) {
  if (Array.isArray(data)) {
    out.push({ path, list: true, columns: [...new Set(data.slice(0, 50).flatMap((r) => (r && typeof r === 'object' ? Object.keys(r) : [LIST_COLUMN])))] });
    if (depth < 4 && data.length) fieldsOf(data[0], path ? `${path}.0` : '0', depth + 1, out);
  } else if (data && typeof data === 'object') {
    if (depth < 5) for (const [k, v] of Object.entries(data)) fieldsOf(v, path ? `${path}.${k}` : k, depth + 1, out);
  } else out.push({ path, value: String(data) });
  return out.slice(0, 200);
}

/** Makes the request of an API component once and lists what its reply contains. Null after telling the user why not. */
export async function readReply(pid, component) {
  const result = await attempt(() => api('POST', `/projects/${pid}/components/try`, { component }));
  if (!result) return null;
  try {
    return fieldsOf(JSON.parse(result.output.response.text));
  } catch {
    showToast(result.status === 'error' ? result.message : 'رد الخدمة ليس JSON، فلا توجد حقول للاختيار منها.', { tone: 'error' });
    return null;
  }
}
