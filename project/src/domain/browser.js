// Steps on a web page, in the user's words. Shared by the server and the web client.
export const PAGE_STEPS = {
  click: { name: 'اضغط على', icon: 'pointer', target: 'نص الزر أو الرابط' },
  type: { name: 'اكتب في', icon: 'pen-nib', target: 'اسم الحقل', value: 'النص' },
  select: { name: 'اختر من', icon: 'list-check', target: 'اسم القائمة', value: 'الخيار' },
  press: { name: 'اضغط مفتاح', icon: 'terminal', value: 'Enter' },
  scroll: { name: 'مرّر للأسفل', icon: 'chevron-down', value: 'عدد الشاشات' },
  wait: { name: 'انتظر', icon: 'clock', target: 'ظهور نص (اختياري)', value: 'أو عدد الثواني' },
};
const nameOf = (target) => (/^css:/i.test(target.trim()) ? 'عنصر محدد في الصفحة' : `«${target.trim()}»`);
export function describeStep({ do: kind, target, value }) {
  switch (kind) {
    case 'type': return `اكتب في ${nameOf(target)}: ${value}`;
    case 'select': return `اختر من ${nameOf(target)}: ${value}`;
    case 'press': return `اضغط مفتاح ${value.trim() || 'Enter'}`;
    case 'scroll': return `مرّر للأسفل (${Number(value) || 1})`;
    case 'wait': return target.trim() ? `انتظر ظهور ${nameOf(target)}` : `انتظر ${Number(value) || 1} ث`;
    default: return `اضغط على ${nameOf(target)}`;
  }
}
/** The agent decides the steps while it works: `self` is { task, sites, max, goOn }. It only looks around, and never sends. */
export const bySelf = (component) => component.type === 'browser' && Boolean(component.config.self);
export const NEW_SELF = { task: '', sites: [], max: 20, goOn: false };
export const SELF_STEPS = { min: 5, max: 40 };
/** A site as the user may write it: a name, or any address in it. Empty when it is neither. */
export const siteOf = (text) => { const t = text.trim(); return (t && URL.parse(/^https?:\/\//i.test(t) ? t : `https://${t}`)?.hostname.toLowerCase().replace(/^(www|m)\./, '')) || ''; };
export const inSites = (host, sites) => sites.some((s) => { const h = host.toLowerCase(); return h === s || h.endsWith(`.${s}`); });

export function browserMissing({ url, steps, text, list, values, images, self }) {
  if (!url.trim()) return 'الرابط فارغ';
  if (self) return !self.task.trim() ? 'لم تُكتب مهمة التصفح' : self.sites.some((s) => !siteOf(s)) ? 'اسم موقع غير صحيح' : null;
  const open = steps.findIndex((s) => (['click', 'type', 'select'].includes(s.do) && !s.target.trim()) || (s.do === 'select' && !s.value.trim()));
  if (open >= 0) return `الخطوة ${open + 1} غير مكتملة`;
  const columns = [...values, ...(list?.columns ?? [])];
  if (columns.some((c) => !c.name.trim())) return 'قيمة بلا اسم';
  if (list && !list.columns.length) return 'لم تُختر أعمدة القائمة';
  if ([values, list?.columns ?? []].some((g) => new Set(g.map((c) => c.name.trim())).size < g.length)) return 'اسم مكرر بين القيم';
  return text || images || list || values.length ? null : 'لم يُحدد ما يُقرأ من الصفحة';
}
