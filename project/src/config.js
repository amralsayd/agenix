import { readFile } from 'node:fs/promises';
import path from 'node:path';

const read = async (dir, name) => JSON.parse(await readFile(path.join(dir, name), 'utf8'));

/** Models and agent templates. Which ways of reaching Claude work now is asked separately: it changes while running. */
export async function loadConfig(dir) {
  const [models, agentTemplates] = await Promise.all([read(dir, 'models.json'), read(dir, 'agent-templates.json')]);
  return {
    agentTemplates,
    defaultModel: models.find((m) => m.default).id,
    models: models.map(({ default: _, ...m }) => ({ ...m, external: m.provider !== 'stand-in' })),
  };
}
