import { CHOICE, isShaped, outputOf, readOutput, writeOutput } from '@domain/output.js';
import { Select } from '../components/fields.jsx';
import { Sheet } from '../components/TryResult.jsx';
import { Icon } from '../lib/icons.jsx';
import { IconButton } from '../lib/ui.jsx';

export function tableIn(agent, text) {
  if (!agent || !isShaped(agent) || !text) return null;
  try { return readOutput(agent, text); } catch { return null; }
}
/** A shaped result as the reader expects it: a choice as a chip, fields as pairs, rows as a table. */
export function ShapedOutput({ agent, text }) {
  const { columns, rows } = tableIn(agent, text);
  const { kind } = outputOf(agent);
  if (kind === 'choice') return <p><span className="chip on">{text}</span></p>;
  if (kind === 'fields') return <dl className="pairs-list">{columns.map((c) => <div key={c}><dt>{c}</dt><dd dir="auto">{rows[0][c] ?? 'غير معروف'}</dd></div>)}</dl>;
  return rows.length ? <Sheet plain sheet={{ columns, rowCount: rows.length, rows: rows.slice(0, 100).map((r) => columns.map((c) => r[c])) }} /> : <p className="muted">لا يوجد أي عنصر.</p>;
}
export const asMarkdownTable = (agent, text) => {
  const { columns, rows } = tableIn(agent, text);
  const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  if (outputOf(agent).kind === 'choice') return text;
  return [columns, columns.map(() => '---'), ...rows.map((r) => columns.map((c) => r[c]))].map((r) => `| ${r.map(cell).join(' | ')} |`).join('\n');
};

/** The same, open for correction before it is approved. */
export function ShapedEditor({ agent, text, onChange }) {
  const { columns, rows } = tableIn(agent, text);
  const { kind, choices } = outputOf(agent);
  if (kind === 'choice') return <Select aria-label="الاختيار المعتمد" value={text.trim()} options={choices.map((c) => [c.trim(), c.trim()])} onChange={(e) => onChange(writeOutput(agent, [{ [CHOICE]: e.target.value }]))} />;
  const set = (next) => onChange(writeOutput(agent, next));
  return (
    <div className="stack tight">
      {rows.map((r, i) => (
        <div key={i} className="rule">
          {columns.map((c) => <label key={c} className="match-row"><strong dir="auto">{c}</strong><span /><input dir="auto" value={r[c] ?? ''} onChange={(e) => set(rows.map((x, j) => (j === i ? { ...x, [c]: e.target.value } : x)))} /></label>)}
          {kind !== 'fields' && <IconButton label={`حذف الصف ${i + 1}`} onClick={() => set(rows.filter((_, j) => j !== i))}><Icon name="trash-can" /></IconButton>}
        </div>
      ))}
      {kind !== 'fields' && <button type="button" className="btn small" onClick={() => set([...rows, {}])}><Icon name="plus" /> صف آخر</button>}
    </div>
  );
}
