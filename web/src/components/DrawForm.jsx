import { SHAPES } from '@domain/components.js';
import { drawSources, titleOf } from '@domain/tables.js';
import { useEditor } from '../canvas/store.js';
import { Field } from '../lib/ui.jsx';
import { Select } from './fields.jsx';

const COLORS = [['#F2B705', 'أصفر'], ['#2E9E5B', 'أخضر'], ['#E8590C', 'برتقالي'], ['#D6336C', 'وردي'], ['#1C7ED6', 'أزرق']];

/** Which picture, where the marks go, and how they look. */
export function DrawForm({ agent, component, onChange }) {
  const doc = useEditor((s) => s.doc);
  const { config: c } = component;
  const { places, images } = drawSources(doc, agent);
  const source = places.find((p) => p.id === c.table.id);
  const picture = images.find((x) => x.id === c.image.id);
  const setTable = (id) => { const t = places.find((p) => p.id === id); onChange(t ? { table: { id, sheet: '' }, place: t.places[0], write: t.columns.find((x) => !t.places.includes(x)) ?? '' } : { table: { id: '', sheet: '' }, place: '', write: '' }); };
  return (
    <>
      <Field label="اسم الصورة الناتجة" hint="تظهر بهذا الاسم في التقرير النهائي.">{(id) => <input id={id} dir="auto" maxLength={120} value={c.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
      <Field label="الصورة" hint={!images.length ? 'لا توجد صورة بعد. أضف «إدراج ملف» يقبل الصور إلى وكيل يسبق هذا الوكيل.' : picture && !picture.config.share ? 'محتوى هذه الصورة غير مسموح بإرساله إلى Claude، فلن يستطيع تحديد الأماكن. يمكنك السماح به من إعداد مكوّنها.' : undefined}>
        {(id) => <Select id={id} value={picture?.id ?? ''} empty={c.image.id && !picture ? 'الصورة السابقة لم تعد متاحة' : 'اختر الصورة'} options={images.map((x) => [x.id, titleOf(x)])} onChange={(e) => onChange({ image: { id: e.target.value, sheet: '' } })} />}
      </Field>
      <Field label="أماكن العلامات" hint={places.length ? undefined : 'لا يوجد وكيل يحدد أماكن. اختر لهذا الوكيل نوع المخرج «صورة عليها علامات».'}>
        {(id) => <select id={id} value={source?.id ?? ''} onChange={(e) => setTable(e.target.value)}><option value="">بلا علامات، نص فقط</option>{places.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>}
      </Field>
      {source && (
        <div className="rule">
          <div className="rule-row"><span>المكان</span><Select aria-label="حقل المكان" value={c.place} empty="اختر الحقل" options={source.places.map((p) => [p, p])} onChange={(e) => onChange({ place: e.target.value })} /></div>
          <div className="rule-row"><span>الشكل</span><Select aria-label="شكل العلامة" value={c.shape} options={Object.entries(SHAPES)} onChange={(e) => onChange({ shape: e.target.value })} /></div>
          <div className="rule-row"><span>يُكتب عليه</span><select aria-label="الاسم المكتوب" value={c.write} onChange={(e) => onChange({ write: e.target.value })}><option value="">لا شيء</option>{source.columns.filter((x) => !source.places.includes(x)).map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
        </div>
      )}
      <fieldset className="field">
        <legend>اللون</legend>
        <div className="swatches">
          {COLORS.map(([value, label]) => <button key={value} type="button" aria-label={label} title={label} aria-pressed={c.color === value} style={{ background: value }} onClick={() => onChange({ color: value })} />)}
          <input type="color" aria-label="لون آخر" title="لون آخر" value={c.color} onChange={(e) => onChange({ color: e.target.value })} />
        </div>
      </fieldset>
      <Field label="نص على الصورة (اختياري)">{(id) => <input id={id} data-tokens dir="auto" maxLength={300} value={c.caption} placeholder="مثال: لم يتم التعرف على الصورة" onChange={(e) => onChange({ caption: e.target.value })} />}</Field>
    </>
  );
}
