import { randomUUID } from 'node:crypto';
import { callChannel, channelAuth } from '../components/message.js';
import { conflict, invalid, notFound } from '../domain/errors.js';
import { isDue, TRIGGERS } from '../domain/triggers.js';
import { externalNodes } from '../domain/run.js';
import { redactor } from '../net/redact.js';

const TICK_MS = 20_000;
const POLL_S = 25;
const MAX_WAITING = 100;
const MAX_CHAIN = 5;
const PER_MINUTE = 60;
const wait = (ms, signal) => new Promise((done) => { const t = setTimeout(done, ms); signal?.addEventListener('abort', () => { clearTimeout(t); done(); }, { once: true }); });
export class Refused extends Error { constructor(status, code) { super(code); this.status = status; this.code = code; } }

/** Turns what happens outside into runs: each event waits its turn, and its run is an ordinary one. */
export function createHub({ repo, triggers, connections, runner, config, log }) {
  /** id -> { pid, trigger } of every known trigger; the disk stays the source. */
  const known = new Map();
  const polls = new Map(); // id -> { stop, error }
  const lines = new Map(); // id -> tail of the work of one trigger
  const recent = new Map(); // id -> times of the last events
  const fired = new Map(); // id -> last start of a schedule
  let timer = null;
  let closed = false;

  const secondsAgo = (iso) => (Date.now() - Date.parse(iso)) / 1000;
  const editEvent = (pid, id, eid, change) => triggers.editEvents(pid, id, (list) => list.map((e) => (e.id === eid ? { ...e, ...change } : e)));

  async function work(pid, trigger, event) {
    const { id, wid } = trigger;
    try {
      const run = await runner.create(pid, wid, { mode: trigger.mode, external: trigger.external, input: event.payload, trigger: { id, name: trigger.name, kind: trigger.kind, eventId: event.id, chain: event.chain ?? 0 } });
      await editEvent(pid, id, event.id, { state: 'started', runId: run.id, payload: null });
      const go = await runner.begin({ pid, wid, rid: run.id }, { single: false });
      await go(() => {}, () => !closed);
    } catch (err) {
      if (!err.statusCode) log?.error(err);
      await editEvent(pid, id, event.id, { state: 'refused', reason: err.statusCode ? err.message : 'حدث خطأ غير متوقع. التفاصيل في سجل الحاوية.', payload: null });
    }
  }
  const enqueue = (pid, trigger, event) => {
    const tail = (lines.get(trigger.id) ?? Promise.resolve()).then(async () => {
      if (closed) return;
      const now = await triggers.get(pid, trigger.id).catch(() => null);
      if (now) await work(pid, now, event);
    }).catch((err) => log?.error(err));
    lines.set(trigger.id, tail);
    tail.then(() => { if (lines.get(trigger.id) === tail) lines.delete(trigger.id); });
  };

  /** Notes an event, then lets its run start. `key` tells the same event sent twice. */
  async function accept(pid, trigger, payload, { key = null, chain = 0 } = {}) {
    if (!trigger.enabled) throw new Refused(409, 'trigger_disabled');
    const event = { id: randomUUID(), at: new Date().toISOString(), key, chain, state: 'waiting', runId: null, reason: null, size: Buffer.byteLength(payload), preview: payload.slice(0, 500), payload };
    let same = null;
    await triggers.editEvents(pid, trigger.id, (list) => {
      same = key && list.find((e) => e.key === key);
      if (same) return list;
      if (list.filter((e) => e.state === 'waiting').length >= MAX_WAITING) throw new Refused(429, 'too_many_waiting');
      if (list.filter((e) => secondsAgo(e.at) < 86_400).length >= trigger.perDay) throw new Refused(429, 'daily_limit');
      return [event, ...list];
    });
    if (same) return { id: same.id, repeated: true };
    enqueue(pid, trigger, event);
    return { id: event.id, repeated: false };
  }

  /** Long polling: Telegram hands over messages without any public address. */
  function startPoll(pid, trigger) {
    const stop = new AbortController();
    const state = { stop, error: null };
    polls.set(trigger.id, state);
    (async () => {
      let offset = null;
      while (!stop.signal.aborted) {
        try {
          const auth = await channelAuth({ connections, pid }, trigger.connectionId, 'telegram');
          // The first look skips what came before the trigger was turned on.
          const res = await callChannel(auth, `getUpdates?allowed_updates=${encodeURIComponent('["message"]')}&timeout=${offset === null ? 0 : POLL_S}&offset=${offset ?? -1}`, { timeout: (POLL_S + 10) * 1000 });
          if (stop.signal.aborted) return;
          if (!res.ok) {
            state.error = res.status === 409 ? 'البوت مربوط بخدمة أخرى تستقبل رسائله. أوقفها أو احذف الـ webhook الخاص به.' : res.status === 401 || res.status === 404 ? 'رفض Telegram رمز البوت. راجع الاتصال.' : `رد Telegram: ${redactor(auth.secrets)(res.reason || String(res.status))}`;
            await wait(30_000, stop.signal);
            continue;
          }
          state.error = null;
          const first = offset === null;
          for (const u of res.data.result) {
            offset = u.update_id + 1;
            const m = u.message;
            if (first || !m) continue;
            const payload = { channel: 'telegram', from: String(m.chat.id), name: [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' '), text: m.text ?? m.caption ?? '', messageId: String(m.message_id), at: new Date(m.date * 1000).toISOString() };
            await accept(pid, (await triggers.get(pid, trigger.id)), JSON.stringify(payload, null, 2), { key: `tg-${u.update_id}` }).catch((err) => { if (!(err instanceof Refused)) throw err; state.error = 'رُفضت رسالة لأن حد اليوم أو حد الانتظار اكتمل.'; });
          }
          if (first && offset === null) offset = 0;
        } catch (err) {
          if (stop.signal.aborted) return;
          if (!err.statusCode) log?.error(err);
          state.error = err.statusCode ? err.message : 'تعذّر الاتصال بـ Telegram.';
          await wait(15_000, stop.signal);
        }
      }
    })();
  }
  function sync(pid, trigger) {
    const before = known.get(trigger.id)?.trigger;
    known.set(trigger.id, { pid, trigger });
    if (trigger.kind === 'schedule' && trigger.enabled && !before?.enabled) fired.set(trigger.id, Date.now());
    if (trigger.kind !== 'telegram') return;
    polls.get(trigger.id)?.stop.abort();
    polls.delete(trigger.id);
    if (trigger.enabled && !closed) startPoll(pid, trigger);
  }
  function forget(id) {
    polls.get(id)?.stop.abort();
    for (const map of [polls, known, recent, fired]) map.delete(id);
  }
  /** Enabled triggers whose workflow still exists. */
  async function alive(id) {
    const entry = known.get(id);
    if (!entry) return null;
    const trigger = await triggers.get(entry.pid, id).catch(() => null);
    if (!trigger || !(await repo.getWorkflow(entry.pid, trigger.wid).catch(() => null))) { forget(id); return null; }
    return { pid: entry.pid, trigger };
  }
  async function tick(now = Date.now()) {
    for (const [id, { trigger: t }] of [...known]) {
      if (t.kind === 'telegram' && !(await alive(id))) continue;
      if (t.kind !== 'schedule' || !t.enabled || !isDue(t.settings, fired.get(id) ?? now, now)) continue;
      const entry = await alive(id);
      if (!entry) continue;
      fired.set(id, now);
      await accept(entry.pid, entry.trigger, JSON.stringify({ at: new Date(now).toISOString() }, null, 2)).catch((err) => { if (!(err instanceof Refused)) log?.error(err); });
    }
  }

  return {
    accept, tick, Refused,
    async start() {
      for (const { id: pid } of await repo.listProjects()) {
        for (const trigger of await triggers.all(pid)) {
          sync(pid, trigger);
          // Accepted before a restart, and not started yet.
          for (const event of (await triggers.events(pid, trigger.id)).filter((e) => e.state === 'waiting').reverse()) enqueue(pid, trigger, event);
        }
      }
      timer = setInterval(() => { tick().catch((err) => log?.error(err)); }, TICK_MS);
      timer.unref();
    },
    close() { closed = true; clearInterval(timer); for (const p of polls.values()) p.stop.abort(); },

    find: alive,
    withinRate(id) {
      const now = Date.now();
      const times = (recent.get(id) ?? []).filter((t) => now - t < 60_000);
      if (times.length >= PER_MINUTE) return false;
      recent.set(id, [...times, now]);
      return true;
    },

    /** A workflow came to its end; others may be waiting for that. */
    async ended({ pid, wid }, run) {
      if (run.mode !== 'live' || run.only) return;
      const chain = (run.trigger?.chain ?? run.parent?.chain ?? 0) + 1;
      const failed = run.state === 'failed';
      for (const [id, { pid: owner, trigger: t }] of [...known]) {
        if (owner !== pid || t.kind !== 'workflow' || !t.enabled || t.settings.workflowId !== wid || (t.settings.when !== 'any' && (t.settings.when === 'failed') !== failed)) continue;
        if (chain > MAX_CHAIN) { log?.warn('a chain of workflows was stopped'); continue; }
        const entry = await alive(id);
        const last = run.order.filter((x) => run.steps[x].status === 'done' && run.workflow.agents.some((a) => a.id === x)).at(-1);
        const payload = { workflow: run.workflow.name, state: run.state, output: last ? run.steps[last].approvedOutput : '', at: new Date().toISOString() };
        if (entry) await accept(pid, entry.trigger, JSON.stringify(payload, null, 2), { chain }).catch((err) => { if (!(err instanceof Refused)) throw err; });
      }
    },

    /** The state of an event: that of its run, once it has one. */
    async events(pid, id) {
      const trigger = await triggers.get(pid, id);
      return Promise.all((await triggers.events(pid, id)).slice(0, 50).map(async ({ payload, key, chain, ...e }) => {
        if (!e.runId) return e;
        const run = await runner.get({ pid, wid: trigger.wid, rid: e.runId }).catch(() => null);
        return { ...e, state: run ? run.state : 'deleted' };
      }));
    },
    statusOf: (id) => polls.get(id)?.error ?? null,

    async save(pid, id, fields) {
      const next = { ...(id ? await triggers.get(pid, id) : {}), ...fields };
      const w = await repo.getWorkflow(pid, next.wid);
      if (TRIGGERS[next.kind].channel && next.connectionId) await channelAuth({ connections, pid }, next.connectionId, next.kind);
      if (next.enabled && next.mode === 'live' && !next.external && externalNodes(w, config.models, await repo.listWorkflows(pid)).length) throw invalid('في هذه الآلية وكلاء يعملون بـ Claude، وسيعملون وحدهم مع كل حدث. أكّد ذلك قبل التفعيل.');
      if (next.enabled && next.kind === 'telegram') {
        const twin = [...known.values()].find((k) => k.trigger.id !== id && k.trigger.enabled && k.trigger.kind === 'telegram' && k.pid === pid && k.trigger.connectionId === next.connectionId);
        if (twin) throw conflict(`البوت نفسه يعمل مع المشغّل «${twin.trigger.name}». أوقفه أولاً، لأن كل رسالة تصل إلى واحد فقط.`);
      }
      const saved = id ? await triggers.update(pid, id, fields) : await triggers.create(pid, fields);
      sync(pid, saved);
      return saved;
    },
    async remove(pid, id) { await triggers.remove(pid, id); forget(id); },
    /** A safe test with the example, which never waits for the switch. */
    async test(pid, id) {
      const t = await triggers.get(pid, id);
      return runner.create(pid, t.wid, { mode: 'test', input: t.sample, trigger: { id, name: t.name, kind: t.kind, eventId: null, chain: 0 } });
    },
    async eventOf(pid, id, eid) { return (await triggers.events(pid, id)).find((e) => e.id === eid) ?? Promise.reject(notFound('الحدث')); },
  };
}
