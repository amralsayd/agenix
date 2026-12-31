import { blankColumn, COLUMN_TYPES, hasColumns, OUTPUT_KINDS, outputOf } from '@domain/output.js';
import { useEditor } from '../canvas/store.js';
import { Select } from '../components/fields.jsx';
import { Icon } from '../lib/icons.jsx';
import { Field, IconButton } from '../lib/ui.jsx';

const ABOUT = {
  text: 'نص حر يقرؤه الوكيل التالي ويظهر في التقرير.',
  choice: 'يختار الوكيل واحداً مما تكتبه هنا. مناسب قبل الشرط، فلا يتأثر المسار بصياغة النص.',
  fields: 'سجل واحد بالحقول التي تحددها.',
  table: 'صف لكل عنصر، بالحقول التي تحددها.',
  image: 'يحدد الوكيل أماكن العناصر، ثم يضع مكوّن «رسم على الصورة» العلامات. تظهر الصورة في التقرير.',
};

/** What the agent hands over. Any shape other than text can be chosen by name in later steps. */
export function OutputForm({ agent }) {
  const { setOutput } = useEditor.getState();
  const output = outputOf(agent);
  const { kind, choices, columns } = output;
  const set = (patch) => setOutput(agent.id, { ...output, ...patch }, 'output');
  const change = (i, patch) => set({ columns: columns.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  return (
    <>
      <Field label="نوع المخرج" hint={ABOUT[kind]}>
        {(id) => <Select id={id} value={kind} options={Object.entries(OUTPUT_KINDS)} onChange={(e) => setOutput(agent.id, { ...output, kind: e.target.value })} />}
      </Field>
      {kind === 'choice' && (
        <section className="field" aria-label="الاختيارات">
          <h3>الاختيارات</h3>
          {choices.map((c, i) => (
            <div key={i} className="rule-row">
              <input aria-label={`الاختيار ${i + 1}`} dir="auto" maxLength={80} value={c} onChange={(e) => set({ choices: choices.map((x, j) => (j === i ? e.target.value : x)) })} />
              <IconButton label={`حذف الاختيار ${c}`} onClick={() => set({ choices: choices.filter((_, j) => j !== i) })}><Icon name="xmark" /></IconButton>
            </div>
          ))}
          <button type="button" className="btn small" disabled={choices.length >= 10} onClick={() => set({ choices: [...choices, ''] })}><Icon name="plus" /> اختيار آخر</button>
        </section>
      )}
      {hasColumns(kind) && (
        <section className="field" aria-label="حقول المخرج">
          <h3>حقول المخرج</h3>
          {columns.map((c, i) => (
            <div key={i} className="rule">
              <div className="rule-row">
                <input aria-label={`اسم الحقل ${i + 1}`} dir="auto" maxLength={120} placeholder="اسم الحقل" value={c.name} onChange={(e) => change(i, { name: e.target.value })} />
                <Select aria-label={`نوع الحقل ${i + 1}`} value={c.type} options={Object.entries(COLUMN_TYPES)} onChange={(e) => change(i, { type: e.target.value })} />
                <IconButton label={`حذف الحقل ${c.name}`} onClick={() => set({ columns: columns.filter((_, j) => j !== i) })}><Icon name="xmark" /></IconButton>
              </div>
              <input aria-label={`توضيح الحقل ${i + 1}`} dir="auto" maxLength={500} placeholder="توضيح للوكيل (اختياري)" value={c.hint} onChange={(e) => change(i, { hint: e.target.value })} />
            </div>
          ))}
          <button type="button" className="btn small" disabled={columns.length >= 20} onClick={() => set({ columns: [...columns, blankColumn()] })}><Icon name="plus" /> حقل آخر</button>
        </section>
      )}
    </>
  );
}
