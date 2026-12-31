import path from 'node:path';
import { buildApp } from './app.js';
import { createScripts } from './components/script.js';
import { loadConfig } from './config.js';
import { createBridgeClient } from './providers/bridge.js';
import { createClaude } from './providers/claude.js';

const root = path.resolve(import.meta.dirname, '..');
const dataDir = process.env.DATA_DIR ?? path.join(root, '../data');
const app = buildApp({
  claude: createClaude({ apiKey: process.env.ANTHROPIC_API_KEY?.trim() }),
  bridge: createBridgeClient({ socketPath: path.join(dataDir, 'bridge/agent-bridge.sock') }),
  scripts: createScripts({ socketPath: process.env.SCRIPTS_SOCKET }),
  dataDir,
  hooksUrl: process.env.HOOKS_URL ?? 'http://localhost:3401',
  webDir: process.env.WEB_DIR ?? path.join(root, '../web/dist'),
  config: await loadConfig(path.join(root, 'config')),
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
    // Query strings can hold one-time OAuth codes, so they stay out of the log.
    serializers: { req: (req) => ({ method: req.method, url: req.url.split('?')[0] }) },
  },
});

for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close());
const host = process.env.HOST ?? '127.0.0.1';
await app.listen({ host, port: Number(process.env.PORT ?? 3400) });
await app.hooks.listen({ host, port: Number(process.env.HOOKS_PORT ?? 3401) });
await app.hub.start();
