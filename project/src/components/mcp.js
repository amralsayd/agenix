import { sendsData } from '../domain/components.js';
import { invalid } from '../domain/errors.js';
import { familyOf, SERVICES } from '../domain/services.js';
import { bindSql, fillComponent, usedIn } from '../domain/templates.js';
import { callTool, runSql } from '../net/mcp.js';
import { redactor } from '../net/redact.js';
import { NEEDS_VALUES } from './run.js';

const MAX_SHOWN = 20_000;
const MAX_REPLY = 200_000;

export async function mcpAuth({ connections, pid }, connectionId, service) {
  const auth = await connections.credentials(pid, connectionId).catch((err) => { throw err.statusCode === 404 ? invalid('الاتصال المختار حُذف. اختر اتصالاً آخر.') : err; });
  if (!auth.connection.service || (service && familyOf(auth.connection.service) !== service)) throw invalid('الاتصال المختار لا يناسب هذا المكوّن. اختر اتصالاً آخر.');
  return auth;
}

const readable = (args) => JSON.stringify(Object.fromEntries(args.filter((a) => a.value.trim()).map((a) => {
  if (a.kind !== 'json') return [a.name, a.value];
  try { return [a.name, JSON.parse(a.value)]; } catch { throw invalid(`«${a.name}»: المحتوى ليس JSON صحيحاً.`); }
})), null, 2);

/** Rows as JSON that stays whole: when it is too long, the last rows are left out. */
function fitRows(rows) {
  let kept = rows;
  let text = JSON.stringify(kept, null, 2);
  while (text.length > MAX_REPLY && kept.length > 1) { kept = kept.slice(0, Math.max(1, Math.floor(kept.length * (MAX_REPLY / text.length) * 0.95))); text = JSON.stringify(kept, null, 2); }
  return { text, kept };
}

/** One call to a connected service. What it returns has the shape of an API reply, so every component that reads replies can read it. */
export async function runMcp(config, ctx) {
  const component = { type: 'mcp', config };
  const sends = sendsData(component);
  if (!ctx.values && !sends && usedIn(component).length) throw invalid(NEEDS_VALUES);
  const auth = await mcpAuth(ctx, config.connectionId, config.service);
  const { connection } = auth;
  const isDb = config.service === 'database';
  const filled = isDb ? bindSql(config.sql, ctx.values, connection.service === 'postgres' ? (n) => `$${n}` : () => '?') : fillComponent(component, ctx.values).config;
  const body = isDb ? [filled.sql, ...filled.params.map((p, i) => `[${i + 1}] ${p.label} = ${JSON.stringify(p.value)}`)].join('\n') : readable(filled.args);
  const request = { method: 'MCP', url: `${SERVICES[connection.service].name}: ${isDb ? connection.name : config.tool}`, headers: [], body: redactor(auth.secrets)(body).slice(0, MAX_SHOWN) };
  if (sends && !ctx.live) return { status: 'ok', message: 'هذا ما سيُنفَّذ. لم يُنفَّذ شيء بعد.', output: { type: 'http', sent: false, request } };

  let reply;
  try {
    reply = isDb ? await runSql(auth, ctx, { ...filled, access: config.access }) : await callTool(auth, filled);
  } catch (err) {
    if (err.statusCode) {
      if (sends && err.delivered === 'unknown') err.message += ' قد يكون الأمر وصل ونُفِّذ، فتحقق من الخدمة قبل إعادة الإرسال.';
      err.output = { type: 'http', sent: sends && err.delivered !== 'no', request };
    }
    throw err;
  }
  const answer = (text, whole = text) => ({ status: 200, size: Buffer.byteLength(whole), text: text.slice(0, MAX_REPLY), truncated: text.length > MAX_REPLY, length: text.length, headers: [] });
  if (isDb) {
    const { text, kept } = fitRows(reply.rows);
    const cut = reply.more || kept.length < reply.rows.length;
    const message = !sends || reply.rows.length ? (cut ? `وصل أول ${kept.length} صفاً فقط، وفي النتيجة أكثر. أضف شرطاً أو تجميعاً إلى الاستعلام.` : kept.length ? `عدد الصفوف: ${kept.length}.` : 'الاستعلام سليم، لكن نتيجته بلا صفوف.') : `نُفّذ. عدد الصفوف التي تأثرت: ${reply.count}.`;
    return { status: cut || (!sends && !kept.length) ? 'note' : 'ok', message, output: { type: 'http', sent: true, request, response: answer(sends && !reply.rows.length ? JSON.stringify({ affected: reply.count }) : text) } };
  }
  const output = { type: 'http', sent: true, request, response: answer(reply.text) };
  if (reply.failed) return { status: 'error', message: `رفضت الخدمة الطلب: ${reply.text.slice(0, 500) || 'دون ذكر السبب'}`, output };
  const remarks = [output.response.truncated && 'الرد طويل فحُفظ أوله فقط. اطلب نتائج أقل', reply.other > 0 && `في الرد محتوى غير نصي لا يُعرض: ${reply.other}`].filter(Boolean);
  return { status: remarks.length ? 'note' : 'ok', message: remarks.length ? `${remarks.join('. ')}.` : sends ? 'نُفّذ.' : 'وصل الرد.', output };
}
