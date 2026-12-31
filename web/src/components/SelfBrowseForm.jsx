import { SELF_STEPS, siteOf } from '@domain/browser.js';
import { byTool } from '@domain/script.js';
import { isGivenLink, tokenFor } from '@domain/templates.js';
import { useState } from 'react';
import { useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { Field } from '../lib/ui.jsx';
import { ValueBar } from './ValueBar.jsx';

/** The designer says where to start and what is wanted; the agent does the rest during a live run. */
export function SelfBrowseForm({ agent, component, onChange }) {
  const { models } = useConfig();
  const { config } = component;
  const { self } = config;
  const given = isGivenLink(config.url);
  const start = given ? '' : siteOf(config.url.replace(/\{\{.*$/s, ''));
  const [others, setOthers] = useState(self.sites.join('\n'));
  const set = (patch) => onChange((c) => ({ self: { ...c.self, ...patch } }));
  const unable = byTool(agent) ? 'هذا الوكيل ينفّذه سكربت أو آلية أخرى. التصفح يحتاج وكيلاً يعمل بنموذج Claude.'
    : !models.find((m) => m.id === agent.model)?.external ? 'اختر لهذا الوكيل نموذج Claude، فالمزوّد البديل لا يستطيع التصفح في التشغيل الفعلي.' : null;
  return (
    <>
      {unable && <p className="note warn"><span>{unable}</span></p>}
      <Field label="المهمة" hint="اكتب ما تريده كما تطلبه من شخص: عمّا يبحث، وماذا يفتح، وأي صور يلتقط، ومتى ينتهي.">
        {(id) => <textarea id={id} rows={5} data-tokens dir="auto" autoFocus maxLength={10000} value={self.task} placeholder="ابحث عن المنتج، وافتح أول نتيجة مطابقة، واقرأ الاسم والسعر، والتقط صورة للصفحة واحفظ صورة المنتج." onChange={(e) => set({ task: e.target.value })} />}
      </Field>
      <Field label="يبدأ من الرابط">
        {(id) => <input id={id} data-tokens dir="ltr" inputMode="url" maxLength={4000} value={config.url} placeholder="https://example.com" onChange={(e) => onChange({ url: e.target.value })} />}
      </Field>
      <label className="check-line"><input type="checkbox" checked={given} onChange={(e) => onChange({ url: e.target.checked ? tokenFor('input') : '' })} /><span>الرابط يكتبه المشغّل عند كل تشغيل</span></label>
      <ValueBar node={agent} component={component} />
      <Field label="مواقع أخرى مسموح بها (اختياري)" hint={start ? `لا يخرج عن ${start} وعن المواقع المكتوبة هنا، موقع في كل سطر.` : 'لا يخرج عن موقع الرابط وعن المواقع المكتوبة هنا، موقع في كل سطر.'}>
        {(id) => <textarea id={id} rows={2} dir="ltr" value={others} placeholder="example.org" onChange={(e) => { setOthers(e.target.value); set({ sites: e.target.value.split(/[\n,،\s]+/).filter(Boolean).slice(0, 20) }); }} />}
      </Field>
      <Field label="أقصى عدد خطوات" hint="كل خطوة طلب واحد إلى Claude، فالحد يضبط الوقت والاستهلاك. البحث في موقع واحد يحتاج غالباً أقل من 15.">
        {(id) => <input id={id} type="number" min={SELF_STEPS.min} max={SELF_STEPS.max} defaultValue={self.max} onBlur={(e) => { e.target.value = self.max; }} onChange={(e) => set({ max: Math.min(SELF_STEPS.max, Math.max(SELF_STEPS.min, Math.round(Number(e.target.value)) || SELF_STEPS.min)) })} />}
      </Field>
      <label className="check-line"><input type="checkbox" checked={self.goOn} onChange={(e) => set({ goOn: e.target.checked })} /><span>إن تعذّر التصفح أكمل الآلية واذكر السبب</span></label>
      <Field label="اسم النتيجة" hint="تختارها به بقية المكونات، وتُحفظ الصور في مجلد بهذا الاسم.">{(id) => <input id={id} dir="auto" maxLength={120} value={config.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
      <ul className="hint">
        <li>تتابعه مباشرة في شاشة التشغيل، وتوقفه متى شئت.</li>
        <li>يقرأ ويبحث فقط: لا يشتري، ولا يرسل نماذج، ولا يسجّل دخولاً.</li>
        <li>نص الصفحات التي يفتحها يُرسل إلى Claude ليقرر خطوته.</li>
        <li>بعض المواقع تمنع التصفح الآلي، وعندها يتوقف ويذكر ذلك.</li>
        <li>الاختبار الآمن وزر «جرّب» يفتحان الصفحة الأولى فقط، بلا نموذج.</li>
      </ul>
    </>
  );
}
