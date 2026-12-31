import { choosers } from '@domain/run.js';
import { EFFORT_LABELS, useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';

function Pair({ name, node, models, disabled, onChange }) {
  const model = models.find((m) => m.id === node.model);
  const efforts = model?.efforts ?? [];
  return (
    <>
      <select aria-label={`نموذج ${name}`} value={model?.id ?? ''} disabled={disabled} onChange={(e) => onChange({ model: e.target.value })}>
        {!model && <option value="" disabled>نماذج مختلفة</option>}
        {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      <select aria-label={`جهد ${name}`} value={efforts.includes(node.effort) ? node.effort : ''} disabled={disabled || !efforts.length} onChange={(e) => onChange({ effort: e.target.value })}>
        {!efforts.includes(node.effort) && <option value="" disabled>{efforts.length ? 'مختلف' : 'لا ينطبق'}</option>}
        {efforts.map((e) => <option key={e} value={e}>{EFFORT_LABELS[e]}</option>)}
      </select>
    </>
  );
}

/** Model and effort of every card, for this run only. `onChange` gets [id] and what changed. */
export function RunModels({ workflow, run, onChange, onReset }) {
  const { models } = useConfig();
  const nodes = choosers(workflow);
  const free = nodes.filter((n) => !run || run.steps[n.id].status !== 'running');
  const same = (key) => (free.every((n) => n[key] === free[0]?.[key]) ? free[0]?.[key] : '');
  return (
    <details className="run-models">
      <summary><Icon name="brain" /> النموذج والجهد لهذا التشغيل {(onReset || run?.replaced) && <span className="muted">(يختلف عن التصميم)</span>}</summary>
      <p className="hint">يسري على هذا التشغيل فقط، ولا يغيّر التصميم. {run ? 'من لم يبدأ يعمل باختيارك الجديد، ومن اكتمل يستخدمه عند إعادة تنفيذه.' : 'يمكنك تغييره أيضاً بعد البدء.'}</p>
      <ul>
        {nodes.length > 1 && !run && <li><strong>الكل</strong><Pair name="الكل" node={{ model: same('model'), effort: same('effort') }} models={models.filter((m) => m.external || nodes.every((n) => !n.branches))} onChange={(patch) => onChange(nodes.map((n) => n.id), patch)} /></li>}
        {nodes.map((n) => <li key={n.id}><span dir="auto">{n.name}</span><Pair name={n.name} node={n} models={n.branches ? models.filter((m) => m.external) : models} disabled={!free.includes(n)} onChange={(patch) => onChange([n.id], patch)} /></li>)}
      </ul>
      {onReset && <button type="button" className="btn small" onClick={onReset}><Icon name="rotate-left" /> كما في التصميم</button>}
    </details>
  );
}
