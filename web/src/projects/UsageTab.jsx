import { locale, RTL } from '../lib/i18n.js';
import { useEffect, useMemo, useState } from 'react';
import { api, useLoad } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { Link } from '../lib/router.jsx';
import { LoadState } from '../lib/ui.jsx';

const number = (n) => new Intl.NumberFormat('en-US').format(n);
/** A short count for cards: «12.4 ألف توكن». */
export const formatTokens = (n) => `${n >= 1e6 ? `${(n / 1e6).toFixed(1)} مليون` : n >= 1000 ? `${(n / 1000).toFixed(1)} ألف` : n} توكن`;
const money = (usd) => `$${usd < 0.01 && usd > 0 ? usd.toFixed(4) : usd.toFixed(2)}`;
const PERIODS = [[7, 'آخر 7 أيام'], [30, 'آخر 30 يوماً'], [90, 'آخر 90 يوماً'], [0, 'كل المدة']];
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const dayOf = (date) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const shift = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const shortDay = (day) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', numberingSystem: 'latn', calendar: 'gregory', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

/** Tokens a workflow has used so far, beside its name. `turn` changes when there may be more. */
export function TokenCounter({ pid, wid, turn }) {
  const [used, setUsed] = useState(null);
  useEffect(() => { let live = true; api('GET', `/projects/${pid}/usage/totals`).then((all) => live && setUsed(all[wid] ?? { input: 0, output: 0 }), () => {}); return () => { live = false; }; }, [pid, wid, turn]);
  if (!used) return null;
  return <Link className="chip token-counter" to={`/projects/${pid}/usage#${wid}`} title={`استهلاك هذه الآلية من النماذج الحقيقية: ${number(used.input)} إدخال و${number(used.output)} إخراج. اضغط للتقرير.`}><Icon name="coins" /> <span>{formatTokens(used.input + used.output)}</span></Link>;
}

