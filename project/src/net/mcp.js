// Talks to MCP servers: over HTTPS for services, and to a local DBHub process for databases.
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { invalid } from '../domain/errors.js';
import { SERVICES } from '../domain/services.js';
import { isSqlite } from '../storage/files.js';
import { explain, MAX_BYTES, networkOf, parseUrl, TIMEOUT_MS } from './fetcher.js';
import { redactor } from './redact.js';

const INFO = { name: 'agenix', version: '0.1.0' };
const DBHUB = fileURLToPath(import.meta.resolve('@bytebase/dbhub'));
const MAX_ROWS = 1000;
const HTTP_REASONS = {
  401: 'الخدمة رفضت المصادقة. راجع الرمز في الاتصال، أو أعد ربط الحساب.',
  403: 'حسابك لا يملك صلاحية لهذا الطلب، أو لم تُفعَّل خدمة MCP له.',
  404: 'لا يوجد خادم MCP في هذا العنوان. راجع عنوان الاتصال.', 429: 'طلبات كثيرة. انتظر قليلاً ثم أعد المحاولة.',
};

/** Requests go to the server of the connection and nowhere else, so its token cannot leak through a redirect. */
function guardedFetch(origin, state) {
  return async (target, init) => {
    const url = new URL(target);
    if (url.origin !== origin) throw invalid(`الخادم يحوّل إلى ${url.host}. أوقفنا الطلب حتى لا يصل مفتاحك إلى خادم آخر.`);
    try {
      await networkOf(url);
      const res = await fetch(url, { ...init, redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) { await res.body?.cancel(); throw invalid('الخادم يحوّل إلى عنوان آخر. اكتب العنوان النهائي في الاتصال.'); }
      if (res.status >= 400) state.status = res.status;
      if (!res.body) return res;
      let size = 0;
      const limit = new TransformStream({ transform(chunk, out) { size += chunk.length; if (size > MAX_BYTES) { state.reason = invalid('الرد أكبر من 5MB. اطلب نتائج أقل.'); out.error(state.reason); } else out.enqueue(chunk); } });
      return new Response(res.body.pipeThrough(limit), { status: res.status, statusText: res.statusText, headers: res.headers });
    } catch (err) {
      if (init?.signal?.aborted && !err.statusCode) throw err;
      state.reason = explain(err, url);
      throw state.reason;
    }
  };
}

/** Opens a service, does one job with it, and always closes it. */
async function withService({ connection, headers, secrets }, work) {
  const url = parseUrl(connection.baseUrl);
  const hide = redactor(secrets);
  const state = {};
  const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers }, fetch: guardedFetch(url.origin, state) });
  const client = new Client(INFO, { versionNegotiation: { mode: 'auto' } });
  const progress = { asked: false };
  try {
    await client.connect(transport, { timeout: TIMEOUT_MS });
    return await work(client, progress);
  } catch (err) {
    const known = err.statusCode ? err : state.reason;
    const failure = invalid(hide(known?.message ?? HTTP_REASONS[state.status] ?? (/timed? ?out/i.test(err.message) ? 'لم يرد الخادم خلال 30 ثانية.' : `الخادم لم يكمل الطلب: ${String(err.message).slice(0, 500)}`)));
    failure.delivered = progress.asked ? 'unknown' : 'no';
    throw failure;
  } finally {
    await client.close().catch(() => {});
  }
}

const viewOf = ({ name, title, description, inputSchema, annotations }) => ({
  name, title: title ?? annotations?.title ?? '', description: (description ?? '').slice(0, 2000), schema: inputSchema ?? { type: 'object', properties: {} },
  // True, false, or null when the server does not say.
  readOnly: annotations?.readOnlyHint ?? null,
});

export const listTools = (auth) => withService(auth, async (client) => (await client.listTools(undefined, { timeout: TIMEOUT_MS })).tools.map(viewOf));

