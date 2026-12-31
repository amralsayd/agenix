import { invalid } from '../domain/errors.js';
import { CHANNELS } from '../domain/services.js';
import { fillComponent } from '../domain/templates.js';
import { decodeResponse, fetchUrl } from '../net/fetcher.js';
import { redactor } from '../net/redact.js';

const json = { 'content-type': 'application/json' };
export async function channelAuth({ connections, pid }, connectionId, service) {
  const auth = await connections.credentials(pid, connectionId).catch((err) => { throw err.statusCode === 404 ? invalid('الاتصال المختار حُذف. اختر اتصالاً آخر.') : err; });
  if (auth.connection.service !== service) throw invalid('الاتصال المختار لا يناسب هذه القناة. اختر اتصالاً آخر.');
  return auth;
}
const baseOf = (c) => c.baseUrl.replace(/\/+$/, '');

/** One call to the service, with its answer read. The token of a bot is part of its address, so nothing here is shown unhidden. */
export async function callChannel({ connection, named }, name, { method = 'GET', body, timeout } = {}) {
  const telegram = connection.service === 'telegram';
  const url = telegram ? `${baseOf(connection)}/bot${named.token}/${name}` : `${baseOf(connection)}/${name}`;
  const res = await fetchUrl(url, { method, sameOrigin: true, timeout, headers: { ...(body && json), ...(!telegram && { authorization: `Bearer ${named.token}` }) }, body: body && JSON.stringify(body) });
  const text = decodeResponse(res);
  let data = null;
  try { data = JSON.parse(text); } catch { /* reported by its status */ }
  return { status: res.status, ok: res.status < 300 && data?.ok !== false, data, text, reason: String(data?.description ?? data?.error?.error_data?.details ?? data?.error?.message ?? '').slice(0, 400) };
}

/** Asks the service who we are, to show that the connection works. */
export async function checkChannel(auth) {
  const { service, settings } = auth.connection;
  const res = await callChannel(auth, service === 'telegram' ? 'getMe' : `${encodeURIComponent(settings.accountId)}?fields=${service === 'whatsapp' ? 'display_phone_number,verified_name' : 'name'}`);
  if (!res.ok) throw invalid(redactor(auth.secrets)(res.status === 401 || res.status === 404 && service === 'telegram' ? 'الخدمة رفضت الرمز. انسخه من جديد.' : `رفضت الخدمة الطلب: ${res.reason || res.status}`));
  const d = res.data ?? {};
  return { account: String(d.result?.username ? `@${d.result.username}` : d.verified_name ? `${d.verified_name} (${d.display_phone_number})` : d.name ?? d.display_phone_number ?? '') };
}

function requestFor(config, { service, settings }) {
  const { limit } = CHANNELS[service];
  const text = config.text.trim();
  let to = config.to.trim();
  if (!to) throw invalid('المرسل إليه فارغ.');
  const template = service === 'whatsapp' && config.format === 'template';
  if (!template && !text) throw invalid('نص الرسالة فارغ.');
  if (!template && text.length > limit) throw invalid(`نص الرسالة ${text.length} حرفاً، والحد في ${CHANNELS[service].name} هو ${limit}. اطلب من الوكيل نصاً أقصر.`);
  if (service === 'telegram') return { name: 'sendMessage', body: { chat_id: to, text } };
  if (service === 'messenger') return { name: `${encodeURIComponent(settings.accountId)}/messages`, body: { recipient: { id: to }, messaging_type: 'RESPONSE', message: { text } } };
  to = to.replace(/[\s+()-]/g, '').replace(/^00/, '');
  if (!/^\d{7,15}$/.test(to)) throw invalid('رقم WhatsApp غير صحيح. اكتبه مع رمز الدولة، مثل 9665XXXXXXXX.');
  const parameters = config.params.map((p) => ({ type: 'text', text: p.value.replace(/\s+/g, ' ').trim() }));
  return {
    name: `${encodeURIComponent(settings.accountId)}/messages`,
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, ...(template
      ? { type: 'template', template: { name: config.template.trim(), language: { code: config.language.trim() }, ...(parameters.length && { components: [{ type: 'body', parameters }] }) } }
      : { type: 'text', text: { body: text } }) },
  };
}

/** Sends one message, after approval only. The result has the shape of an API reply. */
export async function runMessage(config, ctx) {
  const auth = await channelAuth(ctx, config.connectionId, config.service);
  const hide = redactor(auth.secrets);
  const filled = fillComponent({ type: 'message', config }, ctx.values).config;
  const design = !ctx.values && [config.to, config.text].some((t) => t.includes('{{'));
  const { name, body } = design ? { name: '', body: { to: filled.to, text: filled.text } } : requestFor(filled, auth.connection);
  const request = { method: 'MCP', url: `${CHANNELS[config.service].name}: ${filled.to}`, headers: [], body: hide(JSON.stringify(body, null, 2)) };
  if (!ctx.live) return { status: 'ok', message: 'هذا ما سيُرسل. لم يُرسل شيء بعد.', output: { type: 'http', sent: false, request } };
  let res;
  try { res = await callChannel(auth, name, { method: 'POST', body }); } catch (err) {
    if (err.statusCode) {
      err.message = hide(err.message) + (err.delivered === 'unknown' ? ' قد تكون الرسالة وصلت، فتحقق قبل إعادة الإرسال.' : '');
      err.output = { type: 'http', sent: err.delivered !== 'no', request };
    }
    throw err;
  }
  const text = hide(res.text).slice(0, 20_000);
  const output = { type: 'http', sent: true, request, response: { status: res.status, size: text.length, text, truncated: false, length: text.length, headers: [] } };
  return res.ok ? { status: 'ok', message: 'أُرسلت الرسالة.', output } : { status: 'error', message: `رفضت الخدمة الرسالة: ${hide(res.reason) || res.status}`, output };
}
