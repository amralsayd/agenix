import { formatCost } from '../lib/config.js';

export const STEP_STATUS = {
  pending: ['clock', 'لم يبدأ'], running: ['spinner', 'يعمل الآن'], input: ['file-arrow-up', 'ينتظر ملفاً منك'], awaiting: ['hand', 'ينتظر موافقتك'], linked: ['sitemap', 'ينتظر آلية أخرى'],
  done: ['circle-check', 'اكتمل'], skipped: ['ban', 'تم تجاوزه'], failed: ['circle-xmark', 'فشل'], stale: ['rotate-right', 'نتيجة قديمة'],
};
export const RUN_STATE = { ready: 'متوقف مؤقتاً', running: 'يعمل', input: 'ينتظر ملفاً منك', awaiting: 'ينتظر موافقتك', linked: 'ينتظر آلية أخرى', failed: 'توقف بسبب خطأ', done: 'اكتمل' };
export const MODES = {
  test: { icon: 'flask', name: 'اختبار آمن', hint: 'يطلب منك الملفات ويحسب فعلاً، لكنه يتجاوز الموافقات، ولا يستخدم Claude، ولا يرسل أي شيء.' },
  live: { icon: 'bolt', name: 'تشغيل فعلي', hint: 'يطلب منك الملفات، ويتوقف عند كل وكيل يحتاج موافقتك وكل شرط قراره لك، ويرسل الطلبات بعد اعتمادك فقط.' },
};
/** What the run has used so far, every attempt included. Null when no real model worked. */
export const runCost = (run) => {
  const used = Object.values(run.steps).flatMap((s) => s.attempts).filter((a) => a.cost != null);
  const total = (list) => list.reduce((sum, a) => sum + a.cost, 0);
  const plan = used.filter((a) => a.model.via === 'bridge');
  const paid = used.filter((a) => a.model.via !== 'bridge');
  return [paid.length && `التكلفة ${formatCost(total(paid))}`, plan.length && planCost(total(plan))].filter(Boolean).join('، و') || null;
};
/** Claude Code works within a plan; its figure only tells how much of it was used. */
export const planCost = (usd) => `من حدود اشتراكك ما يعادل ${formatCost(usd)}`;
export const costText = (attempt) => (attempt.model.via === 'bridge' ? planCost(attempt.cost) : `بتكلفة ${formatCost(attempt.cost)}`);
export const seconds = (ms) => `${(ms / 1000).toFixed(1)} ث`;
export const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB');
