import { branchesOf, ELSE_ID } from '@domain/conditions.js';
import { branchOf, isCondition, nodeOf, nodesOf } from '@domain/graph.js';

const COLORS = ['#2E6F63', '#B7791F', '#2F5D8A', '#7A4B94', '#9A3B2E', '#4D7C0F'];
export const branchColor = (condition, branchId) => (branchId === ELSE_ID ? '#7D8176' : COLORS[condition.branches.findIndex((b) => b.id === branchId) % COLORS.length]);

/** Colour of a link that leaves a path of a condition; undefined for any other link. */
export function sourceColor(workflow, source) {
  const condition = branchOf(source) && workflow.conditions.find((c) => c.id === nodeOf(source));
  return condition ? branchColor(condition, branchOf(source)) : undefined;
}
/** Where a new card plugs in after `id`: the card itself, or the first path of a condition that leads nowhere yet. */
export function outletOf(workflow, id) {
  const node = nodesOf(workflow).find((n) => n.id === id);
  if (!isCondition(node)) return id;
  const used = new Set(nodesOf(workflow).flatMap((n) => n.inputs.agentIds));
  const paths = branchesOf(node).map((b) => `${id}/${b.id}`);
  return paths.find((p) => !used.has(p)) ?? paths[0];
}
export const outletsOf = (workflow) => nodesOf(workflow).flatMap((n) => (isCondition(n) ? branchesOf(n).map((b) => `${n.id}/${b.id}`) : [n.id]));
