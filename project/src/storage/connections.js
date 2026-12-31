import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { CONNECTION_TYPES } from '../domain/components.js';
import { SERVICES } from '../domain/services.js';
import { invalid, notFound } from '../domain/errors.js';
import { decodeResponse, fetchUrl, parseUrl } from '../net/fetcher.js';
import { redactor } from '../net/redact.js';
import { assertId, listIds, readJson, withLock, writeJson } from './json-store.js';

const EXPIRY_MARGIN_MS = 60_000;
const DEFAULT_TOKEN_LIFE_S = 300;
const LINK_TTL_MS = 10 * 60_000;
const isOauth = (type) => type.startsWith('oauth');
const basicAuth = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const originOf = (url) => (url ? parseUrl(url).origin : '');

/** Where the secrets of a connection would go. A database has no address of the web kind. */
const placesOf = ({ type, baseUrl, settings }) => (type === 'database' ? [`${settings.host}:${settings.port}`] : [originOf(baseUrl), originOf(settings.tokenUrl)]).join(' ');

function check({ type, service, baseUrl, settings }, secrets) {
  const need = (ok, what) => { if (!ok) throw invalid(`${what} مطلوب لهذا النوع من الاتصال.`); };
  if (service && !SERVICES[service].types.includes(type)) throw invalid(`طريقة المصادقة هذه لا تعمل مع ${SERVICES[service].name}.`);
  if (type === 'database') {
    if (!SERVICES[service]?.database) throw invalid('اختر نوع قاعدة البيانات.');
    if (service === 'sqlite') return need(settings.fileId, 'ملف قاعدة البيانات');
    need(settings.host?.trim(), 'عنوان الخادم'); need(settings.database?.trim(), 'اسم قاعدة البيانات'); need(settings.username?.trim(), 'اسم المستخدم');
    if (/[\s/@?#]/.test(settings.host.trim())) throw invalid('اكتب اسم الخادم وحده، مثل db.example.com، دون ‎https://‎ أو مسار.');
    return undefined;
  }
  need(baseUrl, 'العنوان');
  if (SERVICES[service]?.account) need(/^\d+$/.test(settings.accountId?.trim() ?? ''), `${SERVICES[service].account}، وهو أرقام فقط،`);
  parseUrl(baseUrl);
  if (type === 'apiKey') { need(settings.keyName?.trim(), 'اسم المفتاح'); need(secrets.apiKey, 'مفتاح API'); }
  if (type === 'bearer') need(secrets.token, 'الرمز');
  if (type === 'basic') need(settings.username, 'اسم المستخدم');
  if (isOauth(type)) { need(settings.tokenUrl, 'عنوان الرمز (Token URL)'); need(settings.clientId, 'معرّف العميل (Client ID)'); }
  if (type === 'oauthClient') need(secrets.clientSecret, 'سر العميل (Client Secret)');
  if (type === 'oauthCode') need(settings.authorizeUrl, 'عنوان تسجيل الدخول (Authorize URL)');
  return undefined;
}

const secretNames = ({ type, service }) => [...CONNECTION_TYPES[type].secrets, ...(SERVICES[service]?.extra ?? [])];

export function createConnections(repo) {
  const dirOf = (pid) => path.join(repo.projectDir(pid), 'connections');
  const fileOf = (pid, id) => path.join(dirOf(pid), `${assertId(id)}.json`);
  const secretsFile = (pid) => path.join(repo.projectDir(pid), 'secrets.json');
  const pendingLinks = new Map();

  const secretsOf = async (pid, id) => (await readJson(secretsFile(pid)))?.[id] ?? {};
  const storeSecrets = (pid, id, value) => withLock(`secrets:${pid}`, async () => {
    const { [id]: _, ...others } = (await readJson(secretsFile(pid))) ?? {};
    await writeJson(secretsFile(pid), value ? { ...others, [id]: value } : others);
  });
  async function get(pid, id) {
    return (await readJson(fileOf(pid, id))) ?? Promise.reject(notFound('الاتصال'));
  }
  /** Safe for the browser: says which secrets exist, never what they are. */
  const publicView = (c, { tokens, ...secrets }) => ({
    ...c,
    hasSecrets: Object.keys(secrets).filter((k) => secrets[k]),
    linked: c.type === 'oauthCode' ? Boolean(tokens?.accessToken) : null,
  });

  async function requestToken(connection, secrets, grant) {
    const { tokenUrl, clientId, clientAuth } = connection.settings;
    const form = new URLSearchParams(grant);
    const headers = { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' };
    if (secrets.clientSecret && clientAuth !== 'body') {
      headers.authorization = basicAuth(encodeURIComponent(clientId), encodeURIComponent(secrets.clientSecret));
    } else {
      form.set('client_id', clientId);
      if (secrets.clientSecret) form.set('client_secret', secrets.clientSecret);
    }
    const res = await fetchUrl(tokenUrl, { method: 'POST', headers, body: form.toString(), sameOrigin: true });
    let data = {};
    try { data = JSON.parse(decodeResponse(res)); } catch { /* reported below */ }
    if (!data.access_token && data.authed_user?.access_token) data = { ...data, ...data.authed_user }; // Slack
    if (res.status >= 400 || !data.access_token) {
      const hide = redactor([...Object.values(secrets).filter((s) => typeof s === 'string'), ...Object.values(grant)]);
      const reason = hide([data.error, data.error_description].filter((s) => typeof s === 'string').join(': ')).slice(0, 300);
      throw invalid(`خادم المصادقة لم يعطِ رمزاً (${res.status})${reason ? `: ${reason}` : '.'}`);
    }
    const life = Number(data.expires_in) || (connection.type === 'oauthClient' ? DEFAULT_TOKEN_LIFE_S : null);
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? grant.refresh_token ?? null,
      expiresAt: life ? Date.now() + life * 1000 : null,
    };
  }

  /** One refresh at a time per connection: many servers accept a refresh token only once. */
  const accessToken = (pid, connection) => withLock(`token:${connection.id}`, async () => {
    const secrets = await secretsOf(pid, connection.id);
    const { tokens } = secrets;
    if (tokens && (!tokens.expiresAt || tokens.expiresAt - EXPIRY_MARGIN_MS > Date.now())) return tokens.accessToken;
    let grant;
    if (connection.type === 'oauthClient') {
      grant = { grant_type: 'client_credentials', ...(connection.settings.scope && { scope: connection.settings.scope }) };
    } else if (tokens?.refreshToken) {
      grant = { grant_type: 'refresh_token', refresh_token: tokens.refreshToken };
    } else {
      throw invalid(`الاتصال «${connection.name}» غير مربوط بحساب، أو انتهت صلاحيته. افتح «الاتصالات» واضغط «ربط الحساب».`);
    }
    const fresh = await requestToken(connection, secrets, grant);
    await storeSecrets(pid, connection.id, { ...secrets, tokens: fresh });
    return fresh.accessToken;
  });

  return {
    async list(pid) {
      await repo.getProject(pid);
      const all = (await readJson(secretsFile(pid))) ?? {};
      const items = await Promise.all((await listIds(dirOf(pid))).map((id) => readJson(fileOf(pid, id))));
      return items.filter(Boolean).map((c) => publicView(c, all[c.id] ?? {})).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
    },

    async create(pid, { secrets, ...fields }) {
      await repo.getProject(pid);
      check(fields, secrets);
      const connection = { id: randomUUID(), ...fields };
      const kept = Object.fromEntries(secretNames(fields).filter((k) => secrets[k]).map((k) => [k, secrets[k]]));
      await storeSecrets(pid, connection.id, kept);
      await writeJson(fileOf(pid, connection.id), connection);
      return publicView(connection, kept);
    },

    /** Omitted secrets stay as they are, unless the servers that would receive them changed. */
    async update(pid, id, { secrets, ...fields }) {
      const before = await get(pid, id);
      const stored = await secretsOf(pid, id);
      const names = secretNames(fields);
      const moved = placesOf(before) !== placesOf(fields);
      if (moved && names.some((k) => stored[k] && !secrets[k])) {
        throw invalid('غيّرت عنوان الخادم. اكتب المفتاح من جديد حتى لا يُرسل إلى خادم لم تقصده.');
      }
      const kept = Object.fromEntries(names.map((k) => [k, secrets[k] || stored[k]]).filter(([, v]) => v));
      check(fields, kept);
      const sameLogin = !moved && before.type === fields.type && ['clientId', 'scope'].every((k) => before.settings[k] === fields.settings[k]);
      if (sameLogin && stored.tokens && fields.type === 'oauthCode') kept.tokens = stored.tokens;
      const connection = { id, ...fields };
      await storeSecrets(pid, id, kept);
      await writeJson(fileOf(pid, id), connection);
      return publicView(connection, kept);
    },

    async remove(pid, id) {
      await get(pid, id);
      await storeSecrets(pid, id, null);
      await rm(fileOf(pid, id));
    },

    /** Headers and query that authenticate a request, plus every secret value that must never be shown. */
    async credentials(pid, id) {
      const connection = await get(pid, id);
      const { type, settings } = connection;
      const { tokens, ...secrets } = await secretsOf(pid, id);
      const out = { connection, headers: {}, query: {}, secrets: Object.values(secrets), named: secrets };
      if (type !== 'none') check(connection, secrets);
      if (type === 'apiKey') out[settings.keyIn === 'query' ? 'query' : 'headers'][settings.keyName.trim()] = secrets.apiKey;
      if (type === 'bearer') out.headers.Authorization = `Bearer ${secrets.token}`;
      if (type === 'basic') {
        out.headers.Authorization = basicAuth(settings.username, secrets.password ?? '');
        out.secrets.push(out.headers.Authorization.slice(6));
      }
      if (isOauth(type)) {
        const token = await accessToken(pid, connection);
        out.headers.Authorization = `Bearer ${token}`;
        out.secrets.push(token);
      }
      return out;
    },

    /** Step 1 of signing in: where to send the user. PKCE and a one-time state protect the way back. */
    async startLink(pid, id, redirectUri) {
      const connection = await get(pid, id);
      if (connection.type !== 'oauthCode') throw invalid('هذا الاتصال لا يحتاج إلى ربط حساب.');
      const now = Date.now();
      for (const [key, link] of pendingLinks) if (link.expires < now) pendingLinks.delete(key);
      const state = randomBytes(24).toString('base64url');
      const verifier = randomBytes(48).toString('base64url');
      pendingLinks.set(state, { pid, id, verifier, redirectUri, expires: now + LINK_TTL_MS });
      const url = parseUrl(connection.settings.authorizeUrl);
      const query = {
        response_type: 'code', client_id: connection.settings.clientId, redirect_uri: redirectUri, state,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
        ...(connection.settings.scope && { scope: connection.settings.scope }), ...SERVICES[connection.service]?.authorize,
      };
      for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
      return { url: url.href };
    },

    async finishLink({ state, code, error, error_description: description }) {
      const link = pendingLinks.get(state);
      pendingLinks.delete(state);
      if (!link || link.expires < Date.now()) throw invalid('انتهت مهلة الربط أو استُخدم الرابط من قبل. ابدأ الربط من جديد.');
      if (error || !code) throw invalid(`لم يكتمل تسجيل الدخول: ${description || error || 'لم يصل رمز من الخدمة'}`);
      const connection = await get(link.pid, link.id);
      const secrets = await secretsOf(link.pid, link.id);
      const tokens = await requestToken(connection, secrets, {
        grant_type: 'authorization_code', code, redirect_uri: link.redirectUri, code_verifier: link.verifier,
      });
      await storeSecrets(link.pid, link.id, { ...secrets, tokens });
      return connection;
    },
  };
}
