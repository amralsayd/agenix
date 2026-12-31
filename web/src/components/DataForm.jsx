import { LANG, named } from '../lib/i18n.js';
import { MEASURES, needsColumn } from '@domain/conditions.js';
import { columnsAtDesign, measureName, repliesFor, tablesFor, textSources } from '@domain/tables.js';
import { useId, useState } from 'react';
import { useEditor } from '../canvas/store.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Field, IconButton } from '../lib/ui.jsx';
import { ColumnField, Select, TestFields } from './fields.jsx';
import { readReply } from './reply.js';
import { TemplateForm } from './TemplateForm.jsx';

const NONE = [];
const keyOf = (t) => `${t.id}|${t.sheet}`;

export function TableField({ label, tables, value, onChange }) {
  const known = tables.some((t) => keyOf(t) === keyOf(value));
  return (
    <Field label={label} hint={tables.length ? undefined : 'لا يوجد جدول بعد. أضف «إدراج ملف» أو «تحويل الرد إلى جدول» إلى هذا الوكيل أو إلى وكيل يسبقه.'}>
      {(id) => (
        <select id={id} value={known ? keyOf(value) : ''} onChange={(e) => { const t = tables.find((x) => keyOf(x) === e.target.value); onChange({ id: t.id, sheet: t.sheet }); }}>
          <option value="" disabled>{value.id ? 'الجدول السابق لم يعد متاحاً' : 'اختر الجدول'}</option>
          {tables.map((t) => <option key={keyOf(t)} value={keyOf(t)}>{t.label}</option>)}
        </select>
      )}
    </Field>
  );
}

/** Several columns: chips when they are known, a comma list otherwise. */
function ColumnsField({ label, hint, columns, value, onChange }) {
  const all = [...new Set([...columns, ...value])];
  return (
    <fieldset className="field">
      <legend>{label}</legend>
      {columns.length ? (
        <div className="chips">
          {all.map((c) => <button key={c} type="button" className={`chip pick ${value.includes(c) ? 'on' : ''}`} aria-pressed={value.includes(c)} onClick={() => onChange(value.includes(c) ? value.filter((x) => x !== c) : [...value, c])}>{c}</button>)}
        </div>
      ) : <input aria-label={label} dir="auto" defaultValue={value.join('، ')} placeholder="الصف، المادة" onChange={(e) => onChange([...new Set(e.target.value.split(/[،,]/).map((c) => c.trim()).filter(Boolean))])} />}
      {hint && <p className="hint">{hint}</p>}
    </fieldset>
  );
}

/** A list of rows that can grow and shrink. */
function Rows({ title, items, blank, onChange, addLabel, min = 0, max = 20, children }) {
  const patch = (i, next) => onChange(items.map((x, j) => (j === i ? next : x)));
  return (
    <section className="field">
      <h3>{title}</h3>
      {items.map((item, i) => (
        <div key={i} className="rule">
          {children(item, (next) => patch(i, next), items.length > min
            ? <IconButton label="حذف السطر" onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon name="xmark" /></IconButton> : null)}
        </div>
      ))}
      <button type="button" className="btn small" disabled={items.length >= max} onClick={() => onChange([...items, blank])}><Icon name="plus" /> {addLabel}</button>
    </section>
  );
}
const blankTest = { column: '', op: 'eq', value: '' };

