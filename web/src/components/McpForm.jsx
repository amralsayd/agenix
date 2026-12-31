import { CATALOGUE } from '@domain/components.js';
import { SERVICES, servicesIn } from '@domain/services.js';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { useResources } from '../lib/resources.js';
import { Field, IconButton, showToast } from '../lib/ui.jsx';
import { connectionFor, ConnectionDialog, linkAccount } from './ConnectionDialog.jsx';
import { ValueBar } from './ValueBar.jsx';

/** What a service offers, asked for once until the connection changes. */
function useOffer(pid, connection) {
  const [state, setState] = useState({ busy: false, data: null, error: null });
  const [turn, setTurn] = useState(0);
  const ready = connection && connection.linked !== false;
  const stamp = ready ? JSON.stringify(connection) : null;
  useEffect(() => {
    if (!stamp) { setState({ busy: false, data: null, error: null }); return undefined; }
    let live = true;
    setState({ busy: true, data: null, error: null });
    api('GET', `/projects/${pid}/connections/${JSON.parse(stamp).id}/explore`).then(
      (data) => live && setState({ busy: false, data, error: null }), (err) => live && setState({ busy: false, data: null, error: err.message }));
    return () => { live = false; };
  }, [pid, stamp, turn]);
  return { ...state, reload: () => setTurn((n) => n + 1) };
}

export function McpForm({ agent, component, onChange }) {
  const { config } = component;
  const { pid, connections } = useResources();
  const [dialog, setDialog] = useState(null);
  const kinds = servicesIn(config.service);
  const fitting = connections?.filter((c) => kinds.includes(c.service)) ?? [];
  const connection = fitting.find((c) => c.id === config.connectionId);
  const offer = useOffer(pid, connection);
  const isDb = config.service === 'database';
  const pickConnection = (id) => onChange({ connectionId: id || null, ...(!isDb && id !== config.connectionId && config.service === 'mcp' && { tool: '', args: [] }) });
  // The only connection there is needs no choosing.
  useEffect(() => { if (!config.connectionId && fitting.length === 1) onChange({ connectionId: fitting[0].id }); }, [fitting.length]);

  return (
    <div className="stack">
      <Field label="الاتصال">
        {(id) => (
          <div className="with-button">
            <select id={id} value={connection ? connection.id : ''} onChange={(e) => pickConnection(e.target.value)}>
              <option value="">{config.connectionId && connections && !connection ? 'الاتصال السابق حُذف. اختر غيره' : fitting.length ? 'اختر الاتصال' : 'لا يوجد اتصال بعد'}</option>
              {fitting.map((c) => <option key={c.id} value={c.id}>{c.name}{isDb && c.name !== SERVICES[c.service].name ? ` (${SERVICES[c.service].name})` : ''}</option>)}
            </select>
            {connection && <IconButton label="تعديل الاتصال" onClick={() => setDialog(connection)}><Icon name="gear" /></IconButton>}
            {!isDb && <button type="button" className="btn" onClick={() => setDialog(connectionFor(config.service))}><Icon name="plug" /> اتصال جديد</button>}
          </div>
        )}
      </Field>
      {isDb && <div className="chips">{kinds.map((k) => <button key={k} type="button" className="chip pick" onClick={() => setDialog(connectionFor(k))}><Icon name="plus" /> ربط {SERVICES[k].name}</button>)}</div>}
      {connection?.linked === false && (
        <div className="note warn"><p>هذا الاتصال ينتظر تسجيل دخولك.</p><button type="button" className="btn" onClick={() => linkAccount(pid, connection)}><Icon name="right-to-bracket" /> ربط الحساب</button></div>
      )}
      {offer.busy && <p className="hint" role="status"><Icon name="spinner" spin /> {isDb ? 'يقرأ أسماء الجداول…' : 'يقرأ الأدوات المتاحة…'}</p>}
      {offer.error && <div className="note warn"><p>{offer.error}</p><button type="button" className="btn" onClick={offer.reload}><Icon name="rotate-right" /> إعادة المحاولة</button></div>}
      <Field label="اسم النتيجة" hint="تختارها به بقية المكونات والشروط.">{(id) => <input id={id} dir="auto" maxLength={120} value={config.name} onChange={(e) => onChange({ name: e.target.value })} />}</Field>
      {isDb ? <SqlFields {...{ agent, component, config, onChange, offer }} /> : <ToolFields {...{ agent, component, config, onChange, offer }} />}
      {dialog && (
        <ConnectionDialog initial={dialog} onClose={() => setDialog(null)}
          onSaved={(c) => { onChange({ connectionId: c.id }); setDialog(null); offer.reload(); showToast(c.linked === false ? 'حُفظ الاتصال. اضغط «ربط الحساب» لتسجيل الدخول.' : 'حُفظ الاتصال.'); }} />
      )}
    </div>
  );
}

