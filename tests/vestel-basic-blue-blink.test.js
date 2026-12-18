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
    try {
      const content = await readFile(input, 'utf8');
      return { ok: true, status: 200, json: async () => JSON.parse(content) };
    } catch {
      return { ok: false, status: 404 };
    }
  };
  try { return await loadData(new URL('../data/', import.meta.url)); }
  finally { globalThis.fetch = originalFetch; }
}

test('Vestel BASIC distingue le bleu clignotant 4 s du rouge et bleu clignotant', async () => {
  const data = await localData();
  const menu = data.nodes.find(node => node.id === 'F-013');
  const symptom = menu.answers.find(answer => answer.id === 'led-clignote-bleu');
  assert.ok(symptom);
  assert.equal(symptom.label, 'LED bleue clignotante (4 s)');
  assert.equal(symptom.set.symptom, symptom.label);
  assert.equal(symptom.next, 'VESTEL-BASIC-BLUE-BADGE-TEST');
  assert.equal(menu.answers.find(answer => answer.id === 'led-clignote-rouge-et-bleu').next, 'VESTEL-BASIC-RB-BADGE-TEST');
  assert.ok(!data.nodes.find(node => node.id === 'F-012').answers.some(answer => answer.id === symptom.id));
  const badge = data.nodes.find(node => node.id === symptom.next);
  assert.match(badge.body, /4 secondes/i);
  assert.match(badge.body, /attend.*autorisation RFID/i);
  assert.match(badge.body, /badge RFID utilisateur enregistré/i);
  assert.match(badge.body, /carte Master/i);
  assert.deepEqual(badge.answers.map(answer => answer.id), ['charging', 'reacts', 'no-reaction']);
  assert.deepEqual(validateData(data), []);
});

test('Vestel BASIC bleu clignotant : chaque résultat aboutit au bon statut et au résumé Salesforce', async () => {
  const data = await localData();
  const graph = buildGraph(data.nodes);
  const routes = {
    charging: ['END-RESOLVED', 'charge démarrée'],
    reacts: ['END-TRANSFER', 'badge réactif'],
    'no-reaction': ['END-TRANSFER', 'aucune réaction']
  };
  for (const [answerId, [endId, check]] of Object.entries(routes)) {
    let session = createSession('F-013');
    for (const id of ['led-clignote-bleu', answerId, 'continue']) {
      const result = resolveAnswer(graph, session.currentNodeId, id);
      session = recordAnswer(session, result.node, result.answer);
    }
    assert.equal(session.currentNodeId, endId);
    const node = data.nodes.find(node => node.id === endId);
    const conclusion = data.conclusions.find(item => item.id === node.conclusionId);
    const summary = buildSalesforceSummary(session, conclusion);
    assert.match(summary, /Symptôme : LED bleue clignotante \(4 s\)/);
    assert.match(summary, new RegExp(check, 'i'));
    assert.ok(summary.includes(conclusion.title));
  }
});