export function UsageTab({ pid }) {
  const [period, setPeriod] = useState(30);
  const [wid, setWid] = useState(() => location.hash.slice(1));
  const { data: workflows } = useLoad(`/projects/${pid}/workflows`);
  const today = dayOf(new Date());
  const from = period ? shift(today, 1 - period) : '';
  const query = new URLSearchParams({ zone, ...(from && { from }), ...(wid && { wid }) });
  const { data, reload, ...state } = useLoad(`/projects/${pid}/usage?${query}`);
  if (!data) return <LoadState {...state} reload={reload} />;
  const { total } = data;
  const save = () => {
    const rows = [['section', 'name', 'workflow', 'calls', 'input_tokens', 'output_tokens', 'estimated_cost_usd', 'api_cost_usd']];
    const put = (section, list, name = (g) => g.name) => { for (const g of list) rows.push([section, name(g), g.workflow ?? '', g.calls, g.input, g.output, g.cost.toFixed(6), g.billed.toFixed(6)]); };
    put('day', data.days, (g) => g.key); put('workflow', data.workflows, (g) => g.name ?? 'draft'); put('agent', data.nodes); put('component', data.components, (g) => `${g.node}: ${g.name}`); put('model', data.models, (g) => `${g.name} (${g.via})`);
    // A leading sign would be read by spreadsheets as a formula.
    const cell = (v) => { const s = String(v); return `"${(/^[=+\-@\t\r]/.test(s) && typeof v === 'string' && Number.isNaN(Number(s)) ? `'${s}` : s).replaceAll('"', '""')}"`; };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([`\ufeff${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv' }));
    a.download = `usage-${today}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <div className="stack usage">
      <div className="with-button">
        <select aria-label="المدة" value={period} onChange={(e) => setPeriod(Number(e.target.value))}>{PERIODS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}</select>
        <select aria-label="الآلية" value={wid} onChange={(e) => setWid(e.target.value)}><option value="">كل الآليات</option>{(workflows ?? []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
        <button type="button" className="btn" disabled={!total.calls} onClick={save}><Icon name="download" /> تنزيل CSV</button>
      </div>
      <dl className="tiles">
        <div><dt>مجموع التوكنز</dt><dd>{number(total.input + total.output)}</dd><small>{number(total.input)} إدخال، {number(total.output)} إخراج</small></div>
        <div><dt>عمليات التشغيل</dt><dd>{number(data.runs)}</dd><small>طلبات النموذج: {number(total.calls)}</small></div>
        <div><dt>ما دُفع بمفتاح API</dt><dd>{money(total.billed)}</dd><small>تقدير بأسعار النماذج</small></div>
        <div><dt>عبر الاشتراك</dt><dd>{money(total.cost - total.billed)}</dd><small>ما يعادله، ولا يُدفع</small></div>
      </dl>
      {total.calls === 0 ? <section className="empty"><h2>لا استهلاك في هذه المدة</h2><p>يُحسب هنا ما تستخدمه النماذج الحقيقية فقط. الاختبار الآمن والنموذج التجريبي لا يستهلكان شيئاً.</p></section> : (
        <>
          <Days days={data.days} from={from} today={today} />
          <Table title="حسب الآلية" icon="workflow" rows={data.workflows} all={total} name={(g) => <>{g.name ?? 'إنشاء آليات من شرح'}{g.deleted && <small> (محذوفة)</small>}</>} />
          <Table title="حسب الوكيل" icon="brain" rows={data.nodes} all={total} name={(g) => <>{g.name}<small> {g.workflow}</small></>} />
          <Table title="حسب المكوّن" icon="plug" rows={data.components} all={total} name={(g) => <>{g.name}<small> {g.node}</small></>} note="المكونات نفسها لا تستهلك توكنز. الرقم هو استهلاك الوكيل الذي قرأ ناتج المكوّن، ومن له أكثر من مكوّن يظهر مع كل منها." />
          <Table title="حسب النموذج" icon="coins" rows={data.models} all={total} name={(g) => <>{g.name}<small> <bdi>{g.via === 'bridge' ? 'agent-bridge' : 'مفتاح API'}</bdi></small></>} />
        </>
      )}
    </div>
  );
}

const nice = (max) => { const p = 10 ** Math.floor(Math.log10(max)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((v) => v >= max); };
/** One bar a day: a single measure, so a single colour and no legend. */
function Days({ days, from, today }) {
  const [over, setOver] = useState(null);
  const list = useMemo(() => {
    const known = new Map(days.map((d) => [d.key, d]));
    const all = [];
    for (let d = from || days[0].key; d <= today && all.length < 400; d = shift(d, 1)) all.push({ day: d, input: 0, output: 0, calls: 0, ...known.get(d) });
    return all;
  }, [days, from, today]);
  const top = nice(Math.max(...list.map((d) => d.input + d.output), 10));
  const W = 720; const H = 170; const slot = W / list.length; const width = Math.min(24, Math.max(1, slot - 2));
  const step = Math.ceil(list.length / 6);
  const at = over === null ? null : list[over];
  return (
    <section className="sheet days">
      <h2>التوكنز في كل يوم</h2>
      <div className="plot" dir="ltr">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`التوكنز اليومية، وأعلاها ${number(Math.max(...list.map((d) => d.input + d.output)))}`} onPointerLeave={() => setOver(null)}>
          {[0, 0.5, 1].map((k) => <line key={k} x1="0" x2={W} y1={H - k * (H - 6)} y2={H - k * (H - 6)} className="grid" vectorEffect="non-scaling-stroke" />)}
          {list.map((d, i) => {
            const h = ((d.input + d.output) / top) * (H - 6);
            const x = i * slot + (slot - width) / 2; const r = Math.min(4, h, width / 2);
            return (
              <g key={d.day} onPointerEnter={() => setOver(i)}>
                <rect x={i * slot} y="0" width={slot} height={H} fill="transparent" />
                {h > 0 && <path className={over === i ? 'bar on' : 'bar'} d={`M${x},${H} V${H - h + r} Q${x},${H - h} ${x + r},${H - h} H${x + width - r} Q${x + width},${H - h} ${x + width},${H - h + r} V${H} Z`} />}
              </g>
            );
          })}
        </svg>
        <span className="y top">{number(top)}</span><span className="y mid">{number(top / 2)}</span>
        {at && <div className="tip" dir={RTL ? 'rtl' : 'ltr'} style={{ left: `${Math.min(86, Math.max(14, ((over + 0.5) / list.length) * 100))}%` }}><strong>{number(at.input + at.output)}</strong><span>{shortDay(at.day)}</span><small>{number(at.input)} إدخال، {number(at.output)} إخراج، {number(at.calls)} طلب</small></div>}
      </div>
      <div className="x-axis" dir="ltr">{list.map((d, i) => i % step === 0 && <span key={d.day} style={{ left: `${((i + 0.5) / list.length) * 100}%` }} dir={RTL ? 'rtl' : 'ltr'}>{shortDay(d.day)}</span>)}</div>
      <details className="fold"><summary><Icon name="table" /> الأرقام في جدول</summary>
        <div className="table-scroll"><table><thead><tr><th>اليوم</th><th>إدخال</th><th>إخراج</th><th>طلبات</th></tr></thead><tbody>{list.filter((d) => d.calls).map((d) => <tr key={d.day}><td><bdi dir="ltr">{d.day}</bdi></td><td>{number(d.input)}</td><td>{number(d.output)}</td><td>{number(d.calls)}</td></tr>)}</tbody></table></div>
      </details>
    </section>
  );
}

function Table({ title, icon, rows, all, name, note }) {
  const [more, setMore] = useState(false);
  if (!rows.length) return null;
  const sum = all.input + all.output;
  return (
    <section className="sheet">
      <h2><Icon name={icon} /> {title}</h2>
      {note && <p className="hint">{note}</p>}
      <div className="table-scroll">
        <table>
          <thead><tr><th>الاسم</th><th>النسبة</th><th>إدخال</th><th>إخراج</th><th>طلبات</th><th>القيمة</th></tr></thead>
          <tbody>
            {rows.slice(0, more ? undefined : 8).map((g) => (
              <tr key={g.key}>
                <td dir="auto" className="name">{name(g)}</td>
                <td className="part"><span className="meter" aria-hidden><i style={{ width: `${(g.input + g.output) / sum * 100}%` }} /></span>{Math.round((g.input + g.output) / sum * 100)}%</td>
                <td>{number(g.input)}</td><td>{number(g.output)}</td><td>{number(g.calls)}</td><td>{money(g.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 8 && !more && <button type="button" className="btn small" onClick={() => setMore(true)}>عرض الكل ({rows.length})</button>}
    </section>
  );
}
