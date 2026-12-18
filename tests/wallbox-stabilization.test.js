import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadData, validateData } from '../app/data.js';
import { buildGraph, resolveAnswer } from '../app/engine.js';
import { createSession, recordAnswer } from '../app/session.js';
import { buildSalesforceSummary } from '../app/summary.js';

async function localData() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const content = await readFile(input, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(content) };
  };
  try { return await loadData(new URL('../data/', import.meta.url)); }
  finally { globalThis.fetch = originalFetch; }
}

function follow(graph, session, answerId) {
  const { node, answer } = resolveAnswer(graph, session.currentNodeId, answerId);
  return recordAnswer(session, node, answer);
}

test('Wallbox : les contrôles DPM et AGCP ne rebouclent plus', async () => {
  const data = await localData();
  const graph = buildGraph(data.nodes);
  let linky = follow(graph, createSession('F-038'), 'le-compteur-linky');
  assert.equal(linky.currentNodeId, 'F-039');
  assert.equal(follow(graph, linky, 'oui').currentNodeId, 'WB-POST-CHECK-RESULT');

  let breaker = follow(graph, createSession('F-038'), 'le-disjoncteur-de-branchement');
  assert.equal(breaker.currentNodeId, 'F-040');
  breaker = follow(graph, breaker, 'oui');
  assert.equal(breaker.currentNodeId, 'F-039');
  breaker = follow(graph, breaker, 'oui');
  assert.equal(breaker.currentNodeId, 'WB-POST-CHECK-RESULT');

  assert.deepEqual(validateData(data), []);
});

test('Wallbox : un résultat confirmé, persistant ou non vérifié donne le bon statut', async () => {
  const data = await localData();
  const graph = buildGraph(data.nodes);
  for (const [choice, end, status] of [
    ['resolved', 'END-RESOLVED', 'resolved'],
    ['persists', 'END-TRANSFER', 'technical_transfer'],
    ['waiting', 'END-WAITING', 'waiting']
  ]) {
    let s = follow(graph, createSession('WB-POST-CHECK-RESULT'), choice);
    assert.equal(s.currentNodeId, 'FINAL-NOTE-' + end);
    s = follow(graph, s, 'continue');
    assert.equal(s.currentNodeId, end);
    const conclusion = data.conclusions.find(c => c.id === graph.get(end).conclusionId);
    assert.equal(conclusion.status, status);
    assert.match(buildSalesforceSummary(s, conclusion), /Wallbox/);
  }
});

test('Wallbox : le remplacement est soumis à validation et ne peut pas être annoncé automatiquement', async () => {
  const data = await localData();
  const graph = buildGraph(data.nodes);
  const review = graph.get('F-053');
  assert.match(review.title, /validation/i);
  assert.match(review.body, /remplacement.*validation/i);
  assert.doesNotMatch(review.body, /Free\s*2\s*Move/i);
  assert.equal(review.answers.length, 1);
  let s = follow(graph, createSession('F-053'), review.answers[0].id);
  assert.equal(s.currentNodeId, 'FINAL-NOTE-END-TRANSFER');
  s = follow(graph, s, 'continue');
  assert.equal(s.currentNodeId, 'END-TRANSFER');
});
