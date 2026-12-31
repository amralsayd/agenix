import { branchesOf, describeBranch } from '@domain/conditions.js';
import { INPUT_ID, REPORT_ID } from '@domain/graph.js';
import { mayHaveSent } from '@domain/run.js';
import { byTool } from '@domain/script.js';
import { outputOf } from '@domain/output.js';
import { fileName } from '@domain/zip.js';
import { useState } from 'react';
import { branchColor } from '../canvas/branches.js';
import { Sheet, FolderView, TextView, TryResult } from '../components/TryResult.jsx';
import { WAYS } from '@domain/ai.js';
import { ModelPicker } from '../ai/ModelPicker.jsx';
import { EFFORT_LABELS } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { Markdown } from '../lib/Markdown.jsx';
import { api } from '../lib/api.js';
import { saveBlob, saveFiles } from '../lib/download.js';
import { useResources } from '../lib/resources.js';
import { Link } from '../lib/router.jsx';
import { attempt as tryTo, Field, IconButton } from '../lib/ui.jsx';
import { FileRequest } from './FileRequest.jsx';
import { MarkedImage } from '../components/MarkedImage.jsx';
import { asMarkdownTable, ShapedEditor, ShapedOutput, tableIn } from './ShapedOutput.jsx';
import { Browsing } from './Browsing.jsx';
import { LinkedRuns } from './Linked.jsx';
import { StepBadge } from './RunBoard.jsx';
import { csvOf, hasOutputs, outputsOf, runArchive } from './outputs.js';
import { costText, runCost, seconds } from './status.js';

export function RunPanel({ url, workflow, run, live, browse, busy, selected, close, onStop, onApprove, onProvide, onChoose, onRetry, onAlone, onModel, onSelect }) {
  if (!selected) return null;
  const agent = workflow.agents.find((a) => a.id === selected);
  const condition = workflow.conditions.find((c) => c.id === selected);
  const title = condition ? condition.name || 'شرط بلا اسم' : agent ? agent.name || 'وكيل بلا اسم' : selected === INPUT_ID ? 'المدخل الأولي' : 'التقرير النهائي';
  return (
    <aside className="side-panel run-panel" aria-label="التفاصيل">
      <header className="panel-head"><h2 dir="auto">{title}</h2><IconButton label="إغلاق التفاصيل" onClick={close}><Icon name="xmark" /></IconButton></header>
      {agent && run?.steps[agent.id]?.status === 'input' && <FileRequest key={`${run.id}:${agent.id}`} {...{ agent, workflow, busy, onProvide }} step={run.steps[agent.id]} />}
      {agent && run?.steps[agent.id]?.status !== 'input' && <AgentDetails key={`${run?.id}:${agent.id}:${run?.steps[agent.id]?.attempts.length}`} {...{ url, agent, run, busy, onApprove, onRetry, onAlone, onModel, onStop }} text={live[agent.id]} browse={browse?.agentId === agent.id ? browse : null} />}
      {condition && <Decision {...{ url, condition, run, busy, onChoose, onRetry }} />}
      {selected === INPUT_ID && <Output>{workflow.input.text}</Output>}
      {selected === REPORT_ID && <Report url={url} workflow={workflow} run={run} onSelect={onSelect} />}
    </aside>
  );
}

/** A real model writes Markdown; the stand-in writes plain lines. */
const Written = ({ agent, attempt, children }) => (tableIn(agent, children) ? <ShapedOutput agent={agent} text={children} /> : (attempt?.model || attempt?.by) && children ? <Markdown>{children}</Markdown> : <Output>{children}</Output>);
const Output = ({ children }) => <pre className="output tall" dir="auto" tabIndex={0}>{children || 'لا يوجد نص.'}</pre>;

