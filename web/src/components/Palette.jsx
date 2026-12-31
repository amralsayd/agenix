import { CATALOGUE } from '@domain/components.js';
import { RTL } from '../lib/i18n.js';
import { TRIGGERS } from '@domain/triggers.js';
import { Icon } from '../lib/icons.jsx';

export const DRAG_TYPE = 'application/x-agenix-component';

const CONDITION = { key: 'condition', name: 'شرط ومسارات', icon: 'branch', description: 'يختار المسار التالي حسب النتيجة أو حسب قرارك' };
const TOOLS = CATALOGUE.filter((c) => !c.hidden && !c.group);
const SERVICES = CATALOGUE.filter((c) => c.group === 'mcp');
const MESSAGES = CATALOGUE.filter((c) => c.group === 'message');
const DATA = CATALOGUE.filter((c) => c.group === 'data');

const Items = ({ items, onPick }) => items.map((c) => (
  <li key={c.key}>
    <button type="button" draggable title={c.description}
      onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, c.key); e.dataTransfer.effectAllowed = 'copy'; }}
      onClick={() => onPick(c.key)}>
      <span className={`node-icon kind-${c.group ?? c.key}`}><Icon name={c.icon} /></span>
      <span>{c.name}</span>
    </button>
  </li>
));

/** The component library. Each item can be dragged onto the board, or pressed. */
export function Palette({ onPick, onTrigger, compact }) {
  const look = compact ? 'palette compact' : 'palette';
  return (
    <div className="palette-box" dir={RTL ? 'rtl' : 'ltr'}>
      {onTrigger && (
        <details className="palette-more">
          <summary title="ما يبدأ الآلية وحدها: رابط أو رسالة أو موعد"><span className="node-icon kind-trigger"><Icon name="bolt" /></span><span>المشغّلات</span></summary>
          <ul className={look} aria-label="المشغّلات">
            {Object.entries(TRIGGERS).map(([kind, t]) => <li key={kind}><button type="button" title={t.description} onClick={() => onTrigger(kind)}><span className="node-icon kind-trigger"><Icon name={t.icon} /></span><span>{t.name}</span></button></li>)}
          </ul>
        </details>
      )}
      <ul className={look} aria-label="مكونات جاهزة"><Items items={compact ? TOOLS : [...TOOLS, CONDITION]} onPick={onPick} /></ul>
      <details className="palette-more">
        <summary title="إرسال رسالة بعد موافقتك"><span className="node-icon kind-message"><Icon name="comments" /></span><span>الرسائل</span></summary>
        <ul className={look} aria-label="الرسائل"><Items items={MESSAGES} onPick={onPick} /></ul>
      </details>
      <details className="palette-more">
        <summary title="قواعد البيانات والبريد والمستودعات عبر MCP"><span className="node-icon kind-mcp"><Icon name="plug" /></span><span>الخدمات المتصلة</span></summary>
        <ul className={look} aria-label="الخدمات المتصلة"><Items items={SERVICES} onPick={onPick} /></ul>
      </details>
      <details className="palette-more">
        <summary title="أدوات حساب البيانات وتجهيز النصوص"><span className="node-icon kind-data"><Icon name="table" /></span><span>البيانات والنصوص</span></summary>
        <ul className={look} aria-label="أدوات البيانات"><Items items={DATA} onPick={onPick} /></ul>
      </details>
    </div>
  );
}
