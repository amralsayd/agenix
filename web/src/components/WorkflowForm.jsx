import { linkOf } from '@domain/script.js';
import { ACCEPT, fileSources } from '@domain/tables.js';
import { TOKENS } from '@domain/templates.js';
import { useEffect } from 'react';
import { useEditor } from '../canvas/store.js';
import { useLoad } from '../lib/api.js';
import { named } from '../lib/i18n.js';
import { Icon } from '../lib/icons.jsx';
import { Link } from '../lib/router.jsx';
import { Field, LoadState } from '../lib/ui.jsx';
import { ValueBar } from './ValueBar.jsx';

const HANDS = { text: 'نص', table: 'جدول', folder: 'ملفات في مجلد، مع نص' };
const shapeOf = ({ output, columns }) => ({ output, columns: columns.slice(0, 50) });
const same = (a, b) => a.output === b.output && a.columns.join('|') === b.columns.join('|');

/** Which workflow works here, what it starts with, and where the files it asks for come from. */
export function WorkflowForm({ agent, component, onChange }) {
  const doc = useEditor((s) => s.doc);
  const url = useEditor((s) => s.url);
  const { patchAgents } = useEditor.getState();
  const { data: all, reload, ...state } = useLoad(`${url}/linkable`);
  const { config: c } = component;
  const used = all?.find((w) => w.id === c.workflowId);
  // It may have been edited since it was chosen here; what follows reads what it hands over now.
  useEffect(() => { if (used && !same(shapeOf(used), c)) onChange(shapeOf(used)); }, [used]);
  if (!all) return <LoadState {...state} reload={reload} />;

  const sources = fileSources(doc, agent, component);
  const pick = (id) => {
    const next = all.find((w) => w.id === id);
    const named0 = !c.name.trim() || c.name === 'نتيجة الآلية' || c.name === used?.name;
    onChange({
      workflowId: id, ...shapeOf(next), ...(named0 && { name: next.name }),
      // One request and one source leave nothing to choose.
      files: next.asks.length === 1 && sources.length === 1 ? [{ ask: next.asks[0].id, table: { id: sources[0].id, sheet: '' } }] : [],
    });
  };
  const send = (ask, id) => onChange({ files: [...c.files.filter((f) => f.ask !== ask), ...(id ? [{ ask, table: { id, sheet: '' } }] : [])] });
  const replaces = agent.by === 'workflow';
  if (!all.length) return <p className="note"><Icon name="sitemap" /> <span>لا توجد آلية أخرى في هذا المشروع بعد. أنشئ آلية ثانية، ثم اربطها من هنا.</span></p>;
  return (
    <>
      <Field label="الآلية" hint={used?.description || undefined}>
        {(id) => (
          <select id={id} value={used ? c.workflowId : ''} onChange={(e) => pick(e.target.value)}>
            <option value="" disabled>{c.workflowId ? 'الآلية السابقة حُذفت، اختر غيرها' : 'اختر الآلية'}</option>
            {all.map((w) => <option key={w.id} value={w.id} disabled={Boolean(w.problem)}>{w.name}{w.problem && ` (${w.problem})`}</option>)}
          </select>
        )}
      </Field>
      {used && (
        <>
          <p className="note"><Icon name="sitemap" /> <span>تُسلّم: {HANDS[used.output]}{used.output === 'table' && used.columns.length > 0 && <>، أعمدته <bdi>{used.columns.join('، ')}</bdi></>}. <Link to={url.replace(/[^/]+$/, used.id)}>فتح تصميمها</Link></span></p>
          <Field label="اسم الناتج" hint="تراه بهذا الاسم في الخطوات التالية.">{(id) => <input id={id} dir="auto" maxLength={120} value={c.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
          {used.takesInput ? (
            <>
              <Field label="المدخل الأولي الذي يُرسل إليها" hint="إذا تركته فارغاً تبدأ بالمدخل المكتوب في تصميمها.">
                {(id) => <textarea id={id} data-tokens rows={3} dir="auto" maxLength={20000} value={c.input} placeholder={`{{${named(TOKENS.received)}}}`} onChange={(e) => onChange({ input: e.target.value })} />}
              </Field>
              <ValueBar node={agent} component={component} />
            </>
          ) : <p className="hint">هذه الآلية لا تستخدم المدخل الأولي، فلا يُرسل إليها نص.</p>}
          {used.asks.length > 0 && (
            <section className="field">
              <h3>الملفات التي تطلبها</h3>
              {used.asks.map((ask) => (
                <Field key={ask.id} label={`${ask.label} (${ACCEPT[ask.accept]})`}>
                  {(id) => (
                    <select id={id} value={c.files.find((f) => f.ask === ask.id && sources.some((s) => s.id === f.table.id))?.table.id ?? ''} onChange={(e) => send(ask.id, e.target.value)}>
                      <option value="">تطلبه من المشغّل أثناء التشغيل</option>
                      {sources.map((s) => <option key={s.id} value={s.id}>{s.agent}: {s.label}</option>)}
                    </select>
                  )}
                </Field>
              ))}
              {!sources.length && <p className="hint">لإرسال ملف من هنا، أضف قبل هذه الخطوة مكوّن «إدراج ملف» أو خطوة تحفظ ملفات.</p>}
            </section>
          )}
          {linkOf(agent)?.id === component.id && <label className="check"><input type="checkbox" checked={replaces} onChange={() => patchAgents([agent.id], { by: replaces ? 'model' : 'workflow' })} /> <span>نتيجة الآلية هي نتيجة هذا الوكيل كما هي، بلا نموذج إضافي</span></label>}
          <p className="hint">تعمل بآخر تصميم محفوظ لها، ولها تشغيلها وسجلها. إذا احتاجت موافقتك أو ملفاً منك يتوقف التشغيل هنا حتى تنهيه من شاشتها.</p>
        </>
      )}
    </>
  );
}