const FORMS = {
  check: ({ c, set, columns }) => (
    <Rows title="المدى المقبول للأرقام" items={c.ranges} blank={{ column: '', min: '', max: '' }} addLabel="مدى لعمود" onChange={(ranges) => set({ ranges })}>
      {(r, change, remove) => (
        <div className="rule-row">
          <ColumnField label="عمود المدى" columns={columns} value={r.column} onChange={(column) => change({ ...r, column })} />
          <input aria-label="أصغر قيمة" inputMode="decimal" placeholder="من" value={r.min} onChange={(e) => change({ ...r, min: e.target.value })} />
          <input aria-label="أكبر قيمة" inputMode="decimal" placeholder="إلى" value={r.max} onChange={(e) => change({ ...r, max: e.target.value })} />
          {remove}
        </div>
      )}
    </Rows>
  ),
  filter: ({ c, set, columns }) => (
    <>
      <Rows title="أبقِ الصفوف التي فيها" items={c.rules} blank={blankTest} min={1} addLabel="شرط آخر" onChange={(rules) => set({ rules })}>
        {(r, change, remove) => <div className="rule-row"><TestFields tokens name="التصفية" columns={columns} test={r} onChange={change} />{remove}</div>}
      </Rows>
      {c.rules.length > 1 && <Select aria-label="جمع الشروط" value={c.match} options={[['all', 'يجب أن تتحقق كل الشروط'], ['any', 'يكفي شرط واحد']]} onChange={(e) => set({ match: e.target.value })} />}
    </>
  ),
  group: ({ c, set, columns }) => (
    <>
      <ColumnsField label="صف لكل" hint="اختر عموداً أو أكثر. بلا اختيار يُحسب الجدول كله في صف واحد." columns={columns} value={c.by} onChange={(by) => set({ by })} />
      <Rows title="ما الذي يُحسب" items={c.measures} blank={{ name: '', measure: 'avg', column: '', where: null }} min={1} addLabel="حساب آخر" onChange={(measures) => set({ measures })}>
        {(m, change, remove) => (
          <>
            <div className="rule-row">
              <Select aria-label="الحساب" value={m.measure} options={Object.entries(MEASURES)} onChange={(e) => change(withName(m, { ...m, measure: e.target.value, where: e.target.value === 'percent' && !m.where ? blankTest : m.where }))} />
              {needsColumn({ ...m, subject: 'table' }) && <ColumnField label="عمود الحساب" columns={columns} value={m.column} onChange={(column) => change(withName(m, { ...m, column }))} />}
              {remove}
            </div>
            <label className="check-line">
              <input type="checkbox" checked={Boolean(m.where)} disabled={m.measure === 'percent'} onChange={(e) => change({ ...m, where: e.target.checked ? blankTest : null })} />
              <span>فقط الصفوف التي فيها:</span>
            </label>
            {m.where && <div className="rule-row"><TestFields name="الشرط" columns={columns} test={m.where} onChange={(where) => change({ ...m, where })} /></div>}
            <input aria-label="اسم عمود الناتج" dir="auto" maxLength={120} value={m.name} placeholder={`اسم عمود الناتج: ${autoName(m) || measureName({ ...m, name: '' })}`} onChange={(e) => change({ ...m, name: e.target.value })} />
          </>
        )}
      </Rows>
    </>
  ),
  formula: ({ c, set, columns }) => (
    <section className="field">
      <h3>المعادلة</h3>
      <div className="rule">
        <div className="rule-row">
          <ColumnField label="العمود الأول" columns={columns} value={c.a} onChange={(a) => set({ a })} />
          <Select aria-label="العملية" value={c.op} options={[['add', 'زائد'], ['sub', 'ناقص'], ['mul', 'ضرب'], ['div', 'مقسوم على']]} onChange={(e) => set({ op: e.target.value })} />
          <Select aria-label="الطرف الثاني" value={c.with} options={[['column', 'عمود'], ['number', 'رقم ثابت']]} onChange={(e) => set({ with: e.target.value })} />
          {c.with === 'column'
            ? <ColumnField label="العمود الثاني" columns={columns} value={c.b} onChange={(b) => set({ b })} />
            : <input data-tokens aria-label="الرقم" inputMode="decimal" value={c.number} placeholder="0" onChange={(e) => set({ number: e.target.value })} />}
        </div>
        <label className="rule-row"><span>ثم اضرب الناتج في</span><input inputMode="decimal" value={c.times} onChange={(e) => set({ times: e.target.value })} /></label>
      </div>
      <p className="hint">للنسبة المئوية اضرب في 100. الاسم أعلاه هو اسم العمود الجديد.</p>
    </section>
  ),
  sort: ({ c, set, columns }) => (
    <div className="rule">
      <div className="rule-row">
        <ColumnField label="عمود الترتيب" columns={columns} value={c.column} onChange={(column) => set({ column })} />
        <Select aria-label="الاتجاه" value={c.direction} options={[['desc', 'من الأكبر'], ['asc', 'من الأصغر']]} onChange={(e) => set({ direction: e.target.value })} />
        <input data-tokens aria-label="عدد الصفوف" inputMode="numeric" value={c.limit} placeholder="كل الصفوف" onChange={(e) => set({ limit: e.target.value })} />
      </div>
      <p className="hint">اكتب رقماً مثل 10 لأخذ أول عشرة صفوف فقط.</p>
    </div>
  ),
  compare: ({ c, set, columns }) => (
    <>
      <ColumnsField label="صف لكل" columns={columns} value={c.by} onChange={(by) => set({ by })} />
      <section className="field">
        <h3>المقارنة</h3>
        <div className="rule">
          <div className="rule-row"><span>متوسط</span><ColumnField label="عمود القيمة" columns={columns} value={c.value} onChange={(value) => set({ value })} /></div>
          <div className="rule-row"><span>حسب</span><ColumnField label="عمود الفترة" columns={columns} value={c.period} onChange={(period) => set({ period })} /></div>
          <div className="rule-row"><span>من</span><input data-tokens aria-label="الفترة الأولى" dir="auto" value={c.from} placeholder="الأول" onChange={(e) => set({ from: e.target.value })} /><span>إلى</span><input data-tokens aria-label="الفترة الثانية" dir="auto" value={c.to} placeholder="الثالث" onChange={(e) => set({ to: e.target.value })} /></div>
        </div>
      </section>
    </>
  ),
  join: ({ c, set, columns, other, tables }) => (
    <>
      <TableField label="الجدول الثاني" tables={tables} value={c.other} onChange={(next) => set({ other: next })} />
      <section className="field">
        <h3>العمود المشترك</h3>
        <div className="rule"><div className="rule-row"><ColumnField label="عمود الجدول الأول" columns={columns} value={c.left} onChange={(left) => set({ left })} /><span>يساوي</span><ColumnField label="عمود الجدول الثاني" columns={other} value={c.right} onChange={(right) => set({ right })} /></div></div>
        <p className="hint">يبقى كل صف من الجدول الأول، وتضاف إليه أعمدة الصف المقابل من الثاني.</p>
      </section>
    </>
  ),
};

