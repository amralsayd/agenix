import { invalid } from '../domain/errors.js';
import { createConnected } from '../examples/connected.js';
import { createExamples } from '../examples/index.js';
import { asksOf, reachedFrom, resultShape, usedWorkflows, wouldLoop } from '../domain/linked.js';
import { NO_KEY } from '../providers/claude.js';
import * as schema from './schemas.js';

export async function apiRoutes(app, { repo, files, connections, triggers, settings, config, claude, waysNow }) {
  const known = new Set(config.models.map((m) => m.id));
  const checkModel = (id) => {
    if (id !== undefined && !known.has(id)) throw invalid(`النموذج «${id}» غير موجود في قائمة النماذج.`);
  };
  const P = schema.params('pid');
  const W = schema.params('pid', 'wid');
  const route = (method, url, params, body, handler, code = 200) =>
    app.route({
      method,
      url,
      schema: { ...(params && { params }), ...(body && { body }) },
      handler: async (req, reply) => {
        const result = await handler(req.params, req.body);
        return reply.code(code).send(result);
      },
    });

  route('GET', '/config', null, null, async () => ({ ...config, ways: await waysNow() }));

  route('POST', '/claude/check', null, null, async () => {
    if (!claude) throw invalid(NO_KEY);
    return claude.check(config.models.filter((m) => m.external).map((m) => m.id));
  });

  route('GET', '/projects', null, null, () => repo.listProjects());
  route('POST', '/projects', null, schema.createProject, (_, body) => {
    checkModel(body.defaultModel);
    return repo.createProject(body);
  }, 201);
  app.post('/examples', async (req, reply) => {
    const { kind = 'basics', language } = req.body ?? {};
    const make = { basics: createExamples, connected: createConnected }[kind];
    if (!make || ![undefined, 'ar', 'en'].includes(language)) throw invalid('المثال المطلوب غير موجود.');
    const chosen = language ?? (await settings.get()).language ?? 'ar';
    return reply.code(201).send(await make({ repo, files, connections, triggers, config, language: chosen, words: await settings.words(chosen) }));
  });
  route('GET', '/projects/:pid', P, null, ({ pid }) => repo.getProject(pid));
  route('PATCH', '/projects/:pid', P, schema.updateProject, ({ pid }, body) => {
    checkModel(body.defaultModel);
    return repo.updateProject(pid, body);
  });
  route('DELETE', '/projects/:pid', P, null, ({ pid }) => repo.deleteProject(pid), 204);
  route('POST', '/projects/:pid/duplicate', P, null, ({ pid }) => repo.duplicateProject(pid), 201);

  route('GET', '/projects/:pid/workflows', P, null, async ({ pid }) =>
    (await repo.listWorkflows(pid)).map(({ agents, conditions, input, report, ...w }) => ({ ...w, agentNames: agents.map((a) => a.name), uses: usedWorkflows({ agents }) })));
  route('POST', '/projects/:pid/workflows', P, schema.createWorkflow, ({ pid }, body) => repo.createWorkflow(pid, body), 201);

  const base = '/projects/:pid/workflows/:wid';
  route('GET', base, W, null, ({ pid, wid }) => repo.getWorkflow(pid, wid));
  route('PUT', base, W, schema.saveWorkflow, ({ pid, wid }, body) => {
    body.agents.forEach((a) => checkModel(a.model));
    body.conditions?.forEach((c) => c.kind === 'model' && c.model && checkModel(c.model));
    return repo.saveWorkflow(pid, wid, body);
  });
  /** The designs of every workflow this one uses, at any depth. */
  route('GET', `${base}/linked`, W, null, async ({ pid, wid }) => reachedFrom(await repo.getWorkflow(pid, wid), await repo.listWorkflows(pid)));
  /** What may be used as a component here: what each workflow asks for and hands over, and why it cannot be used. */
  route('GET', `${base}/linkable`, W, null, async ({ pid, wid }) => {
    await repo.getWorkflow(pid, wid);
    const all = await repo.listWorkflows(pid);
    return all.filter((w) => w.id !== wid).map((w) => ({
      id: w.id, name: w.name, description: w.description, steps: w.agents.length, takesInput: [...w.agents, ...w.conditions].some((n) => n.inputs.initial), ...resultShape(w), asks: asksOf(w),
      problem: !w.agents.length ? 'لا يوجد فيها وكلاء بعد' : wouldLoop(w.id, wid, all) ? 'تستخدم هذه الآلية نفسها' : null,
    }));
  });
  route('DELETE', base, W, null, ({ pid, wid }) => repo.deleteWorkflow(pid, wid), 204);
  route('POST', `${base}/duplicate`, W, null, ({ pid, wid }) => repo.duplicateWorkflow(pid, wid), 201);
  const modelName = (id) => config.models.find((m) => m.id === id)?.name ?? id;
  route('POST', `${base}/fork`, W, schema.forkWorkflow, ({ pid, wid }, body) => repo.forkWorkflow(pid, wid, body), 201);
  route('GET', `${base}/versions`, W, null, ({ pid, wid }) => repo.listVersions(pid, wid, modelName));
  route('GET', `${base}/changes`, W, null, ({ pid, wid }) => repo.unsavedChanges(pid, wid, modelName));
  route('POST', `${base}/versions`, W, schema.createVersion, ({ pid, wid }, body) => repo.createVersion(pid, wid, body), 201);
  route('POST', `${base}/versions/keep`, W, schema.createVersion, async ({ pid, wid }, { name }) => ({ kept: await repo.keepVersion(pid, wid, name) }));
  route('POST', `${base}/versions/:vid/restore`, schema.params('pid', 'wid', 'vid'), null, ({ pid, wid, vid }) =>
    repo.restoreVersion(pid, wid, vid));
}
