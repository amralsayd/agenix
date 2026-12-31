import { viaOf } from '@domain/ai.js';
import { byTool } from '@domain/script.js';
import { useConfig, useProject } from '../lib/config.js';

const WHAT = {
  ask: ['محتوى الملف', 'أسماء الأعمدة وعدد الصفوف فقط'], files: ['محتوى الملفات', 'أسماء الأعمدة وعدد الصفوف فقط'], http: ['رد الخدمة', 'حالة الرد فقط'], mcp: ['رد الخدمة', 'حالة الرد فقط'], browser: ['ما جُلب من الصفحة', 'أن الصفحة قُرئت فقط'],
};
/** Raw content reaches a real model only by this choice. Shown where it means something. */
export function ShareField({ type: kind, agent, share, onChange }) {
  const { models } = useConfig();
  const project = useProject();
  if (byTool(agent) || !models.find((m) => m.id === agent.model)?.external) return null;
  const type = ['mcp', 'browser'].includes(kind) ? 'http' : kind;
  const [content, otherwise] = WHAT[kind];
  const whole = project.aiTools && viaOf(agent, project) === 'bridge';
  const later = project.sharedContext && type !== 'http' ? ' ويصل أيضاً إلى الوكلاء بعده ضمن السياق المشترك.' : '';
  return (
    <div className="field share">
      <label className="check-line"><input type="checkbox" checked={Boolean(share)} onChange={(e) => onChange(e.target.checked)} /> <span>إرسال {content} إلى Claude</span></label>
      <p className="hint">{!share
        ? `يصل إليه الآن ${otherwise}. نتائج أدوات البيانات تصله في كل الأحوال.`
        : `يُرسل خارج جهازك.${type === 'http' ? '' : whole ? ` يستطيع الوكيل قراءة الجدول كاملاً، والحساب الدقيق يبقى لأدوات البيانات.${later}` : ' من الجداول تُرسل أول 20 صفاً فقط، فاستخدم أدوات البيانات لحساب الملف كاملاً.'}`}</p>
    </div>
  );
}
