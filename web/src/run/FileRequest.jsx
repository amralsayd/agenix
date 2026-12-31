import { ACCEPT, fileProblem, neededFrom } from '@domain/tables.js';
import { useState } from 'react';
import { FilesField } from '../components/FilesField.jsx';
import { Icon } from '../lib/icons.jsx';
import { ColumnMatch, propose, remember } from './ColumnMatch.jsx';
import { fileIcon, useResources } from '../lib/resources.js';

/** The run has reached an agent that needs files from the person running it. */
export function FileRequest({ agent, workflow, step, busy, onProvide }) {
  const files = useResources((s) => s.files) ?? [];
  const asks = agent.components.filter((c) => c.type === 'ask');
  const [given, setGiven] = useState(() => Object.fromEntries(asks.map((a) => [a.id, step.provided?.[a.id] ?? []])));
  const [mapping, setMapping] = useState(() => step.mapping ?? {});
  const metas = (ids) => ids.map((id) => files.find((f) => f.id === id)).filter(Boolean);
  const ready = asks.every((a) => !fileProblem(a.config, metas(given[a.id]), neededFrom(workflow, a.id), mapping[a.id]));
  const change = (ask) => (update) => {
    const before = given[ask.id];
    const next = update(before);
    const added = next.filter((id) => !before.includes(id));
    const chosen = !ask.config.multiple && added.length ? added : next;
    setGiven((old) => ({ ...old, [ask.id]: chosen }));
    // A just uploaded file is already in the store, though not yet in this render.
    const found = chosen.map((id) => (useResources.getState().files ?? []).find((f) => f.id === id)).filter(Boolean);
    setMapping((old) => ({ ...old, [ask.id]: ask.config.accept === 'image' || !found.length ? [] : propose(ask.id, found, neededFrom(workflow, ask.id)) }));
  };
  const submit = () => {
    for (const a of asks) remember(a.id, mapping[a.id]);
    onProvide(agent.id, { files: given, mapping: Object.fromEntries(asks.map((a) => [a.id, mapping[a.id] ?? []])) });
  };
  return (
    <div className="stack">
      {asks.map((ask) => {
        const { config } = ask;
        const needs = neededFrom(workflow, ask.id);
        const columns = [...new Set(needs.flatMap((n) => n.columns))];
        const chosen = given[ask.id];
        const problem = chosen.length > 0 && fileProblem(config, metas(chosen), needs, mapping[ask.id]);
        const matching = (mapping[ask.id] ?? []).length > 0 && metas(chosen).some((f) => f.sheets);
        const samples = metas(config.sampleIds).filter((f) => !chosen.includes(f.id));
        return (
          <section key={ask.id} className="field ask" aria-label={config.label}>
            <h3><Icon name="file-arrow-up" /> {config.label}{!config.required && ' (اختياري)'}</h3>
            {config.hint && <p dir="auto">{config.hint}</p>}
            <p className="hint">النوع: {ACCEPT[config.accept]}.{columns.length > 0 && ` الأعمدة المطلوبة: ${columns.join('، ')}.`}</p>
            <FilesField fileIds={chosen} multiple={config.multiple} accept={config.accept} onChange={change(ask)} />
            {matching && <ColumnMatch files={metas(chosen)} needs={needs} mapping={mapping[ask.id]} onChange={(next) => setMapping((old) => ({ ...old, [ask.id]: next }))} />}
            {problem && !matching && <p className="verdict error" role="alert"><Icon name="circle-xmark" /> <span>{problem}</span></p>}
            {samples.length > 0 && (
              <div className="samples">
                <span className="hint">ليس لديك ملف؟ جرّب بمثال:</span>
                {samples.map((f) => <button key={f.id} type="button" className="btn small" onClick={() => change(ask)((old) => [...old, f.id])}><Icon name={fileIcon(f)} /> <bdi>{f.name}</bdi></button>)}
              </div>
            )}
          </section>
        );
      })}
      <button className="btn primary" disabled={busy || !ready} onClick={submit}><Icon name="play" /> متابعة التشغيل</button>
    </div>
  );
}
