import { columnsAtDesign, tablesFor } from '@domain/tables.js';
import { useEditor } from '../canvas/store.js';
import { useResources } from '../lib/resources.js';
import { Field } from '../lib/ui.jsx';
import { TableField } from './DataForm.jsx';
import { ColumnField } from './fields.jsx';

const NONE = [];
/** Which links to download, and the name of the folder they go to. */
export function SaveForm({ agent, component, onChange }) {
  const doc = useEditor((s) => s.doc);
  const files = useResources((s) => s.files) ?? NONE;
  const { config: c } = component;
  const columns = c.table.id ? columnsAtDesign(doc, c.table, files) : NONE;
  const pick = (table) => { const next = columnsAtDesign(doc, table, files); onChange({ table, column: next.includes(c.column) ? c.column : next.find((x) => /url|link|رابط/i.test(x)) ?? '' }); };
  return (
    <>
      <Field label="اسم المجلد" hint="تظهر الصور فيه مع نتيجة الخطوة، وفي تبويب «الملفات» بالمشروع.">{(id) => <input id={id} dir="auto" maxLength={120} value={c.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
      <TableField label="الجدول الذي فيه الروابط" tables={tablesFor(doc, files, agent, component.id)} value={c.table} onChange={pick} />
      <Field label="عمود الروابط">{() => <ColumnField label="عمود الروابط" columns={columns} value={c.column} onChange={(column) => onChange({ column })} />}</Field>
      <p className="hint">حتى 100 صورة، و10MB للصورة. الأنواع: PNG و JPG و GIF و WebP. صور الصفحات التي تطلب تسجيل دخول قد لا تُحفظ.</p>
    </>
  );
}
