import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadData, validateData } from '../app/data.js';
import { createSession, recordAnswer } from '../app/session.js';
import { buildSalesforceSummary } from '../app/summary.js';

async function loadLocalData() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = input instanceof URL ? input : new URL(input);
    try {
      const content = await readFile(url, 'utf8');
      return { ok: true, status: 200, json: async () => JSON.parse(content) };
    } catch {
      return { ok: false, status: 404, json: async () => ({}) };
    }
  };

  try {
    return await loadData(new URL('../data/', import.meta.url));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('Vestel BASIC Charge faible commence par vérifier que le câble T2 est bien en 32 A', async () => {
  const data = await loadLocalData();
  const basic = data.nodes.find(node => node.id === 'F-013');
  const symptom = basic.answers.find(answer => answer.id === 'charge-faible');

  assert.equal(symptom.next, 'VESTEL-BASIC-LOW-CABLE');

  const cable = data.nodes.find(node => node.id === 'VESTEL-BASIC-LOW-CABLE');
  assert.ok(cable);
  assert.match(cable.title, /câble T2.*32 A/i);
  assert.equal(cable.answers.find(answer => answer.id === 'no').next, 'VESTEL-BASIC-LOW-CABLE-INFO');
  assert.equal(cable.answers.find(answer => answer.id === 'unknown').next, 'FINAL-NOTE-END-WAITING');
  const info = data.nodes.find(node => node.id === 'VESTEL-BASIC-LOW-CABLE-INFO');
  assert.match(info.body, /peut limiter.*charge/i);
  assert.equal(info.answers[0].next, 'FINAL-NOTE-END-INFO');
  assert.equal(cable.answers.find(answer => answer.id === 'yes').next, 'VESTEL-BASIC-LOW-VEHICLE');
});

test('après confirmation du câble 32 A, QualiDiag vérifie une limitation côté véhicule', async () => {
  const data = await loadLocalData();
  const vehicle = data.nodes.find(node => node.id === 'VESTEL-BASIC-LOW-VEHICLE');

  assert.ok(vehicle);
  assert.match(vehicle.body, /limitation.*véhicule/i);
  assert.equal(vehicle.answers.find(answer => answer.id === 'limited').next, 'VESTEL-BASIC-LOW-VEHICLE-RETRY');
  assert.equal(vehicle.answers.find(answer => answer.id === 'unknown').next, 'FINAL-NOTE-END-WAITING');
  assert.equal(vehicle.answers.find(answer => answer.id === 'not-limited').next, 'VESTEL-BASIC-LOW-BEHAVIOR');
});

test('la puissance fixe mène au Service Technique et la puissance variable poursuit le diagnostic', async () => {
  const data = await loadLocalData();
  const behavior = data.nodes.find(node => node.id === 'VESTEL-BASIC-LOW-BEHAVIOR');

  assert.ok(behavior);
  assert.match(behavior.title, /fixe ou variable/i);
  assert.match(behavior.answers.find(answer => answer.id === 'fixed').label, /fixe/i);
  assert.match(behavior.answers.find(answer => answer.id === 'variable').label, /variable/i);
  for (const node of data.nodes.filter(node => node.id.startsWith('VESTEL-BASIC-LOW-'))) {
    assert.equal(node.input, undefined, node.id);
    assert.doesNotMatch(JSON.stringify(node), /\bkW\b/i, node.id);
  }
  assert.equal(behavior.answers.find(answer => answer.id === 'fixed').next, 'FINAL-NOTE-END-TRANSFER');
  assert.equal(behavior.answers.find(answer => answer.id === 'variable').next, 'VESTEL-BASIC-LOW-REDUCE-LOAD');
});

test('si la puissance est variable, la baisse temporaire de consommation confirme ou non la gestion dynamique', async () => {
  const data = await loadLocalData();
  const reduce = data.nodes.find(node => node.id === 'VESTEL-BASIC-LOW-REDUCE-LOAD');
  const result = data.nodes.find(node => node.id === 'VESTEL-BASIC-LOW-RESULT');

  assert.ok(reduce);
  assert.match(reduce.body, /réduire temporairement les gros consommateurs/i);
  assert.equal(reduce.answers.find(answer => answer.id === 'continue').next, 'VESTEL-BASIC-LOW-RESULT');

  assert.ok(result);
  assert.equal(result.answers.find(answer => answer.id === 'power-rises').next, 'FINAL-NOTE-END-RESOLVED');
  assert.match(result.answers.find(answer => answer.id === 'power-rises').check, /gestion dynamique/i);
  assert.equal(result.answers.find(answer => answer.id === 'still-low').next, 'FINAL-NOTE-END-TRANSFER');
});

test('la limitation du véhicule ne devient résolue qu’après un essai concluant', async () => {
  const data = await loadLocalData();
  const retry = data.nodes.find(node => node.id === 'VESTEL-BASIC-LOW-VEHICLE-RETRY');
  assert.match(retry.body, /essai de charge/i);
  assert.equal(retry.answers.find(answer => answer.id === 'resolved').next, 'FINAL-NOTE-END-RESOLVED');
  assert.equal(retry.answers.find(answer => answer.id === 'still-low').next, 'VESTEL-BASIC-LOW-BEHAVIOR');
  assert.equal(retry.answers.find(answer => answer.id === 'not-tested').next, 'FINAL-NOTE-END-WAITING');
  assert.deepEqual(validateData(data), []);
});

test('la qualification BASIC conserve une trace factuelle des contrôles inconnus sans transmission technique', async () => {
  const data = await loadLocalData();
  const scenarios = [
    { start: 'VESTEL-BASIC-LOW-CABLE', answers: ['unknown'], end: 'END-WAITING', status: 'waiting', summary: /photo.*câble T2/i },
    { start: 'VESTEL-BASIC-LOW-CABLE', answers: ['no', 'informed'], end: 'END-INFO', status: 'information', summary: /peut limiter/i },
    { start: 'VESTEL-BASIC-LOW-CABLE', answers: ['yes', 'unknown'], end: 'END-WAITING', status: 'waiting', summary: /vérifier.*véhicule/i },
    { start: 'VESTEL-BASIC-LOW-CABLE', answers: ['yes', 'limited', 'not-tested'], end: 'END-WAITING', status: 'waiting', summary: /essai.*non réalisé/i },
    { start: 'VESTEL-BASIC-LOW-CABLE', answers: ['yes', 'limited', 'resolved'], end: 'END-RESOLVED', status: 'resolved', summary: /charge redevenue normale/i },
    { start: 'VESTEL-BASIC-LOW-CABLE', answers: ['yes', 'limited', 'still-low', 'fixed'], end: 'END-TRANSFER', status: 'technical_transfer', summary: /charge toujours faible/i }
  ];
  for (const scenario of scenarios) {
    let session = createSession(scenario.start);
    for (const id of scenario.answers) {
      const node = data.nodes.find(node => node.id === session.currentNodeId);
      const answer = node.answers.find(answer => answer.id === id);
      assert.ok(answer, node.id + ': ' + id);
      session = recordAnswer(session, node, answer);
    }
    const note = data.nodes.find(node => node.id === session.currentNodeId);
    assert.equal(note.id, 'FINAL-NOTE-' + scenario.end);
    session = recordAnswer(session, note, note.answers[0]);
    const conclusionNode = data.nodes.find(node => node.id === session.currentNodeId);
    const conclusion = data.conclusions.find(item => item.id === conclusionNode.conclusionId);
    assert.equal(conclusion.status, scenario.status);
    const summary = buildSalesforceSummary(session, conclusion);
    assert.match(summary, scenario.summary);
    if (scenario.status !== 'technical_transfer') assert.doesNotMatch(summary, /transmission Service Technique/i);
  }
});
