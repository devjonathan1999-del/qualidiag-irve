import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applySchneiderChargePolicy, loadData, validateData } from '../app/data.js';

async function loadJson(path) {
  return JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
}

async function effectiveSchneiderNodes() {
  const nodes = await loadJson('../data/diagnostics/schneider-charge.json');
  const policy = await loadJson('../data/schneider-charge-policy.json');
  return applySchneiderChargePolicy(nodes, policy);
}

async function vestelSmartchargeLowChargeNodes() {
  const policy = await loadJson('../data/vestel-smartcharge-low-charge-policy.json');
  return policy.addNodes;
}

test('les écrans Schneider Charge faible sont alignés sur Vestel Smartcharge', async () => {
  const schneider = await effectiveSchneiderNodes();
  const vestel = await vestelSmartchargeLowChargeNodes();
  const mappings = [
    ['F-087', 'VESTEL-SMARTCHARGE-LOW-CABLE'],
    ['SC-LOW-CABLE-INFO', 'VESTEL-SMARTCHARGE-LOW-CABLE-INFO'],
    ['SC-LOW-VEHICLE', 'VESTEL-SMARTCHARGE-LOW-VEHICLE'],
    ['SC-LOW-VEHICLE-RETRY', 'VESTEL-SMARTCHARGE-LOW-VEHICLE-RETRY'],
    ['SC-LOW-BEHAVIOR', 'VESTEL-SMARTCHARGE-LOW-BEHAVIOR'],
    ['SC-LOW-REDUCE-LOAD', 'VESTEL-SMARTCHARGE-LOW-REDUCE-LOAD'],
    ['SC-LOW-RESULT', 'VESTEL-SMARTCHARGE-LOW-RESULT']
  ];

  for (const [schneiderId, vestelId] of mappings) {
    const schneiderNode = schneider.find(item => item.id === schneiderId);
    const vestelNode = vestel.find(item => item.id === vestelId);

    assert.equal(schneiderNode.title, vestelNode.title, `${schneiderId} title`);
    assert.equal(schneiderNode.body ?? null, vestelNode.body ?? null, `${schneiderId} body`);
    assert.equal(schneiderNode.alert ?? null, vestelNode.alert ?? null, `${schneiderId} alert`);
    assert.deepEqual(
      schneiderNode.answers.map(answer => answer.label),
      vestelNode.answers.map(answer => answer.label),
      `${schneiderId} answer labels`
    );
  }
});

test('Schneider Charge faible commence par vérifier le câble T2 32 A avec photo obligatoire', async () => {
  const effective = await effectiveSchneiderNodes();
  const node = effective.find(item => item.id === 'F-087');

  assert.match(node.title, /câble T2.*32 A/i);
  assert.match(node.body, /câble T2.*32 A/i);
  assert.match(node.alert, /photo.*câble.*marquage/i);
  assert.deepEqual(node.answers.map(answer => answer.id).sort(), ['cable-16a', 'cable-32a', 'unknown']);
  assert.equal(node.answers.find(answer => answer.id === 'cable-32a').next, 'SC-LOW-VEHICLE');
  assert.equal(node.answers.find(answer => answer.id === 'cable-16a').next, 'SC-LOW-CABLE-INFO');
  assert.equal(node.answers.find(answer => answer.id === 'unknown').next, 'END-WAITING');
  for (const answer of node.answers) {
    assert.match(answer.set?.['attachments.t2CablePhoto'] ?? '', /photo.*câble T2/i);
  }
  assert.equal(node.validation, 'valide');
});

test('après un câble 32 A, QualiDiag vérifie une limitation de puissance côté véhicule', async () => {
  const effective = await effectiveSchneiderNodes();
  const node = effective.find(item => item.id === 'SC-LOW-VEHICLE');

  assert.equal(node.answers.find(answer => answer.id === 'vehicle-limited').next, 'SC-LOW-VEHICLE-RETRY');
  assert.equal(node.answers.find(answer => answer.id === 'unknown').next, 'END-WAITING');
  assert.equal(node.answers.find(answer => answer.id === 'vehicle-not-limited').next, 'SC-LOW-BEHAVIOR');
  assert.equal(node.validation, 'valide');
});

test('le cas Peak Controller 50 A et sa manipulation sont absents des diagnostics Schneider', async () => {
  const raw = await loadJson('../data/diagnostics/schneider-charge.json');
  const policy = await loadJson('../data/schneider-charge-policy.json');
  const effective = await effectiveSchneiderNodes();
  for (const data of [raw, policy, effective]) {
    const content = JSON.stringify(data);
    assert.doesNotMatch(content, /peak.?controller|SC-LOW-PEAK|F-088/i);
  }
});

test('Schneider Charge et Charge Pro utilisent le même parcours sans cas Peak Controller', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const content = await readFile(input, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(content) };
  };
  try {
    const data = await loadData(new URL('../data/', import.meta.url));
    assert.deepEqual(validateData(data), []);
    for (const id of ['F-082', 'F-098']) {
      const menu = data.nodes.find(item => item.id === id);
      assert.equal(menu.answers.find(answer => answer.id === 'charge-faible').next, 'F-087');
    }
    const vehicle = data.nodes.find(item => item.id === 'SC-LOW-VEHICLE');
    assert.equal(vehicle.answers.find(answer => answer.id === 'vehicle-not-limited').next, 'SC-LOW-BEHAVIOR');
    assert.doesNotMatch(JSON.stringify(data.nodes), /peak.?controller|SC-LOW-PEAK|F-088/i);
  } finally { globalThis.fetch = originalFetch; }
});

test('après câble et véhicule, QualiDiag distingue une puissance fixe ou variable', async () => {
  const effective = await effectiveSchneiderNodes();
  const node = effective.find(item => item.id === 'SC-LOW-BEHAVIOR');

  assert.match(node.title, /fixe.*variable/i);
  assert.equal(node.answers.find(answer => answer.id === 'fixed').next, 'SC-LOW-REDUCE-LOAD');
  assert.equal(node.answers.find(answer => answer.id === 'variable').next, 'SC-LOW-REDUCE-LOAD');
  assert.equal(node.answers.find(answer => answer.id === 'unknown').next, 'SC-LOW-REDUCE-LOAD');
  assert.equal(node.validation, 'valide');
});

test('tous les comportements demandent de réduire temporairement les gros consommateurs', async () => {
  const effective = await effectiveSchneiderNodes();
  const node = effective.find(item => item.id === 'SC-LOW-REDUCE-LOAD');

  assert.match(node.body, /réduire temporairement.*gros consommateurs/i);
  assert.equal(node.answers[0].next, 'SC-LOW-RESULT');
  assert.equal(node.answers.find(answer => answer.id === 'not-tested').next, 'END-WAITING');
  assert.equal(node.validation, 'valide');
});

test('le résultat du test de consommation explique la gestion dynamique ou transfère au Service Technique', async () => {
  const effective = await effectiveSchneiderNodes();
  const node = effective.find(item => item.id === 'SC-LOW-RESULT');

  assert.match(node.title, /charge.*améliore/i);
  assert.equal(node.answers.find(answer => answer.id === 'power-rises').next, 'END-INFO');
  assert.equal(node.answers.find(answer => answer.id === 'still-low').next, 'END-TRANSFER');
  assert.equal(node.validation, 'valide');
});
