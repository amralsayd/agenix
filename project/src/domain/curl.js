// Turns a pasted cURL command into a request form. The text is only parsed, never executed.

/** Splits like a POSIX shell would, without expanding anything. */
function tokenize(text) {
  const tokens = [];
  let current = null;
  const add = (s) => { current = (current ?? '') + s; };
  const escapes = { n: '\n', t: '\t', r: '\r' };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (current !== null) { tokens.push(current); current = null; }
    } else if (ch === '\\') {
      i += 1;
      if (text[i] === '\r' && text[i + 1] === '\n') i += 1;
      else if (text[i] !== '\n' && i < text.length) add(text[i]);
    } else if (ch === "'" || (ch === '$' && text[i + 1] === "'")) {
      const ansi = ch === '$';
      if (ansi) i += 1;
      add('');
      for (i += 1; i < text.length && text[i] !== "'"; i += 1) {
        if (ansi && text[i] === '\\') {
          i += 1;
          if (text[i] === 'u') { add(String.fromCharCode(parseInt(text.slice(i + 1, i + 5), 16))); i += 4; } else add(escapes[text[i]] ?? text[i]);
        } else add(text[i]);
      }
      if (i >= text.length) throw new Error('علامة اقتباس مفتوحة لم تُغلق في الأمر.');
    } else if (ch === '"') {
      add('');
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
        if (text[i] === '\\' && '"\\$`\n'.includes(text[i + 1])) { i += 1; if (text[i] !== '\n') add(text[i]); } else add(text[i]);
      }
      if (i >= text.length) throw new Error('علامة اقتباس مفتوحة لم تُغلق في الأمر.');
    } else add(ch);
  }
  if (current !== null) tokens.push(current);
  return tokens;
}

const WITH_VALUE = {
  '-X': 'method', '--request': 'method', '-H': 'header', '--header': 'header', '-u': 'user', '--user': 'user', '--url': 'url',
  '-d': 'data', '--data': 'data', '--data-raw': 'data', '--data-ascii': 'data', '--data-binary': 'data', '--data-urlencode': 'encoded', '--json': 'json',
  '-A': 'agent', '--user-agent': 'agent', '-e': 'referer', '--referer': 'referer', '-b': 'cookie', '--cookie': 'cookie',
  '--oauth2-bearer': 'bearer', '-F': 'multipart', '--form': 'multipart',
  '-o': 'skip', '--output': 'skip', '-m': 'skip', '--max-time': 'skip', '--connect-timeout': 'skip', '--retry': 'skip', '-w': 'skip', '--write-out': 'skip', '-c': 'skip', '--cookie-jar': 'skip',
};
const FLAGS = new Set(['-L', '--location', '-s', '--silent', '-S', '--show-error', '-i', '--include', '-v', '--verbose', '--compressed', '-f', '--fail', '-g', '--globoff', '-#', '--http1.1', '--http2', '-sS', '-sSL', '-sL', '-fsSL', '-fsS']);
const KEY_HEADER = /^(x-)?(api|auth|access|app|subscription)[-_]?(key|token)$|^(x-.*(key|token|secret))$|^ocp-apim-subscription-key$/i;

