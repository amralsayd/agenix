import assert from 'node:assert/strict';
import test from 'node:test';
import { downstreamOf, executionOrder, linkProblem, missingIn, structureProblem } from '../src/domain/graph.js';

const agent = (id, agentIds = [], initial = false) => ({ id, name: id, systemPrompt: 'x', components: [], inputs: { initial, agentIds } });

test('order follows links, not insertion', () => {
  assert.deepEqual(executionOrder([agent('c', ['b']), agent('b', ['a']), agent('a')]), ['a', 'b', 'c']);
});
test('ties keep insertion order', () => {
  assert.deepEqual(executionOrder([agent('x'), agent('z', ['x']), agent('y', ['x'])]), ['x', 'z', 'y']);
});
test('cycles have no order and are refused', () => {
  const cyclic = [agent('a', ['b']), agent('b', ['a'])];
  assert.equal(executionOrder(cyclic), null);
  assert.match(structureProblem({ agents: cyclic, conditions: [] }), /دائرة/);
});
test('downstream is transitive', () => {
  assert.deepEqual([...downstreamOf([agent('a'), agent('b', ['a']), agent('c', ['b']), agent('d')], 'a')], ['b', 'c']);
});
test('linkProblem explains every refusal', () => {
  const agents = [agent('a', [], true), agent('b', ['a']), agent('c', ['b'])];
  assert.match(linkProblem(agents, 'c', 'a'), /دائرة/);
  assert.match(linkProblem(agents, 'a', 'a'), /بنفسه/);
  assert.match(linkProblem(agents, 'a', 'b'), /موجود من قبل/);
  assert.match(linkProblem(agents, 'input', 'a'), /موجود من قبل/);
  assert.match(linkProblem(agents, 'a', 'report'), /تلقائياً/);
  assert.match(linkProblem(agents, 'a', 'input'), /البداية/);
  assert.equal(linkProblem(agents, 'a', 'c'), null);
  assert.equal(linkProblem(agents, 'input', 'c'), null);
});
test('structure rejects dangling and duplicate links', () => {
  assert.match(structureProblem({ agents: [agent('a', ['ghost'])], conditions: [] }), /غير موجود/);
  assert.match(structureProblem({ agents: [agent('a'), agent('b', ['a', 'a'])], conditions: [] }), /مرتين/);
  assert.match(structureProblem({ agents: [agent('a'), agent('a')], conditions: [] }), /المعرّف نفسه/);
});
test('missingIn lists what blocks a run', () => {
  assert.deepEqual(missingIn({ ...agent('a'), systemPrompt: ' ' }), ['التعليمات', 'مدخل واحد على الأقل']);
  assert.deepEqual(missingIn(agent('a', [], true)), []);
  const web = { ...agent('a', [], true), components: [{ type: 'web', config: { url: ' ' } }] };
  assert.deepEqual(missingIn(web), ['إعداد «صفحة ويب»']);
});
