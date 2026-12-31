import { nodesOf, REPORT_ID } from '@domain/graph.js';
import { viaOf, WAYS } from '@domain/ai.js';
import { externalNodes, needsApproval, needsYes, withChoices, nextAgentId, pathNotes, setupProblems } from '@domain/run.js';
import { isGivenLink } from '@domain/templates.js';
import { TRIGGERS } from '@domain/triggers.js';
import { ReactFlowProvider } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, useLoad } from '../lib/api.js';
import { openAi } from '../ai/AiDialog.jsx';
import { EFFORT_LABELS, ProjectContext, useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Link } from '../lib/router.jsx';
import { askConfirm, attempt, Field, formatDate, IconButton, LoadState, showToast } from '../lib/ui.jsx';
import { ViewTabs } from '../lib/ViewTabs.jsx';
import { TokenCounter } from '../projects/UsageTab.jsx';
import { RunBoard } from './RunBoard.jsx';
import { RunModels } from './RunModels.jsx';
import { RunPanel } from './RunPanel.jsx';
import { clock, MODES, RUN_STATE, runCost } from './status.js';
import { useRun } from './useRun.js';

export default function RunPage({ pid, wid }) {
  const url = `/projects/${pid}/workflows/${wid}`;
  const project = useLoad(`/projects/${pid}`);
  const workflow = useLoad(url);
  const runs = useLoad(`${url}/runs`);
  const linked = useLoad(`${url}/linked`);
  useEffect(() => { useResources.getState().open(pid); }, [pid]);
  if (project.data && workflow.data && runs.data && linked.data) {
    return <ReactFlowProvider><Runner {...{ pid, url }} project={project.data} design={workflow.data} others={linked.data} runs={runs.data} reloadRuns={runs.reload} /></ReactFlowProvider>;
  }
  const failed = [project, workflow, runs, linked].find((x) => x.error);
  return (
    <main className="page">
      <Link to={`/projects/${pid}`} className="back"><Icon name="arrow-right" /> المشروع</Link>
      <LoadState {...(failed ?? { loading: true })} />
    </main>
  );
}

