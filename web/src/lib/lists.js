/** The rows of a reply that is a list, or that holds one under `items`. Null for anything else. */
export function listIn(text) {
  try {
    const all = JSON.parse(text);
    const v = Array.isArray(all) ? all : all?.items;
    return Array.isArray(v) && v.length && v.every((r) => r && typeof r === 'object' && !Array.isArray(r)) ? v : null;
  } catch { return null; }
}
