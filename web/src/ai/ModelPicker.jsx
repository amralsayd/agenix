import { viaOf, WAYS } from '@domain/ai.js';
import { EFFORT_LABELS, useConfig, useProject } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { Field } from '../lib/ui.jsx';
import { openAi } from './AiDialog.jsx';

const price = (m) => `لكل مليون توكن: ${m.inputPerMTok}$ إدخال، ${m.outputPerMTok}$ إخراج`;

/**
 * Model and effort side by side and, inside a project, how the model is reached.
 * A value may be '' when several agents differ. `via` left out means the caller's choice covers a whole project.
 */
export function ModelPicker({ model, effort, via, projectVia, onChange, only }) {
  const { models: all, ways } = useConfig();
  const project = useProject();
  const models = only === 'external' ? all.filter((m) => m.external) : all;
  const current = models.find((m) => m.id === model);
  const efforts = current?.efforts ?? [];
  const way = projectVia ?? (via === '' ? null : viaOf({ via }, project));
  const hint = !current ? (only ? 'يحتاج هذا الشرط إلى نموذج Claude.' : 'الوكلاء المحددون يستخدمون نماذج مختلفة.')
    : `${current.description}.${current.external ? ` ${way === 'api' ? price(current) : way === 'bridge' ? 'يُحسب على حدود اشتراكك في Claude Code' : 'طرق التشغيل مختلفة'}. الجهد الأعلى يعني تفكيراً أعمق ووقتاً واستهلاكاً أكبر.` : ''}`;
  return (
    <div className="stack tight">
      <div className="field-row">
        <Field label="النموذج">
          {(id) => (
            <select id={id} value={model} onChange={(e) => onChange({ model: e.target.value })}>
              {!current && <option value="" disabled>{only ? 'اختر النموذج' : 'نماذج مختلفة'}</option>}
              {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          )}
        </Field>
        <Field label="الجهد">
          {(id) => (
            <select id={id} value={efforts.length ? effort : ''} disabled={!efforts.length} onChange={(e) => onChange({ effort: e.target.value })}>
              {(!efforts.length || !effort) && <option value="" disabled>{efforts.length ? 'مختلف' : 'لا ينطبق'}</option>}
              {efforts.map((e) => <option key={e} value={e}>{EFFORT_LABELS[e]}</option>)}
            </select>
          )}
        </Field>
      </div>
      {current?.external && via !== undefined && (
        <Field label="طريقة التشغيل">
          {(id) => (
            <select id={id} value={via} onChange={(e) => onChange({ via: e.target.value })}>
              {via === '' && <option value="" disabled>طرق مختلفة</option>}
              <option value="project">حسب إعداد المشروع ({WAYS[viaOf({}, project)]})</option>
              {Object.entries(WAYS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          )}
        </Field>
      )}
      <p className="hint">{hint}</p>
      {current?.external && <p className="hint external"><Icon name="cloud" /> <span>تُرسل بياناته إلى Anthropic خارج جهازك.{current.note && ` ${current.note}.`}</span></p>}
      {current?.external && way && !ways[way].ready && <button type="button" className="btn small" onClick={openAi}><Icon name="plug" /> {WAYS[way]} غير جاهز. كيف أشغّله؟</button>}
    </div>
  );
}
