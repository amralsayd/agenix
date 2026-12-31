import { useState } from 'react';
import { AI_DEFAULTS } from '@domain/ai.js';
import { AiFields } from '../ai/AiFields.jsx';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { Field } from '../lib/ui.jsx';

export const COLORS = [
  ['#2E6F63', 'أخضر'], ['#8A5A2B', 'بني'], ['#3F6212', 'زيتوني'],
  ['#9A3B2E', 'قرميدي'], ['#5B4B8A', 'بنفسجي'], ['#2F5D8A', 'أزرق'],
];
export const emptyProject = {
  name: '', description: '', color: COLORS[0][0], defaultModel: '', defaultEffort: 'medium', sharedInstructions: '', ...AI_DEFAULTS,
};

export function ProjectForm({ initial, submitLabel, onSubmit, full }) {
  const [form, setForm] = useState(() => Object.fromEntries(Object.keys(emptyProject).map((k) => [k, initial[k]])));
  const [busy, setBusy] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    await onSubmit(form);
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="stack">
      <Field label="اسم المشروع">
        {(id) => <input id={id} autoFocus={!full} required pattern=".*\S.*" maxLength={120} value={form.name} onChange={(e) => set({ name: e.target.value })} />}
      </Field>
      <Field label="الوصف (اختياري)">
        {(id) => <textarea id={id} rows={2} maxLength={1000} value={form.description} onChange={(e) => set({ description: e.target.value })} />}
      </Field>
      <fieldset className="field swatches">
        <legend>اللون</legend>
        {COLORS.map(([value, label]) => (
          <label key={value} title={label}>
            <input type="radio" name="color" aria-label={label} checked={form.color === value} onChange={() => set({ color: value })} />
            <span style={{ background: value }} />
          </label>
        ))}
      </fieldset>
      <AiFields {...form} onChange={set} />
      {full && (
        <>
          <div>
            <h3>الافتراضي للوكلاء الجدد</h3>
            <ModelPicker model={form.defaultModel} effort={form.defaultEffort} projectVia={form.aiVia}
              onChange={(p) => set({ ...(p.model && { defaultModel: p.model }), ...(p.effort && { defaultEffort: p.effort }) })} />
          </div>
          <Field label="تعليمات مشتركة" hint="تُضاف إلى تعليمات كل وكيل في هذا المشروع، مثل لغة الكتابة أو أسلوبها.">
            {(id) => <textarea id={id} rows={5} maxLength={20000} value={form.sharedInstructions} onChange={(e) => set({ sharedInstructions: e.target.value })} />}
          </Field>
        </>
      )}
      <div className="actions"><button className="btn primary" disabled={busy}>{submitLabel}</button></div>
    </form>
  );
}
