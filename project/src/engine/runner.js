import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { linksIn, resultAgents, resultShape } from '../domain/linked.js';
import { bySelf } from '../domain/browser.js';
import { byTool, workerOf } from '../domain/script.js';
import { runCode } from '../components/script.js';
import { runComponent } from '../components/run.js';
import { createTables } from '../components/tables.js';
import { catalogueFor, sendsData } from '../domain/components.js';
import { conflict, invalid, notFound } from '../domain/errors.js';
import { branchesOf, describeBranch } from '../domain/conditions.js';
import { branchOf, downstreamOf, executionOrder, INPUT_ID, isCondition, nodeOf, nodesOf, sameDesign, upstreamOf } from '../domain/graph.js';
import { EFFORT_NAMES, viaOf, WAYS } from '../domain/ai.js';
import { choosers, externalNodes, isActive, mayHaveSent, needsApproval, needsYes, nextAgentId, runState, setupProblems, shouldSkip, wayTo, withChoices } from '../domain/run.js';
import { fromAnswer, isShaped, outputOf, readOutput, writeOutput } from '../domain/output.js';
import { fileProblem, findComponent, findShaped, neededFrom, readsOf, titleOf, usableValues, workOrder, writersOf } from '../domain/tables.js';
import { fillComponent, fillRules, readable, sharedIn, hasToken } from '../domain/templates.js';
import { evaluate } from './conditions.js';
import { costOf, NO_KEY, readUsage } from '../providers/claude.js';
import { contextFor } from '../providers/context.js';
import { agentPrompt, decisionPrompt, tableOf } from '../providers/prompt.js';
import { write } from '../providers/stand-in.js';
import { entryOf } from '../storage/usage.js';
import { upgrade } from '../storage/repository.js';
import { assertId, listIds, readJson, writeJson } from '../storage/json-store.js';

const now = () => new Date().toISOString();
/** Workflows inside workflows, in one run. A design never loops, but it may be edited while a run is under way. */
const MAX_DEPTH = 8;
/** Not a failure: the step goes on when the workflow it uses has got what it waits for. */
const WAITING = Symbol('waiting');
const INTERRUPTED = 'توقف التطبيق أثناء عمل هذا الوكيل. أعد المحاولة.';

