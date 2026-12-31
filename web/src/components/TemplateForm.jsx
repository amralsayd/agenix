import { SHOWS, showsColumn } from '@domain/components.js';
import { TOKENS } from '@domain/templates.js';
import { useRef, useState } from 'react';
import { named } from '../lib/i18n.js';
import { Icon } from '../lib/icons.jsx';
import { Field, IconButton } from '../lib/ui.jsx';
import { ColumnField, Select } from './fields.jsx';
import { ValueBar } from './ValueBar.jsx';

/** Renaming happens when the field is left, so the text follows a finished name and not every letter. */
function NameField({ value, taken, onRename }) {
  const [draft, setDraft] = useState(value);
  const commit = () => { const next = draft.trim().replace(/[{}]/g, ''); if (next && !taken.includes(next)) onRename(next); else setDraft(value); };
  return <input aria-label="اسم المتغير" dir="auto" maxLength={120} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} />;
}

export function TemplateForm({ agent, component, c, set, tables, columnsOf }) {
  const area = useRef(null);
  const insert = (name) => { area.current.focus(); document.execCommand('insertText', false, `{{${name}}}`); };
  const patch = (i, next) => set({ values: c.values.map((v, j) => (j === i ? { ...v, ...next } : v)) });
  const names = c.values.map((v) => v.name);
  const fixed = [TOKENS.input, TOKENS.received].map(named);
  const rename = (i, next) => set({ values: c.values.map((v, j) => (j === i ? { ...v, name: next } : v)), text: c.text.replaceAll(`{{${names[i]}}}`, `{{${next}}}`) });
  const add = () => {
    let n = c.values.length + 1;
    while (names.includes(`قيمة ${n}`)) n += 1;
    const t = tables.at(-1);
    set({ values: [...c.values, { name: `قيمة ${n}`, table: { id: t.id, sheet: t.sheet }, show: 'cell', column: t.columns[0] ?? '' }] });
  };
  return (
    <>
      <Field label="النص" hint="ضع المؤشر في مكان القيمة، ثم اضغط اسمها أدناه.">
        {(id) => <textarea ref={area} data-tokens id={id} rows={6} dir="auto" maxLength={50000} value={c.text} placeholder={`السلام عليكم،\nالأول هذا الشهر: ${`{{${named(TOKENS.received)}}}`}`} onChange={(e) => set({ text: e.target.value })} />}
      </Field>
      <div className="chips" role="group" aria-label="إدراج قيمة">
        {[...names, ...fixed].map((name) => <button key={name} type="button" className="chip pick" onMouseDown={(e) => e.preventDefault()} onClick={() => insert(name)}><Icon name="plus" /> {name === named(TOKENS.received) ? 'ما استلمه الوكيل' : name}</button>)}
      </div>
      <ValueBar node={agent} component={component} base={[]} />
      <section className="field">
        <h3>قيم من الجداول</h3>
        {c.values.map((v, i) => {
          const at = tables.findIndex((t) => t.id === v.table.id && t.sheet === v.table.sheet);
          return (
            <div key={i} className="rule">
              <div className="rule-row">
                <NameField key={v.name} value={v.name} taken={[...names.filter((_, j) => j !== i), ...fixed]} onRename={(next) => rename(i, next)} />
                <IconButton label="حذف القيمة" onClick={() => set({ values: c.values.filter((_, j) => j !== i) })}><Icon name="xmark" /></IconButton>
              </div>
              <div className="rule-row">
                <Select aria-label="ما يُعرض" value={v.show} options={Object.entries(SHOWS)} onChange={(e) => patch(i, { show: e.target.value })} />
                {showsColumn(v) && <ColumnField label="عمود القيمة" columns={columnsOf(v.table)} value={v.column} onChange={(column) => patch(i, { column })} />}
                <Select aria-label="جدول القيمة" value={at < 0 ? '' : String(at)} empty={v.table.id ? 'الجدول السابق لم يعد متاحاً' : 'اختر الجدول'} options={tables.map((t, j) => [String(j), t.label])} onChange={(e) => { const t = tables[Number(e.target.value)]; patch(i, { table: { id: t.id, sheet: t.sheet }, column: t.columns.includes(v.column) ? v.column : '' }); }} />
              </div>
            </div>
          );
        })}
        <button type="button" className="btn small" disabled={!tables.length || c.values.length >= 50} onClick={add}><Icon name="plus" /> قيمة من جدول</button>
        {!tables.length && <p className="hint">لا يوجد جدول قبل هذا المكوّن. يمكنك استخدام المدخل الأولي وما استلمه الوكيل.</p>}
      </section>
    </>
  );
}
