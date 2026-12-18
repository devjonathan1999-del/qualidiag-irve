import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateData, NODE_FILES, loadData } from '../app/data.js';

const valid = {
  brands: [{ id: 'schneider', label: 'Schneider Charge', pilot: true }],
  models: [{ id: 'schneider-charge', brandId: 'schneider', label: 'Schneider Charge', pilot: true }],
  procedures: [], resources: [],
  conclusions: [{ id: 'RESOLVED', status: 'resolved', title: 'Résolu' }],
  nodes: [
    { id: 'START', type: 'question', answers: [{ id: 'go', label: 'Continuer', next: 'END' }] },
    { id: 'END', type: 'conclusion', conclusionId: 'RESOLVED' }
  ]
};

test('accepte une base cohérente', () => {
  assert.deepEqual(validateData(valid), []);
});

test('détecte une destination inexistante', () => {
  const broken = structuredClone(valid);
  broken.nodes[0].answers[0].next = 'UNKNOWN';
  assert.match(validateData(broken).join('\n'), /UNKNOWN/);
});

test('détecte une conclusion inconnue, un type invalide et une marque modèle inconnue', () => {
  const broken = structuredClone(valid);
  broken.nodes[1].conclusionId = 'UNKNOWN';
  broken.nodes[0].type = 'mystery';
  broken.models[0].brandId = 'unknown-brand';
  const errors = validateData(broken).join('\n');
  assert.match(errors, /UNKNOWN/);
  assert.match(errors, /mystery/);
  assert.match(errors, /unknown-brand/);
});

test('les vrais fichiers JSON du Forms complet sont cohérents', async () => {
  const base = new URL('../data/', import.meta.url);
  const [brands, models, procedures, conclusions, resources, chunks] = await Promise.all([
    ...['brands.json', 'models.json', 'procedures.json', 'conclusions.json', 'resources.json']
      .map(async file => JSON.parse(await readFile(new URL(file, base), 'utf8'))),
    Promise.all(NODE_FILES.map(async file => JSON.parse(await readFile(new URL(file, base), 'utf8'))))
  ]);
  const nodes = chunks.flat();
  assert.deepEqual(validateData({ brands, models, nodes, procedures, conclusions, resources }, { checkCycles: false }), []);
});


test('détecte une boucle même lorsqu’une autre réponse permet de terminer', () => {
  const broken = structuredClone(valid);
  broken.nodes[0].answers.push({ id: 'loop', label: 'Boucle', next: 'OTHER' });
  broken.nodes.push({ id: 'OTHER', type: 'question', answers: [{ id: 'back', next: 'START' }] });
  assert.match(validateData(broken).join('\n'), /Cycle.*START.*OTHER.*START/i);
});

test('détecte une boucle sur le même nœud', () => {
  const broken = structuredClone(valid);
  broken.nodes[0].answers.push({ id: 'loop', next: 'START' });
  assert.match(validateData(broken).join('\n'), /Cycle.*START.*START/i);
});

test('ignore les transitions désactivées dans la recherche de cycles', () => {
  const data = structuredClone(valid);
  data.nodes[0].answers.push({ id: 'disabled', next: 'START', disabled: true });
  assert.deepEqual(validateData(data), []);
});

test('le graphe opérationnel après application de toutes les politiques est exempt de cycles', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async input => {
    const content = await readFile(input, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(content) };
  };
  try {
    const data = await loadData(new URL('../data/', import.meta.url));
    assert.deepEqual(validateData(data), []);
  } finally { globalThis.fetch = originalFetch; }
});
