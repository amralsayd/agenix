// Scripts: small programs that do the exact part of the work, so no model has to. Shared by server and web client.
export const LANGUAGES = { js: 'JavaScript', python: 'Python', bash: 'Bash', sh: 'Shell' };
export const SCRIPT_OUTPUTS = { table: 'جدول', text: 'نص', folder: 'ملفات في مجلد' };
export const SOURCE_KINDS = { table: 'جدول', files: 'ملفات', text: 'نص' };
/** What a new script starts from, in each language. */
export const STARTS = {
  js: 'function main(data) {\n  return data.table.map((row) => ({ ...row }));\n}\n',
  python: 'def main(data):\n    return [dict(row) for row in data["table"]]\n',
  bash: '#!/bin/bash\nset -euo pipefail\n\njq \'.table\' "$DATA"\n',
  sh: '#!/bin/sh\nset -eu\n\njq \'.table\' "$DATA"\n',
};
const USABLE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const FIXED = ['input', 'received'];

/** What a script still needs, or null. The designer's approval comes last: only a complete script can be judged. */
export function scriptMissing({ language, code, uses, approved }) {
  if (!code.trim()) return 'السكربت فارغ';
  if (['js', 'python'].includes(language) && !/\bmain\b|export\s+default/.test(code)) return 'السكربت يحتاج دالة main(data)';
  const names = uses.map((u) => u.name);
  const odd = names.find((n) => !USABLE.test(n) || FIXED.includes(n));
  if (odd !== undefined) return `الاسم «${odd}» في مدخلات السكربت غير صالح. استخدم حروفاً إنجليزية وأرقاماً`;
  if (new Set(names).size < names.length) return 'اسم مكرر في مدخلات السكربت';
  const open = uses.find((u) => !u.table.id);
  if (open) return `لم يُختر مصدر «${open.name}»`;
  return approved ? null : 'السكربت ينتظر اعتمادك';
}
/** Changed code is new code: it waits for approval again. */
export const changesScript = (before, after) => ['language', 'code'].some((k) => after[k] !== undefined && after[k] !== before[k]);

/** An agent whose result is made by its script, without a model. */
export const byScript = (node) => node.by === 'script';
export const scriptOf = (agent) => agent.components.filter((c) => c.type === 'script').at(-1);
/** An agent whose result is that of another workflow. */
export const byWorkflow = (node) => node.by === 'workflow';
export const linkOf = (agent) => agent.components.filter((c) => c.type === 'workflow').at(-1);
/** No model of its own: one of its components makes the result. */
export const byTool = (node) => byScript(node) || byWorkflow(node);
export const workerOf = (agent) => (byScript(agent) ? scriptOf(agent) : byWorkflow(agent) ? linkOf(agent) : undefined);