/** Source, place and columns of a table made from an API reply. The fields can be read from the service, then chosen. */
function ReplyForm({ agent, component, doc, c, set, single }) {
  const pid = useResources((s) => s.pid);
  const [read, setRead] = useState(null);
  const [busy, setBusy] = useState(false);
  const listId = useId();
  const calls = repliesFor(doc, agent);
  const call = calls.find((x) => x.component.id === c.table.id);
  const found = read?.id === c.table.id ? read.fields : [];
  const lists = found.filter((f) => f.list);
  const known = single ? found.filter((f) => !f.list).map((f) => f.path).slice(0, 40) : lists.find((f) => f.path === c.table.sheet)?.columns ?? [];
  const received = single && c.from !== 'reply'; // a text, whichever step wrote it
  const texts = single ? textSources(doc, agent, component) : [];
  const chosen = c.fields.map((f) => f.field);
  const place = (sheet) => set({ table: { ...c.table, sheet } });
  const load = async () => {
    setBusy(true);
    const fields = await readReply(pid, call.component);
    setBusy(false);
    if (!fields) return;
    setRead({ id: call.component.id, fields });
    // First time: take the first list with all its fields, which the user then trims.
    const first = fields.find((f) => f.list);
    if (!single && !c.fields.length && first) set({ table: { ...c.table, sheet: first.path }, fields: first.columns.slice(0, 50).map((field) => ({ field, name: '' })) });
  };
  const toggle = (field) => set({ fields: chosen.includes(field) ? c.fields.filter((f) => f.field !== field) : [...c.fields, { field, name: '' }] });
  return (
    <>
      {single && (
        <Field label="المصدر">
          {(id) => <Select id={id} value={c.from} options={[['received', 'النص الذي استلمه الوكيل'], ['step', 'نص من خطوة سابقة'], ['reply', 'رد من API']]} onChange={(e) => set({ from: e.target.value, table: { id: e.target.value === 'step' ? texts.at(-1)?.id ?? '' : '', sheet: '' } })} />}
        </Field>
      )}
      {single && c.from === 'step' && (
        <Field label="الخطوة" hint={texts.length ? undefined : 'لا توجد خطوة سابقة لها نص. اربط هذا الوكيل بوكيل قبله.'}>
          {(id) => <Select id={id} value={texts.some((t) => t.id === c.table.id) ? c.table.id : ''} empty={c.table.id ? 'الخطوة السابقة لم تعد متاحة' : 'اختر الخطوة'} options={texts.map((t) => [t.id, named(t.label)])} onChange={(e) => set({ table: { id: e.target.value, sheet: '' } })} />}
        </Field>
      )}
      {received && (
        <Field label="نص مثال بصيغة JSON" hint="للتجربة هنا وفي الاختبار الآمن، لأنه لا يستخدم نموذجاً حقيقياً. في التشغيل الفعلي يُقرأ النص المستلم. اطلب من الوكيل السابق أن يكتب نتيجته بصيغة JSON.">
          {(id) => <textarea id={id} className="code" dir="ltr" rows={4} maxLength={20000} spellCheck={false} value={c.sample} placeholder={'{ "name": "سعد", "score": 90 }'} onChange={(e) => set({ sample: e.target.value })} />}
        </Field>
      )}
      {!received && <Field label="مصدر الرد" hint={calls.length ? undefined : 'لا يوجد رد لقراءته بعد. أضف مكوّن «جلب من API» إلى هذا الوكيل أو إلى وكيل يسبقه.'}>
        {(id) => <Select id={id} value={call ? c.table.id : ''} empty={c.table.id ? 'المصدر السابق لم يعد متاحاً' : 'اختر مصدر الرد'} options={calls.map((x) => [x.component.id, x.label])} onChange={(e) => set({ table: { id: e.target.value, sheet: '' } })} />}
      </Field>}
      {!received && call && <button type="button" className="btn small" disabled={busy || !call.component.config.url.trim()} onClick={load}><Icon name={busy ? 'spinner' : 'cloud-arrow-down'} spin={busy} /> اقرأ الحقول من الخدمة</button>}
      {!single && <Field label="مكان القائمة في الرد" hint="مثل data أو result.orders. اتركه فارغاً إن كان الرد كله قائمة.">
        {(id) => <><input id={id} dir="ltr" maxLength={300} list={listId} value={c.table.sheet} placeholder="data" onChange={(e) => place(e.target.value)} /><datalist id={listId}>{lists.map((f) => <option key={f.path} value={f.path} />)}</datalist></>}
      </Field>}
      {!received && known.length > 0 && (
        <div className="chips" aria-label="حقول السجل">
          {known.map((f) => <button key={f} type="button" className={`chip pick ${chosen.includes(f) ? 'on' : ''}`} aria-pressed={chosen.includes(f)} onClick={() => toggle(f)}><bdi dir="ltr">{f}</bdi></button>)}
        </div>
      )}
      <Rows title={single ? 'الحقول المطلوبة' : 'أعمدة الجدول'} items={c.fields} blank={{ field: '', name: '' }} max={50} addLabel={single ? 'حقل آخر' : 'عمود آخر'} onChange={(fields) => set({ fields })}>
        {(f, change, remove) => (
          <div className="rule-row">
            <input aria-label="الحقل في الرد" dir="ltr" maxLength={300} value={f.field} placeholder={single ? 'user.name' : 'first_name'} onChange={(e) => change({ ...f, field: e.target.value })} />
            <input aria-label="اسم العمود" dir="auto" maxLength={120} value={f.name} placeholder={f.field ? `اسم العمود: ${f.field}` : 'اسم العمود'} onChange={(e) => change({ ...f, name: e.target.value })} />
            {remove}
          </div>
        )}
      </Rows>
    </>
  );
}

