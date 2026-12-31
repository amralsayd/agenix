// Names that are stored inside designs or become columns of data. They are read in both languages, so the build never translates this file.

/** How a value is written in a text, in the first way that is stored inside and any other way people may write it. */
export const VALUE_NAMES = { result: ['النتيجة', 'Result'], received: ['المستلم', 'Received'], input: ['المدخل الأولي', 'Initial input'] };
export const PREFIXES = { output: ['مخرج ', 'Output of '], part: ['ناتج ', 'Data of '] };

export const CHECK_COLUMNS = ['رقم الصف', 'العمود', 'القيمة', 'المشكلة'];
export const CHANGE_COLUMN = 'التغيّر';
export const LIST_COLUMN = 'القيمة';
/** What a measured column is called when it was given no name. */
export const MEASURE_COLUMNS = { rows: 'عدد الصفوف', distinct: 'عدد القيم المختلفة في', percent: 'نسبة الصفوف %', sum: 'مجموع', avg: 'متوسط', min: 'أصغر قيمة في', max: 'أكبر قيمة في' };
/** The column of a choice, when it is read as a table. */
export const CHOICE = 'الاختيار';
/** Kinds of components that carry no name of their own, so values are named after the kind. */
export const KIND_NAMES = [['جلب من API', 'Fetch from an API'], ['إرسال إلى API', 'Send to an API'], ['صفحة ويب', 'Web page'], ['ملفات ثابتة', 'Fixed files']];

/** Values may be written in either language; inside, each has one name. */
export const OTHER = [...Object.values(PREFIXES), VALUE_NAMES.input.map((n) => `${n}: `)];
export function canon(label) {
  const whole = Object.values(VALUE_NAMES).find(([, other]) => other === label);
  if (whole) return whole[0];
  const pair = OTHER.find(([, other]) => label.startsWith(other));
  return ofKind(pair ? pair[0] + label.slice(pair[1].length) : label, 1, 0);
}
/** Turns the kind of a component without a name at the end of a label from one language to the other. */
function ofKind(label, from, to) {
  if (!Object.values(PREFIXES).flat().some((p) => label.startsWith(p))) return label;
  const [, head, title, number = ''] = /^([\s\S]*: )([\s\S]*?)( \(\d+\))?$/.exec(label) ?? [];
  const kind = KIND_NAMES.find((k) => k[from] === title);
  return kind ? head + kind[to] + number : label;
}
/** The same name in the way `like` was written. */
export function alike(label, like) {
  if (canon(like) === like) return label;
  const whole = Object.values(VALUE_NAMES).find(([name]) => name === label);
  const pair = OTHER.find(([name]) => label.startsWith(name));
  return whole ? whole[1] : pair ? ofKind(pair[1] + label.slice(pair[0].length), 0, 1) : label;
}
