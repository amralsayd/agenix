// What can start a workflow by itself. Shared by the server and the web client.
export const TRIGGERS = {
  webhook: { name: 'رابط يستقبل بيانات', icon: 'plug', detail: 'Webhook', description: 'رابط خاص تستدعيه أي خدمة، فتبدأ الآلية بالبيانات التي أرسلتها' },
  schedule: { name: 'موعد متكرر', icon: 'clock', detail: 'Schedule', description: 'تبدأ الآلية وحدها كل مدة، أو كل يوم في وقت تحدده' },
  telegram: { name: 'رسالة Telegram', icon: 'telegram', channel: true, description: 'تبدأ عند وصول رسالة إلى البوت. لا تحتاج رابطاً عاماً' },
  whatsapp: { name: 'رسالة WhatsApp', icon: 'whatsapp', channel: true, hook: true, description: 'تبدأ عند وصول رسالة إلى رقم WhatsApp Business' },
  messenger: { name: 'رسالة Messenger', icon: 'messenger', channel: true, hook: true, description: 'تبدأ عند وصول رسالة إلى صفحتك في Facebook' },
  workflow: { name: 'انتهاء آلية أخرى', icon: 'branch', detail: 'Event', description: 'تبدأ عندما تكتمل آلية في هذا المشروع أو تفشل، وتستلم نتيجتها' },
};
/** Triggers that are reached from outside through an address of their own. */
export const hasHook = (kind) => kind === 'webhook' || Boolean(TRIGGERS[kind].hook);
export const AUTHS = {
  apiKey: { name: 'مفتاح API', detail: 'X-API-Key' },
  oauth: { name: 'رمز OAuth 2.0 مؤقت', detail: 'Client Credentials' },
};
export const DAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const message = (channel, from) => JSON.stringify({ channel, from, name: 'سارة', text: 'أين وصل طلبي رقم 1042؟', messageId: 'm-1', at: '2026-01-01T09:00:00.000Z' }, null, 2);
const SAMPLES = {
  webhook: JSON.stringify({ id: 1042, customer: 'سارة', status: 'late', total: 350 }, null, 2),
  schedule: JSON.stringify({ at: '2026-01-01T09:00:00.000Z' }, null, 2),
  telegram: message('telegram', '123456789'), whatsapp: message('whatsapp', '9665XXXXXXXX'), messenger: message('messenger', '7012345678901234'),
  workflow: JSON.stringify({ workflow: 'اسم الآلية', state: 'done', output: 'نص آخر نتيجة', at: '2026-01-01T09:00:00.000Z' }, null, 2),
};

export const newTrigger = (kind) => ({
  kind, name: TRIGGERS[kind].name, enabled: false, mode: 'live', external: false, perDay: 100, connectionId: null, sample: SAMPLES[kind],
  settings: { webhook: { auth: 'apiKey', result: false }, schedule: { every: 'day', minutes: 60, time: '09:00', days: [], zone: '' }, workflow: { workflowId: '', when: 'done' } }[kind] ?? {},
});

export function triggerMissing({ kind, name, connectionId, settings: s }, wid) {
  if (!name.trim()) return 'الاسم فارغ';
  if (TRIGGERS[kind].channel && !connectionId) return 'لم يُختر الاتصال';
  if (kind === 'schedule' && s.every === 'minutes' && !(s.minutes >= 5)) return 'أقل مدة هي 5 دقائق';
  if (kind === 'schedule' && s.every === 'week' && !s.days.length) return 'لم يُختر يوم';
  if (kind === 'workflow' && !s.workflowId) return 'لم تُختر الآلية';
  if (kind === 'workflow' && s.workflowId === wid) return 'لا تبدأ الآلية من انتهائها هي نفسها';
  return null;
}
export function describeTrigger({ kind, settings: s }) {
  if (kind !== 'schedule') return TRIGGERS[kind].name;
  return s.every === 'minutes' ? `كل ${s.minutes} دقيقة` : s.every === 'day' ? `كل يوم الساعة ${s.time}` : `${s.days.map((d) => DAYS[d]).join('، ')} الساعة ${s.time}`;
}

/** The local day and time in a zone: { day: '2026-01-31', weekday: 6, time: '09:05' }. */
export function localTime(date, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: zone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map((x) => [x.type, x.value]));
  const day = `${p.year}-${p.month}-${p.day}`;
  return { day, weekday: new Date(`${day}T00:00:00Z`).getUTCDay(), time: `${p.hour}:${p.minute}` };
}
/** Whether a schedule should start now. `last` is when it last started, or was turned on. */
export function isDue({ every, minutes, time, days, zone }, last, now) {
  if (every === 'minutes') return now - last >= minutes * 60_000;
  const here = localTime(now, zone);
  return here.time === time && (every === 'day' || days.includes(here.weekday)) && localTime(last, zone).day + localTime(last, zone).time !== here.day + here.time;
}

/** A field inside JSON by its path: «order.items.0.name». Undefined when it is not there. */
export const readPath = (value, path) => path.split('.').reduce((v, key) => (v !== null && typeof v === 'object' && Object.hasOwn(v, key) ? v[key] : undefined), value);
/** Paths of the values in an example, for picking. */
export function pathsIn(text, max = 60) {
  let data;
  try { data = JSON.parse(text); } catch { return []; }
  const found = [];
  const walk = (v, path) => {
    if (found.length >= max) return;
    if (v === null || typeof v !== 'object') { if (path && !/[{}]/.test(path)) found.push(path); return; }
    if (Array.isArray(v) && path) found.push(path);
    for (const [k, inner] of Object.entries(v).slice(0, Array.isArray(v) ? 1 : 50)) if (!k.includes('.')) walk(inner, path ? `${path}.${k}` : k);
  };
  walk(data, '');
  return found;
}
