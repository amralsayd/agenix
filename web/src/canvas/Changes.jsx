import { Icon } from '../lib/icons.jsx';

const LOOK = { added: ['plus', 'yes'], removed: ['trash-can', 'no'], changed: ['pen-nib', ''], moved: ['wand', ''] };
const MAX_LINES = 600;

/** The lines of two texts as [sign, line]: kept, taken out, or put in. */
function linesBetween(before, after) {
  const [a, b] = [before, after].map((t) => (t ? t.split('\n') : []));
  if (a.length > MAX_LINES || b.length > MAX_LINES) return [...a.map((l) => ['-', l]), ...b.map((l) => ['+', l])];
  const same = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  const out = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push([' ', a[i]]); i += 1; j += 1; } else if (j >= b.length || (i < a.length && same[i + 1][j] >= same[i][j + 1])) { out.push(['-', a[i]]); i += 1; } else { out.push(['+', b[j]]); j += 1; }
  }
  return out;
}

function Compared({ before, after }) {
  return (
    <details className="compared">
      <summary>عرض الفرق</summary>
      <div className="diff" tabIndex={0}>
        {linesBetween(before, after).map(([sign, line], i) => <div key={i} dir="auto" className={{ '-': 'out', '+': 'in' }[sign]}><span className="sr-only">{{ '-': 'كان: ', '+': 'صار: ' }[sign]}</span>{line || ' '}</div>)}
      </div>
    </details>
  );
}

/** What changed, card by card. `list` comes from the server: [{ kind, nodeId, node, note, before?, after? }]. */
export function Changes({ list }) {
  const cards = [];
  for (const c of list) {
    const card = cards.find((x) => x.id === c.nodeId);
    if (card) card.notes.push(c); else cards.push({ id: c.nodeId, name: c.node, kind: c.kind, notes: [c] });
  }
  return (
    <ul className="checks-list changes">
      {cards.map((card) => (
        <li key={card.id ?? 'whole'} className={LOOK[card.kind][1]}>
          <Icon name={LOOK[card.kind][0]} />
          <div>
            <strong dir="auto">{card.id ? card.name || 'بلا اسم' : 'الآلية كلها'}</strong>
            {card.notes.map((n, i) => <div key={i}><span dir="auto">{n.note}</span>{n.before !== undefined && n.before !== n.after && <Compared before={n.before} after={n.after} />}</div>)}
          </div>
        </li>
      ))}
    </ul>
  );
}
