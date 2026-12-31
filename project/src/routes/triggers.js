import * as schema from './schemas.js';

/** Triggers of a project, what it has used, and the public address of the hooks. */
export async function triggerRoutes(app, { repo, hub, triggers, usage, settings, hooksUrl }) {
  const P = { params: schema.params('pid') };
  const T = { params: schema.params('pid', 'id') };
  const base = '/projects/:pid/triggers';

  /** Those of a deleted workflow go with it. */
  const alive = async (pid) => {
    const workflows = new Set((await repo.listWorkflows(pid)).map((w) => w.id));
    const all = await triggers.all(pid);
    for (const t of all) if (!workflows.has(t.wid)) await hub.remove(pid, t.id);
    return all.filter((t) => workflows.has(t.wid));
  };

  app.get('/settings', async () => ({ ...(await settings.get()), hooksUrl }));
  app.put('/settings', { schema: { body: schema.appSettings } }, async ({ body: { publicUrl, language } }) => ({ ...(await settings.set({ ...(publicUrl !== undefined && { publicUrl: publicUrl.trim().replace(/\/+$/, '') }), ...(language && { language }) })), hooksUrl }));

  app.get(base, { schema: P }, async ({ params: { pid } }) => Promise.all((await alive(pid)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(async (t) => {
    const events = await triggers.events(pid, t.id);
    return { ...triggers.view(t), problem: hub.statusOf(t.id), eventCount: events.length, lastAt: events[0]?.at ?? null };
  })));
  app.post(base, { schema: { ...P, body: schema.createTrigger } }, async (req, reply) => reply.code(201).send(await hub.save(req.params.pid, null, req.body)));
  app.put(`${base}/:id`, { schema: { ...T, body: schema.updateTrigger } }, (req) => hub.save(req.params.pid, req.params.id, req.body));
  app.delete(`${base}/:id`, { schema: T }, async (req, reply) => { await hub.remove(req.params.pid, req.params.id); return reply.code(204).send(); });
  app.post(`${base}/:id/key`, { schema: T }, (req) => triggers.renewKey(req.params.pid, req.params.id));
  app.get(`${base}/:id/events`, { schema: T }, (req) => hub.events(req.params.pid, req.params.id));
  app.post(`${base}/:id/test`, { schema: T }, async (req, reply) => reply.code(201).send(await hub.test(req.params.pid, req.params.id)));

  app.get('/projects/:pid/usage', { schema: { ...P, querystring: schema.usageQuery } }, (req) => usage.report(req.params.pid, req.query));
  app.get('/projects/:pid/usage/totals', { schema: P }, (req) => usage.totals(req.params.pid));
}