const valuesOf = (config) => (config.access === 'write' ? ['result', 'received', 'input'] : ['received', 'input']);

function SqlFields({ agent, component, config, onChange, offer }) {
  const area = useRef(null);
  const tables = offer.data?.tables;
  const write = (text) => { area.current.focus(); area.current.select(); document.execCommand('insertText', false, text); };
  const quoted = (name) => (/^[a-z_][\w]*(\.[a-z_][\w]*)?$/.test(name) ? name : name.split('.').map((n) => `"${n}"`).join('.'));
  return (
    <>
      <fieldset className="field">
        <legend>ما يفعله</legend>
        <div className="access">
          {[['read', 'eye', 'قراءة فقط'], ['write', 'pen-nib', 'تعديل بعد موافقتي']].map(([key, icon, label]) => (
            <label key={key} className="choice"><input type="radio" name="access" checked={config.access === key} onChange={() => onChange({ access: key })} /><span className="node-icon"><Icon name={icon} /></span><span>{label}</span></label>
          ))}
        </div>
      </fieldset>
      <Field label="استعلام SQL" hint={config.access === 'read' ? 'يُقرأ أول 1000 صف. وأي أمر يعدّل البيانات يُرفض.' : 'لا يُنفَّذ إلا في التشغيل الفعلي بعد أن تراه وتوافق عليه.'}>
        {(id) => <textarea ref={area} id={id} data-tokens className="code" dir="ltr" rows={6} maxLength={50000} spellCheck={false} value={config.sql} placeholder={config.access === 'read' ? 'SELECT id, customer FROM orders WHERE status = …' : 'INSERT INTO notes (text) VALUES (…)'} onChange={(e) => onChange({ sql: e.target.value })} />}
      </Field>
      <ValueBar node={agent} component={component} base={valuesOf(config)} />
      {tables && (
        <details className="fold" open={!config.sql || undefined}>
          <summary><Icon name="table" /> الجداول ({tables.length}{offer.data.more ? '، وأكثر' : ''})</summary>
          {tables.length === 0 && <p className="hint">لا توجد جداول يراها هذا المستخدم.</p>}
          <ul className="db-tables">
            {tables.map((t) => (
              <li key={t.name}>
                <div className="chips">
                  <strong dir="ltr">{t.name}</strong>
                  {config.access === 'read' && <button type="button" className="chip pick" onClick={() => write(`SELECT ${t.columns.length <= 12 ? t.columns.map((c) => quoted(c.name)).join(', ') : '*'}\nFROM ${quoted(t.name)}\nLIMIT 100`)}><Icon name="plus" /> استعلام منه</button>}
                </div>
                <small>{t.columns.map((c) => c.name).join(', ')}</small>
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

const typesOf = (s = {}) => [s.type ?? [], ...[...(s.anyOf ?? []), ...(s.oneOf ?? [])].map((x) => x.type ?? [])].flat();
/** How an argument is filled: a list, true or false, lines, JSON, or a text. */
function shapeOf(s) {
  const types = typesOf(s);
  if (s.enum) return 'enum';
  if (types.includes('string') || !types.length) return 'text';
  if (types.includes('integer') || types.includes('number')) return 'number';
  if (types.includes('boolean')) return 'boolean';
  return types.includes('array') && ['string', undefined].includes(s.items?.type) && !s.items?.anyOf && !s.items?.properties ? 'lines' : 'json';
}
const LONG = /body|text|message|content|description|query|comment/i;

function ToolFields({ agent, component, config, onChange, offer }) {
  const tools = offer.data?.tools;
  const tool = tools?.find((t) => t.name === config.tool);
  const kind = (t) => (t.readOnly === true ? 'read' : 'write');
  // The name follows the tool until the user writes one, so two results are told apart.
  const auto = (t) => (t.title || t.name).slice(0, 120);
  const unnamed = [...CATALOGUE.filter((c) => c.type === 'mcp').map((c) => c.config.name), ...(tools ?? []).map(auto)].includes(config.name);
  const choose = (name) => { const t = tools.find((x) => x.name === name); onChange({ ...(t && unnamed && { name: auto(t) }), tool: name, access: t ? kind(t) : 'read', vouched: false, args: config.args.filter((a) => t && Object.hasOwn(t.schema.properties ?? {}, a.name)) }); };
  const label = (t) => (t.title && t.title !== t.name ? `${t.title} (${t.name})` : t.name);
  return (
    <>
      {tools ? (
        <Field label="الأداة" hint={tools.length ? undefined : 'هذا الاتصال لا يتيح أي أداة. راجع صلاحيات الرمز.'}>
          {(id) => (
            <select id={id} dir="ltr" value={tool ? tool.name : ''} onChange={(e) => choose(e.target.value)}>
              <option value="">{config.tool && !tool ? `«${config.tool}» لم تعد متاحة` : 'اختر الأداة'}</option>
              {[['تقرأ فقط', (t) => t.readOnly === true], ['قد تغيّر بيانات، فتعمل بعد موافقتك', (t) => t.readOnly !== true]].map(([title, fits]) => {
                const list = tools.filter(fits);
                return list.length > 0 && <optgroup key={title} label={title}>{list.map((t) => <option key={t.name} value={t.name}>{label(t)}</option>)}</optgroup>;
              })}
            </select>
          )}
        </Field>
      ) : config.tool && <p className="muted">الأداة: <bdi>{config.tool}</bdi></p>}
      {tool?.description && <p className="hint tool-about" dir="auto">{tool.description}</p>}
      {tool?.readOnly === null && (
        <label className="check-line"><input type="checkbox" checked={Boolean(config.vouched)} onChange={(e) => onChange({ vouched: e.target.checked, access: e.target.checked ? 'read' : 'write' })} /><span>هذه الأداة تقرأ فقط. الخادم لم يذكر ذلك، فإن أكّدته عملت دون موافقة وفي الاختبار الآمن أيضاً.</span></label>
      )}
      {tool && <Arguments {...{ tool, config, onChange }} />}
      {tool && Object.keys(tool.schema.properties ?? {}).length > 0 && <ValueBar node={agent} component={component} base={valuesOf(config)} />}
    </>
  );
}

function Arguments({ tool, config, onChange }) {
  const required = tool.schema.required ?? [];
  const all = Object.entries(tool.schema.properties ?? {});
  const valueOf = (name) => config.args.find((a) => a.name === name)?.value ?? '';
  const put = (name, value, kind) => onChange((c) => ({ args: value === '' ? c.args.filter((a) => a.name !== name) : c.args.some((a) => a.name === name) ? c.args.map((a) => (a.name === name ? { name, kind, value } : a)) : [...c.args, { name, kind, value }] }));
  const field = ([name, s]) => {
    const shape = shapeOf(s);
    const value = valueOf(name);
    const change = (e) => put(name, e.target.value, shape === 'json' ? 'json' : 'text');
    const about = [s.description, shape === 'lines' && 'قيمة في كل سطر.', shape === 'json' && 'بصيغة JSON.'].filter(Boolean).join(' ').slice(0, 600);
    return (
      <Field key={name} label={<bdi>{name}{required.includes(name) && ' *'}</bdi>} hint={about ? <span dir="auto">{about}</span> : undefined}>
        {(id) => {
          if (shape === 'enum' || shape === 'boolean') return <select id={id} dir="ltr" value={value} onChange={change}><option value="">{required.includes(name) ? 'اختر' : 'بلا تحديد'}</option>{(s.enum ?? ['true', 'false']).map((v) => <option key={v} value={String(v)}>{String(v)}</option>)}</select>;
          if (shape === 'json' || shape === 'lines' || LONG.test(name)) return <textarea id={id} data-tokens rows={shape === 'text' ? 3 : 4} className={shape === 'json' ? 'code' : ''} dir={shape === 'json' ? 'ltr' : 'auto'} value={value} onChange={change} />;
          return <input id={id} data-tokens dir="auto" value={value} onChange={change} />;
        }}
      </Field>
    );
  };
  const shown = all.filter(([n]) => required.includes(n));
  const extra = all.filter(([n]) => !required.includes(n));
  const filled = extra.filter(([n]) => valueOf(n)).length;
  return (
    <>
      {shown.map(field)}
      {extra.length > 0 && <details className="fold" open={!shown.length || filled > 0 || undefined}><summary>حقول اختيارية ({extra.length}{filled ? `، المستخدم منها ${filled}` : ''})</summary><div className="stack tight">{extra.map(field)}</div></details>}
    </>
  );
}
