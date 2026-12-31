import { executionOrder, INPUT_ID, nodesOf, REPORT_ID, sourceName } from '@domain/graph.js';
import { useState } from 'react';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { Dialog, Field } from '../lib/ui.jsx';
import { outletOf, outletsOf } from './branches.js';
import { useEditor } from './store.js';

/** Where a new agent plugs in when the user did not say: after the selected card, else at the end. */
export function defaultSource(doc, selected) {
  if (selected.length === 1 && selected[0] !== REPORT_ID) return selected[0] === INPUT_ID ? INPUT_ID : outletOf(doc, selected[0]);
  const last = executionOrder(nodesOf(doc)).at(-1);
  return last ? outletOf(doc, last) : INPUT_ID;
}

export function AddAgentDialog({ request, project }) {
  const { agentTemplates } = useConfig();
  const doc = useEditor((s) => s.doc);
  const { openAdd, addAgent, addCondition } = useEditor.getState();
  const [choice, setChoice] = useState({ model: project.defaultModel, effort: project.defaultEffort, via: 'project' });
  const [source, setSource] = useState(request.sources[0] ?? '');
  const fixed = Boolean(request.target || request.position);
  const nameOf = (s) => sourceName(doc, s);
  const place = fixed ? request : { sources: [source] };
  const where = request.target && request.target !== REPORT_ID
    ? (request.sources.length ? `بين «${nameOf(request.sources[0])}» و«${nameOf(request.target)}».` : `قبل «${nameOf(request.target)}».`)
    : `بعد «${nameOf(request.sources[0])}».`;

  return (
    <Dialog wide title="إضافة وكيل أو شرط" onClose={() => openAdd(null)}>
      {fixed ? <p className="muted">{where}</p> : (
        <Field label="يستقبل من">
          {(id) => (
            <select id={id} value={source} onChange={(e) => setSource(e.target.value)}>
              {[INPUT_ID, ...outletsOf(doc)].map((s) => <option key={s} value={s}>{nameOf(s)}</option>)}
            </select>
          )}
        </Field>
      )}
      <button type="button" className="component-row" onClick={() => addCondition(place)}>
        <span className="node-icon kind-condition"><Icon name="branch" /></span>
        <span>شرط ومسارات<small>يختار الوكيل التالي حسب النتيجة أو حسب قرارك</small></span>
      </button>
      <ModelPicker {...choice} onChange={(p) => setChoice((c) => ({ ...c, ...p }))} />
      <h3>اختر نوع الوكيل</h3>
      <ul className="templates">
        {agentTemplates.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => addAgent({ template: t, ...choice }, place)}>
              <span className="node-icon"><Icon name={t.icon} /></span>
              <span><strong>{t.name}</strong><small>{t.role || 'ابدأ من وكيل فارغ واكتب تعليماته بنفسك'}</small></span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
