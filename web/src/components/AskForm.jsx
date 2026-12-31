import { ACCEPT, neededFrom } from '@domain/tables.js';
import { useEditor } from '../canvas/store.js';
import { Icon } from '../lib/icons.jsx';
import { Field } from '../lib/ui.jsx';
import { FilesField } from './FilesField.jsx';

/** What to ask the operator for. The file itself arrives while the workflow runs. */
export function AskForm({ component, onChange }) {
  const doc = useEditor((s) => s.doc);
  const { config } = component;
  const columns = [...new Set(neededFrom(doc, component.id).flatMap((n) => n.columns))];
  return (
    <>
      <p className="note"><Icon name="hand" /> لا ترفق الملف هنا. عند تشغيل الآلية يتوقف النظام عند هذا الوكيل ويطلب الملف من المشغّل، ثم يكمل.</p>
      <Field label="اسم الملف المطلوب">{(id) => <input id={id} dir="auto" maxLength={120} value={config.label} placeholder="مثال: ملف درجات الفصل" onChange={(e) => onChange({ label: e.target.value })} />}</Field>
      <Field label="توضيح للمشغّل (اختياري)">{(id) => <textarea id={id} rows={2} dir="auto" maxLength={1000} value={config.hint} placeholder="مثال: صف لكل متعلم في كل مادة" onChange={(e) => onChange({ hint: e.target.value })} />}</Field>
      <Field label="النوع المقبول">
        {(id) => <select id={id} value={config.accept} onChange={(e) => onChange({ accept: e.target.value })}>{Object.entries(ACCEPT).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
      </Field>
      <label className="check-line"><input type="checkbox" checked={config.required} onChange={(e) => onChange({ required: e.target.checked })} /> <span>إلزامي: لا يكمل التشغيل بدونه</span></label>
      <label className="check-line"><input type="checkbox" checked={config.multiple} onChange={(e) => onChange({ multiple: e.target.checked })} /> <span>يقبل أكثر من ملف</span></label>
      {columns.length > 0 && <p className="hint">سيُتحقق من وجود الأعمدة التي تستخدمها المكونات: {columns.join('، ')}.</p>}
      <details className="fold" open={config.sampleIds.length > 0 || undefined}>
        <summary><Icon name="flask" /> ملف مثال (اختياري){config.sampleIds.length > 0 && `: ${config.sampleIds.length}`}</summary>
        <div className="stack tight">
          <p className="hint">يعرّف المكونات بأسماء الأعمدة أثناء التصميم، ويستطيع المشغّل تجربة الآلية به بضغطة.</p>
          <FilesField fileIds={config.sampleIds} onChange={(update) => onChange((c) => ({ sampleIds: update(c.sampleIds) }))} />
        </div>
      </details>
    </>
  );
}