export function createRunner({ repo, files, connections, config, claude, bridge, waysNow, log, delay, usage, settings, scripts, remember }) {
  /** Told when a run comes to its end, once each time. */
  let onEnded = null;
  async function ended(key, run) {
    const state = runState(run);
    if (!onEnded || !['done', 'failed'].includes(state)) return;
    await onEnded(key, view(run)).catch((err) => log?.error(err));
  }
  /** Counts what a real model used, also when its answer was cut off. */
  async function count(key, run, node, attempt) {
    const entry = usage && entryOf(run, key.wid, node, attempt);
    if (entry) await usage.record(key.pid, entry).catch((err) => log?.error(err));
  }
  /** Runs being worked on right now; one worker per run. */
  const active = new Map();
  const dirOf = ({ pid, wid }) => path.join(repo.workflowDir(pid, wid), 'runs');
  const fileOf = (key) => path.join(dirOf(key), `${assertId(key.rid)}.json`);
  /** Runs saved by earlier releases had no conditions. */
  const load = async (key) => { const run = await readJson(fileOf(key)); return run && { ...run, workflow: upgrade(run.workflow) }; };
  const read = async (key) => (await load(key)) ?? Promise.reject(notFound('التشغيل'));
  const view = (run) => ({ ...run, state: runState(run), active: active.has(run.id) });

  async function save(key, run) {
    await repo.getWorkflow(key.pid, key.wid); // never bring back the folder of a deleted workflow
    run.updatedAt = now();
    await writeJson(fileOf(key), run);
  }
  const note = (run, agentId, tone, text) => run.events.push({ at: now(), agentId, tone, text });

  /** A step still marked as running without a worker was cut off by a restart. */
  function recover(run) {
    for (const [id, step] of Object.entries(run.steps)) {
      if (step.status !== 'running') continue;
      step.status = 'failed';
      step.attempts.at(-1).error = INTERRUPTED;
      for (const a of Object.values(step.actions)) if (a.state === 'sending') a.state = 'unknown';
      note(run, id, 'error', INTERRUPTED);
    }
    return run;
  }

  /** Holds the run for one piece of work; a second request is refused, not queued. */
  async function claim(key) {
    if (active.has(key.rid)) throw conflict('هذا التشغيل يعمل الآن. انتظر حتى يتوقف.');
    active.set(key.rid, { stop: false });
    try {
      const run = recover(await read(key));
      active.get(key.rid).run = run; // so a choice for a later card can reach the work under way
      return run;
    } catch (err) {
      active.delete(key.rid);
      throw err;
    }
  }
  async function withRun(key, task) {
    const run = await claim(key);
    try {
      await task(run);
    } finally {
      active.delete(key.rid);
    }
    return view(run);
  }

  function fail(run, agentId, err) {
    if (!err.statusCode) log?.error(err);
    const message = err.statusCode ? err.message : 'حدث خطأ غير متوقع. التفاصيل في سجل الحاوية.';
    run.steps[agentId].status = 'failed';
    run.steps[agentId].attempts.at(-1).error = message;
    note(run, agentId, 'error', message);
  }

  /** What reaches a card. Through a condition comes the text of the card before it. */
  function receivedBy(run, node) {
    const { workflow } = run;
    const all = node.inputs.agentIds.filter((s) => isActive(run, s)).map((s) => {
      const step = run.steps[nodeOf(s)];
      const origin = step.origin ?? { id: nodeOf(s), name: workflow.agents.find((a) => a.id === nodeOf(s)).name };
      return { ...origin, text: step.approvedOutput };
    });
    if (node.inputs.initial) all.unshift({ id: INPUT_ID, name: 'المدخل الأولي', text: workflow.input.text });
    return all.filter((r, i) => all.findIndex((x) => x.id === r.id) === i);
  }
  /** Calculated tables travel with the text, so figures are read from their source and not from someone's wording. */
  const withTables = (run, received) => received.map((r) => ({
    ...r, tables: run.steps[r.id]?.attempts.at(-1)?.components.filter((c) => c.final && c.result.output.type !== 'image').map((c) => tableOf(c.result)) ?? [],
  }));

  /** The project's choices when the run was created. Runs of earlier releases knew only the API, without shared context. */
  const aiOf = (run) => run.ai ?? { via: 'api', sharedContext: false, tools: false };

  /** The design as it was, without the models chosen for this run alone. */
  const designOf = (run) => withChoices(run.workflow, run.replaced);
  function checkChoice({ model, effort }, node) {
    const known = config.models.find((m) => m.id === model);
    if (!known) throw invalid(`النموذج «${model}» غير موجود في قائمة النماذج.`);
    if (known.efforts.length && !known.efforts.includes(effort)) throw invalid(`${known.name} لا يدعم هذا الجهد.`);
    if (node.branches && !known.external) throw invalid('يحتاج هذا الشرط إلى نموذج Claude.');
    return known;
  }
  const partOf = ({ model, effort, via }) => ({ model, effort, via });

  /** The model that really works on this card: a test always uses the stand-in, whatever was chosen. */
  function modelFor(run, node) {
    if (byTool(node)) return { real: false, chosen: null, used: null };
    const chosen = config.models.find((m) => m.id === node.model);
    const real = run.mode === 'live' && chosen?.external;
    if (!real) return { real, chosen, used: null };
    const via = viaOf(node, { aiVia: aiOf(run).via });
    if (via === 'api' && !claude) throw invalid(NO_KEY);
    return { real, chosen, provider: via === 'api' ? claude : bridge, used: { id: chosen.id, name: chosen.name, effort: node.effort, via } };
  }
  /** Passes text through and keeps the bill up to date, even when the answer is cut off. */
  async function* billed(attempt, model, chunks) {
    // One attempt may ask several times, as when an agent browses. Each question adds to what the ones before it used.
    const [before, paid] = [attempt.usage, attempt.cost ?? 0];
    let own = null;
    for await (const part of chunks) {
      if (!part.usage) yield part;
      else {
        own = readUsage(own, part.usage);
        attempt.usage = { input: own.input + (before?.input ?? 0), output: own.output + (before?.output ?? 0) };
        // Claude Code reports its own figure; the API leaves the sum to us.
        attempt.cost = Number((paid + (part.cost ?? costOf(model, own))).toFixed(6));
        if (part.model && !part.model.startsWith(model.id)) yield { other: part.model };
      }
    }
  }

  async function askModel(run, condition, attempt) {
    const { chosen, used, provider } = modelFor(run, condition);
    attempt.model = used;
    const branches = branchesOf(condition);
    const { codes, ...prompt } = decisionPrompt({ condition, branches, received: withTables(run, attempt.received)[0] });
    let text = '';
    for await (const part of billed(attempt, chosen, provider.stream({ model: chosen.id, effort: condition.effort, maxTokens: chosen.maxTokens, ...prompt }))) if (typeof part === 'string') text += part;
    let answer;
    try { answer = JSON.parse(text); } catch { /* handled below */ }
    const branch = branches[codes.indexOf(answer?.path)];
    if (!branch) throw invalid('لم يُرجع Claude قراراً واضحاً. أعد المحاولة.');
    return { branchId: branch.id, label: branch.label, by: 'model', checks: [], reason: String(answer.reason ?? '').slice(0, 1000) };
  }

  /** What lets a component browse by itself: the model of its agent decides, and whoever has the run open can watch. */
  const browsing = (key, attempt, agent, { chosen, provider }, { emit, progress }) => ({
    async decide({ system, text, schema }) {
      let answer = '';
      for await (const part of billed(attempt, chosen, provider.stream({ model: chosen.id, effort: agent.effort, maxTokens: chosen.maxTokens, system, content: [{ type: 'text', text }], format: { type: 'json_schema', schema } }))) {
        if (part.restart) answer = '';
        else if (typeof part === 'string') answer += part;
      }
      try { return JSON.parse(answer); } catch { return null; }
    },
    watch(view) {
      const browse = { ...view, agentId: agent.id };
      active.get(key.rid).browse = browse; // for a page opened, or reloaded, along the way
      emit({ type: 'browse', browse });
    },
    log: progress,
    stopped: () => Boolean(active.get(key.rid)?.stop),
  });

  const progressOf = (key, run, id, emit) => async (tone, text) => { note(run, id, tone, text); await save(key, run); emit({ type: 'run', run: view(run) }); };

  function take(run, condition, decision) {
    const step = run.steps[condition.id];
    const attempt = step.attempts.at(-1);
    const [{ text, ...origin }] = attempt.received;
    attempt.decision = decision;
    Object.assign(step, { status: 'done', branchId: decision.branchId, approvedOutput: text, origin });
  }
  /** Replies of API components that already ran, or that ran a moment ago in the card now at work. */
  const responseOf = (run) => (componentId) => {
    for (const step of Object.values(run.steps)) {
      if (!['done', 'running'].includes(step.status)) continue;
      const result = step.actions[componentId]?.result ?? step.attempts.at(-1)?.components.find((c) => c.id === componentId)?.result;
      if (result?.output?.response) return result.output.response;
    }
    return null;
  };

  async function decideStep(key, run, condition, emit) {
    const step = run.steps[condition.id];
    const started = performance.now();
    const attempt = { startedAt: now(), ms: null, received: receivedBy(run, condition), components: [], output: '', tokens: null, error: null, decision: null };
    Object.assign(step, { status: 'running', approvedOutput: null, branchId: null });
    step.attempts.push(attempt);
    const progress = progressOf(key, run, condition.id, emit);
    try {
      if (condition.kind === 'user' || (condition.kind === 'model' && run.mode === 'test')) {
        if (run.mode === 'live') {
          step.status = 'awaiting';
          return await progress('wait', 'ينتظر قرارك');
        }
        const [first] = condition.branches;
        take(run, condition, { branchId: first.id, label: first.label, by: 'test', checks: [] });
        return await progress('warn', `${condition.kind === 'model' ? 'القرار لـ Claude' : 'القرار لك'} في التشغيل الفعلي. سلك الاختبار المسار الأول «${first.label}»، ويمكنك تجربة غيره.`);
      }
      if (condition.kind === 'model') {
        await progress('info', 'يقرأ Claude النتيجة ليختار المسار');
        const decision = await askModel(run, condition, attempt);
        attempt.ms = Math.round(performance.now() - started);
        take(run, condition, decision);
        return await progress('ok', `اختار Claude المسار «${decision.label}»: ${decision.reason}`);
      }
      const tables = tablesIn(key, run);
      const ready = sharedIn(condition).length ? fillRules(condition, { outputs: await outputsOf(run, condition, null, tables) }) : condition;
      const decision = await evaluate(ready, { tableOf: tables.tableOf, textOf: (id) => textOf(run, id, tables), text: attempt.received[0].text, responseOf: responseOf(run) });
      attempt.ms = Math.round(performance.now() - started);
      take(run, condition, { ...decision, by: 'rules' });
      const chosen = condition.branches.find((b) => b.id === decision.branchId);
      return await progress('ok', `المسار: «${decision.label}»، ${chosen ? `لأن ${describeBranch(chosen)}` : 'لأن شروط المسارات الأخرى لم تنطبق'}`);
    } catch (err) {
      attempt.ms = Math.round(performance.now() - started);
      fail(run, condition.id, err);
      await save(key, run);
      return emit({ type: 'run', run: view(run) });
    } finally {
      await count(key, run, condition, attempt);
    }
  }

  /** The shaped result of an agent as a table: what was approved, or what it has just written. Null for any other id. */
  function shapedResult(run, id) {
    const agent = findShaped(run.workflow, id);
    if (!agent) return null;
    const step = run.steps[id];
    if (!['done', 'running'].includes(step.status)) throw invalid(`«${agent.name}» لم يعمل في هذا التشغيل، فلا يوجد مخرج يُقرأ منه.`);
    return readOutput(agent, step.approvedOutput ?? step.attempts.at(-1).output);
  }

  /** Tables of this run: the frozen components, reading the files its operator gave. */
  const ownerOf = (run, id) => run.workflow.agents.find((a) => a.components.some((c) => c.id === id));
  const tablesIn = (key, run) => {
    const tables = createTables({
    pid: key.pid, files, find: (id) => findComponent(run.workflow, id),
    provided: (c) => Object.values(run.steps).find((s) => s.provided?.[c.id])?.provided[c.id],
    responseOf: responseOf(run),
    resultOf: (id) => shapedResult(run, id),
    mappingOf: (c) => Object.values(run.steps).find((s) => s.provided?.[c.id])?.mapping?.[c.id],
    // Kept for the attempt it belongs to: doing the step again runs the script again.
    runScript: (c, inputs) => remember(`${run.id}/${run.steps[ownerOf(run, c.id).id].attempts.at(-1)?.startedAt}`, c, inputs, () => runCode(c, inputs, scripts)),
    startOf: (c) => ({ input: run.workflow.input.text, received: (run.steps[ownerOf(run, c.id).id].attempts.at(-1)?.received ?? []).map((r) => r.text).join('\n\n') }),
    textOf: (id) => textOf(run, id, tables),
    linkedOf: async (c) => {
      const link = run.steps[ownerOf(run, c.id).id].links?.[c.id];
      const child = link && await load({ pid: key.pid, wid: link.wid, rid: link.rid });
      if (!child) throw invalid(`حُذف تشغيل الآلية التي يستخدمها «${titleOf(c)}»، فلا يمكن قراءة جدولها. أعد تنفيذ خطوته.`);
      return linkedTable({ pid: key.pid, wid: link.wid, rid: link.rid }, child);
    },
    folderOf: (id) => Object.values(run.steps).flatMap((s) => s.attempts.at(-1)?.components ?? []).find((c) => c.id === id && c.result.output?.type === 'folder')?.result.output.files,
    // The text its agent received, now or when it worked. A test has no model to write JSON, so an example may stand in.
    fill: async (component) => { const owner = ownerOf(run, component.id); return fillComponent(component, await valuesFor(run, owner, component, run.steps[owner.id].attempts.at(-1)?.received ?? [], tables)); },
    receivedOf: async (config) => {
      if (config.from === 'step') return { text: await textOf(run, config.table.id, tables), ...(run.mode === 'test' && { sample: config.sample }) };
      const owner = run.workflow.agents.find((a) => a.components.some((c) => c.config === config));
      const received = run.steps[owner.id].attempts.at(-1)?.received ?? [];
      return { text: received.map((r) => r.text).join('\n\n'), ...(run.mode === 'test' && { sample: config.sample }) };
    },
    });
    return tables;
  };

  function staleAfter(run, id) {
    for (const later of downstreamOf(nodesOf(run.workflow), id)) {
      const step = run.steps[later];
      if (step.status !== 'pending') Object.assign(step, { status: 'stale', approvedOutput: null, branchId: null, links: {} });
    }
  }
  /** Sends a finished condition down another path; everything after it works again. */
  function force(run, condition, branchId) {
    const step = run.steps[condition.id];
    step.attempts.push({ ...step.attempts.at(-1), startedAt: now(), ms: null });
    staleAfter(run, condition.id);
    take(run, condition, { branchId, label: branchesOf(condition).find((b) => b.id === branchId).label, by: 'test', checks: [] });
  }

  /**
   * "Try every path": called when a pass ends, by reaching the report or by a failure. Notes how the paths it went
   * through did, then opens one that has not been tried. False when there is nothing left to do, or nothing can be done.
   */
  function nextPass(run, failedId) {
    const { conditions } = run.workflow;
    const nodes = nodesOf(run.workflow);
    const { results } = run.paths;
    const above = failedId ? upstreamOf(nodes, nodes.find((n) => n.id === failedId)) : new Set();
    const ended = conditions.filter((c) => run.steps[c.id].status === 'done');
    const guilty = ended.filter((c) => above.has(c.id));
    if (failedId && !guilty.length) return false; // it failed before any choice, so every path would fail the same way
    const report = (condition, branchId, state, extra = {}) => {
      const known = results.find((r) => r.conditionId === condition.id && r.branchId === branchId);
      if (!known) results.push({ conditionId: condition.id, branchId, state, agentId: null, error: null, ...extra });
      else if (state === 'failed') Object.assign(known, { state, ...extra });
    };
    for (const c of ended) {
      if (guilty.includes(c)) report(c, run.steps[c.id].branchId, 'failed', { agentId: failedId, error: run.steps[failedId].attempts.at(-1).error });
      else if (!failedId) report(c, run.steps[c.id].branchId, 'ok');
    }
    const untried = (c) => branchesOf(c).filter((b) => !results.some((r) => r.conditionId === c.id && r.branchId === b.id));
    const inOrder = run.order.map((id) => conditions.find((c) => c.id === id)).filter((c) => c && untried(c).length);
    // The deepest first: choosing an earlier one would close the way to it.
    const direct = inOrder.filter((c) => run.steps[c.id].status === 'done' && !(failedId && !guilty.includes(c))).at(-1);
    if (direct) { force(run, direct, untried(direct)[0].id); return true; }
    for (const c of inOrder) {
      const way = wayTo(run, c);
      const key = `${c.id}<${way}`;
      if (way && !run.paths.opened.includes(key)) {
        run.paths.opened.push(key);
        force(run, conditions.find((x) => x.id === nodeOf(way)), branchOf(way));
        return true;
      }
      // The failure stands in the way: go back to a path that worked, and look for this one from there.
      const back = failedId && guilty.map((g) => results.find((r) => r.conditionId === g.id && r.state === 'ok')).filter(Boolean).at(-1);
      if (back && !run.paths.opened.includes(`${c.id}<back`)) {
        run.paths.opened.push(`${c.id}<back`);
        force(run, conditions.find((x) => x.id === back.conditionId), back.branchId);
        return true;
      }
      for (const b of untried(c)) report(c, b.id, 'unreached');
    }
    Object.assign(run.paths, { auto: false, finished: true });
    return false;
  }

  /** Results of the cards before `node`, taken from the latest run that has them all. */
  async function seedFor(key, node, workflow, mode) {
    const before = [...upstreamOf(nodesOf(workflow), node)];
    if (!before.length) return { before, steps: {}, from: null };
    const runs = (await Promise.all((await listIds(dirOf(key))).map((rid) => load({ ...key, rid })))).filter((r) => r && !active.has(r.id));
    // A real model deserves real text to work on; a test takes whatever is newest.
    const rank = (r) => (mode === 'live' && r.mode === 'live' ? 1 : 0);
    runs.sort((a, b) => rank(b) - rank(a) || b.createdAt.localeCompare(a.createdAt));
    for (const old of runs) {
      if (!before.every((id) => ['done', 'skipped'].includes(old.steps[id]?.status))) continue;
      const steps = Object.fromEntries(before.map((id) => [id, structuredClone(old.steps[id])]));
      // A path that was not taken then is opened now, as long as the work before it was done.
      const ready = node.inputs.agentIds.some((s) => steps[nodeOf(s)].status === 'done'
        && (branchOf(s) === null || workflow.conditions.some((c) => c.id === nodeOf(s) && branchesOf(c).some((b) => b.id === branchOf(s)))));
      if (ready) return { before, steps, from: { id: old.id, mode: old.mode, createdAt: old.createdAt }, own: old.steps[node.id] };
    }
    return { before, steps: null, from: null };
  }

  /** Opens the path that leads to a card tried on its own, when the data chose another one. */
  function openWay(run, node) {
    for (let way = wayTo(run, node); shouldSkip(run, node) && way; way = wayTo(run, node)) {
      const condition = run.workflow.conditions.find((c) => c.id === nodeOf(way));
      force(run, condition, branchOf(way));
      note(run, condition.id, 'info', `فُتح المسار «${run.steps[condition.id].attempts.at(-1).decision.label}» لأنه يقود إلى الوكيل المطلوب تجربته`);
    }
  }

  /** The newest runs by file time, without reading the others. */
  async function latestRuns(key, count) {
    const times = await Promise.all((await listIds(dirOf(key))).map(async (rid) => ({ rid, at: (await stat(fileOf({ ...key, rid })).catch(() => null))?.mtimeMs ?? 0 })));
    const newest = times.sort((a, b) => b.at - a.at).slice(0, count);
    return (await Promise.all(newest.map(({ rid }) => load({ ...key, rid })))).filter(Boolean).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  /** What a component brought, as a value: rows, the data of a reply, or a text. Undefined when it did not work. */
  async function partValue(run, component, tables) {
    const step = run.steps[ownerOf(run, component.id).id];
    if (!['done', 'running'].includes(step.status)) return undefined;
    const output = step.attempts.at(-1)?.components.find((c) => c.id === component.id)?.result.output;
    if (!output) return undefined;
    if (output.type === 'table') return (await tables.compute(component)).rows;
    if (output.type === 'http') { const { text } = output.response; try { return JSON.parse(text); } catch { return text; } }
    if (output.type !== 'files') return output.text;
    const texts = output.files.filter((f) => f.text !== undefined).map((f) => f.text);
    return texts.length ? texts.join('\n\n') : output.files.map((f) => f.name).join('، ');
  }
  /** Any earlier step as a text. */
  async function textOf(run, id, tables) {
    const component = findComponent(run.workflow, id);
    const value = component ? await partValue(run, component, tables) : run.steps[id]?.status === 'done' ? run.steps[id].approvedOutput : undefined;
    if (value === undefined) throw invalid('الخطوة المطلوب نصها لم تعمل في هذا التشغيل.');
    return readable(value);
  }
  /** The values of earlier steps that this component, or condition, asks for. A step on a path not taken has none. */
  async function outputsOf(run, node, component, tables) {
    const wanted = sharedIn(component ?? node);
    const found = {};
    if (!wanted.length) return found;
    for (const { label, agent: from, column, component: part } of usableValues(run.workflow, node, component)) {
      if (!wanted.includes(label)) continue;
      if (part) { const v = await partValue(run, part, tables); if (v !== undefined) found[label] = v; continue; }
      if (run.steps[from.id].status !== 'done') continue;
      const { kind } = outputOf(from);
      if (['text', 'choice'].includes(kind)) { found[label] = run.steps[from.id].approvedOutput.trim(); continue; }
      const { rows } = shapedResult(run, from.id);
      found[label] = column ? rows[0][column] : kind === 'fields' ? rows[0] : rows;
    }
    return found;
  }
  const valuesFor = async (run, agent, component, received, tables, result) => ({ outputs: await outputsOf(run, agent, component, tables), input: run.workflow.input.text, received: received.map((r) => r.text).join('\n\n'), ...(result !== undefined && { result }) });

  /** Pictures from earlier agents that this one must see, because it marks places on them. */
  function picturesFor(run, agent, attempt) {
    const ids = agent.components.filter((c) => c.type === 'draw').map((c) => c.config.image.id).filter((id) => !attempt.components.some((c) => c.id === id));
    return [...new Set(ids)].flatMap((id) => {
      const record = Object.values(run.steps).map((s) => s.attempts.at(-1)?.components.find((c) => c.id === id)).find(Boolean);
      return record?.result.output ? [{ component: findComponent(run.workflow, id), record }] : [];
    });
  }

  /** Links a component may open. One that a model wrote is opened only when a page or a service showed it, so it can carry nothing out. */
  async function linksFor(key, run, component) {
    const parts = run.workflow.agents.flatMap((a) => a.components);
    const hosts = parts.filter((c) => ['web', 'browser'].includes(c.type) && !hasToken(c.config.url)).map((c) => URL.parse(/^https?:/i.test(c.config.url.trim()) ? c.config.url.trim() : `https://${c.config.url.trim()}`)?.hostname).filter(Boolean);
    if (!writersOf(run.workflow, component.config.table.id).length) return { hosts, known: () => true };
    const shown = (await runsWithin(key, run)).flatMap((r) => Object.values(r.steps)).flatMap((s) => s.attempts.at(-1)?.components ?? []).map((c) => c.result.output).filter(Boolean)
      .flatMap((o) => (o.type === 'http' ? [o.response?.text] : o.type === 'web' ? [o.text, ...o.links.map((l) => l.href)] : [])).filter(Boolean);
    return { hosts, known: (url) => shown.some((t) => t.includes(url)) };
  }

  /** What a script gave, as the result of its agent, in the shape the agent promises. */
  async function resultOfScript(agent, output, table) {
    const { kind } = outputOf(agent);
    if (output.type !== 'table') return kind === 'choice' ? output.text.trim() : output.text;
    const { columns, rows } = await table();
    if (kind === 'choice') return String(rows[0]?.[columns[0]] ?? '').trim();
    if (isShaped(agent)) return writeOutput(agent, rows);
    return rows.length ? `${readable(rows)}${rows.length > 100 ? `\n\nهذه أول 100 صف من ${rows.length}.` : ''}` : 'لا توجد صفوف.';
  }

  /** A run, and the runs of the workflows it used, at any depth. */
  async function runsWithin(key, run) {
    const links = Object.values(run.steps).flatMap((s) => Object.values(s.links ?? {}));
    const inside = await Promise.all(links.map(async (l) => { const k = { pid: key.pid, wid: l.wid, rid: l.rid }; const child = await load(k); return child ? runsWithin(k, child) : []; }));
    return [run, ...inside.flat()];
  }
  /** Agents whose results a finished run hands over: those at its ends that worked, or the last one that did. */
  function endsOf(child) {
    const worked = (a) => a && child.steps[a.id].status === 'done';
    const ends = resultAgents(child.workflow).filter(worked);
    return ends.length ? ends : child.order.map((id) => child.workflow.agents.find((a) => a.id === id)).filter(worked).slice(-1);
  }
  async function linkedTable(childKey, child) {
    const tables = tablesIn(childKey, child);
    const all = await Promise.all(endsOf(child).map((a) => shapedResult(child, a.id) ?? tables.compute(workerOf(a))));
    return { columns: all[0].columns, rows: all.flatMap((t) => t.rows) };
  }
  /** What a finished workflow gave, as the result of the component that used it. */
  async function linkedResult(childKey, child, component) {
    const name = titleOf(component);
    const ends = endsOf(child);
    if (!ends.length) throw invalid(`انتهت الآلية «${child.workflow.name}» دون أن يعمل أي وكيل فيها.`);
    const text = ends.length === 1 ? child.steps[ends[0].id].approvedOutput : ends.map((a) => `## ${a.name}\n\n${child.steps[a.id].approvedOutput}`).join('\n\n');
    const { output } = resultShape(child.workflow, ends);
    const message = `اكتملت الآلية «${child.workflow.name}».`;
    if (output === 'table') {
      const { columns, rows } = await linkedTable(childKey, child);
      return { status: rows.length ? 'ok' : 'note', message: `${message} عدد الصفوف الناتجة: ${rows.length}.`, output: { type: 'table', name, columns, rowCount: rows.length, rows: rows.slice(0, 100).map((r) => columns.map((c) => r[c] ?? null)) } };
    }
    if (output === 'folder') {
      const saved = ends.flatMap((a) => child.steps[a.id].attempts.at(-1).components).map((c) => c.result.output).filter((o) => o?.type === 'folder').flatMap((o) => o.files);
      return { status: 'ok', message: `${message} عدد ملفاتها: ${saved.length}.`, output: { type: 'folder', name, files: saved, failed: [], text } };
    }
    return { status: 'ok', message, output: { type: 'text', name, text } };
  }

  const settledIn = (r) => r.order.filter((id) => ['done', 'skipped'].includes(r.steps[id].status));
  const nameIn = (r, id) => nodesOf(r.workflow).find((n) => n.id === id)?.name ?? '';
  /** What the page shows about the run of a used workflow. */
  const linkState = (child) => {
    const next = nextAgentId(child);
    return { state: child.active ? 'running' : child.state, done: settledIn(child).length, total: child.order.length, now: next && nameIn(child, next) };
  };
  const WAITS = { input: 'تنتظر ملفاً منك', awaiting: 'تنتظر موافقتك أو قرارك', linked: 'تنتظر آلية أخرى تستخدمها', running: 'تعمل الآن من شاشتها', ready: 'متوقفة مؤقتاً' };

  /**
   * Works the workflow behind a component as a run of its own, so its approvals, files and log are its own too.
   * Returns its result, or WAITING when it needs its operator first; then the step goes on from the same run.
   */
  async function runLinked(key, run, agent, component, values, { emit, watching, progress, tables }) {
    const step = run.steps[agent.id];
    step.links ??= {};
    const { workflowId: wid, input, files: sent } = fillComponent(component, values).config;
    const halted = () => !watching() || Boolean(active.get(key.rid)?.stop);
    const known = step.links[component.id];
    let child = known ? await api.get({ pid: key.pid, wid: known.wid, rid: known.rid }).catch((err) => { if (err.statusCode === 404) return null; throw err; }) : null;
    let again = Boolean(child);
    if (!child) {
      const depth = (run.parent?.depth ?? 0) + 1;
      if (depth > MAX_DEPTH) throw invalid('آليات متداخلة أكثر من الحد المسموح.');
      child = await api.create(key.pid, wid, {
        mode: run.mode, external: Boolean(run.agreed), ...(input.trim() && { input }),
        parent: { wid: key.wid, rid: key.rid, name: run.workflow.name, step: agent.name, depth, chain: run.trigger?.chain ?? run.parent?.chain ?? 0 },
      });
      step.links[component.id] = { wid, rid: child.id, name: child.workflow.name };
    }
    const link = step.links[component.id];
    const childKey = { pid: key.pid, wid: link.wid, rid: link.rid };
    const look = (next) => { child = next; Object.assign(link, linkState(child)); };
    const wait = async () => {
      step.status = 'linked';
      await progress('wait', `الآلية «${link.name}» ${WAITS[link.state]}${link.now ? `، عند «${link.now}»` : ''}`);
      return WAITING;
    };
    look(child);
    if (!again) await progress('info', `بدأت الآلية «${link.name}»`);
    for (;;) {
      if (child.active) return wait();
      if (child.state === 'done') return linkedResult(childKey, child, component);
      if (child.state === 'failed') {
        const failed = nextAgentId(child);
        if (!again) throw invalid(`توقفت الآلية «${link.name}» عند «${nameIn(child, failed)}»: ${child.steps[failed].attempts.at(-1).error}`);
        // It goes on from where it stopped: what it had done, or sent, is not done again.
        look(await api.retry(childKey, failed));
      } else if (child.state === 'input') {
        const asker = child.workflow.agents.find((a) => a.id === nextAgentId(child));
        const asks = asker.components.filter((c) => c.type === 'ask').map((c) => ({ c, from: sent.find((f) => f.ask === c.id && f.table.id)?.table }));
        if (asks.some((a) => !a.from)) return wait();
        const given = {};
        for (const { c, from } of asks) given[c.id] = (await tables.filesOf(from)).map((f) => f.id);
        try { look(await api.provide(childKey, asker.id, { files: given })); } catch (err) { if (err.statusCode) err.message = `الملفات المرسلة إلى الآلية «${link.name}» لا تناسبها. ${err.message}`; throw err; }
        await progress('info', `أُرسلت الملفات إلى «${asker.name}» في الآلية «${link.name}»`);
      } else if (child.state === 'awaiting' || halted()) return wait();
      else {
        const go = await api.begin(childKey, { single: false });
        await go((m) => {
          if (m.type !== 'run') return;
          const before = settledIn(child).length;
          look(m.run);
          const settled = settledIn(child);
          if (settled.length > before && child.steps[settled.at(-1)].status === 'done') note(run, agent.id, 'info', `«${link.name}»: اكتمل «${nameIn(child, settled.at(-1))}»`);
          emit({ type: 'run', run: view(run) });
        }, () => !halted());
        look(await api.get(childKey));
        if (['ready', 'linked'].includes(child.state)) return wait();
      }
      again = false;
    }
  }

  async function executeStep(key, run, agentId, emit, watching = () => true) {
    const { workflow } = run;
    const agent = workflow.agents.find((a) => a.id === agentId);
    const step = run.steps[agentId];
    const asks = agent.components.filter((c) => c.type === 'ask');
    if (asks.length && !step.supplied) {
      step.status = 'input';
      await progressOf(key, run, agentId, emit)('wait', `ينتظر منك: ${asks.map(titleOf).join('، ')}`);
      return;
    }
    const tables = tablesIn(key, run);
    const readHere = new Set(agent.components.flatMap(readsOf).map((r) => r.ref.id));
    const started = performance.now();
    const received = receivedBy(run, agent);
    // A step that waited for another workflow goes on with the same attempt.
    const goesOn = step.status === 'linked';
    const attempt = goesOn ? step.attempts.at(-1) : { startedAt: now(), ms: null, received, components: [], output: '', tokens: null, error: null };
    step.status = 'running';
    step.approvedOutput = null;
    if (!goesOn) step.attempts.push(attempt);
    const progress = progressOf(key, run, agentId, emit);
    await progress('info', goesOn ? 'يتابع العمل' : 'بدأ العمل');
    // Never live here: anything that sends only shows what it would send.
    const tryOne = async (component, values, brain) => {
      const linked = component.type === 'workflow' ? await runLinked(key, run, agent, component, values, { emit, watching, progress, tables }) : null;
      if (linked === WAITING) return WAITING;
      const result = await runComponent(component, { pid: key.pid, live: false, files, connections, values, tables, provided: step.provided?.[component.id], ...(component.type === 'save' && { links: await linksFor(key, run, component) }), ...(component.type === 'script' && { keep: true }), ...(linked && { linked }), ...(brain?.real && bySelf(component) && { self: browsing(key, attempt, agent, brain, { emit, progress }) }) }).finally(() => { if (active.get(key.rid)?.browse) { active.get(key.rid).browse = null; emit({ type: 'browse', browse: null }); } });
      const name = titleOf(component);
      // A table that only feeds another component of this agent is a means, not a result.
      attempt.components.push({ id: component.id, name, sends: sendsData(component), final: ['table', 'text', 'image', 'folder'].includes(result.output?.type) && !readHere.has(component.id) && !(component === workerOf(agent) && result.output.type !== 'folder'), result });
      if (result.status === 'error') throw invalid(`«${name}»: ${result.message}`);
      await progress(result.status === 'note' ? 'warn' : 'info', `«${name}»: ${result.message}`);
      return null;
    };
    try {
      const brain = modelFor(run, agent);
      const { real, chosen, used, provider } = brain;
      attempt.model = used;
      // What brings data in works before what calculates from it, however the user listed them.
      const work = workOrder(agent).filter((c) => !sendsData(c) && c.type !== 'draw');
      if (received.some((r) => r.id === INPUT_ID) && workflow.input.fileIds.length) work.unshift({ id: INPUT_ID, type: 'files', config: { fileIds: workflow.input.fileIds, share: workflow.input.share } });
      for (const component of work) {
        if (attempt.components.some((c) => c.id === component.id)) continue;
        if (await tryOne(component, await valuesFor(run, agent, component, received, tables), brain) === WAITING) return;
      }
      const parts = attempt.components.filter((c) => c.final || c.result.output?.type !== 'table');
      let chunks;
      let names = {};
      if (byTool(agent)) {
        attempt.by = agent.by;
        const { id } = workerOf(agent);
        chunks = [await resultOfScript(agent, attempt.components.find((c) => c.id === id).result.output, () => tables.compute(findComponent(workflow, id)))];
      } else if (real) {
        const ai = aiOf(run);
        const tools = used.via === 'bridge' && ai.tools;
        const readFile = (id) => files.read(key.pid, id);
        const seen = picturesFor(run, agent, attempt);
        const attached = [...work, ...seen.map((s) => s.component)];
        const context = await contextFor({ run, node: { ...agent, components: attached }, received, components: [...attempt.components, ...seen.map((s) => s.record)], ai, tools, readFile });
        names = context.names;
        const prompt = await agentPrompt({
          agent, context, readFile, canAttach: used.via === 'api', workflowName: workflow.name, shared: run.shared ?? '', received: withTables(run, received),
          parts: [...parts, ...seen.map((s) => s.record)].map((p) => ({ ...p, share: Boolean(attached.find((c) => c.id === p.id).config.share) })),
        });
        await progress('info', `أُرسلت البيانات إلى ${chosen.name} عبر ${WAYS[used.via]}${context.files.length ? `، ومعها ملفات السياق المشترك (${context.files.length})` : ''}`);
        chunks = billed(attempt, chosen, provider.stream({ model: chosen.id, effort: agent.effort, maxTokens: chosen.maxTokens, tools: context.files.length > 0, ...prompt }));
      } else {
        if (isShaped(agent)) await progress('info', 'المخرج مثال بالشكل المحدد، لأن من يكتبه ليس نموذجاً حقيقياً');
        else if (chosen?.external) await progress('info', `كتب المزوّد البديل بدل ${chosen.name} لأن هذا اختبار`);
        chunks = write({ agent, received, results: parts.map((p) => p.result) }, { delay: run.paths?.auto ? 0 : delay, say: (await settings.words()).say });
      }
      for await (const part of chunks) {
        if (typeof part === 'string') {
          attempt.output += part;
          if (!isShaped(agent)) emit({ type: 'delta', agentId, text: part });
        } else if (part.restart) { // what came before opening files was not the answer
          attempt.output = '';
          emit({ type: 'restart', agentId });
        } else if ('open' in part) await progress('info', names[part.open] ? `فتح ${names[part.open]}` : 'بحث في ملفات السياق المشترك');
        else if (part.other) await progress('warn', `كتب النتيجة النموذج ${part.other} بدل ${chosen.name}. اختاره Claude Code على جهازك.`);
      }
      if (real && !attempt.output.trim()) throw invalid('لم يكتب Claude أي نص. أعد المحاولة.');
      if (isShaped(agent)) {
        if (real) attempt.output = fromAnswer(agent, attempt.output);
        readOutput(agent, attempt.output);
      }
      // These work on what was just written.
      for (const component of agent.components.filter((c) => c.type === 'draw' || sendsData(c))) await tryOne(component, await valuesFor(run, agent, component, received, tables, attempt.output));
      if (!real && !byTool(agent)) attempt.tokens = Math.ceil(attempt.output.length / 4);
      attempt.ms = Math.round(performance.now() - started);
      if (run.mode === 'live' && needsApproval(agent)) {
        step.status = 'awaiting';
        await progress('wait', 'ينتظر موافقتك');
      } else {
        step.status = 'done';
        step.approvedOutput = attempt.output;
        await progress('ok', needsApproval(agent) ? 'اكتمل. تجاوز الاختبار الموافقة ولم يرسل شيئاً.' : 'اكتمل');
      }
    } catch (err) {
      attempt.ms = Math.round(performance.now() - started);
      fail(run, agentId, err);
      await save(key, run);
      emit({ type: 'run', run: view(run) });
    } finally {
      await count(key, run, agent, attempt);
    }
  }

  async function sendAll(key, run, agent, { output, resend }) {
    const step = run.steps[agent.id];
    const tables = tablesIn(key, run);
    for (const component of agent.components.filter(sendsData)) {
      const { name } = catalogueFor(component);
      const values = await valuesFor(run, agent, component, step.attempts.at(-1).received, tables, output);
      const before = step.actions[component.id];
      if (['sent', 'unknown'].includes(before?.state) && !resend) {
        note(run, agent.id, 'info', `«${name}»: لم يُرسل مجدداً لأنه أُرسل من قبل.`);
        continue;
      }
      // On disk before the request leaves, so a crash can never look like "not sent".
      const action = { name, state: 'sending', at: now(), result: null };
      step.actions[component.id] = action;
      await save(key, run);
      let result;
      try {
        result = await runComponent(component, { pid: key.pid, live: true, files, connections, values });
      } catch (err) {
        action.state = 'unknown';
        throw err;
      }
      action.result = result;
      const answered = Boolean(result.output?.response);
      action.state = result.status !== 'error' ? 'sent' : result.output?.sent && !answered ? 'unknown' : 'failed';
      if (result.status === 'error') throw invalid(`«${name}»: ${result.message}`);
      note(run, agent.id, 'ok', `«${name}»: أُرسل. ${result.message}`);
    }
  }

  const api = {
    whenEnded(listener) { onEnded = listener; },

    async list(pid, wid) {
      await repo.getWorkflow(pid, wid);
      const ids = await listIds(dirOf({ pid, wid }));
      const runs = (await Promise.all(ids.map((rid) => load({ pid, wid, rid })))).filter(Boolean);
      return runs
        .map((r) => (active.has(r.id) ? r : recover(r)))
        .map(({ id, mode, createdAt, only, paths, trigger, parent, ...r }) => ({ id, mode, createdAt, trigger: trigger?.name ?? null, parent: parent?.name ?? null, state: runState({ ...r, paths }), only: only ?? null, allPaths: Boolean(paths) }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    /** How each card did the last time it worked, with the settings it had then. */
    async last(pid, wid) {
      await repo.getWorkflow(pid, wid);
      const cards = {};
      for (const run of await latestRuns({ pid, wid }, 5)) {
        for (const node of nodesOf(designOf(run))) {
          const step = run.steps[node.id];
          const seeded = run.only && run.seed && node.id !== run.only;
          // Trying every path leaves the cards of earlier paths skipped at the end, though they did work.
          const attempt = step.attempts.at(-1);
          if (cards[node.id] || seeded || !attempt || !['done', 'failed', 'skipped', 'stale'].includes(step.status)) continue;
          cards[node.id] = { status: attempt.error ? 'failed' : 'done', mode: run.mode, at: attempt.startedAt, error: attempt.error, node };
        }
      }
      return cards;
    },

    /** For each workflow of a project: its latest full run, and whether the design changed since. */
    async outcomes(pid) {
      const found = {};
      for (const w of await repo.listWorkflows(pid)) {
        const run = (await latestRuns({ pid, wid: w.id }, 5)).find((r) => !r.only);
        if (run) found[w.id] = { state: runState(active.has(run.id) ? run : recover(run)), mode: run.mode, at: run.createdAt, failedPaths: run.paths?.results.filter((r) => r.state === 'failed').length ?? 0, changed: !sameDesign(designOf(run), w) };
      }
      return found;
    },

    async get(key) {
      const before = active.has(key.rid);
      const run = await read(key);
      // The operator may have moved a used workflow on, from its own screen.
      for (const step of Object.values(run.steps).filter((s) => s.status === 'linked')) {
        for (const link of Object.values(step.links)) {
          const child = await api.get({ pid: key.pid, wid: link.wid, rid: link.rid }).catch(() => null);
          Object.assign(link, child ? linkState(child) : { state: 'deleted', now: null });
        }
      }
      const browse = active.get(key.rid)?.browse;
      return { ...view(before || active.has(key.rid) ? run : recover(run)), ...(browse && { browse }) };
    },

    /** A calculated table with all its rows; the run itself keeps only the first ones. */
    async table(key, id) {
      const run = await read(key);
      const component = findComponent(run.workflow, id);
      const step = component && run.steps[ownerOf(run, id).id];
      if (step?.status !== 'done' && step?.status !== 'awaiting') throw invalid('هذا الجدول غير متاح، لأن وكيله لم يكتمل.');
      if (step.attempts.at(-1).components.find((c) => c.id === id)?.result.output?.type !== 'table') throw notFound('الجدول');
      step.status = 'running'; // in memory only: its replies are read while it waits for approval too
      const { name, columns, rows } = await tablesIn(key, run).compute(component);
      return { name, columns, rows: rows.map((r) => columns.map((c) => r[c] ?? null)) };
    },

    /** Freezes the design as it is now; later edits do not touch this run. */
    async create(pid, wid, { mode, external, only, allPaths, choices = {}, input: given, trigger, parent }) {
      const design = await repo.getWorkflow(pid, wid);
      const replaced = {};
      const chosen = {};
      for (const n of choosers(design)) if (choices[n.id]) { checkChoice(choices[n.id], n); replaced[n.id] = partOf(n); chosen[n.id] = { ...partOf(n), ...choices[n.id] }; }
      const { name, revision, input: written, report, agents, conditions } = withChoices(design, chosen);
      // An event brings its own input; the one written in the design stands for a start by hand.
      const input = given === undefined ? written : { ...written, text: given };
      const project = await repo.getProject(pid);
      const node = only && agents.find((a) => a.id === only);
      if (only && !node) throw invalid('هذا الوكيل لم يعد موجوداً في التصميم المحفوظ.');
      if (allPaths && (mode !== 'test' || only)) throw invalid('تجربة كل المسارات متاحة في الاختبار الآمن فقط.');
      if (allPaths && !conditions.length) throw invalid('لا يوجد شرط في هذه الآلية، فلها مسار واحد.');
      const seed = node ? await seedFor({ pid, wid }, node, { agents, conditions }, mode) : null;
      if (seed && !seed.steps && mode === 'live') throw invalid('لا توجد نتائج سابقة لما قبل هذا الوكيل. شغّل الآلية مرة، ثم جرّبه وحده.');
      const working = node ? [...(seed.steps ? [] : seed.before), node.id] : null;
      const others = linksIn(design).length ? await repo.listWorkflows(pid) : [];
      const [first] = setupProblems({ id: wid, agents, conditions }, config.models, mode, mode === 'live' ? { project, ways: await waysNow() } : null, working, others);
      if (first) throw invalid(`لا يمكن التشغيل. ${first.name ? `«${first.name}» ` : ''}${first.problem}.`);
      if (mode === 'live' && !external && externalNodes(node ? { id: wid, agents: [node], conditions: [] } : { id: wid, agents, conditions }, config.models, others).length) {
        throw invalid('في هذه الآلية وكلاء يعملون بـ Claude، فتُرسل بياناتهم خارج جهازك وتُحسب على حسابك. أكّد ذلك قبل التشغيل.');
      }
      const run = {
        shared: project.sharedInstructions,
        ai: { via: project.aiVia, sharedContext: project.sharedContext, tools: project.aiTools },
        id: randomUUID(), mode, createdAt: now(), revision,
        workflow: { name, input, report, agents, conditions },
        order: executionOrder([...agents, ...conditions]).filter((id) => !node || id === node.id || seed.before.includes(id)),
        steps: Object.fromEntries([...agents, ...conditions].map((a) => [a.id, { status: 'pending', approvedOutput: null, attempts: [], actions: {}, branchId: null }])),
        events: [],
        ...(Object.keys(replaced).length && { replaced }),
        ...(external && { agreed: true }), // covers the workflows it uses
        ...(trigger && { trigger }),
        ...(parent && { parent }),
        ...(node && { only: node.id, seed: seed.from }),
        ...(allPaths && { paths: { auto: true, finished: false, results: [], opened: [] } }),
      };
      if (node && seed.steps) {
        Object.assign(run.steps, seed.steps);
        // Files its operator gave last time are offered again.
        if (seed.own?.provided) Object.assign(run.steps[node.id], { provided: seed.own.provided, mapping: seed.own.mapping });
        if (seed.from) note(run, node.id, 'info', 'يستخدم نتائج من قبله من آخر تشغيل، ولا يعيد تنفيذهم');
      } else if (node) note(run, node.id, 'info', 'لا توجد نتائج سابقة لمن قبله، فيُجرَّبون أولاً');
      if (node) openWay(run, node);
      // The user agreed to one card. Never let a real model work on others along the way.
      if (node && mode === 'live' && run.order.some((id) => id !== node.id && !['done', 'skipped'].includes(run.steps[id].status))) {
        throw invalid('هذا الوكيل على مسار لم يُجرَّب ما قبله. شغّل الآلية من ذلك المسار مرة، ثم جرّبه وحده.');
      }
      await save({ pid, wid, rid: run.id }, run);
      return view(run);
    },

    async remove(key) {
      await withRun(key, () => repo.removeFile(fileOf(key)));
    },

    stop({ rid }) {
      const worker = active.get(rid);
      if (worker) worker.stop = true;
    },

    /** Checks that work can start, then returns the function that does it. */
    async begin(key, { single }) {
      const run = await claim(key);
      const state = runState(run);
      if (!['ready', 'linked'].includes(state)) {
        active.delete(key.rid);
        throw invalid({ input: 'أدرج الملف المطلوب أولاً.', awaiting: 'الوكيل ينتظر موافقتك أولاً.', failed: 'أعد محاولة الوكيل الذي فشل أولاً.', done: 'اكتمل هذا التشغيل.' }[state]);
      }
      return async (emit, watching) => {
        try {
          for (;;) {
            const id = nextAgentId(run);
            if (!id) {
              if (run.only) openWay(run, nodesOf(run.workflow).find((n) => n.id === run.only));
              const more = run.paths?.auto ? nextPass(run, null) : run.only && nextAgentId(run);
              if (run.paths || run.only) await save(key, run);
              if (!more || active.get(key.rid).stop || !watching()) break;
              continue;
            }
            const node = nodesOf(run.workflow).find((n) => n.id === id);
            if (shouldSkip(run, node)) {
              Object.assign(run.steps[id], { status: 'skipped', approvedOutput: null, branchId: null });
              await progressOf(key, run, id, emit)('info', 'تم تجاوزه لأن مساره لم يُختر');
              continue;
            }
            await (isCondition(node) ? decideStep(key, run, node, emit) : executeStep(key, run, id, emit, watching));
            if (run.steps[id].status === 'failed' && run.paths?.auto) {
              const more = nextPass(run, id);
              await save(key, run);
              if (more && !active.get(key.rid).stop && watching()) continue;
              break;
            }
            if (run.steps[id].status !== 'done' || (single && !run.paths?.auto) || active.get(key.rid).stop || !watching()) break;
          }
        } finally {
          active.delete(key.rid);
        }
        emit({ type: 'run', run: view(run) });
        await ended(key, run);
      };
    },

    approve: async (key, agentId, { output, resend }) => { const done = await withRun(key, async (run) => {
      const step = run.steps[agentId];
      if (step?.status !== 'awaiting' || !run.workflow.agents.some((a) => a.id === agentId)) throw invalid('هذا الوكيل لا ينتظر موافقة.');
      const agent = run.workflow.agents.find((a) => a.id === agentId);
      const edited = output !== step.attempts.at(-1).output;
      if (isShaped(agent)) readOutput(agent, output); // refused before anything changes
      step.status = 'running';
      try {
        step.approvedOutput = output;
        for (const component of edited ? agent.components.filter((c) => c.type === 'draw') : []) {
          const tables = tablesIn(key, run);
          const result = await runComponent(component, { pid: key.pid, live: false, files, connections, tables, values: await valuesFor(run, agent, component, step.attempts.at(-1).received, tables, output) });
          if (result.status === 'error') throw invalid(`«${titleOf(component)}»: ${result.message}`);
          step.attempts.at(-1).components.find((c) => c.id === component.id).result = result;
        }
        await sendAll(key, run, agent, { output, resend });
        step.status = 'done';
        note(run, agentId, 'ok', edited ? 'اعتمدت النتيجة بعد تعديلها' : 'اعتمدت النتيجة');
      } catch (err) {
        step.approvedOutput = null;
        fail(run, agentId, err);
      }
      await save(key, run);
    }); await ended(key, done); return done; },

    /** The operator's answer to every file request of an agent, by component id. */
    provide: (key, agentId, { files: given, mapping = {} }) => withRun(key, async (run) => {
      const step = run.steps[agentId];
      if (step?.status !== 'input') throw invalid('هذا الوكيل لا ينتظر ملفاً.');
      const agent = run.workflow.agents.find((a) => a.id === agentId);
      const provided = {};
      const names = [];
      for (const ask of agent.components.filter((c) => c.type === 'ask')) {
        const ids = given[ask.id] ?? [];
        const metas = await Promise.all(ids.map((id) => files.get(key.pid, id)));
        const problem = fileProblem(ask.config, metas, neededFrom(run.workflow, ask.id), mapping[ask.id]);
        if (problem) throw invalid(`${titleOf(ask)}: ${problem}`);
        provided[ask.id] = ids;
        names.push(...metas.map((m) => m.name));
        const matched = (mapping[ask.id] ?? []).flatMap((m) => Object.entries(m.columns)).filter(([wanted, actual]) => actual && wanted !== actual);
        if (matched.length) note(run, agentId, 'info', `«${titleOf(ask)}»: طوبقت الأعمدة: ${matched.map(([wanted, actual]) => `${wanted} = ${actual}`).join('، ')}`);
      }
      Object.assign(step, { provided, mapping, supplied: true, status: 'pending' });
      note(run, agentId, 'ok', names.length ? `أدرج المشغّل: ${names.join('، ')}` : 'تابع المشغّل دون ملف');
      await save(key, run);
    }),

    /**
     * Another model or effort for one card of a live run. The design stays as it is. It may come while an earlier card
     * works; a card that has worked uses it when it is done again.
     */
    async chooseModel(key, id, { external, ...choice }) {
      const ways = await waysNow();
      const change = (run) => {
        const node = choosers(run.workflow).find((n) => n.id === id);
        if (!node) throw invalid('هذه البطاقة لا تستخدم نموذجاً.');
        if (run.mode !== 'live') throw invalid('الاختبار الآمن لا يستخدم النموذج المختار. غيّره في تشغيل فعلي.');
        if (run.steps[id].status === 'running') throw conflict('يعمل الآن. غيّر نموذجه بعد أن ينتهي.');
        const known = checkChoice(choice, node);
        const next = { ...node, via: node.via, ...choice };
        const project = { aiVia: aiOf(run).via };
        const via = viaOf(next, project);
        if (known.external && !ways[via].ready) throw invalid(ways[via].reason);
        if (needsYes(node, next, config.models, project) && !external) throw invalid('هذا الاختيار يرسل بيانات البطاقة إلى Claude، أو ينقل حسابها إلى مفتاح API. أكّد ذلك أولاً.');
        run.replaced = { ...run.replaced, [id]: run.replaced?.[id] ?? partOf(node) };
        Object.assign(node, partOf(next));
        note(run, id, 'info', known.external ? `اخترت له ${known.name}، والجهد: ${EFFORT_NAMES[next.effort]}، عبر ${WAYS[via]}` : `اخترت له ${known.name}`);
      };
      const working = active.get(key.rid)?.run;
      if (working) { change(working); return view(working); } // saved with the next word of the log
      return withRun(key, async (run) => { change(run); await save(key, run); });
    },

    /** The user's own decision, or, in a test, a look at another path. */
    choose: (key, id, branchId) => withRun(key, async (run) => {
      const condition = run.workflow.conditions.find((c) => c.id === id);
      const branch = condition && branchesOf(condition).find((b) => b.id === branchId);
      if (!branch) throw invalid('هذا المسار غير موجود.');
      const step = run.steps[id];
      const trial = run.mode === 'test' && step.status === 'done';
      if (step.status !== 'awaiting' && !trial) throw invalid('هذا الشرط لا ينتظر قراراً.');
      if (run.paths) Object.assign(run.paths, { auto: false, finished: false });
      if (trial) force(run, condition, branchId);
      else take(run, condition, { branchId, label: branch.label, by: 'user', checks: [] });
      note(run, id, 'ok', trial ? `تجربة المسار «${branch.label}»` : `اخترت المسار «${branch.label}»`);
      await save(key, run);
    }),

    /** Old attempts stay; everything built on the old result becomes stale. */
    retry: (key, agentId) => withRun(key, async (run) => {
      const step = run.steps[agentId];
      if (!step?.attempts.length) throw invalid('هذا الوكيل لم يعمل بعد.');
      if (run.paths?.finished) Object.assign(run.paths, { auto: false, finished: false });
      // After a failure the workflow it uses goes on from where it stopped. Otherwise that starts again too.
      const worker = workerOf(run.workflow.agents.find((a) => a.id === agentId) ?? { components: [] });
      if (step.status !== 'failed') step.links = {};
      else if (step.links?.[worker?.id]?.state === 'done') delete step.links[worker.id];
      step.status = 'pending';
      step.supplied = false; // ask again; the previous files are offered as the first choice
      step.approvedOutput = null;
      step.branchId = null;
      staleAfter(run, agentId);
      note(run, agentId, 'info', mayHaveSent(step) ? 'سيُعاد. ما أُرسل من قبل لن يتكرر إلا باختيارك.' : 'سيُعاد تنفيذه');
      await save(key, run);
    }),
  };
  return api;
}
