import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { existsSync } from 'node:fs';
import { apiRoutes } from './routes/api.js';
import { createCases } from './components/cases.js';
import { createMemory, createScripts } from './components/script.js';
import { createRunner } from './engine/runner.js';
import { invalid } from './domain/errors.js';
import { BRIDGE_OFF } from './providers/bridge.js';
import { NO_KEY } from './providers/claude.js';
import { sharingRoutes } from './routes/sharing.js';
import { createDrafts } from './share/draft.js';
import { createEdits } from './share/edit.js';
import { createScriptDrafts } from './share/script-draft.js';
import { createSharing } from './share/package.js';
import { triggerRoutes } from './routes/triggers.js';
import { createTriggers } from './storage/triggers.js';
import { createUsage } from './storage/usage.js';
import { buildHooks } from './triggers/hooks.js';
import { createHub } from './triggers/hub.js';
import { runRoutes } from './routes/runs.js';
import { oauthCallback, toolRoutes } from './routes/tools.js';
import { createConnections } from './storage/connections.js';
import { createFiles } from './storage/files.js';
import { createSettings } from './storage/settings.js';
import { createRepository } from './storage/repository.js';

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** Only tests leave the bridge out. */
const NO_BRIDGE = { status: async () => ({ ready: false, reason: BRIDGE_OFF }), async* stream() { throw invalid(BRIDGE_OFF); } };

export function buildApp({ dataDir, webDir, config, logger = false, delay, claude = null, bridge = NO_BRIDGE, scripts = createScripts({}), hooksUrl = 'http://localhost:3401' }) {
  const app = Fastify({
    logger,
    bodyLimit: 10 * 1024 * 1024,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });

  // No login: the only thing protecting local data is refusing requests that other sites cause.
  app.addHook('onRequest', async (req, reply) => {
    const { host, origin } = req.headers;
    const foreignOrigin = origin !== undefined && origin !== `http://${host}`;
    if (!LOCAL_HOST.test(host ?? '') || (!SAFE_METHODS.has(req.method) && foreignOrigin)) {
      return reply.code(403).send({ message: 'الطلب مرفوض: التطبيق يقبل الطلبات من صفحته المحلية فقط.' });
    }
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err.validation) {
      return reply.code(400).send({ message: 'البيانات المرسلة غير صالحة.', detail: err.message });
    }
    const status = err.statusCode ?? 500;
    if (status < 500) return reply.code(status).send({ message: err.message });
    req.log.error(err);
    return reply.code(500).send({ message: 'حدث خطأ في الخادم. التفاصيل في سجل الحاوية.' });
  });

  app.get('/health', async () => ({ status: 'ok' }));
  const repo = createRepository(dataDir);
  const connections = createConnections(repo);
  const files = createFiles(repo);
  /** Which ways of reaching Claude work right now. The bridge can be started and stopped at any moment. */
  const waysNow = async () => ({ bridge: await bridge.status(), api: claude ? { ready: true } : { ready: false, reason: NO_KEY } });
  const settings = createSettings(dataDir);
  const triggers = createTriggers(repo);
  app.register(apiRoutes, { prefix: '/api', repo, files, connections, triggers, settings, config, claude, waysNow });
  app.register(toolRoutes, { prefix: '/api', files, connections, scripts, cases: createCases({ repo, files, connections, scripts }) });
  const usage = createUsage(repo);
  const runner = createRunner({ repo, files, connections, config, claude, bridge, waysNow, log: app.log, delay, usage, settings, scripts, remember: createMemory() });
  app.register(runRoutes, { prefix: '/api', runner });
  const hub = createHub({ repo, triggers, connections, runner, config, log: app.log });
  runner.whenEnded(hub.ended);
  app.register(triggerRoutes, { prefix: '/api', repo, hub, triggers, usage, settings, hooksUrl });
  app.decorate('hub', hub);
  app.decorate('hooks', buildHooks({ hub, connections, runner, logger }));
  app.addHook('onClose', async () => { hub.close(); await app.hooks.close(); });
  const sharing = createSharing({ repo, files, connections, config });
  app.register(sharingRoutes, { prefix: '/api', sharing, scriptDrafts: createScriptDrafts({ repo, config, claude, bridge, usage }), drafts: createDrafts({ repo, config, claude, bridge, usage, openPoints: sharing.openPoints }), edits: createEdits({ repo, config, claude, bridge, usage, openPoints: sharing.openPoints }) });
  app.register(oauthCallback, { connections });

  const hasWeb = webDir && existsSync(webDir);
  if (hasWeb) app.register(fastifyStatic, { root: webDir });
  app.setNotFoundHandler((req, reply) => {
    const isPage = hasWeb && req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/assets/');
    if (isPage) return reply.sendFile('index.html', { cacheControl: false });
    return reply.code(404).send({ message: 'العنوان غير موجود.' });
  });

  return app;
}
