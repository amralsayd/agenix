// The texts are written in Arabic; a dictionary says them in another language. Shared by the server and the web client.
// A key may hold places: «عدد الصفوف: {0}.»
const ARABIC = /[\u0600-\u06ff]/;
export const isArabic = (v) => typeof v === 'string' && ARABIC.test(v);
export const fill = (text, values) => text.replace(/\{(\d+)\}/g, (whole, i) => (i in values ? String(values[i]) : whole));

/** Marks of Arabic writing have no place in a text that holds no Arabic word. */
const tidy = (text) => (/[\u0620-\u064a\u066e-\u06d3]/.test(text) ? text : text.replace(/،/g, ',').replace(/؛/g, ';').replace(/؟/g, '?'));
/** Letters a key needs of its own before anything may fill its places. */
const LOOSE = 10;
const inRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `t(key, ...values)` for texts known when the page is built. `say(text)` for a finished text that came from somewhere
 * else: it is matched against the keys, places included. What no key fits stays as it is.
 */
export function createLanguage(dictionary) {
  const patterns = Object.keys(dictionary).filter((k) => /\{\d+\}/.test(k)).map((key) => {
    const places = [];
    const source = key.split(/(\{\d+\})/).map((part) => { const n = /^\{(\d+)\}$/.exec(part)?.[1]; if (n === undefined) return inRegex(part); places.push(Number(n)); return '([\\s\\S]*?)'; }).join('');
    const marked = [...key.matchAll(/(«|: )?\{\d+\}/g)].map((m) => m[1] ?? '');
    return { key, places, marked, weight: key.replace(/\{\d+\}|[\s.,:؛،«»()-]/g, '').length, test: new RegExp(`^${source}$`) };
  }).filter((p) => p.weight > 1 || p.key.startsWith('«{0}»')).sort((a, b) => b.weight - a.weight);
  const known = new Map();
  const t = (key, ...values) => fill(dictionary[key] ?? key, values);

  /** A key with few words of its own fits almost any sentence, so what fills its places must be known, or stand in quotes or after a colon. */
  const fits = (p, values) => p.weight >= LOOSE || values.every((v, i) => !isArabic(v) || p.marked[i] === ': ' || (p.marked[i] === '«' && !/[«»]/.test(v)) || find(v) !== null);
  function find(text) {
    if (Object.hasOwn(dictionary, text)) return dictionary[text];
    for (const p of patterns) {
      const m = p.test.exec(text);
      if (m && fits(p, m.slice(1))) { const values = []; p.places.forEach((n, i) => { values[n] = say(m[i + 1]); }); return fill(dictionary[p.key], values); }
    }
    return null;
  }
  /** The same, for a sentence that lost its full stop to the text around it. */
  const findPart = (text) => find(text) ?? find(`${text}.`)?.replace(/\.$/, '') ?? null;
  /** A key may hold several sentences, so the longest run of them that is known goes first. */
  function sentences(list) {
    const said = [];
    for (let at = 0; at < list.length;) {
      let end = Math.min(list.length, at + 5);
      let found = null;
      for (; end > at; end -= 1) { found = findPart(list.slice(at, end).join('. ')); if (found !== null) break; }
      said.push(found ?? say(list[at]));
      at = Math.max(end, at + 1);
    }
    return said.join('. ');
  }
  function parts(text) {
    if (text.includes('\n')) return text.split('\n').map(say).join('\n');
    if (text.includes('. ')) return sentences(text.split('. '));
    const [, head, body, tail] = /^([\s\-•#«»]*)([\s\S]*?)([\s.:»]*)$/.exec(text);
    const inner = body && findPart(body);
    if (inner) return head + inner + tail;
    for (const [cut, join] of [['؛ ', '; '], ['، ', ', ']]) {
      const list = text.split(cut);
      // Only a list whose items are known; a sentence of the user keeps its own commas.
      if (list.length > 1 && list.some((t) => findPart(t) !== null)) return list.map(say).join(join);
    }
    return text;
  }
  function say(text) {
    if (!isArabic(text) || text.length > 20_000) return text;
    if (!known.has(text)) { if (known.size > 5000) known.clear(); known.set(text, tidy(find(text) ?? parts(text))); }
    return known.get(text);
  }
  /** Every text inside a value; JSON written as a text is opened. `skip` names what stays as it is. */
  function sayAll(value, only = null) {
    if (typeof value === 'string') {
      if (!only && isArabic(value) && /^\s*[{[]/.test(value)) { try { return JSON.stringify(sayAll(JSON.parse(value)), null, 2); } catch { /* not JSON */ } }
      return say(value);
    }
    if (Array.isArray(value)) return value.map((v) => sayAll(v, only));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [only ? k : say(k), only && typeof v === 'string' ? (only.has(k) ? say(v) : v) : sayAll(v, only)]));
  }
  return { t, say, sayAll };
}
export const ARABIC_ONLY = { t: (key, ...values) => fill(key, values), say: (x) => x, sayAll: (x) => x };
