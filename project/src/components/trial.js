import { createTables } from './tables.js';
import { runComponent } from './run.js';
import { runCode } from './script.js';
import { isCall, sendsData } from '../domain/components.js';
import { invalid } from '../domain/errors.js';
import { readOutput, sampleRows, writeOutput } from '../domain/output.js';

/**
 * What a component needs to work outside a run: tables read example files, and API replies are fetched now, or taken
 * from `replies` when they were kept. `outputs` are the agents with a shaped result: { id, name, output }. Only requests that send nothing are made. New replies are added to `replies`.
 */
export function trialTables({ pid, files, connections, related, outputs = [], replies = {}, offline = false, scripts, input = '' }) {
  const find = (id) => related.find((c) => c.id === id);
  const responseOf = async (id) => {
    if (Object.hasOwn(replies, id)) return replies[id];
    const source = find(id);
    if (offline || !source || !isCall(source) || sendsData(source)) return null;
    const result = await runComponent(source, { pid, live: false, files, connections });
    if (result.status === 'error') throw invalid(result.message);
    replies[id] = result.output.response;
    return replies[id];
  };
  return createTables({ pid, files, find, responseOf, runScript: (c, inputs) => runCode(c, inputs, scripts), startOf: () => ({ input, received: '' }), provided: (c) => c.config.sampleIds,
    // Agents write only while a workflow runs, so example rows of the same shape stand in.
    resultOf: (id) => { const agent = outputs.find((a) => a.id === id); return agent ? readOutput(agent, writeOutput(agent, sampleRows(agent))) : null; },
    receivedOf: (config) => ({ text: '', sample: config.sample }) });
}
