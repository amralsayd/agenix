import { guessColumn, matchColumns } from '@domain/tables.js';
import { Select } from '../components/fields.jsx';
import { Icon } from '../lib/icons.jsx';

const memory = (askId) => `agenix:columns:${askId}`;
/** What the operator chose last time for this request. Only a convenience, so a full or blocked store is ignored. */
const remembered = (askId) => { try { return JSON.parse(localStorage.getItem(memory(askId))) ?? []; } catch { return []; } };
export const remember = (askId, mapping) => { try { if (mapping?.length) localStorage.setItem(memory(askId), JSON.stringify(mapping)); } catch { /* not kept */ } };

/** A first proposal for a file whose names differ: earlier choices, then names that are nearly the same. */
export function propose(askId, files, needs) {
  const before = remembered(askId);
  return matchColumns(files, needs).filter((m) => !m.chosen || m.missing.length).map(({ sheet, sheets }) => {
    const old = before.find((b) => b.sheet === sheet);
    const names = sheets.map((s) => s.name);
    const use = names.includes(old?.use) ? old.use : guessColumn(sheet, names) ?? '';
    const { chosen, missing } = matchColumns(files, needs, [{ sheet, use, columns: {} }]).find((m) => m.sheet === sheet);
    const columns = Object.fromEntries(missing.map((want) => [want, chosen?.columns.includes(old?.columns[want]) ? old.columns[want] : guessColumn(want, chosen?.columns ?? []) ?? '']));
    // One column cannot stand for two; leave the second for the user.
    const seen = new Set();
    for (const [want, actual] of Object.entries(columns)) { if (seen.has(actual)) columns[want] = ''; seen.add(actual); }
    return { sheet, use, columns };
  });
}

/** Shown only when the file names something differently from the design. */
export function ColumnMatch({ files, needs, mapping, onChange }) {
  if (!mapping.length) return null;
  const now = matchColumns(files, needs, mapping);
  const plain = matchColumns(files, needs, mapping.map((m) => ({ ...m, columns: {} })));
  const patch = (sheet, next) => onChange(mapping.map((m) => (m.sheet === sheet ? { ...m, ...next } : m)));
  const left = now.reduce((n, m) => n + (m.chosen ? m.missing.length : 1), 0);
  return (
    <section className="field match" aria-label="مطابقة الأعمدة">
      <h4><Icon name="right-left" /> مطابقة ملفك مع ما تحتاجه الآلية</h4>
      <p className="hint">{left ? 'الأسماء في ملفك مختلفة. اختر ما يقابل كل اسم مطلوب. إن لم تجد ما يقابله، فارفع ملفاً آخر.' : 'طوبقت الأسماء. راجعها قبل المتابعة.'}</p>
      {mapping.map((m) => {
        const { chosen, missing, sheets } = plain.find((x) => x.sheet === m.sheet);
        const askSheet = sheets.length > 1 && !sheets.some((s) => s.name === m.sheet);
        const taken = Object.values(m.columns);
        return (
          <div key={m.sheet} className="rule">
            {askSheet && <label className="match-row"><strong dir="auto">{m.sheet ? `ورقة «${m.sheet}»` : 'ورقة البيانات'}</strong><Icon name="right-left" /><Select aria-label={`الورقة المقابلة لـ ${m.sheet || 'البيانات'}`} value={m.use} empty="اختر الورقة" options={sheets.map((s) => [s.name, s.name])} onChange={(e) => patch(m.sheet, { use: e.target.value, columns: Object.fromEntries((matchColumns(files, needs, [{ sheet: m.sheet, use: e.target.value, columns: {} }]).find((x) => x.sheet === m.sheet).missing).map((w) => [w, guessColumn(w, sheets.find((s) => s.name === e.target.value).columns) ?? ''])) })} /></label>}
            {chosen && missing.map((want) => (
              <label key={want} className="match-row">
                <strong dir="auto">{want}</strong><Icon name="right-left" />
                <Select aria-label={`العمود المقابل لـ ${want}`} value={m.columns[want] ?? ''} empty="اختر من أعمدة ملفك" options={chosen.columns.filter((c) => c === m.columns[want] || !taken.includes(c)).map((c) => [c, c])} onChange={(e) => patch(m.sheet, { columns: { ...m.columns, [want]: e.target.value } })} />
              </label>
            ))}
          </div>
        );
      })}
    </section>
  );
}