function Decision({ url, condition, run, busy, onChoose, onRetry }) {
  const step = run?.steps[condition.id];
  const last = step?.attempts.at(-1);
  const waiting = step?.status === 'awaiting';
  const trying = run?.mode === 'test' && step?.status === 'done';
  const decision = step?.status === 'done' ? last.decision : null;
  const locked = busy || run?.active;
  return (
    <div className="stack">
      {step && <div className="step-line"><StepBadge status={step.status} decides />{decision && <span>المسار: <strong>{decision.label}</strong></span>}</div>}
      {last?.error && step.status === 'failed' && <p className="verdict error"><Icon name="circle-xmark" /> <span>{last.error}</span></p>}
      {decision?.reason && <section className="field"><h3>لماذا هذا المسار</h3><p dir="auto">{decision.reason}</p><p className="hint external"><Icon name="cloud" /> <span>اختاره {last.model.name} عبر {WAYS[last.model.via ?? 'api']}، {costText(last)}</span></p></section>}
      {decision?.checks.length > 0 && (
        <section className="field">
          <h3>لماذا هذا المسار</h3>
          <ul className="checks-list">
            {decision.checks.flatMap((c) => c.rules.map((r, i) => (
              <li key={`${c.branchId}${i}`} className={r.pass ? 'yes' : 'no'}>
                <Icon name={r.pass ? 'circle-check' : 'circle-xmark'} />
                <div><span>{r.text}</span><small>القيمة الفعلية: <bdi>{r.actual || 'فارغة'}</bdi>{r.note && ` (${r.note})`}</small></div>
              </li>
            )))}
          </ul>
        </section>
      )}
      {!decision && condition.kind === 'rules' && !waiting && <ul className="checks-list">{condition.branches.map((b) => <li key={b.id}><Icon name="branch" /><div><strong>{b.label}</strong><small>إذا كان {describeBranch(b)}</small></div></li>)}</ul>}
      {!decision && condition.kind === 'model' && <ul className="checks-list">{condition.branches.map((b) => <li key={b.id}><Icon name="branch" /><div><strong>{b.label}</strong><small>إذا: {b.when}</small></div></li>)}</ul>}
      {(waiting || trying) && (
        <section className="field">
          <h3>{waiting ? 'اختر المسار' : 'جرّب مساراً آخر'}</h3>
          {trying && <p className="hint">يعيد الاختبار من هذا الشرط بالمسار الذي تختاره.</p>}
          <div className="choose">
            {branchesOf(condition).filter((b) => b.id !== decision?.branchId).map((b) => (
              <button key={b.id} type="button" className="btn" disabled={locked} style={{ '--branch': branchColor(condition, b.id) }} onClick={() => onChoose(condition.id, b.id)}>{b.label || 'مسار بلا اسم'}</button>
            ))}
          </div>
        </section>
      )}
      {last && <section className="field"><h3>النتيجة التي فُحصت</h3><Output>{last.received[0]?.text}</Output></section>}
      <div className="actions">
        {['done', 'failed'].includes(step?.status) && <button className="btn" disabled={locked} onClick={() => onRetry(condition.id)}><Icon name="rotate-right" /> إعادة الفحص</button>}
        <Link className="btn quiet" to={`${url}#${condition.id}`}><Icon name="pen-nib" /> تعديل في التصميم</Link>
      </div>
    </div>
  );
}

