import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { invalid } from '../domain/errors.js';

export const TIMEOUT_MS = 30_000;
export const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const linkLocal = new BlockList();
linkLocal.addSubnet('169.254.0.0', 16);
linkLocal.addSubnet('fe80::', 10, 'ipv6');
const local = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['198.18.0.0', 15]]) local.addSubnet(net, bits);
local.addSubnet('fc00::', 7, 'ipv6');
local.addAddress('::1', 'ipv6');
local.addAddress('::', 'ipv6');

export const INSIDE = 'هذا الرابط يقود إلى شبكتك المحلية، ولم يُكتب في التصميم، فمُنع.';
const REASONS = {
  ENOTFOUND: 'اسم الخادم غير موجود. تأكد من كتابة العنوان ومن اتصال الإنترنت.',
  EAI_AGAIN: 'تعذّر العثور على الخادم. تأكد من اتصال الإنترنت.',
  ECONNREFUSED: 'الخادم رفض الاتصال. تأكد أنه يعمل وأن المنفذ صحيح.',
  ECONNRESET: 'انقطع الاتصال قبل وصول الرد.',
  UND_ERR_SOCKET: 'انقطع الاتصال قبل وصول الرد.',
  CERT_HAS_EXPIRED: 'شهادة الأمان لهذا الخادم منتهية.',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'شهادة الأمان لهذا الخادم موقّعة ذاتياً وغير موثوقة.',
  SELF_SIGNED_CERT_IN_CHAIN: 'شهادة الأمان لهذا الخادم موقّعة ذاتياً وغير موثوقة.',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'تعذّر التحقق من شهادة الأمان لهذا الخادم.',
  ERR_TLS_CERT_ALTNAME_INVALID: 'شهادة الأمان لا تخص هذا العنوان.',
};

export function parseUrl(text) {
  let url;
  try {
    url = new URL(text.trim());
  } catch {
    throw invalid('العنوان غير صحيح. اكتبه كاملاً، مثل https://example.com');
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw invalid('العنوان يجب أن يبدأ بـ http:// أو https://');
  if (url.username || url.password) throw invalid('لا تضع اسم المستخدم وكلمة المرور داخل العنوان. أنشئ لهما اتصالاً.');
  return url;
}

export async function networkOf({ hostname }) {
  const host = hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host, { all: true });
  const within = (list) => addresses.some(({ address, family }) => list.check(address, family === 6 ? 'ipv6' : 'ipv4'));
  if (within(linkLocal)) throw invalid('هذا العنوان محجوز لخدمات داخلية حساسة، ولا يمكن فتحه.');
  return within(local) ? 'local' : 'public';
}

export function explain(err, url) {
  if (err.statusCode) return err;
  if (err.name === 'TimeoutError') return invalid('لم يرد الخادم خلال 30 ثانية.');
  const code = err.cause?.code ?? err.code;
  const own = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && code === 'ECONNREFUSED';
  const failure = invalid(own
    ? 'التطبيق يعمل داخل حاوية، و localhost هنا يعني الحاوية نفسها. للوصول إلى خدمة على جهازك استخدم host.docker.internal، وتأكد أن الخدمة لا تستمع على 127.0.0.1 فقط.'
    : REASONS[code] ?? 'تعذّر الاتصال بالخادم.');
  // Before the connection opened nothing was delivered; after it, a send may have gone through.
  failure.delivered = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(code) ? 'no' : 'unknown';
  return failure;
}

async function readBody(res, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > max) throw invalid(`الرد أكبر من ${max / 1024 / 1024}MB.`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Follows redirects by hand so each hop is checked: a public site may not lead into the local network,
 * `publicOnly` is for addresses nobody here typed: they never lead into the local network at all.
 * With `sameOrigin` (credentials attached) the request never leaves its server.
 */
export async function fetchUrl(target, { method = 'GET', headers = {}, body, sameOrigin = false, publicOnly = false, max = MAX_BYTES, timeout = TIMEOUT_MS } = {}) {
  let url = target instanceof URL ? target : parseUrl(target);
  const signal = AbortSignal.timeout(timeout);
  try {
    const startedIn = await networkOf(url);
    if (publicOnly && startedIn === 'local') throw invalid(INSIDE);
    for (let hop = 0; ; hop += 1) {
      const res = await fetch(url, { method, headers, body, redirect: 'manual', signal });
      const location = res.headers.get('location');
      const follow = location && res.status >= 300 && res.status < 400 && ['GET', 'HEAD'].includes(method);
      if (!follow) return { url: url.href, status: res.status, headers: res.headers, buffer: await readBody(res, max) };
      await res.body?.cancel();
      if (hop === MAX_REDIRECTS) throw invalid('العنوان يحوّل من صفحة إلى أخرى دون توقف.');
      const next = parseUrl(new URL(location, url).href);
      if (sameOrigin && next.origin !== url.origin) throw invalid(`الخادم يحوّل إلى ${next.host}. أوقفنا الطلب حتى لا يصل مفتاحك إلى خادم آخر.`);
      if (startedIn === 'public' && (await networkOf(next)) === 'local') throw invalid('الموقع يحوّل إلى عنوان داخل شبكتك. أوقفنا الطلب لحمايتك.');
      url = next;
    }
  } catch (err) {
    throw explain(err, url);
  }
}

export function decodeResponse({ headers, buffer }) {
  const type = headers.get('content-type') ?? '';
  const declared = /charset=["']?([\w-]+)/i.exec(type)?.[1]
    ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(buffer.toString('latin1', 0, 2048))?.[1];
  try {
    return new TextDecoder(declared ?? 'utf-8').decode(buffer);
  } catch {
    return new TextDecoder().decode(buffer);
  }
}