function Runner({ pid, url, project, design: saved, others: linked, runs, reloadRuns }) {
  const { models, ways, refresh } = useConfig();
  const { run, live, browse, busy, show, start, advance, step, tune } = useRun(`${url}/runs`);
  const [mode, setMode] = useState('test');
  const [selected, setSelected] = useState(null);
  // Models chosen here belong to the run that starts next, not to the design.
  const [choices, setChoices] = useState({});
  const design = mode === 'live' ? withChoices(saved, choices) : saved;
  const workflow = run?.workflow ?? design;
  const others = [design, ...linked];
  const problems = setupProblems(design, models, mode, { project, ways }, null, others);
  const wayMissing = !run && problems.some((p) => p.way);
  // It may have stopped since the page was opened: look again whenever a live run is about to start.
  useEffect(() => { if (!run && mode === 'live') refresh(); }, [run, mode, refresh]);
  // agent-bridge is started in a terminal; notice it without a reload.
  useEffect(() => {
    if (!wayMissing) return undefined;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [wayMissing, refresh]);
  const external = mode === 'live' ? externalNodes(design, models, others) : [];
  const working = Boolean(run?.active);

  const open = async (id) => {
    setSelected(null);
    if (!id) return show(null);
    const found = await attempt(() => api('GET', `${url}/runs/${id}`));
    if (found) show(found);
    return found;
  };
  // Come back to unfinished work instead of an empty screen.
  // A link from the list of events names its run, and a test of a trigger starts at once.
  useEffect(() => {
    const [, wanted, start] = /^#([0-9a-f-]{36})(:go)?$/.exec(location.hash) ?? [];
    if (!wanted) { if (runs[0] && runs[0].state !== 'done') open(runs[0].id); return; }
    history.replaceState(null, '', location.pathname);
    open(wanted).then((found) => { if (start && found?.state === 'ready' && found.mode === 'test') advance(found).then(finish); });
  }, []);

  // Bring what needs the user into view when the run stops.
  const state = run?.state;
  useEffect(() => {
    if (['input', 'awaiting', 'linked', 'failed'].includes(state)) setSelected(nextAgentId(run));
  }, [state]);

  // The page an agent has open is worth watching, unless the user is reading something else.
  const browser = browse?.agentId;
  useEffect(() => { if (browser) setSelected((now) => now ?? browser); }, [browser]);
  const shown = useMemo(() => (browse ? { ...live, [browse.agentId]: browse.doing } : live), [live, browse]);

  const finish = (result) => { if (result?.state === 'done') setSelected(result.only ?? REPORT_ID); reloadRuns(); };
  const [input, setInput] = useState(design.input.text);
  const begin = async (single, { only, allPaths } = {}) => {
    const leaving = mode === 'live' && only ? externalNodes({ id: design.id, agents: design.agents.filter((a) => a.id === only), conditions: [] }, models, others) : external;
    if (leaving.length && !(await confirmExternal(leaving, models, project))) return;
    setSelected(null);
    const started = await start({ mode, external: leaving.length > 0, ...(input !== design.input.text && { input }), ...(mode === 'live' && { choices }), ...(only && { only }), ...(allPaths && { allPaths }) }, single);
    if (started) { reloadRuns(); finish(await started.finished); }
  };
  // Problems of other cards do not stop this one; without earlier results the server checks what comes before it too.
  const alone = { live: mode === 'live', blocked: Boolean(selected) && setupProblems(design, models, mode, { project, ways }, [selected], others).length > 0, start: (only) => begin(false, { only }) };
  const go = async (single) => { finish(await advance(run, single)); };
  const approve = async (agentId, body) => {
    const next = await step(agentId, 'approve', body);
    if (next?.state === 'ready') setSelected(null);
    finish(next?.state === 'ready' ? await advance(next) : next);
  };
  const provide = async (agentId, body) => {
    const next = await step(agentId, 'provide', body);
    if (!next) return;
    setSelected(null);
    finish(await advance(next));
  };
  const choose = async (id, branchId) => {
    const next = await step(id, 'choose', { branchId });
    if (next?.state === 'ready') setSelected(null);
    finish(next?.state === 'ready' ? await advance(next) : next);
  };
  const retry = async (agentId) => {
    const next = await step(agentId, 'retry');
    if (next) { setSelected(agentId); finish(await advance(next)); }
  };
  /** Before a run the choice waits for the start, which asks for its own yes; during one it goes to the server. */
  const chooseModel = async (ids, patch) => {
    const fitted = (n) => {
      const next = { model: n.model, effort: n.effort, ...(n.via && { via: n.via }), ...patch };
      const { efforts } = models.find((m) => m.id === next.model) ?? { efforts: [] };
      return efforts.length && !efforts.includes(next.effort) ? { ...next, effort: efforts.includes('medium') ? 'medium' : efforts[0] } : next;
    };
    const cards = nodesOf(workflow).filter((n) => ids.includes(n.id));
    if (!run) return setChoices((old) => ({ ...old, ...Object.fromEntries(cards.map((n) => [n.id, fitted(n)])) }));
    for (const n of cards) {
      const next = fitted(n);
      const asks = needsYes(n, next, models, { aiVia: run.ai?.via ?? 'api' });
      if (asks && !(await confirmExternal([{ ...n, ...next }], models, { aiVia: run.ai?.via ?? 'api' }, 'موافق'))) return undefined;
      await tune(n.id, { ...next, ...(asks && { external: true }) });
    }
    return undefined;
  };
  const stop = async () => {
    if (await attempt(async () => { await api('POST', `${url}/runs/${run.id}/stop`); return true; })) showToast(browser ? 'سيتوقف التصفح بعد الخطوة الحالية.' : 'سيتوقف بعد أن ينتهي الوكيل الحالي.');
  };
  const remove = async () => {
    const ok = await askConfirm({ title: 'حذف هذا التشغيل؟', body: 'ستُحذف نتائجه وسجله نهائياً. تصميم الآلية لا يتأثر.', action: 'حذف نهائي' });
    if (ok && (await attempt(async () => { await api('DELETE', `${url}/runs/${run.id}`); return true; }))) { open(null); reloadRuns(); }
  };

  return (
    <ProjectContext value={run ? { ...project, aiVia: run.ai?.via ?? 'api' } : project}>
    <div className="editor" style={{ '--project': project.color }}>
      <header className="topbar">
        <Link to={`/projects/${pid}`} className="icon-btn" aria-label={`العودة إلى ${project.name}`} title={`العودة إلى ${project.name}`}><Icon name="arrow-right" /></Link>
        <h1 className="topbar-title" dir="auto">{design.name}</h1>
        <ViewTabs url={url} view="run" />
        <div className="topbar-tools">
          <TokenCounter pid={pid} wid={design.id} turn={`${run?.id}${run?.state}`} />
          <select aria-label="عمليات التشغيل" value={run?.id ?? ''} disabled={busy} onChange={(e) => open(e.target.value)}>
            <option value="">تشغيل جديد</option>
            {run && !runs.some((r) => r.id === run.id) && <option value={run.id}>التشغيل الحالي</option>}
            {runs.map((r) => <option key={r.id} value={r.id}>{r.parent ? `من «${r.parent}»، ${MODES[r.mode].name}` : r.trigger ? `${r.trigger}، ${MODES[r.mode].name}` : r.only ? `${design.agents.find((a) => a.id === r.only)?.name ?? 'وكيل واحد'} وحده` : r.allPaths ? 'كل المسارات' : MODES[r.mode].name}، {formatDate(r.createdAt)}، {RUN_STATE[r.id === run?.id ? run.state : r.state]}</option>)}
          </select>
          {run && <IconButton label="حذف هذا التشغيل" disabled={busy || working} onClick={remove}><Icon name="trash-can" /></IconButton>}
        </div>
      </header>
      {run
        ? <RunBar {...{ run, busy, working, design }} browsing={Boolean(browse)} home={`/projects/${pid}/workflows`} onModel={chooseModel} onGo={go} onStop={stop} onNew={() => open(null)} onSelect={setSelected} onRetry={retry} />
        : <StartBar {...{ url, mode, setMode, problems, busy, design, external, input, setInput }} onBegin={begin} onModel={chooseModel} onReset={Object.keys(choices).length ? () => setChoices({}) : null} />}
      <div className="workspace">
        <div className="run-main">
          <RunBoard key={run?.id ?? 'design'} real={(run?.mode ?? mode) === 'live'} workflow={workflow} run={run} live={shown} selected={selected} onSelect={setSelected} />
          {run && <Log run={run} onSelect={setSelected} />}
        </div>
        <RunPanel {...{ url, workflow, run, live, browse, busy, selected }} onStop={stop} close={() => setSelected(null)} onApprove={approve} onProvide={provide} onChoose={choose} onRetry={retry} onAlone={alone} onModel={mode === 'live' || run ? chooseModel : null} onSelect={setSelected} />
      </div>
    </div>
    </ProjectContext>
  );
}

const confirmExternal = (nodes, models, project, action = 'موافق، ابدأ') => askConfirm({
  title: 'تشغيل باستخدام Claude؟', action, tone: 'primary',
  body: (
    <>
      <p>ستُرسل بيانات هذه البطاقات إلى Anthropic خارج جهازك. ما يعمل عبر agent-bridge يُحسب على حدود اشتراكك، وما يعمل بمفتاح API يُدفع من رصيده:</p>
      <ul className="external-list">{nodes.map((n) => <li key={`${n.within ?? ''}${n.id}`}><strong dir="auto">{n.name}</strong>{n.within && <> في «<bdi>{n.within}</bdi>»</>} <span className="muted">{models.find((m) => m.id === n.model).name}، جهد {EFFORT_LABELS[n.effort]}، {WAYS[viaOf(n, project)]}</span></li>)}</ul>
      <p className="hint">يُرسل: التعليمات، والمدخل الأولي، ونتائج الوكلاء السابقين، والجداول المحسوبة (وقد تحوي أسماء)، ونصوص صفحات الويب، وأي محتوى سمحت بإرساله. الاستهلاك يظهر مع كل نتيجة.</p>
    </>
  ),
});

function StartBar({ url, mode, setMode, problems, busy, design, external, input, setInput, onBegin, onModel, onReset }) {
  const asksInput = nodesOf(design).some((n) => n.inputs.initial);
  const asksLink = design.agents.some((a) => a.components.some((c) => ['web', 'browser'].includes(c.type) && isGivenLink(c.config.url)));
  const blocked = busy || problems.length > 0 || (asksLink && !input.trim());
  const toFix = problems.filter((p) => !p.way);
  const notes = pathNotes(design);
  const stops = design.agents.filter(needsApproval).length + design.conditions.filter((c) => c.kind === 'user').length;
  return (
    <section className="run-bar" aria-label="بدء التشغيل">
      <div className="mode-choice" role="radiogroup" aria-label="نوع التشغيل">
        {Object.entries(MODES).map(([key, m]) => (
          <label key={key} className="choice">
            <input type="radio" name="run-mode" checked={mode === key} onChange={() => setMode(key)} />
            <span className="node-icon"><Icon name={m.icon} /></span><span>{m.name}</span>
          </label>
        ))}
      </div>
      <p className="muted">{design.description && <><strong className="about" dir="auto">{design.description}</strong><br /></>}{MODES[mode].hint}{mode === 'live' && stops > 0 && ` عدد نقاط التوقف: ${stops}.`}{external.length > 0 && <span className="external"> <Icon name="cloud" /> عدد ما يعمل بـ Claude: {external.length}، ويُحسب على حسابك.</span>}</p>
      {mode === 'live' && <RunModels workflow={design} onChange={onModel} onReset={onReset} />}
      {asksInput && (
        <div className="run-input">
          <Field label={asksLink ? 'رابط الصفحة لهذا التشغيل' : 'المدخل الأولي لهذا التشغيل'}>
            {(id) => (asksLink && !/\n|^\s*[{[]/.test(input)
              ? <input id={id} dir="ltr" inputMode="url" maxLength={4000} placeholder="https://example.com" value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !blocked && onBegin(false)} />
              : <textarea id={id} rows={2} dir="auto" maxLength={100000} value={input} onChange={(e) => setInput(e.target.value)} />)}
          </Field>
        </div>
      )}
      <div className="actions">
        <button className="btn primary" disabled={blocked} onClick={() => onBegin(false)}><Icon name="play" /> ابدأ</button>
        <button className="btn" disabled={blocked} onClick={() => onBegin(true)}><Icon name="forward-step" /> الوكيل الأول فقط</button>
        {mode === 'test' && design.conditions.length > 0 && <button className="btn" disabled={blocked} title="يفرض كل مسار مرة، ويخبرك أيها سليم" onClick={() => onBegin(false, { allPaths: true })}><Icon name="branch" /> جرّب كل المسارات</button>}
      </div>
      {toFix.length > 0 && (
        <div className="note warn problems" role="alert">
          <div>
            <strong>أكمل التصميم قبل التشغيل:</strong>
            <ul>{toFix.map((p, i) => <li key={i}>{p.agentId ? <><Link to={`${url}#${p.agentId}`}>{p.name}</Link>: {p.problem}</> : <Link to={url}>{p.problem}</Link>}</li>)}</ul>
          </div>
        </div>
      )}
      {notes.length > 0 && (
        <details className="path-notes">
          <summary><Icon name="branch" /> ملاحظات على المسارات ({notes.length})، لا تمنع التشغيل</summary>
          <ul>{notes.map((n, i) => <li key={i}><Link to={`${url}#${n.agentId}`}>{n.name}</Link>: {n.problem}.</li>)}</ul>
        </details>
      )}
      {problems.filter((p) => p.way).map((p) => (
        <div key={p.way} className="note warn problems" role="alert">
          <div>{p.problem}</div>
          <button type="button" className="btn small" onClick={openAi}><Icon name="plug" /> كيف أشغّله؟</button>
        </div>
      ))}
    </section>
  );
}

function RunBar({ run, home, busy, working, browsing, design, onModel, onGo, onStop, onNew, onSelect, onRetry }) {
  const done = run.order.filter((id) => ['done', 'skipped'].includes(run.steps[id].status)).length;
  const next = nextAgentId(run);
  const cost = runCost(run);
  const deciding = run.workflow.conditions.some((c) => c.id === next);
  const state = working ? 'running' : run.state;
  return (
    <section className="run-bar" aria-label="حالة التشغيل">
      <span className={`tag-mode ${run.mode}`}><Icon name={MODES[run.mode].icon} /> {MODES[run.mode].name}{run.paths && '، كل المسارات'}</span>
      <div className="progress">
        <span role="status"><strong>{state === 'awaiting' && deciding ? 'ينتظر قرارك' : RUN_STATE[state]}</strong>{`، أُنجز ${done} من ${run.order.length}`}{cost !== null && `، ${cost}`}</span>
        <progress max={run.order.length} value={done} aria-label="التقدم" />
      </div>
      <div className="actions">
        {state === 'running' && <button className="btn" onClick={onStop}><Icon name="stop" /> {browsing ? 'إيقاف التصفح' : 'إيقاف بعد هذا الوكيل'}</button>}
        {state === 'ready' && <><button className="btn primary" disabled={busy} onClick={() => onGo(false)}><Icon name="play" /> متابعة</button><button className="btn" disabled={busy} onClick={() => onGo(true)}><Icon name="forward-step" /> الوكيل التالي فقط</button></>}
        {state === 'input' && <button className="btn primary" onClick={() => onSelect(next)}><Icon name="file-arrow-up" /> إدراج الملف</button>}
        {state === 'awaiting' && <button className="btn primary" onClick={() => onSelect(next)}><Icon name="hand" /> {deciding ? 'اختيار المسار' : 'مراجعة النتيجة'}</button>}
        {state === 'linked' && <><button className="btn primary" disabled={busy} onClick={() => onGo(false)}><Icon name="play" /> متابعة</button><button className="btn" onClick={() => onSelect(next)}><Icon name="sitemap" /> عرض الآلية المستخدمة</button></>}
        {state === 'failed' && <button className="btn primary" disabled={busy} onClick={() => onRetry(next)}><Icon name="rotate-right" /> إعادة المحاولة</button>}
        {state === 'done' && (run.only ? <button className="btn primary" onClick={() => onSelect(run.only)}><Icon name="eye" /> عرض النتيجة</button> : <button className="btn primary" onClick={() => onSelect(REPORT_ID)}><Icon name="file-lines" /> {run.paths ? 'عرض نتيجة المسارات' : 'عرض التقرير'}</button>)}
        {!working && <button className="btn" disabled={busy} onClick={onNew}><Icon name="plus" /> تشغيل جديد</button>}
      </div>
      {run.mode === 'live' && <RunModels workflow={run.workflow} run={run} onChange={onModel} />}
      {run.parent && <p className="muted"><Icon name="sitemap" /> بدأتها الآلية «<bdi>{run.parent.name}</bdi>» عند «<bdi>{run.parent.step}</bdi>». <Link to={`${home}/${run.parent.wid}/run#${run.parent.rid}`}>{run.state === 'done' ? 'العودة إليها للمتابعة' : 'العودة إليها'}</Link></p>}
      {run.trigger && <p className="muted"><Icon name={TRIGGERS[run.trigger.kind].icon} /> بدأه المشغّل «<bdi>{run.trigger.name}</bdi>».</p>}
      {run.only && <p className="muted">تجربة «{run.workflow.agents.find((a) => a.id === run.only).name}» وحده{run.seed ? `، على نتائج ${run.seed.mode === 'live' ? 'التشغيل الفعلي' : 'الاختبار'} في ${formatDate(run.seed.createdAt)}` : ''}.</p>}
      {run.revision !== design.revision && <p className="muted">هذا التشغيل على نسخة سابقة من التصميم. لتجربة آخر تعديلاتك ابدأ تشغيلاً جديداً.</p>}
    </section>
  );
}

function Log({ run, onSelect }) {
  const list = useRef(null);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const names = Object.fromEntries(nodesOf(run.workflow).map((n) => [n.id, n.name]));
  const events = errorsOnly ? run.events.filter((e) => ['error', 'warn'].includes(e.tone)) : run.events;
  useEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, [events.length]);
  return (
    <details className="log" open>
      <summary><Icon name="terminal" /> سجل التنفيذ ({run.events.length})</summary>
      <label className="check-line"><input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} /> <span>الأخطاء والملاحظات فقط</span></label>
      <ol ref={list} tabIndex={0} aria-label="سجل التنفيذ">
        {events.map((e, i) => (
          <li key={i} className={e.tone}><time dir="ltr">{clock(e.at)}</time><button type="button" onClick={() => onSelect(e.agentId)}><bdi>{names[e.agentId]}</bdi></button><span>{e.text}</span></li>
        ))}
      </ol>
    </details>
  );
}
