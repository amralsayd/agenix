import { listIn } from '../lib/lists.js';
import { isShaped, outputOf, readOutput } from '@domain/output.js';
import { fileName, zip } from '@domain/zip.js';
import { paintedPng } from '../components/MarkedImage.jsx';
import { folderFiles } from '../lib/download.js';
import { api } from '../lib/api.js';

const bytes = (text) => new TextEncoder().encode(text);
/** Text that a spreadsheet would run as a formula is kept as text. */
const cell = (v) => {
  const t = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
  const safe = typeof v !== 'number' && /^[=+\-@\t\r]/.test(t) && !/^[+-]?[\d.,٠-٩]+%?$/.test(t) ? `'${t}` : t;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
/** The mark at the start tells Excel that the text is UTF-8, or Arabic would be unreadable. */
export const csvOf = (columns, rows) => bytes(`\uFEFF${[columns, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`);

const asText = (text) => { try { JSON.parse(text); return '.json'; } catch { return '.txt'; } };

/** Whether an agent has something to take away. */
export const hasOutputs = (step) => ['done', 'awaiting'].includes(step?.status) && step.attempts.length > 0;

/** Everything an agent produced in its latest attempt: its result, tables with all their rows, texts, replies and pictures. */
export async function outputsOf({ base, pid, run, agent }) {
  const step = run.steps[agent.id];
  const attempt = step.attempts.at(-1);
  const text = step.approvedOutput ?? attempt.output;
  const taken = new Set();
  const files = [];
  const add = (name, extension, data) => files.push({ name: fileName(name, extension, taken), data });
  if (isShaped(agent) && outputOf(agent).kind !== 'choice') {
    const { columns, rows } = readOutput(agent, text);
    add(agent.name, '.csv', csvOf(columns, rows.map((r) => columns.map((c) => r[c]))));
  } else if (text.trim()) add(agent.name, isShaped(agent) ? '.txt' : '.md', bytes(text));
  for (const { id, name, result } of attempt.components) {
    const output = step.actions[id]?.result?.output ?? result.output;
    if (output?.type === 'table') { const t = await api('GET', `${base}/${run.id}/tables/${id}`); add(name, '.csv', csvOf(t.columns, t.rows)); }
    if (output?.type === 'folder' && output.files.length) { const dir = fileName(name, '', taken); for (const f of await folderFiles(pid, output)) files.push({ ...f, name: `${dir}/${f.name}` }); }
    if (output?.type === 'text') add(name, '.txt', bytes(output.text));
    if (output?.type === 'web') add(name, '.txt', bytes(`${output.title}\n${output.url}\n\n${output.text}`));
    const rows = output?.request?.method === 'MCP' && !output.response?.truncated ? listIn(output.response?.text) : null;
    if (rows) { const columns = [...new Set(rows.flatMap(Object.keys))]; add(name, '.csv', csvOf(columns, rows.map((r) => columns.map((c) => r[c])))); } else if (output?.type === 'http' && output.response?.text) add(name, asText(output.response.text), bytes(output.response.text));
    if (output?.type === 'image') add(name, '.png', new Uint8Array(await (await paintedPng(pid, output)).arrayBuffer()));
  }
  return files;
}

/** The whole run: the report, then a folder for each agent that worked, in order. */
export async function runArchive({ base, pid, run, workflow, report }) {
  const all = [{ name: 'التقرير.md', data: bytes(report) }];
  const folders = new Set();
  const agents = run.order.map((id) => workflow.agents.find((a) => a.id === id)).filter((a) => a && hasOutputs(run.steps[a.id]));
  for (const [i, agent] of agents.entries()) {
    const folder = fileName(`${i + 1} ${agent.name}`, '', folders);
    for (const f of await outputsOf({ base, pid, run, agent })) all.push({ ...f, name: `${folder}/${f.name}` });
  }
  return new Blob([zip(all)], { type: 'application/zip' });
}
