import { usableValues } from '@domain/tables.js';
import { INPUT_FIELD, TOKENS } from '@domain/templates.js';
import { pathsIn } from '@domain/triggers.js';
import { useRef } from 'react';
import { useEditor } from '../canvas/store.js';
import { named } from '../lib/i18n.js';
import { Icon } from '../lib/icons.jsx';
import { showToast } from '../lib/ui.jsx';
import { useTriggers } from '../triggers/useTriggers.js';

/** The field a value goes into: the last one the user was in. Fields that take values carry `data-tokens`. */
let last = null;
document.addEventListener('focusin', (e) => { if (e.target.dataset?.tokens) last = e.target; });

const TITLES = { result: 'نص الوكيل بعد أن تعتمده', received: 'ما وصل إلى هذا الوكيل ممن قبله', input: 'ما كُتب في المدخل الأولي' };

/**
 * The shared context, ready to place: what every earlier step wrote or brought. `base` lists the general values that
 * fit here. The server puts the real value in while the workflow runs.
 */
export function ValueBar({ node, component, base = ['received', 'input'] }) {
  const doc = useEditor((s) => s.doc);
  const bar = useRef(null);
  const triggers = useTriggers();
  // Fields of the event that starts the workflow, known from its example, or of JSON written as the first input.
  const fields = base.includes('input') ? [...new Set([...triggers.map((t) => t.sample), doc.input.text].flatMap((t) => pathsIn(t)))] : [];
  const values = usableValues(doc, node, component);
  const groups = [...new Set(values.map((v) => v.agent))].map((agent) => ({ agent, own: agent.id === node.id, items: values.filter((v) => v.agent === agent) }));
  const insert = (token) => {
    const around = bar.current.closest('.dialog-body, .side-panel');
    const all = [...around.querySelectorAll('[data-tokens]')];
    const field = all.includes(last) ? last : all.find((f) => f.tagName === 'TEXTAREA') ?? (all.length === 1 ? all[0] : null);
    if (!field) return showToast('ضع المؤشر في الحقل الذي تريد إدراج القيمة فيه أولاً.');
    field.focus();
    return document.execCommand('insertText', false, token);
  };
  const chip = (key, label, title, token) => <button key={key} type="button" className="chip pick" title={title} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(token)}><Icon name="plus" /> <span className="clip">{label}</span></button>;
  if (!base.length && !groups.length) return null;
  return (
    <div className="value-bar" ref={bar}>
      {base.length > 0 && <div className="token-bar"><span className="hint">أدرج قيمة:</span>{base.map((key) => chip(key, named(TOKENS[key]), TITLES[key], `{{${named(TOKENS[key])}}}`))}</div>}
      {fields.length > 0 && (
        <details className="fold">
          <summary><Icon name="bolt" /> بيانات الحدث ({fields.length})</summary>
          <div className="chips">{fields.map((path) => chip(path, <bdi dir="ltr">{path}</bdi>, `الحقل ${path} من البيانات التي بدأت بها الآلية`, `{{${named(INPUT_FIELD + path)}}}`))}</div>
        </details>
      )}
      {groups.length > 0 && (
        <details className="fold">
          <summary><Icon name="link" /> من الخطوات السابقة ({values.length})</summary>
          <div className="value-groups">
            {groups.map(({ agent, own, items }) => (
              <div key={agent.id} role="group" aria-label={agent.name}>
                <strong dir="auto">{own ? 'هذا الوكيل' : agent.name || 'وكيل بلا اسم'}</strong>
                <div className="chips">
                  {items.map((v) => chip(v.label, v.component ? named(v.label).slice(named(v.label).indexOf(': ') + 2) : v.column ?? 'المخرج', named(v.label), `{{${named(v.label)}}}`))}
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
