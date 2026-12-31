// Runs main(data) of a JavaScript script and keeps what it returns.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const here = process.cwd();
let kept;
try {
  globalThis.require = createRequire(path.join(here, 'script.mjs'));
  const { main, default: other } = await import(`file://${here}/script.mjs`);
  kept = { value: (await (main ?? other)(JSON.parse(readFileSync('input.json', 'utf8')))) ?? null };
} catch (err) {
  // A script that cannot be read has no stack of its own; checking it again says where.
  const at = /script\.mjs:(\d+)/.exec(err instanceof SyntaxError ? spawnSync(process.execPath, ['--check', 'script.mjs']).stderr.toString() : err?.stack ?? '');
  kept = { error: `${err?.name ?? 'Error'}: ${err?.message ?? err}`, line: at ? Number(at[1]) : null };
}
writeFileSync('result.json', JSON.stringify(kept));
process.exit(0); // timers left behind do not keep it alive
