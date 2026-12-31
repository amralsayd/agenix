import { Graph, layout } from '@dagrejs/dagre';
import { INPUT_ID, nodeOf, nodesOf, REPORT_ID, sourcesOf } from '@domain/graph.js';

export const CARD = { width: 280, height: 230 };
/** Distance between the starts of two neighbouring cards; the flow runs right to left. */
export const COLUMN = CARD.width + 110;

/** Agents nobody reads from: their links to the report are the ones worth drawing. */
export function finalAgents(doc) {
  const read = new Set(nodesOf(doc).flatMap((n) => n.inputs.agentIds.map(nodeOf)));
  return doc.agents.filter((a) => !read.has(a.id));
}

/** Nearest place at or below `wanted` that covers no other card. */
export function freeSpot(wanted, taken) {
  const spot = { x: Math.round(wanted.x), y: Math.round(wanted.y) };
  const overlaps = (p) => Math.abs(p.x - spot.x) < CARD.width + 20 && Math.abs(p.y - spot.y) < CARD.height + 20;
  for (let hit = taken.find(overlaps); hit; hit = taken.find(overlaps)) spot.y = Math.round(hit.y) + CARD.height + 40;
  return spot;
}

/** True when a direct line between two cards would be hidden behind a third one. */
export function passesBehindCard(doc, source, target) {
  const at = { [INPUT_ID]: doc.input.position, [REPORT_ID]: doc.report.position, ...Object.fromEntries(nodesOf(doc).map((n) => [n.id, n.position])) };
  const [from, to] = [at[source], at[target]];
  return Object.entries(at).some(([id, p]) => {
    if (id === source || id === target || p.x >= from.x || p.x <= to.x) return false;
    const lineY = from.y + ((from.x - p.x) / (from.x - to.x)) * (to.y - from.y);
    return Math.abs(p.y - lineY) < CARD.height / 2;
  });
}

export function autoLayout(doc, heights = {}) {
  const g = new Graph();
  g.setGraph({ rankdir: 'RL', nodesep: 40, ranksep: COLUMN - CARD.width });
  g.setDefaultEdgeLabel(() => ({}));
  const ids = [INPUT_ID, ...nodesOf(doc).map((n) => n.id), REPORT_ID];
  for (const id of ids) g.setNode(id, { width: CARD.width, height: heights[id] ?? CARD.height });
  for (const n of nodesOf(doc)) for (const s of sourcesOf(n)) g.setEdge(nodeOf(s), n.id);
  for (const a of finalAgents(doc)) g.setEdge(a.id, REPORT_ID);
  if (!doc.agents.length) g.setEdge(INPUT_ID, REPORT_ID);
  layout(g);
  return Object.fromEntries(ids.map((id) => {
    const n = g.node(id);
    return [id, { x: Math.round(n.x - n.width / 2), y: Math.round(n.y - n.height / 2) }];
  }));
}
