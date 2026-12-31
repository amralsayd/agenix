// The shared context of a run: what every step may know about the work done before it.
import { branchesOf } from '../domain/conditions.js';
import { INPUT_ID, isCondition, nodesOf } from '../domain/graph.js';
import { decodeText, readTable } from '../storage/file-content.js';
import { canSee, clip, plain, table, tableOf } from './prompt.js';

const MAX_TOTAL = 30 * 1024 * 1024;
const MAX_FILES = 150;
const two = (n) => String(n).padStart(2, '0');
const csv = (rows) => rows.map((r) => r.map((v) => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(',')).join('\n');

const STATE = { done: 'اكتمل', skipped: 'تم تجاوزه', failed: 'فشل' };
/** The whole workflow in a few lines, so a step knows its place in it. */
function mapOf(run, node) {
  const nodes = new Map(nodesOf(run.workflow).map((n) => [n.id, n]));
  return run.order.map((id, i) => {
    const n = nodes.get(id);
    const step = run.steps[id];
    const decision = isCondition(n) && step.status === 'done' ? `، واختير المسار «${branchesOf(n).find((b) => b.id === step.branchId)?.label}»` : '';
    return `${i + 1}. «${plain(n.name)}»${n.role ? ` (${plain(n.role)})` : ''}: ${id === node.id ? 'أنت' : `${STATE[step.status] ?? 'لم يبدأ'}${decision}`}`;
  }).join('\n');
}

const finished = (run, node) => run.order.filter((id) => id !== node.id && run.steps[id].status === 'done')
  .map((id) => run.workflow.agents.find((a) => a.id === id)).filter(Boolean)
  .map((agent) => ({ agent, step: run.steps[agent.id], attempt: run.steps[agent.id].attempts.at(-1) }));
const resultOf = ({ step, attempt }) => [step.approvedOutput.trim() || 'بلا نص', ...attempt.components.filter((c) => c.final && c.result.output.type !== 'image').map((c) => (c.result.output.type === 'folder' ? clip(c.result.output.text) : table(tableOf(c.result))))].join('\n\n');

/** Files of a step that its designer allowed to leave the device. */
function allowed(run, components, attached) {
  const shares = (id) => (id === INPUT_ID ? run.workflow.input.share : attached.find((c) => c.id === id)?.config.share);
  return components.filter((c) => c.result.output?.type === 'files' && shares(c.id)).flatMap((c) => c.result.output.files);
}

/** A file as Claude can read it: tables in full as CSV, text as UTF-8, images as they are. */
async function readable(file, name, load) {
  if (file.kind === 'table') return (await readTable(file.name, await load())).map((s, i) => ({ path: `files/${name}-${i + 1}.csv`, title: `جدول «${s.name}» كاملاً من «${file.name}»، صفوفه ${s.rows.length}`, data: Buffer.from(csv([s.columns, ...s.rows])) }));
  if (file.kind === 'text') return [{ path: `files/${name}.txt`, title: `نص «${file.name}» كاملاً`, data: Buffer.from(decodeText(await load(), true)) }];
  if (canSee(file)) return [{ path: `files/${name}.${file.mime.split('/')[1]}`, title: `صورة «${file.name}»`, data: await load() }];
  return [];
}

/**
 * With tools, the context is a folder the agent opens what it needs from. Without them, earlier results go into the
 * prompt itself. `ai` holds the project's choices, frozen when the run was created.
 */
export async function contextFor({ run, node, received, components, ai, tools, readFile }) {
  const before = ai.sharedContext ? finished(run, node) : [];
  const text = ai.sharedContext ? [`<shared from="سير الآلية">\n${mapOf(run, node)}\n</shared>`] : [];
  if (!tools) {
    const known = new Set(received.map((r) => r.id));
    text.push(...before.filter((b) => !known.has(b.agent.id)).map((b) => `<shared from="${plain(b.agent.name).replace(/["<>\n]/g, ' ')}">\n${clip(resultOf(b))}\n</shared>`));
    return { files: [], names: {}, text };
  }

  const files = before.map((b, i) => ({ path: `steps/${two(i + 1)}.md`, title: `نتيجة «${b.agent.name}» كاملة`, data: Buffer.from(`# ${b.agent.name}\n\n${resultOf(b)}\n`) }));
  const raw = [...allowed(run, components, node.components), ...before.flatMap((b) => allowed(run, b.attempt.components, b.agent.components))];
  const unique = raw.filter((f, i) => raw.findIndex((x) => x.id === f.id) === i);
  let total = files.reduce((sum, f) => sum + f.data.length, 0);
  const left = [];
  for (const [i, file] of unique.entries()) {
    const parts = files.length < MAX_FILES && total < MAX_TOTAL ? await readable(file, two(i + 1), () => readFile(file.id)) : null;
    const size = parts?.reduce((sum, p) => sum + p.data.length, 0) ?? 0;
    if (!parts || total + size > MAX_TOTAL) { left.push(file.name); continue; }
    total += size;
    files.push(...parts);
  }
  if (files.length) {
    text.push(`<shared from="ملفات السياق المشترك">\nفي مجلدك الحالي، وتفتحها بالأدوات Read و Grep و Glob:\n${files.map((f) => `- ${f.path}: ${plain(f.title)}`).join('\n')}${left.length ? `\nلم تُضف لكبر الحجم: ${left.map(plain).join('، ')}` : ''}\n</shared>`);
  }
  return { files, names: Object.fromEntries(files.map((f) => [f.path, f.title])), text };
}
