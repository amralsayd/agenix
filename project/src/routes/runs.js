import { PassThrough } from 'node:stream';
import * as schema from './schemas.js';

export async function runRoutes(app, { runner }) {
  const base = '/projects/:pid/workflows/:wid/runs';
  const W = { params: schema.params('pid', 'wid') };
  const R = { params: schema.params('pid', 'wid', 'rid') };
  const S = { params: schema.params('pid', 'wid', 'rid', 'aid') };

  app.get(base, { schema: W }, (req) => runner.list(req.params.pid, req.params.wid));
  app.post(base, { schema: { ...W, body: schema.createRun } }, async (req, reply) =>
    reply.code(201).send(await runner.create(req.params.pid, req.params.wid, req.body)));
  app.get('/projects/:pid/workflows/:wid/last', { schema: W }, (req) => runner.last(req.params.pid, req.params.wid));
  app.get('/projects/:pid/outcomes', { schema: { params: schema.params('pid') } }, (req) => runner.outcomes(req.params.pid));
  app.get(`${base}/:rid`, { schema: R }, (req) => runner.get(req.params));
  app.delete(`${base}/:rid`, { schema: R }, async (req, reply) => {
    await runner.remove(req.params);
    return reply.code(204).send();
  });
  app.post(`${base}/:rid/stop`, { schema: R }, async (req, reply) => {
    runner.stop(req.params);
    return reply.code(204).send();
  });
  app.post(`${base}/:rid/steps/:aid/approve`, { schema: { ...S, body: schema.approveStep } }, (req) =>
    runner.approve(req.params, req.params.aid, req.body));
  app.post(`${base}/:rid/steps/:aid/choose`, { schema: { ...S, body: schema.chooseBranch } }, (req) =>
    runner.choose(req.params, req.params.aid, req.body.branchId));
  app.post(`${base}/:rid/steps/:aid/model`, { schema: { ...S, body: schema.chooseModel } }, (req) =>
    runner.chooseModel(req.params, req.params.aid, req.body));
  app.post(`${base}/:rid/steps/:aid/provide`, { schema: { ...S, body: schema.provideFiles } }, (req) =>
    runner.provide(req.params, req.params.aid, req.body));
  app.get(`${base}/:rid/tables/:cid`, { schema: { params: schema.params('pid', 'wid', 'rid', 'cid') } }, (req) => runner.table(req.params, req.params.cid));
  app.post(`${base}/:rid/steps/:aid/retry`, { schema: S }, (req) => runner.retry(req.params, req.params.aid));

  /** Streams one JSON message per line. Closing the page lets the current agent finish, then stops. */
  app.post(`${base}/:rid/advance`, { schema: { ...R, body: schema.advanceRun } }, async (req, reply) => {
    const work = await runner.begin(req.params, req.body);
    const out = new PassThrough();
    const emit = (message) => { if (!out.destroyed) out.write(`${JSON.stringify(message)}\n`); };
    work(emit, () => !out.destroyed)
      .catch((err) => { req.log.error(err); emit({ type: 'error', message: 'توقف التشغيل بسبب خطأ في الخادم. التفاصيل في سجل الحاوية.' }); })
      .finally(() => out.end());
    return reply.type('application/x-ndjson; charset=utf-8').header('cache-control', 'no-store').send(out);
  });
}
