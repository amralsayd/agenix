import { ALL_OPS, needsValue } from '@domain/conditions.js';

export const Select = ({ options, empty, ...props }) => (
  <select {...props}>{empty && <option value="" disabled>{empty}</option>}{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
);

/** A list when the columns are known; free text when the file only arrives while the workflow runs. */
export function ColumnField({ label, columns, value, onChange, empty = 'اختر العمود' }) {
  return columns.length
    ? <Select aria-label={label} value={value} empty={empty} options={[...new Set([...columns, ...(value ? [value] : [])])].map((c) => [c, c])} onChange={(e) => onChange(e.target.value)} />
    : <input aria-label={label} dir="auto" maxLength={300} value={value} placeholder="اسم العمود" onChange={(e) => onChange(e.target.value)} />;
}

/** One test on a row: column, comparison, value. */
export function TestFields({ name, columns, test, onChange, tokens }) {
  return (
    <>
      <ColumnField label={`عمود ${name}`} columns={columns} value={test.column} onChange={(column) => onChange({ ...test, column })} />
      <Select aria-label={`مقارنة ${name}`} value={test.op} options={Object.entries(ALL_OPS)} onChange={(e) => onChange({ ...test, op: e.target.value })} />
      {needsValue(test.op) && <input data-tokens={tokens} aria-label={`قيمة ${name}`} dir="auto" maxLength={1000} value={test.value} placeholder="القيمة" onChange={(e) => onChange({ ...test, value: e.target.value })} />}
    </>
  );
}
