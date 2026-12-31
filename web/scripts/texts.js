// Finds the Arabic texts of a source file: where they stand, and the key each has in the dictionary.
import { parseSync } from 'vite';

/** The quotation marks count too: they may stand alone after a name. */
const ARABIC = /[\u0600-\u06ff«»]/;
/** JSX drops line breaks and the spaces around them. */
function jsxText(raw) {
  const lines = raw.split(/\r?\n/);
  return lines.map((l, i) => { let s = l; if (i > 0) s = s.replace(/^[ \t]+/, ''); if (i < lines.length - 1) s = s.replace(/[ \t]+$/, ''); return s; }).filter(Boolean).join(' ');
}

/** Returns [{ start, end, key, code }]: `code` is what replaces the text, with `__t` as the translator. */
export function findTexts(name, code) {
  const { program, errors } = parseSync(name, code);
  if (errors.length) throw new Error(`${name}: ${errors[0].message}`);
  const found = [];
  const source = (node) => apply(code, found.filter((f) => f.start >= node.start && f.end <= node.end), node.start, node.end);
  const walk = (node, parent, key) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach((n) => walk(n, parent, key)); return; }
    if (typeof node.type !== 'string') return;
    if (['ImportDeclaration', 'ExportAllDeclaration', 'TaggedTemplateExpression'].includes(node.type)) return;
    if (node.type === 'Literal' && typeof node.value === 'string') {
      if (!ARABIC.test(node.value) || (key === 'key' && !parent.computed)) return;
      const call = `__t(${JSON.stringify(node.value)})`;
      found.push({ start: node.start, end: node.end, key: node.value, code: parent.type === 'JSXAttribute' ? `{${call}}` : call });
      return;
    }
    if (node.type === 'JSXText') {
      if (!ARABIC.test(node.value)) return;
      const text = jsxText(code.slice(node.start, node.end));
      const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
      found.push({ start: node.start, end: node.end, key: words, code: `{${JSON.stringify(before)} + __t(${JSON.stringify(words)}) + ${JSON.stringify(after)}}` });
      return;
    }
    for (const [k, child] of Object.entries(node)) if (k !== 'type' && child && typeof child === 'object') walk(child, node, k);
    if (node.type === 'TemplateLiteral' && node.quasis.some((q) => ARABIC.test(q.value.cooked))) {
      const text = node.quasis.map((q, i) => q.value.cooked + (i < node.expressions.length ? `{${i}}` : '')).join('');
      const values = node.expressions.map((e) => source(e));
      const inner = found.filter((f) => f.start >= node.start && f.end <= node.end);
      found.splice(0, found.length, ...found.filter((f) => !inner.includes(f)));
      found.push({ start: node.start, end: node.end, key: text, code: `__t(${[JSON.stringify(text), ...values].join(', ')})`, inner });
    }
  };
  walk(program, null, '');
  return found.sort((a, b) => a.start - b.start);
}
export function apply(code, texts, from = 0, to = code.length) {
  let out = '';
  let at = from;
  for (const t of [...texts].sort((a, b) => a.start - b.start)) { out += code.slice(at, t.start) + t.code; at = t.end; }
  return out + code.slice(at, to);
}
export const keysOf = (texts) => texts.flatMap((t) => [t.key, ...(t.inner ? keysOf(t.inner) : [])]);