const typesOf = (s = {}) => [s.type ?? [], ...[...(s.anyOf ?? []), ...(s.oneOf ?? [])].map((x) => x.type ?? [])].flat();
function argument({ name, kind, value }, schema) {
  const types = typesOf(schema);
  const wrong = (what) => invalid(`«${name}»: ${what}.`);
  const json = () => { try { return JSON.parse(value); } catch { throw wrong('المحتوى ليس JSON صحيحاً'); } };
  if (kind === 'json') return json();
  if (types.includes('string') || !types.length) return value;
  if (types.includes('integer') || types.includes('number')) { const n = Number(value.trim()); if (!Number.isFinite(n)) throw wrong('المطلوب رقم'); return n; }
  if (types.includes('boolean')) { if (!/^\s*(true|false)\s*$/i.test(value)) throw wrong('المطلوب true أو false'); return /true/i.test(value); }
  if (types.includes('array')) return /^\s*\[/.test(value) ? json() : value.split('\n').map((v) => v.trim()).filter(Boolean);
  return json();
}

/** Calls one tool. A tool chosen for reading is only called while the server still says that it reads, or the user vouched for it. */
export const callTool = (auth, { tool, args, access, vouched }) => withService(auth, async (client, progress) => {
  const found = (await client.listTools(undefined, { timeout: TIMEOUT_MS })).tools.map(viewOf).find((t) => t.name === tool);
  if (!found) throw invalid(`الأداة «${tool}» غير متاحة لهذا الاتصال. افتح إعداد المكوّن واختر أداة أخرى.`);
  if (access === 'read' && found.readOnly !== true && !(found.readOnly === null && vouched)) throw invalid(`الأداة «${tool}» قد تغيّر بيانات. افتح إعداد المكوّن واخترها من جديد لتعمل بموافقتك.`);
  const { properties = {}, required = [] } = found.schema;
  const given = args.filter((a) => a.value.trim());
  const unknown = given.find((a) => !Object.hasOwn(properties, a.name));
  if (unknown) throw invalid(`الأداة «${tool}» لم تعد تقبل «${unknown.name}». افتح إعداد المكوّن وراجعه.`);
  const lacking = required.filter((r) => !given.some((a) => a.name === r));
  if (lacking.length) throw invalid(`حقول مطلوبة فارغة: ${lacking.join('، ')}.`);
  const input = Object.fromEntries(given.map((a) => [a.name, argument(a, properties[a.name])]));
  progress.asked = true;
  const result = await client.callTool({ name: tool, arguments: input }, { timeout: TIMEOUT_MS });
  const hide = redactor(auth.secrets);
  const texts = result.content.flatMap((c) => (c.type === 'text' ? [c.text] : c.type === 'resource' && c.resource.text !== undefined ? [c.resource.text] : []));
  const text = hide(result.structuredContent ? JSON.stringify(result.structuredContent, null, 2) : texts.join('\n\n'));
  return { failed: Boolean(result.isError), text, other: result.content.length - texts.length };
});

const DB_REASONS = [
  [/password authentication failed|access denied for user|authentication failed/i, 'اسم المستخدم أو كلمة المرور غير صحيحة، أو لا يُسمح لهذا المستخدم بالدخول من هذا الجهاز.'],
  [/caching_sha2_password|public key/i, 'هذا الخادم لا يقبل كلمة المرور دون تشفير. اختر «مشفّر» في إعداد الاتصال.'],
  [/does not support (ssl|secure)/i, 'هذا الخادم لا يدعم التشفير. اختر «بلا تشفير» في إعداد الاتصال إن كان على شبكتك المحلية.'],
  [/self.signed|certificate/i, 'تعذّر التحقق من شهادة الخادم. راجع نوع التشفير في إعداد الاتصال.'],
  [/no pg_hba\.conf entry.*no encryption/i, 'هذا الخادم يطلب اتصالاً مشفّراً. اختر «مشفّر» في إعداد الاتصال.'],
  [/database .* does not exist|unknown database/i, 'قاعدة البيانات بهذا الاسم غير موجودة.'],
  [/ENOTFOUND|EAI_AGAIN/, 'اسم الخادم غير موجود. راجع العنوان في الاتصال.'],
  [/ECONNREFUSED/, 'الخادم رفض الاتصال. تأكد أنه يعمل وأن المنفذ صحيح. لقاعدة على جهازك اكتب host.docker.internal بدل localhost، وتأكد أنها تقبل الاتصال من الحاويات.'],
  [/time(d)? ?out|UNREACHABLE/i, 'لم يرد خادم قاعدة البيانات في الوقت المحدد.'],
];
const setting = (key, value) => `${key} = ${typeof value === 'string' ? JSON.stringify(value) : value}\n`;

/** Runs one statement with its values bound to it. The password, and the statement, travel in the environment of the process only. */
export async function runSql({ connection, secrets }, { files, pid }, { sql, params, access }) {
  const { service, settings } = connection;
  const env = { ...getDefaultEnvironment(), AGENIX_SQL: sql };
  const source = { id: 'db', type: service };
  if (service === 'sqlite') {
    const missing = (err) => { throw err.statusCode === 404 ? invalid('ملف قاعدة البيانات حُذف من المشروع. اختر ملفاً آخر في الاتصال.') : err; };
    await files.get(pid, settings.fileId).catch(missing);
    if (!isSqlite(await files.read(pid, settings.fileId))) throw invalid('هذا الملف ليس قاعدة بيانات SQLite.');
    source.database = files.pathOf(pid, settings.fileId);
  } else {
    const host = settings.host.trim();
    await networkOf({ hostname: host }).catch((err) => { throw err.statusCode ? err : invalid(DB_REASONS.find(([p]) => p.test('ENOTFOUND'))[1]); });
    Object.assign(env, { AGENIX_USER: settings.username, AGENIX_PASSWORD: secrets[0] ?? '', AGENIX_DATABASE: settings.database });
    Object.assign(source, { host, port: Number(settings.port || SERVICES[service].port), database: '${AGENIX_DATABASE}', user: '${AGENIX_USER}', password: '${AGENIX_PASSWORD}', sslmode: settings.ssl ?? SERVICES[service].ssl, connection_timeout: 10, query_timeout: 25 });
  }
  const dir = await mkdtemp(path.join(tmpdir(), 'agenix-db-'));
  const client = new Client(INFO);
  const hide = redactor(secrets);
  let said = '';
  let asked = false;
  try {
    const config = `[[sources]]\n${Object.entries(source).map(([k, v]) => setting(k, v)).join('')}\n[[tools]]\n${Object.entries({ name: 'run', description: 'run', source: 'db', readonly: access !== 'write', max_rows: MAX_ROWS + 1, statement: '${AGENIX_SQL}' }).map(([k, v]) => setting(k, v)).join('')}`
      + params.map((p, i) => `\n[[tools.parameters]]\n${setting('name', `p${i + 1}`)}${setting('type', p.number ? 'integer' : 'string')}${setting('description', 'value')}`).join('');
    await writeFile(path.join(dir, 'db.toml'), config, { mode: 0o600 });
    const transport = new StdioClientTransport({ command: process.execPath, args: [DBHUB, '--transport', 'stdio', '--config', path.join(dir, 'db.toml')], env, cwd: dir, stderr: 'pipe' });
    transport.stderr.on('data', (d) => { said = (said + d).slice(-5000); });
    await client.connect(transport, { timeout: TIMEOUT_MS });
    asked = true;
    const result = await client.callTool({ name: 'run', arguments: Object.fromEntries(params.map((p, i) => [`p${i + 1}`, p.number ? Number(p.value) : p.value])) }, { timeout: TIMEOUT_MS });
    const reply = JSON.parse(result.content[0].text);
    if (!reply.success) {
      const unsure = /not a supported read or could not be parsed/.test(reply.error);
      const err = invalid(unsure ? 'صيغة الاستعلام غير صحيحة، أو أنه يعدّل البيانات والمكوّن للقراءة فقط.' : reply.code === 'READONLY_VIOLATION' && !/could not be parsed/.test(reply.error) ? 'هذا الاستعلام يعدّل البيانات، والمكوّن للقراءة فقط. اختر «تعديل بعد موافقتي» إن كان هذا المطلوب.' : `قاعدة البيانات رفضت الاستعلام: ${hide(reply.error).split('\n\nSQL:')[0].slice(0, 500)}`);
      err.answered = true;
      throw err;
    }
    const last = reply.data.statements.at(-1);
    return { rows: last.rows.slice(0, MAX_ROWS), more: last.rows.length > MAX_ROWS, count: reply.data.statements.reduce((n, s) => n + s.count, 0) };
  } catch (err) {
    const failure = err.statusCode ? err : invalid(DB_REASONS.find(([pattern]) => pattern.test(`${said}\n${err.message}`))?.[1] ?? `تعذّر العمل على قاعدة البيانات: ${hide(said.trim().split('\n').filter((l) => /fail|error/i.test(l)).at(-1) ?? err.message).slice(0, 400)}`);
    failure.delivered = asked && !err.answered ? 'unknown' : 'no';
    throw failure;
  } finally {
    await client.close().catch(() => {});
    await rm(dir, { recursive: true, force: true });
    if (service === 'sqlite' && access === 'write') await files.measure(pid, settings.fileId).catch(() => {});
  }
}

const TABLES = {
  postgres: "select table_schema as s, table_name as t, column_name as c, data_type as k from information_schema.columns where table_schema not in ('pg_catalog', 'information_schema') order by 1, 2, ordinal_position",
  mysql: 'select null as s, table_name as t, column_name as c, data_type as k from information_schema.columns where table_schema = database() order by table_name, ordinal_position',
  sqlite: "select null as s, m.name as t, p.name as c, p.type as k from sqlite_master m join pragma_table_info(m.name) p where m.type in ('table', 'view') and m.name not like 'sqlite_%' order by m.name, p.cid",
};
/** Tables with their columns, as many as fit in one reading. */
export async function listTables(auth, ctx) {
  const { service } = auth.connection;
  const { rows, more } = await runSql(auth, ctx, { sql: TABLES[service], params: [], access: 'read' });
  const tables = new Map();
  for (const { s, t, c, k } of rows) {
    const name = s && s !== 'public' ? `${s}.${t}` : t;
    if (!tables.has(name)) tables.set(name, { name, columns: [] });
    tables.get(name).columns.push({ name: c, type: k });
  }
  return { tables: [...tables.values()], more };
}
