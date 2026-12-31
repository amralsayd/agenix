import { WAYS } from '@domain/ai.js';
import { WayState } from './AiDialog.jsx';

const ABOUT = {
  bridge: 'من خلال Claude Code المسجَّل على جهازك. بلا مفتاح، وعلى حدود اشتراكك.',
  api: 'اتصال مباشر بمفتاحك، وتُدفع تكلفته من رصيده.',
};

/** How a project runs its agents. */
export function AiFields({ aiVia, sharedContext, aiTools, onChange }) {
  return (
    <>
      <fieldset className="field">
        <legend>كيف يعمل الذكاء الاصطناعي في هذا المشروع</legend>
        <div className="segments">
          {Object.entries(WAYS).map(([key, name]) => (
            <label key={key}>
              <input type="radio" name="ai-via" checked={aiVia === key} onChange={() => onChange({ aiVia: key })} />
              <span><strong>{name}</strong> <WayState via={key} /><small>{ABOUT[key]}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="field">
        <legend>ما يعرفه كل وكيل</legend>
        <label className="check-line">
          <input type="checkbox" checked={sharedContext} onChange={(e) => onChange({ sharedContext: e.target.checked })} />
          <span>سياق مشترك<small>يرى كل وكيل سير الآلية ونتائج كل من سبقه، لا المربوطين به فقط.</small></span>
        </label>
        <label className="check-line">
          <input type="checkbox" checked={aiTools} disabled={aiVia === 'api'} onChange={(e) => onChange({ aiTools: e.target.checked })} />
          <span>أدوات القراءة<small>{aiVia === 'api' ? 'تعمل مع agent-bridge فقط. مع المفتاح تُكتب النتائج السابقة داخل الطلب.' : 'يفتح الوكيل ملفات السياق ويبحث فيها، ومنها الجداول كاملة إذا سمحت بإرسالها. قراءة فقط.'}</small></span>
        </label>
      </fieldset>
    </>
  );
}