/** The server names a nameless column in Arabic, so in another language the column gets its name here, and follows the measure until the user names it. */
const inEnglish = { rows: 'Rows', distinct: 'Distinct', percent: 'Percent', sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' };
const autoName = (m) => (LANG === 'ar' ? '' : `${inEnglish[m.measure]}${needsColumn({ ...m, subject: 'table' }) && m.column ? ` ${m.column}` : ''}`);
const withName = (before, next) => (LANG !== 'ar' && (!before.name || before.name === autoName(before)) ? { ...next, name: autoName(next) } : next);

export function DataForm({ agent, component, onChange }) {
  const doc = useEditor((s) => s.doc);
  const files = useResources((s) => s.files) ?? NONE;
  const { config: c, type } = component;
  const tables = tablesFor(doc, files, agent, component.id);
  const Form = FORMS[type];
  return (
    <>
      <Field label={type === 'formula' ? 'اسم العمود الجديد' : 'اسم النتيجة'} hint="بهذا الاسم تظهر النتيجة في التقرير، وتختارها بقية المكونات والشروط.">
        {(id) => <input id={id} dir="auto" maxLength={120} value={c.name} onChange={(e) => onChange({ name: e.target.value })} />}
      </Field>
      {type === 'rows' || type === 'extract' ? <ReplyForm agent={agent} component={component} doc={doc} c={c} set={onChange} single={type === 'extract'} />
        : type === 'template' ? <TemplateForm agent={agent} component={component} c={c} set={onChange} tables={tables} columnsOf={(ref) => columnsAtDesign(doc, ref, files)} /> : (
        <>
          <TableField label={type === 'join' ? 'الجدول الأول' : 'الجدول'} tables={tables} value={c.table} onChange={(table) => onChange({ table })} />
          <Form c={c} set={onChange} tables={tables} columns={columnsAtDesign(doc, c.table, files)} other={c.other ? columnsAtDesign(doc, c.other, files) : NONE} />
        </>
      )}
    </>
  );
}
