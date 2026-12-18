import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadData, validateData } from '../app/data.js';
import { createSession, recordAnswer } from '../app/session.js';
import { buildSalesforceSummary } from '../app/summary.js';

async function localData() {
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const content = await readFile(input, 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(content) };
  };
  try { return await loadData(new URL('../data/', import.meta.url)); }
  finally { globalThis.fetch = previous; }
}

const normalizeCheck = check => (check ?? '').replace(/^(?:Vestel BASIC |Vestel Smartcharge )?charge faible — /i, 'Charge faible — ');

test('les quatre modèles présentent les mêmes écrans, décisions et conclusions sur toutes les branches de charge faible', async () => {
  const data = await localData();
  assert.deepEqual(validateData(data), []);
  const byId = new Map(data.nodes.map(node => [node.id, node]));
  function paths(menuId) {
    const menu = byId.get(menuId);
    const symptom = menu.answers.find(answer => answer.id === 'charge-faible');
    assert.ok(symptom, menuId);
    const first = recordAnswer(createSession(menuId), menu, symptom);
    const output = [];

    function visit(session, screens) {
      const node = byId.get(session.currentNodeId);
      assert.ok(node, session.currentNodeId);
      if (node.type === 'conclusion') {
        const conclusion = data.conclusions.find(item => item.id === node.conclusionId);
        assert.ok(conclusion);
        const summary = buildSalesforceSummary(session, conclusion);
        assert.match(summary, /Photo du câble T2 \/ marquage 32 A demandée/);
        if (conclusion.status !== 'technical_transfer') {
          assert.doesNotMatch(summary, /transmission Service Technique/i);
        }
        if (conclusion.status === 'technical_transfer') {
          assert.ok(screens.some(screen => screen.answer === 'Le test a été réalisé et le résultat est connu'));
          assert.ok(screens.some(screen => screen.answer === 'Non, la charge reste faible'));
        }
        output.push({ screens, conclusion: conclusion.status });
        return;
      }

      assert.ok(node.answers?.length, node.id);
      if (!node.id.startsWith('FINAL-NOTE-')) {
        assert.equal(node.validation, 'valide', node.id);
        assert.equal(node.input, undefined, node.id);
        assert.doesNotMatch(JSON.stringify(node), /\bkW\b|peak.?controller/i, node.id);
      }
      for (const answer of node.answers) {
        const screen = {
          title: node.title, type: node.type, body: node.body ?? null,
          alert: node.alert ?? null, input: node.input ?? null,
          answer: answer.label, check: normalizeCheck(answer.check), set: answer.set ?? null
        };
        visit(recordAnswer(session, node, answer), [...screens, screen]);
      }
    }

    visit(first, []);
    return output;
  }

  const basic = paths('F-013');
  assert.equal(basic.length, 23);
  assert.deepEqual([...new Set(basic.map(path => path.conclusion))].sort(), ['information', 'resolved', 'technical_transfer', 'waiting']);
  for (const id of ['F-012', 'F-082', 'F-098']) {
    assert.deepEqual(paths(id), basic, id + ' doit rester aligné sur le parcours validé BASIC');
  }
});