/** Returns { config, auth, warnings }; `auth` holds the credentials found, kept apart from the config. */
export function parseCurl(text) {
  const tokens = tokenize(text.trim());
  if (tokens.shift() !== 'curl') throw new Error('الصق أمراً يبدأ بكلمة curl.');
  const found = { headers: [], data: [], warnings: [] };
  let asQuery = false;
  while (tokens.length) {
    let token = tokens.shift();
    let value;
    if (token.startsWith('--') && token.includes('=') && WITH_VALUE[token.slice(0, token.indexOf('='))]) {
      value = token.slice(token.indexOf('=') + 1);
      token = token.slice(0, token.indexOf('='));
    } else if (/^-[XHudAebF]./.test(token) && !FLAGS.has(token)) {
      value = token.slice(2);
      token = token.slice(0, 2);
    }
    const kind = WITH_VALUE[token];
    if (kind) {
      value ??= tokens.shift();
      if (value === undefined) throw new Error(`الخيار ${token} يحتاج إلى قيمة بعده.`);
      if (kind === 'header') {
        const at = value.indexOf(':');
        if (at > 0) found.headers.push({ name: value.slice(0, at).trim(), value: value.slice(at + 1).trim() });
      } else if (kind === 'data' || kind === 'encoded' || kind === 'json') {
        if (value.startsWith('@')) throw new Error('الأمر يقرأ المحتوى من ملف على جهازك. الصق المحتوى نفسه بدلاً من اسم الملف.');
        found.data.push({ kind, value });
      } else if (kind === 'multipart') throw new Error('رفع الملفات بالخيار -F غير مدعوم بعد.');
      else if (kind === 'agent') found.headers.push({ name: 'User-Agent', value });
      else if (kind === 'referer') found.headers.push({ name: 'Referer', value });
      else if (kind === 'cookie') found.headers.push({ name: 'Cookie', value });
      else if (kind !== 'skip') found[kind] = value;
    } else if (token === '-G' || token === '--get') asQuery = true;
    else if (token === '-I' || token === '--head') found.method ??= 'HEAD';
    else if (token === '-k' || token === '--insecure') found.warnings.push('تجاهلنا الخيار -k: النظام يتحقق دائماً من شهادة الأمان.');
    else if (token.startsWith('-') && !FLAGS.has(token)) found.warnings.push(`تجاهلنا الخيار ${token} لأنه غير مدعوم.`);
    else if (!token.startsWith('-')) found.url ??= token;
  }
  if (!found.url) throw new Error('لا يوجد عنوان في الأمر.');
  const url = URL.parse(/^https?:\/\//i.test(found.url) ? found.url : `http://${found.url}`);
  if (!url) throw new Error('العنوان في الأمر غير صحيح.');

  let auth = null;
  if (url.username) { found.user ??= decodeURIComponent(`${url.username}:${url.password}`); url.username = ''; url.password = ''; }
  if (found.user !== undefined) {
    const at = found.user.indexOf(':');
    auth = { type: 'basic', settings: { username: at < 0 ? found.user : found.user.slice(0, at) }, secrets: { password: at < 0 ? '' : found.user.slice(at + 1) } };
  }
  if (found.bearer) auth = { type: 'bearer', settings: {}, secrets: { token: found.bearer } };
  const headers = found.headers.filter(({ name, value }) => {
    if (auth) return !/^authorization$/i.test(name);
    const bearer = /^authorization$/i.test(name) && /^bearer\s+(.+)$/i.exec(value);
    if (bearer) auth = { type: 'bearer', settings: {}, secrets: { token: bearer[1] } };
    else if (/^authorization$/i.test(name) || KEY_HEADER.test(name)) auth = { type: 'apiKey', settings: { keyIn: 'header', keyName: name }, secrets: { apiKey: value } };
    return !auth;
  });

  const query = [...url.searchParams].map(([name, value]) => ({ name, value }));
  url.search = '';
  url.hash = '';
  const isJson = found.data.some((d) => d.kind === 'json');
  const body = found.data.map((d) => {
    if (d.kind !== 'encoded') return d.value;
    const at = d.value.indexOf('=');
    return at < 0 ? encodeURIComponent(d.value) : `${d.value.slice(0, at)}${at ? '=' : ''}${encodeURIComponent(d.value.slice(at + 1))}`;
  }).join(isJson ? '' : '&');
  const asPairs = () => [...new URLSearchParams(body)].map(([name, value]) => ({ name, value }));
  const config = { connectionId: null, method: (found.method ?? (found.data.length && !asQuery ? 'POST' : 'GET')).toUpperCase(), url: url.href, query, headers, bodyType: 'none', body: '', form: [] };
  if (asQuery) config.query.push(...asPairs());
  else if (found.data.length) {
    const type = headers.find((h) => /^content-type$/i.test(h.name))?.value ?? '';
    let parsed = false;
    try { JSON.parse(body); parsed = true; } catch { /* not JSON */ }
    if (isJson || /json/i.test(type) || (parsed && /^\s*[[{]/.test(body))) Object.assign(config, { bodyType: 'json', body: parsed ? JSON.stringify(JSON.parse(body), null, 2) : body });
    else if (!type || /x-www-form-urlencoded/i.test(type)) Object.assign(config, { bodyType: 'form', form: asPairs() });
    else Object.assign(config, { bodyType: 'text', body });
    if (/json|x-www-form-urlencoded/i.test(type)) config.headers = headers.filter((h) => !/^content-type$/i.test(h.name));
  }
  return { config, auth, warnings: found.warnings };
}
