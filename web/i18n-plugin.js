import { readFileSync } from 'node:fs';
import path from 'node:path';
import { apply, findTexts } from './scripts/texts.js';

const web = path.resolve(import.meta.dirname, 'src');
const domain = path.resolve(import.meta.dirname, '../project/src/domain');
const helper = path.join(web, 'lib/i18n.js');
/** Names that are stored inside designs are the same in every language. */
const LEFT = [path.join(domain, 'names.js'), path.join(domain, 'lang')];

/** Texts stay in the source as they are written; the build passes each through the dictionary. */
export function translateTexts() {
  return {
    name: 'agenix-texts', enforce: 'pre',
    load(id) {
      const [file] = id.split('?');
      if (!/\.jsx?$/.test(file) || !(file.startsWith(web) || file.startsWith(domain)) || LEFT.some((f) => file.startsWith(f)) || file === helper) return null;
      const code = readFileSync(file, 'utf8');
      const texts = findTexts(file, code);
      return texts.length ? { code: `import { t as __t } from ${JSON.stringify(helper)};${apply(code, texts)}`, map: null } : null;
    },
  };
}
