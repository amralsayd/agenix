import { setTimeout as sleep } from 'node:timers/promises';
import { invalid } from '../domain/errors.js';
import { isShaped, sampleRows, writeOutput } from '../domain/output.js';

const NOTICE = 'نص تجريبي من المزوّد البديل. الأرقام المحسوبة صحيحة، أما الشرح والتوصيات فتحتاج إلى نموذج حقيقي.';
const brief = (text, max = 180) => {
  const flat = text.replace(NOTICE, '').replace(/^Trial text from the stand-in\.[^\n]*/, '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
};

const TOP = 5;
function describe({ output }) {
  if (output.type === 'table') {
    const line = (r) => `  • ${output.columns.map((c, i) => `${c}: ${r[i] ?? 'غير متاح'}`).join('، ')}`;
    return [`- «${output.name}» (عدد الصفوف ${output.rowCount})${output.rowCount > TOP ? `، وأولها:` : ':'}`, ...output.rows.slice(0, TOP).map(line)].join('\n');
  }
  if (output.type === 'folder') return `- المجلد «${output.name}»: عدد الصور ${output.files.length}`;
  if (output.type === 'text') return `- «${output.name}»:\n${output.text}`;
  if (output.type === 'files') {
    return output.files.map((f) => {
      if (f.sheets) return f.sheets.map((s) => `- جدول «${s.name}»: عدد الصفوف ${s.rowCount}، والأعمدة: ${s.columns.join('، ')}`).join('\n');
      return `- ملف «${f.name}»${f.text ? `: ${brief(f.text)}` : ''}`;
    }).join('\n');
  }
  if (output.type === 'web') return `- صفحة «${output.title || output.url}»: ${brief(output.text)}`;
  return output.sent
    ? `- رد الخدمة (${output.response.status}): ${brief(output.response.text)}`
    : `- طلب جاهز للإرسال: ${output.request.method} ${output.request.url}`;
}

/** Works without a key or network. Its text only proves that data and links reach the right agent. */
export async function* write({ agent, received, results }, { delay = 18, say = (x) => x } = {}) {
  if (agent.systemPrompt.includes('[[fail]]')) throw invalid('فشل مقصود: التعليمات تحوي [[fail]].');
  if (isShaped(agent)) { yield writeOutput(agent, sampleRows(agent)); return; }
  const lines = (list) => list.join('\n').split('\n').map((l) => say(l)).join('\n');
  const parts = [say(NOTICE)];
  if (agent.role) parts.push(say(`المهمة: ${agent.role}`));
  if (received.length) parts.push(say(`وصل إليه:\n{0}`).replace('{0}', () => lines(received.map((r) => `- من «${r.name}»: ${brief(r.text) || 'بلا نص'}`))));
  if (results.length) parts.push(say(`البيانات:\n{0}`).replace('{0}', () => lines(results.map(describe))));
  if (agent.expectedOutput) parts.push(say(`المخرج المتوقع منه: ${agent.expectedOutput}`));
  const text = parts.join('\n\n');
  for (const word of text.match(/\S+\s*/g)) {
    if (delay) await sleep(delay);
    yield word;
  }
}