function AgentDetails({ url, agent, run, busy, text, browse, onStop, onApprove, onRetry, onAlone, onModel }) {
  const step = run?.steps[agent.id];
  const attempts = step?.attempts ?? [];
  const [picked, setPicked] = useState(attempts.length - 1);
  const model = onModel && !byTool(agent) && (!run || run.mode === 'live') && step?.status !== 'running' && step?.status !== 'skipped' && (
    <details className="fold">
      <summary><Icon name="brain" /> النموذج والجهد لهذا التشغيل</summary>
      <ModelPicker model={agent.model} effort={agent.effort} via={agent.via ?? 'project'} onChange={(patch) => onModel([agent.id], patch)} />
      <p className="hint">{attempts.length ? 'يعمل به عند إعادة تنفيذه، وتبقى المحاولة السابقة للمقارنة.' : 'يعمل به عندما يأتي دوره.'} لا يتغير التصميم.</p>
    </details>
  );
  const edit = <Link className="btn quiet" to={`${url}#${agent.id}`}><Icon name="pen-nib" /> تعديل في التصميم</Link>;
  if (!attempts.length) return <div className="stack"><p className="muted">{step?.status === 'skipped' ? 'تم تجاوز هذا الوكيل لأن مساره لم يُختر.' : run ? 'لم يبدأ هذا الوكيل بعد.' : agent.role || 'تظهر نتيجة الوكيل هنا بعد التشغيل.'}</p>{!run && <Alone agent={agent} busy={busy} onAlone={onAlone} />}{model}<div className="actions">{edit}</div></div>;

  const attempt = attempts[picked];
  const latest = picked === attempts.length - 1;
  const shown = latest ? text ?? step.approvedOutput ?? attempt.output : attempt.output;
  return (
    <div className="stack">
      <div className="step-line">
        <StepBadge status={step.status} />
        {attempt.ms != null && <span className="muted">{seconds(attempt.ms)}{attempt.tokens != null && `، نحو ${attempt.tokens} توكن (تقدير)`}</span>}
      </div>
      {latest && browse && <Browsing view={browse} onStop={onStop} />}
      {latest && <LinkedRuns project={url.split('/')[2]} step={step} />}
      {attempt.by === 'script' && <p className="hint"><Icon name="terminal" /> نفّذه سكربت، بلا نموذج ولا توكنز.</p>}
      {attempt.model && (
        <p className="hint external"><Icon name="cloud" /> <span>{attempt.model.name} عبر {WAYS[attempt.model.via ?? 'api']}، جهد {EFFORT_LABELS[attempt.model.effort]}{attempt.usage && `. إدخال ${attempt.usage.input} توكن، وإخراج ${attempt.usage.output} مع التفكير، ${costText(attempt)}`}</span></p>
      )}
      {latest && step.status === 'running' && attempt.model && !text && !browse && <p className="muted"><Icon name="spinner" spin /> يقرأ ويفكر قبل أن يكتب. قد يستغرق ذلك دقائق مع الجهد العالي.</p>}
      {attempts.length > 1 && (
        <Field label="المحاولة">
          {(id) => <select id={id} value={picked} onChange={(e) => setPicked(Number(e.target.value))}>{attempts.map((_, i) => <option key={i} value={i}>{i + 1}{i === attempts.length - 1 ? ' (الأخيرة)' : ''}</option>)}</select>}
        </Field>
      )}
      {attempt.error && <p className="verdict error"><Icon name="circle-xmark" /> <span>{attempt.error}</span></p>}
      {latest && step.status === 'awaiting'
        ? <Review {...{ agent, step, attempt, busy, onApprove }} />
        : shown && <section className="field"><h3>النتيجة</h3><Written agent={agent} attempt={attempt}>{shown}</Written></section>}
      <Tables attempt={attempt} csv={latest && hasOutputs(step) ? `${url}/runs/${run.id}` : null} />
      {latest && hasOutputs(step) && <Take label="تنزيل مخرجات هذا الوكيل" task={async (pid) => saveFiles(await outputsOf({ base: `${url}/runs`, pid, run, agent }), fileName(agent.name, '.zip'))} />}
      {attempt.components.length > 0 && (
        <section className="field">
          <h3>المكونات</h3>
          {attempt.components.map((c, i) => (
            <details key={i} className="fold" open={c.result.status === 'error' || undefined}>
              <summary>{c.name}{c.id === INPUT_ID && ' (من المدخل الأولي)'}</summary>
              <TryResult result={(latest && step.actions[c.id]?.result) || c.result} />
            </details>
          ))}
        </section>
      )}
      {attempt.received.length > 0 && (
        <details className="fold">
          <summary><Icon name="inbox" /> ما استلمه ({attempt.received.length})</summary>
          {attempt.received.map((r) => <section key={r.id} className="field"><h3>{r.name}</h3><Output>{r.text}</Output></section>)}
        </details>
      )}
      <details className="fold"><summary><Icon name="list-check" /> التعليمات</summary><Output>{agent.systemPrompt}</Output></details>
      {model}
      <div className="actions">
        {!['running', 'pending', 'skipped'].includes(step.status) && <button className="btn" disabled={busy || run.active} onClick={() => onRetry(agent.id)}><Icon name="rotate-right" /> إعادة تنفيذه</button>}
        {edit}
      </div>
    </div>
  );
}

/** Before a run: work on one agent without waiting for the others. */
const Alone = ({ agent, busy, onAlone }) => (
  <section className="field">
    <button className="btn primary" disabled={busy || onAlone.blocked} onClick={() => onAlone.start(agent.id)}><Icon name="play" /> جرّب هذا الوكيل وحده</button>
    <p className="hint">{onAlone.blocked ? 'أكمل إعداد هذا الوكيل أولاً. ما ينقصه مذكور في الأعلى.' : `${onAlone.live ? 'تشغيل فعلي' : 'اختبار آمن'} لهذا الوكيل فقط، على آخر نتائج من قبله.`}</p>
  </section>
);

