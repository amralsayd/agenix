import Fastify from 'fastify';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hasHook } from '../domain/triggers.js';
import { hashOf, matches } from '../storage/triggers.js';
import { Refused } from './hub.js';

const MAX_BODY = 1024 * 1024;
const TOKEN_LIFE_S = 3600;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const bearer = (req) => /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

/** What came, as readable JSON where it is JSON or a form, and as it is otherwise. */
function readPayload(raw, type) {
  const text = raw.toString('utf8');
  if (/x-www-form-urlencoded/i.test(type)) {
    const form = {};
    for (const [k, v] of new URLSearchParams(text)) form[k] = Object.hasOwn(form, k) ? [form[k], v].flat() : v;
    return JSON.stringify(form, null, 2);
  }
  if (/multipart|octet-stream|^(image|audio|video)\//i.test(type)) throw new Refused(415, 'unsupported_media_type');
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { if (/json/i.test(type)) throw new Refused(400, 'invalid_json'); }
  return text;
}

/** Messages inside what Meta sends; receipts and our own messages are left out. */
export function metaMessages(kind, body, account) {
  const at = (ms) => new Date(Number(ms) || Date.now()).toISOString();
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  if (kind === 'whatsapp') {
    return entries.flatMap((e) => e.changes ?? []).map((c) => c.value).filter((v) => v?.messages && v.metadata?.phone_number_id === account).flatMap((v) => v.messages.map((m) => ({
      channel: kind, from: String(m.from), name: v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? '', messageId: m.id, at: at(m.timestamp * 1000),
      text: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? m.image?.caption ?? '', ...(m.type !== 'text' && { type: m.type }),
    })));
  }
  return entries.flatMap((e) => e.messaging ?? []).filter((m) => m.recipient?.id === account && ((m.message && !m.message.is_echo) || m.postback)).map((m) => ({
    channel: kind, from: String(m.sender.id), name: '', messageId: m.message?.mid ?? m.postback.mid ?? `${m.sender.id}-${m.timestamp}`, at: at(m.timestamp), text: m.message?.text ?? m.postback?.title ?? '',
  }));
}

/**
 * The only door open to the outside, on a port of its own: nothing here reads or changes the design, the files or the keys.
 * Replies say no more than needed, in English, for programs.
 */
export function buildHooks({ hub, connections, runner, logger = false }) {
  const app = Fastify({ logger, bodyLimit: MAX_BODY });
  const tokens = new Map(); // fingerprint -> { id, until }
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (req, body, done) => done(null, body));
  app.setErrorHandler((err, req, reply) => {
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    if (status === 401) reply.header('www-authenticate', 'Bearer');
    return reply.code(status).send({ error: err instanceof Refused ? err.code : status === 413 ? 'too_large' : status < 500 ? 'bad_request' : 'server_error' });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: 'not_found' }));
  app.addHook('onSend', async (req, reply) => { reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff'); });
  app.get('/health', async () => ({ status: 'ok' }));

  const found = async (req) => {
    const entry = await hub.find(req.params.id);
    if (!entry || !hasHook(entry.trigger.kind)) throw new Refused(404, 'not_found');
    return entry;
  };
  function authorize(req, { id, keyHash, settings }) {
    if (settings.auth === 'oauth') {
      const token = bearer(req);
      const kept = token && tokens.get(hashOf(token));
      if (!kept || kept.id !== id || kept.until < Date.now() || kept.keyHash !== keyHash) throw new Refused(401, 'invalid_token');
    } else if (!matches(req.headers['x-api-key'] ?? bearer(req), keyHash)) throw new Refused(401, 'invalid_key');
  }

  app.post(`/hooks/:id(^${UUID}$)/token`, async (req) => {
    const { trigger } = await found(req);
    if (trigger.kind !== 'webhook' || trigger.settings.auth !== 'oauth') throw new Refused(404, 'not_found');
    const form = new URLSearchParams(req.body?.toString('utf8') ?? '');
    const basic = /^Basic\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const [user, ...rest] = basic ? Buffer.from(basic, 'base64').toString('utf8').split(':') : [form.get('client_id'), form.get('client_secret') ?? ''];
    if (form.get('grant_type') !== 'client_credentials') throw new Refused(400, 'unsupported_grant_type');
    if (user !== trigger.id || !matches(rest.join(':'), trigger.keyHash)) throw new Refused(401, 'invalid_client');
    if (!hub.withinRate(`${trigger.id}/token`)) throw new Refused(429, 'too_many_requests');
    for (const [k, t] of tokens) if (t.until < Date.now()) tokens.delete(k);
    const token = randomBytes(32).toString('base64url');
    tokens.set(hashOf(token), { id: trigger.id, keyHash: trigger.keyHash, until: Date.now() + TOKEN_LIFE_S * 1000 });
    return { access_token: token, token_type: 'Bearer', expires_in: TOKEN_LIFE_S };
  });

  // Meta asks once, when the address is registered.
  app.get(`/hooks/:id(^${UUID}$)`, async (req, reply) => {
    const { trigger } = await found(req);
    const q = req.query;
    if (trigger.kind === 'webhook') throw new Refused(405, 'use_post');
    if (q['hub.mode'] !== 'subscribe' || !matches(q['hub.verify_token'], trigger.keyHash)) throw new Refused(403, 'invalid_verify_token');
    return reply.type('text/plain').send(String(q['hub.challenge'] ?? ''));
  });

  app.post(`/hooks/:id(^${UUID}$)`, async (req, reply) => {
    const { pid, trigger } = await found(req);
    const raw = req.body ?? Buffer.alloc(0);
    if (trigger.kind === 'webhook') {
      authorize(req, trigger);
      if (!hub.withinRate(trigger.id)) throw new Refused(429, 'too_many_requests');
      const key = req.headers['idempotency-key'];
      const { id, repeated } = await hub.accept(pid, trigger, readPayload(raw, req.headers['content-type'] ?? ''), { key: key ? `k-${String(key).slice(0, 200)}` : null });
      return reply.code(202).send({ event: id, status: repeated ? 'already_accepted' : 'accepted' });
    }
    const { named, connection } = await connections.credentials(pid, trigger.connectionId);
    const given = Buffer.from(String(req.headers['x-hub-signature-256'] ?? ''));
    const wanted = Buffer.from(`sha256=${createHmac('sha256', named.appSecret ?? '').update(raw).digest('hex')}`);
    if (!named.appSecret || given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new Refused(401, 'invalid_signature');
    let body;
    try { body = JSON.parse(raw.toString('utf8')); } catch { throw new Refused(400, 'invalid_json'); }
    for (const m of metaMessages(trigger.kind, body, connection.settings.accountId)) {
      // Meta repeats what is refused and may switch the address off, so a full day is not an error for it.
      await hub.accept(pid, trigger, JSON.stringify(m, null, 2), { key: `m-${m.messageId}` }).catch((err) => { if (!(err instanceof Refused)) throw err; });
    }
    return reply.send('EVENT_RECEIVED');
  });

  // The sender may follow what became of its event, and read the last result where the owner allowed it.
  app.get(`/hooks/:id(^${UUID}$)/events/:eid(^${UUID}$)`, async (req) => {
    const { pid, trigger } = await found(req);
    if (trigger.kind !== 'webhook') throw new Refused(404, 'not_found');
    authorize(req, trigger);
    const event = await hub.eventOf(pid, trigger.id, req.params.eid).catch(() => { throw new Refused(404, 'not_found'); });
    const run = event.runId && await runner.get({ pid, wid: trigger.wid, rid: event.runId }).catch(() => null);
    const state = { waiting: 'queued', refused: 'failed' }[event.state] ?? { ready: 'running', running: 'running', input: 'waiting_for_user', awaiting: 'waiting_for_user', done: 'done', failed: 'failed' }[run?.state] ?? 'deleted';
    const last = trigger.settings.result && run?.state === 'done' && run.order.filter((id) => run.steps[id].status === 'done' && run.workflow.agents.some((a) => a.id === id)).at(-1);
    return { event: event.id, status: state, ...(last && { result: run.steps[last].approvedOutput }) };
  });
  return app;
}
