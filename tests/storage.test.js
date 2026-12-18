import test from 'node:test';
import assert from 'node:assert/strict';
import { saveDraft, loadDraft, clearDraft, graphRevision } from '../app/storage.js';
import { createSession } from '../app/session.js';
import { renderDraftPrompt } from '../app/ui.js';

const KEY = 'qualidiag:draft:v1';
const revision = 'revision-a';
const graph = new Map([['Q1', { id: 'Q1' }], ['Q2', { id: 'Q2' }]]);

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  };
}

function fixture() {
  return { ...createSession('Q1'), context: { brand: 'Schneider Charge' } };
}

test('sauvegarde, recharge et efface le brouillon de la même version', () => {
  const storage = memoryStorage();
  const session = fixture();
  saveDraft(storage, session, revision);
  const draft = loadDraft(storage, revision, graph);
  assert.deepEqual(draft.session, session);
  assert.equal(draft.compatible, true);
  clearDraft(storage);
  assert.equal(loadDraft(storage, revision, graph), null);
});

test('la version du graphe est stable et change si une règle ou une conclusion évolue', () => {
  const data = { nodes: [{ id: 'Q1', answers: [{ id: 'yes', next: 'END1' }] }], conclusions: [{ id: 'END1', title: 'Résolu' }] };
  const same = structuredClone(data);
  assert.equal(graphRevision(data), graphRevision(same));
  same.nodes[0].answers[0].next = 'END2';
  assert.notEqual(graphRevision(data), graphRevision(same));
  const other = structuredClone(data);
  other.conclusions[0].title = 'Information fournie';
  assert.notEqual(graphRevision(data), graphRevision(other));
});

test('un brouillon issu de l’ancien format est conservé mais non repris automatiquement', () => {
  const storage = memoryStorage();
  const session = { ...fixture(), currentNodeId: 'VESTEL-BASIC-OFFPEAK-VE-SCHEDULE', checks: ['Vestel BASIC — ancienne qualification'] };
  storage.setItem(KEY, JSON.stringify(session));
  const draft = loadDraft(storage, revision, graph);
  assert.equal(draft.compatible, false);
  assert.equal(draft.reason, 'schema');
  assert.deepEqual(draft.session, session);
  assert.ok(storage.getItem(KEY));
});

test('un changement de graphe empêche de reprendre un brouillon mais ne perd pas son contenu', () => {
  const storage = memoryStorage();
  const session = fixture();
  saveDraft(storage, session, revision);
  const draft = loadDraft(storage, 'revision-b', graph);
  assert.equal(draft.compatible, false);
  assert.equal(draft.reason, 'revision');
  assert.deepEqual(draft.session, session);
});

test('un nœud ou un historique absent du graphe rend la reprise incompatible', () => {
  const storage = memoryStorage();
  saveDraft(storage, { ...fixture(), currentNodeId: 'DELETED' }, revision);
  assert.equal(loadDraft(storage, revision, graph).reason, 'path');
  saveDraft(storage, { ...fixture(), history: [{ nodeId: 'DELETED', context: {}, checks: [] }] }, revision);
  assert.equal(loadDraft(storage, revision, graph).compatible, false);
});

test('supprime un brouillon JSON corrompu ou de forme inutilisable', () => {
  const storage = memoryStorage();
  for (const raw of ['{', 'null', '{"currentNodeId":"Q1","history":{}}']) {
    storage.setItem(KEY, raw);
    assert.equal(loadDraft(storage, revision, graph), null);
    assert.equal(storage.getItem(KEY), null);
  }
});

test('une erreur de stockage ne bloque pas la qualification', () => {
  const broken = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); }
  };
  assert.doesNotThrow(() => saveDraft(broken, fixture(), revision));
  assert.equal(loadDraft(broken, revision, graph), null);
  assert.doesNotThrow(() => clearDraft(broken));
});

test('l’écran de brouillon incompatible propose la récupération, pas la reprise', () => {
  const callbacks = {};
  const root = {
    innerHTML: '',
    querySelector(selector) {
      return { addEventListener(event, callback) { callbacks[selector] = callback; } };
    }
  };
  let copied = '';
  let discarded = false;
  renderDraftPrompt(root, { session: fixture(), compatible: false, summary: 'Résumé sans conclusion' }, {
    onResumeDraft() { assert.fail('Reprise interdite pour ce brouillon'); },
    onDiscardDraft() { discarded = true; },
    onCopySummary(text) { copied = text; }
  });
  assert.match(root.innerHTML, /Brouillon d’une version précédente/);
  assert.doesNotMatch(root.innerHTML, /data-resume/);
  assert.match(root.innerHTML, /data-copy-draft/);
  assert.match(root.innerHTML, /Résumé sans conclusion/);
  callbacks['[data-copy-draft]']();
  callbacks['[data-discard]']();
  assert.equal(copied, 'Résumé sans conclusion');
  assert.equal(discarded, true);
});

test('l’écran de brouillon compatible permet toujours de reprendre', () => {
  let resumed = false;
  const callbacks = {};
  const root = { innerHTML: '', querySelector(selector) {
    return { addEventListener(event, callback) { callbacks[selector] = callback; } };
  }};
  renderDraftPrompt(root, { session: fixture(), compatible: true }, { onResumeDraft() { resumed = true; } });
  assert.match(root.innerHTML, /data-resume/);
  assert.doesNotMatch(root.innerHTML, /data-copy-draft/);
  callbacks['[data-resume]']();
  assert.equal(resumed, true);
});