/** Tables and ready texts this agent produced, without the steps that only led to them. */
const finals = (attempt) => attempt?.components.filter((c) => c.final) ?? [];
const finalTables = (attempt) => finals(attempt).map((c) => c.result.output);
/** `csv` is the address of the run, when the full tables can be taken from it. */
const Tables = ({ attempt, csv }) => finals(attempt).map(({ id, result: { output: t } }) => (
  <section key={id} className="field">
    <h3>{t.name}</h3>
    {t.type === 'text' ? <TextView output={t} /> : t.type === 'folder' ? <FolderView output={t} /> : t.type === 'image' ? <MarkedImage output={t} /> : <Sheet sheet={t} plain />}
    {csv && t.type === 'table' && t.columns.length > 0 && <Take label="تنزيل الجدول كاملاً (CSV)" task={async () => { const whole = await api('GET', `${csv}/tables/${id}`); saveBlob(new Blob([csvOf(whole.columns, whole.rows)], { type: 'text/csv' }), fileName(whole.name, '.csv')); }} />}
  </section>
));
function Take({ label, task }) {
  const pid = useResources((s) => s.pid);
  const [busy, setBusy] = useState(false);
  const go = async () => { setBusy(true); await tryTo(() => task(pid)); setBusy(false); };
  return <button type="button" className="btn small take" disabled={busy} onClick={go}><Icon name={busy ? 'spinner' : 'download'} spin={busy} /> {label}</button>;
}
const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
const asMarkdown = (t) => (t.type === 'folder' ? `### ${t.name}\n\n${t.text}` : t.type === 'image' ? `### ${t.name}\n\nصورة تُعرض وتُنزَّل من شاشة التقرير. الأصل: ${t.file.name}` : t.type === 'text' ? `### ${t.name}\n\n${t.text}` : [`### ${t.name}`, '', `| ${t.columns.map(cell).join(' | ')} |`, `|${' --- |'.repeat(t.columns.length)}`, ...t.rows.map((r) => `| ${r.map(cell).join(' | ')} |`), ...(t.rowCount > t.rows.length ? ['', `يظهر أول ${t.rows.length} من ${t.rowCount} صفاً.`] : [])].join('\n'));

function Review({ agent, step, attempt, busy, onApprove }) {
  const [output, setOutput] = useState(attempt.output);
  const [resend, setResend] = useState(false);
  const sends = attempt.components.filter((c) => c.sends);
  const repeated = mayHaveSent(step);
  const willSend = sends.length > 0 && (!repeated || resend || sends.some((c) => !['sent', 'unknown'].includes(step.actions[c.id]?.state)));
  return (
    <section className="review stack tight">
      <Field label="راجع النتيجة وعدّلها إن أردت" hint="ما تعتمده هنا هو ما ينتقل إلى الوكيل التالي.">
        {(id) => (tableIn(agent, output) ? <ShapedEditor agent={agent} text={output} onChange={setOutput} /> : <textarea id={id} rows={10} dir="auto" value={output} onChange={(e) => setOutput(e.target.value)} />)}
      </Field>
      {sends.map((c) => <div key={c.id} className="stack tight"><p className="note warn"><span>عند الاعتماد يُرسل: <bdi dir="ltr">{c.result.output.request.method === 'MCP' ? '' : `${c.result.output.request.method} `}{c.result.output.request.url}</bdi></span></p>{c.result.output.request.method === 'MCP' && c.result.output.request.body && <details className="fold" open><summary>ما سيُنفَّذ</summary><pre className="code mixed" dir="ltr">{c.result.output.request.body}</pre>{output !== attempt.output && <p className="hint">هذا قبل تعديلك للنتيجة. إن كانت مستخدمة فيه، تُؤخذ بعد التعديل.</p>}</details>}</div>)}
      {repeated && (
        <label className="check-line">
          <input type="checkbox" checked={resend} onChange={(e) => setResend(e.target.checked)} />
          <span>{Object.values(step.actions).some((a) => a.state === 'unknown') ? 'إرسال مرة أخرى. لم يصل رد على الإرسال السابق، وقد يكون نُفِّذ.' : 'إرسال مرة أخرى. أُرسل هذا الطلب من قبل.'}</span>
        </label>
      )}
      <button className="btn primary" disabled={busy} onClick={() => onApprove(agent.id, { output, resend })}>
        <Icon name={willSend ? 'paper-plane' : 'circle-check'} /> {willSend ? 'اعتماد وإرسال ثم متابعة' : 'اعتماد ومتابعة'}
      </button>
    </section>
  );
}

