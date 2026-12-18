import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadData, validateData } from '../app/data.js';
import { buildGraph, resolveAnswer } from '../app/engine.js';
import { createSession, recordAnswer } from '../app/session.js';
import { buildSalesforceSummary } from '../app/summary.js';
import { toViewModel } from '../app/presenter.js';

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

function conclude(data, graph, ids, expected, start = 'F-038') {
  let s = createSession(start);
  for (const id of ids) s = follow(graph, s, id);
  assert.equal(s.currentNodeId, 'FINAL-NOTE-' + expected);
  s = follow(graph, s, 'continue');
  assert.equal(s.currentNodeId, expected);
  const c = data.conclusions.find(c => c.id === graph.get(expected).conclusionId);
  const summary = buildSalesforceSummary(s, c);
  assert.match(summary, /Wallbox/);
  assert.ok(summary.includes(c.title));
  return summary;
}

test('Wallbox installation disjoncte distingue Linky, AGCP et disjoncteur dédié', async () => {
  const data = await localData();
  const g = buildGraph(data.nodes);
  assert.equal(g.get('F-038').title, 'Quel appareil coupe ?');
  assert.deepEqual(g.get('F-038').answers.map(a => [a.id, a.next]), [
    ['le-compteur-linky', 'WB-TRIP-DPM'],
    ['le-disjoncteur-de-branchement', 'WB-TRIP-AGCP'],
    ['le-disjoncteur-de-la-borne', 'WB-TRIP-CHARGER-REARM']
  ]);
  assert.equal(g.get('F-029').answers[0].next, 'F-039');
  assert.deepEqual(validateData(data), []);
});

test('Wallbox Linky : gestion dynamique et résultats, pièces nécessaires avant transfert', async () => {
  const data = await localData();
  const g = buildGraph(data.nodes);
  const dpm = g.get('WB-TRIP-DPM');
  assert.match(dpm.body, /Power Boost/i);
  assert.match(dpm.alert, /capture/i);
  assert.match(dpm.body, /courant maximal par phase/i);
  const view = toViewModel(dpm, { ...createSession(dpm.id), context: {'installation.phase':'Monophasée','installation.power':'9 kVA'} }, data);
  assert.match(view.body, /9 kVA.*45 A/);
  assert.match(view.body, /ne modifiez pas les réglages/i);

  const capture = g.get('WB-TRIP-DPM-ELEMENTS');
  assert.match(capture.body, /gestion de la charge/i);
  assert.match(capture.body, /photo/i);
  for (const [ids, terminal] of [
    [['le-compteur-linky', 'confirmed', 'charge-ok'], 'END-RESOLVED'],
    [['le-compteur-linky', 'confirmed', 'still-trips', 'complete'], 'END-TRANSFER'],
    [['le-compteur-linky', 'confirmed', 'still-trips', 'missing'], 'END-WAITING'],
    [['le-compteur-linky', 'confirmed', 'test-pending'], 'END-WAITING'],
    [['le-compteur-linky', 'incorrect', 'complete'], 'END-TRANSFER'],
    [['le-compteur-linky', 'incorrect', 'missing'], 'END-WAITING'],
    [['le-compteur-linky', 'unknown', 'complete'], 'END-TRANSFER'],
    [['le-compteur-linky', 'unknown', 'missing'], 'END-WAITING']
  ]) {
    const summary = conclude(data, g, ids, terminal);
    assert.match(summary, /compteur Linky/i);
    assert.match(summary, /gestion dynamique|Power Boost/i);
  }
});

test('Wallbox AGCP : repère contextuel et photo, fournisseur si trop faible, attente si non confirmé', async () => {
  const data = await localData();
  const g = buildGraph(data.nodes);
  const agcp = g.get('WB-TRIP-AGCP');
  const vm = toViewModel(agcp, { ...createSession(agcp.id), context: {'installation.phase':'Monophasée','installation.power':'9 kVA'} }, data);
  assert.match(vm.body, /9 kVA.*45 A/);
  assert.match(vm.alert, /photo.*disjoncteur/i);
  const unknown = toViewModel(agcp, createSession(agcp.id), data);
  assert.match(unknown.body, /puissance d’abonnement/i);
  const supplier = conclude(data, g, ['le-disjoncteur-de-branchement','too-low','informed'], 'END-ENERGY-SUPPLIER');
  assert.match(supplier, /fournisseur d’énergie/i);
  assert.match(supplier, /photo lisible du disjoncteur/i);
  conclude(data,g,['le-disjoncteur-de-branchement','unknown'],'END-WAITING');
  conclude(data,g,['le-disjoncteur-de-branchement','correct','confirmed','charge-ok'],'END-RESOLVED');
  conclude(data,g,['le-disjoncteur-de-branchement','correct','confirmed','still-trips','complete'],'END-TRANSFER');
});

test('Wallbox disjoncteur dédié : qualifier le déclenchement sans multiplier les réarmements', async () => {
  const data = await localData();
  const g = buildGraph(data.nodes);
  const rearm = g.get('WB-TRIP-CHARGER-REARM');
  assert.match(rearm.body, /réarmement.*une seule fois/s);
  assert.match(rearm.body, /ne pas multiplier/i);
  for(const [ids,end] of [
    [['le-disjoncteur-de-la-borne','drops-immediately'],'END-TRANSFER'],
    [['le-disjoncteur-de-la-borne','safety-concern'],'END-TRANSFER'],
    [['le-disjoncteur-de-la-borne','test-pending'],'END-WAITING'],
    [['le-disjoncteur-de-la-borne','holds','charge-ok'],'END-RESOLVED'],
    [['le-disjoncteur-de-la-borne','holds','drops-during-charge'],'END-TRANSFER'],
    [['le-disjoncteur-de-la-borne','holds','test-pending'],'END-WAITING']
  ]) {
    const summary=conclude(data,g,ids,end);
    assert.match(summary,/disjoncteur de la borne/i);
  }
});
