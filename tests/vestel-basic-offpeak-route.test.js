import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadData, validateData } from '../app/data.js';
import { createSession, recordAnswer } from '../app/session.js';
import { buildSalesforceSummary } from '../app/summary.js';

async function localData() {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const url = input instanceof URL ? input : new URL(input);
    try {
      const content = await readFile(url, 'utf8');
      return { ok: true, status: 200, json: async () => JSON.parse(content) };
    } catch {
      return { ok: false, status: 404, json: async () => ({}) };
    }
  };
  try { return await loadData(new URL('../data/', import.meta.url)); }
  finally { globalThis.fetch = oldFetch; }
}

test('Vestel BASIC offpeak identifies the contract before any vehicle programming instructions', async () => {
  const data = await localData();
  const basic = data.nodes.find(node => node.id === 'F-013');
  const answer = basic.answers.find(item => item.id === 'ma-charge-ne-se-lance-pas-pendant-mes-heur');
  assert.equal(answer.next, 'VESTEL-BASIC-OFFPEAK-CONTRACT-CHANGE');
});

test('Vestel BASIC checks vehicle schedule for classic HP/HC contracts', async () => {
  const data = await localData();
  const schedule = data.nodes.find(node => node.id === 'VESTEL-BASIC-OFFPEAK-VE-SCHEDULE');
  assert.ok(schedule);
  assert.match(schedule.body, /TIC/i);
  assert.match(schedule.body, /programmation.*véhicule/i);
  assert.match(schedule.body, /pas compatible|incompatible/i);
  assert.equal(schedule.answers.find(answer => answer.id === 'active').next, 'VESTEL-BASIC-OFFPEAK-DISABLE-SCHEDULE');
  assert.equal(schedule.answers.find(answer => answer.id === 'none').next, 'FINAL-NOTE-END-TRANSFER');
});

test('active vehicle schedule is disabled temporarily and retested in offpeak hours', async () => {
  const data = await localData();
  const disable = data.nodes.find(node => node.id === 'VESTEL-BASIC-OFFPEAK-DISABLE-SCHEDULE');
  const retry = data.nodes.find(node => node.id === 'VESTEL-BASIC-OFFPEAK-RETRY');
  assert.ok(disable);
  assert.match(disable.body, /désactiver temporairement/i);
  assert.match(disable.body, /heures creuses/i);
  assert.equal(disable.answers.find(answer => answer.id === 'continue').next, 'VESTEL-BASIC-OFFPEAK-RETRY');
  assert.ok(retry);
  assert.equal(retry.answers.find(answer => answer.id === 'charging').next, 'FINAL-NOTE-END-RESOLVED');
  assert.equal(retry.answers.find(answer => answer.id === 'not-charging').next, 'FINAL-NOTE-END-TRANSFER');
});

test('contract type is selected, recorded in the Salesforce summary, and routed according to the selected contract', async () => {
  const data = await localData();
  const contract = data.nodes.find(node => node.id === 'VESTEL-BASIC-OFFPEAK-CONTRACT-CHANGE');
  assert.ok(contract);
  assert.match(contract.body, /TEMPO/i);
  assert.match(contract.body, /Super Heures Creuses/i);
  assert.match(contract.body, /Zen Flex/i);
  assert.match(contract.body, /lancement de la charge/i);
  assert.equal(contract.title, 'Quel type de contrat d’électricité le client a-t-il souscrit ?');
  assert.deepEqual(contract.answers.map(answer => answer.id), ['classic-offpeak', 'special-contract', 'base']);
  const targets = {
    'classic-offpeak': 'VESTEL-BASIC-OFFPEAK-VE-SCHEDULE',
    'special-contract': 'VESTEL-BASIC-OFFPEAK-SPECIAL-CONTRACT-INFO',
    'base': 'VESTEL-BASIC-OFFPEAK-BASE-CONTRACT-INFO'
  };
  for (const answer of contract.answers) {
    assert.equal(answer.next, targets[answer.id]);
    const session = recordAnswer(createSession(contract.id), contract, answer);
    assert.equal(session.context['installation.contractType'], answer.label);
    assert.ok(buildSalesforceSummary(session).includes('Type de contrat : ' + answer.label));
  }
  assert.deepEqual(validateData(data), []);
});

test('specific contracts require customer information and never open a technical case', async () => {
  const data = await localData();
  const contract = data.nodes.find(node => node.id === 'VESTEL-BASIC-OFFPEAK-CONTRACT-CHANGE');
  const special = contract.answers.find(answer => answer.id === 'special-contract');
  let session = recordAnswer(createSession(contract.id), contract, special);
  const info = data.nodes.find(node => node.id === session.currentNodeId);
  assert.equal(info.type, 'action');
  assert.match(info.body, /badge RFID utilisateur/i);
  assert.match(info.body, /aucune ouverture de case/i);
  assert.equal(info.answers.length, 1);
  session = recordAnswer(session, info, info.answers[0]);
  const finalNote = data.nodes.find(node => node.id === session.currentNodeId);
  assert.equal(finalNote.id, 'FINAL-NOTE-END-INFO');
  session = recordAnswer(session, finalNote, finalNote.answers[0]);
  assert.equal(session.currentNodeId, 'END-INFO');
  const end = data.nodes.find(node => node.id === session.currentNodeId);
  const conclusion = data.conclusions.find(item => item.id === end.conclusionId);
  assert.equal(conclusion.status, 'information');
  const summary = buildSalesforceSummary(session, conclusion);
  assert.match(summary, /aucune ouverture de case/i);
  assert.match(summary, /Conclusion : Information fournie/);
  assert.doesNotMatch(summary, /transmission Service Technique/i);
});

test('Tarif Base requires vehicle scheduling information without opening a technical case', async () => {
  const data = await localData();
  const menu = data.nodes.find(node => node.id === 'F-013');
  let session = recordAnswer(createSession(menu.id), menu, menu.answers.find(answer => answer.id === 'ma-charge-ne-se-lance-pas-pendant-mes-heur'));
  const contract = data.nodes.find(node => node.id === session.currentNodeId);
  session = recordAnswer(session, contract, contract.answers.find(answer => answer.id === 'base'));
  const info = data.nodes.find(node => node.id === session.currentNodeId);
  assert.equal(info.id, 'VESTEL-BASIC-OFFPEAK-BASE-CONTRACT-INFO');
  assert.equal(info.type, 'action');
  assert.match(info.body, /ne comporte pas de plages d’heures creuses/i);
  assert.match(info.body, /programmation horaire de son véhicule/i);
  assert.match(info.body, /aucune ouverture de case/i);
  assert.equal(info.answers.length, 1);
  session = recordAnswer(session, info, info.answers[0]);
  const finalNote = data.nodes.find(node => node.id === session.currentNodeId);
  assert.equal(finalNote.id, 'FINAL-NOTE-END-INFO');
  session = recordAnswer(session, finalNote, finalNote.answers[0]);
  assert.equal(session.currentNodeId, 'END-INFO');
  const end = data.nodes.find(node => node.id === session.currentNodeId);
  const conclusion = data.conclusions.find(item => item.id === end.conclusionId);
  const summary = buildSalesforceSummary(session, conclusion);
  assert.equal(conclusion.status, 'information');
  assert.match(summary, /Tarif Base/);
  assert.match(summary, /programmation.*côté véhicule/i);
  assert.match(summary, /aucune ouverture de case/i);
  assert.match(summary, /Conclusion : Information fournie/);
  assert.doesNotMatch(summary, /transmission Service Technique/i);
});