const PATH_STATE = { ok: ['circle-check', 'yes', 'سليم'], failed: ['circle-xmark', 'no', 'فيه خطأ'], unreached: ['ban', '', 'تعذّر الوصول إليه'] };
/** What "try every path" found, path by path. */
function Paths({ workflow, run, onSelect }) {
  const { results, finished } = run.paths;
  if (!results.length) return null;
  const failed = results.filter((r) => r.state !== 'ok').length;
  return (
    <section className="field paths" aria-label="نتيجة المسارات">
      <h3><Icon name="branch" /> نتيجة المسارات</h3>
      <p className={`verdict ${failed ? 'error' : 'ok'}`}><Icon name={failed ? 'circle-xmark' : 'circle-check'} /> <span>{failed ? `مسارات تحتاج إصلاحاً: ${failed} من ${results.length}.` : finished ? `كل المسارات سليمة (${results.length}).` : `المسارات المجرّبة حتى الآن: ${results.length}.`}</span></p>
      <ul className="checks-list">
        {results.map((r) => {
          const condition = workflow.conditions.find((c) => c.id === r.conditionId);
          const [icon, look, label] = PATH_STATE[r.state];
          return (
            <li key={`${r.conditionId}${r.branchId}`} className={look}>
              <Icon name={icon} />
              <div><strong dir="auto">{condition.name}: {branchesOf(condition).find((b) => b.id === r.branchId).label}</strong><small>{label}{r.error && `، عند «${[...workflow.agents, ...workflow.conditions].find((n) => n.id === r.agentId).name}»: ${r.error}`}</small></div>
              {r.agentId && <button type="button" className="btn small" onClick={() => onSelect(r.agentId)}>عرض</button>}
            </li>
          );
        })}
      </ul>
      <p className="hint">يعرض التقرير أدناه آخر مسار جُرّب.</p>
    </section>
  );
}

function Report({ url, workflow, run, onSelect }) {
  if (run?.state !== 'done') return <p className="muted">يظهر التقرير هنا بعد اكتمال كل الوكلاء.</p>;
  const parts = run.order.flatMap((id) => {
    const step = run.steps[id];
    const agent = workflow.agents.find((a) => a.id === id);
    if (step.status !== 'done') return [];
    if (agent) return [{ id, agent, name: agent.name, text: step.approvedOutput, attempt: step.attempts.at(-1) }];
    const { label, by, checks, reason } = step.attempts.at(-1).decision;
    const why = checks.flatMap((c) => c.rules.map((r) => `- ${r.pass ? 'انطبق' : 'لم ينطبق'}: ${r.text} (القيمة الفعلية: ${r.actual || 'فارغة'})`)).join('\n');
    return [{ id, name: `قرار: ${workflow.conditions.find((c) => c.id === id).name}`, text: `المسار المختار: ${label}\n${by === 'user' ? 'اختاره المستخدم.' : by === 'test' ? 'مسار تجريبي.' : by === 'model' ? `اختاره Claude: ${reason}` : why}` }];
  });
  const cost = runCost(run);
  const skipped = workflow.agents.filter((a) => run.steps[a.id].status === 'skipped').map((a) => a.name);
  if (skipped.length) parts.push({ id: 'skipped', name: 'وكلاء تم تجاوزهم', text: skipped.join('، ') });
  const report = () => [`# ${workflow.name}`, ...parts.map((p) => [`## ${p.name}`, tableIn(p.agent, p.text) ? asMarkdownTable(p.agent, p.text) : p.text, ...finalTables(p.attempt).map(asMarkdown)].join('\n\n'))].join('\n\n');
  return (
    <div className="stack">
      {run.paths && <Paths {...{ workflow, run, onSelect }} />}
      <div className="actions"><button className="btn" onClick={() => saveBlob(new Blob([report()], { type: 'text/markdown' }), fileName(workflow.name, '.md'))}><Icon name="download" /> تنزيل التقرير</button><Take label="تنزيل كل المخرجات" task={async (pid) => saveBlob(await runArchive({ base: `${url}/runs`, pid, run, workflow, report: report() }), fileName(workflow.name, '.zip'))} /></div>
      {cost !== null && <p className="hint">استهلاك هذا التشغيل: {cost}</p>}
      {parts.map((p) => (
        <section key={p.id} className="field">
          <h3 dir="auto">{p.name}</h3>
          {p.agent && outputOf(p.agent).kind === 'image' // the picture is the result; the places only explain it
            ? <><Tables attempt={p.attempt} csv={`${url}/runs/${run.id}`} /><details className="fold"><summary>ما حدده الوكيل</summary><Written agent={p.agent} attempt={p.attempt}>{p.text}</Written></details></>
            : <><Written agent={p.agent} attempt={p.attempt}>{p.text}</Written><Tables attempt={p.attempt} csv={`${url}/runs/${run.id}`} /></>}
        </section>
      ))}
    </div>
  );
}
