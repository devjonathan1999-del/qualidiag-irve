import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSalesforceSummary } from '../app/summary.js';

const session = {
  context: {
    'installation.phase': 'Monophasée',
    'installation.power': '9 kVA',
    brand: 'Schneider Charge',
    model: 'Schneider Charge',
    symptom: 'Charge faible'
  },
  checks: [
    'Câble 32 A confirmé',
    'Consommation logement vérifiée',
    'Limitation véhicule vérifiée'
  ]
};

const conclusion = { title: 'Transmission Service Technique' };

test('génère un résumé lisible pour Salesforce', () => {
  const text = buildSalesforceSummary(session, conclusion);
  assert.match(text, /Installation : Monophasée/);
  assert.match(text, /Abonnement : 9 kVA/);
  assert.match(text, /Borne : Schneider Charge/);
  assert.match(text, /Symptôme : Charge faible/);
  assert.match(text, /Câble 32 A confirmé/);
  assert.match(text, /Conclusion : Transmission Service Technique/);
  assert.doesNotMatch(text, /Nom|Prénom/);
});

test('omet les champs et sections absents dans une session partielle', () => {
  const text = buildSalesforceSummary({ context: { brand: 'Schneider Charge' }, checks: [] }, { title: 'Information fournie' });
  assert.match(text, /Borne : Schneider Charge/);
  assert.doesNotMatch(text, /Modèle :/);
  assert.doesNotMatch(text, /Contrôles et constats/);
  assert.match(text, /Conclusion : Information fournie/);
});

test('le commentaire est structuré et évite de répéter les données déjà présentes dans le contexte', () => {
  const comment = buildSalesforceSummary({
    context: {
      brand: 'Vestel IZI by EDF',
      model: 'BASIC non connectée Izi by EDF',
      symptom: 'Charge faible',
      'installation.phase': 'Monophasée',
      'installation.power': '9 kVA',
      'vehicle.model': 'Peugeot e-208',
      'attachments.t2CablePhoto': 'Photo du câble T2 / marquage 32 A demandée pour confirmation.',
      'final.additionalInfo': 'Le problème est apparu la semaine dernière.'
    },
    checks: [
      'Installation monophasée confirmée',
      'Autocontrôle exploitable',
      'Autocontrôle conforme',
      'Quel modèle ? — BASIC non connectée Izi by EDF',
      'Quel est le problème rencontré avec votre borne BASIC ? — Charge faible',
      'Vestel BASIC charge faible — câble T2 32 A confirmé',
      'Vestel BASIC charge faible — aucune limitation côté véhicule',
      'Vestel BASIC charge faible — charge toujours faible après réduction de la consommation, transmission Service Technique'
    ]
  }, conclusion);
  assert.equal(comment, [
    'QUALIFICATION QUALIDIAG',
    '',
    'Symptôme : Charge faible',
    'Borne : Vestel IZI by EDF',
    'Modèle : BASIC non connectée Izi by EDF',
    'Véhicule : Peugeot e-208',
    'Installation : Monophasée',
    'Abonnement : 9 kVA',
    'Autocontrôle : Exploitable et conforme',
    '',
    'Contrôles et constats :',
    '- Câble T2 32 A confirmé',
    '- Aucune limitation côté véhicule',
    '- Charge toujours faible après réduction de la consommation',
    '',
    'Éléments demandés :',
    '- Photo du câble T2 / marquage 32 A demandée pour confirmation.',
    '',
    'Informations complémentaires : Le problème est apparu la semaine dernière.',
    '',
    'Conclusion : Transmission Service Technique'
  ].join('\n'));
});

test('la marque et le modèle identiques ne sont pas répétés et les informations inconnues sont omises', () => {
  const comment = buildSalesforceSummary({ context: {brand: 'Schneider Charge', model: 'Schneider Charge', symptom: ' Charge faible ', 'vehicle.model': '   '}, checks: [] }, conclusion);
  assert.match(comment, /Symptôme : Charge faible\nBorne : Schneider Charge/);
  assert.doesNotMatch(comment, /Modèle :|Véhicule :|Contrôles et constats :|Éléments demandés :/);
});

test('les contextes de contrat et disjonction restent explicites et les informations opérationnelles sont conservées', () => {
  const comment = buildSalesforceSummary({
    context: {
      'installation.contractType': 'Tarif Base (sans heures creuses)',
      'wallbox.trip.device': 'Disjoncteur de branchement',
      'autocontrol.unusableReason': 'Photos illisibles',
      'autocontrol.reintervention': 'En cours',
      'final.additionalInfo': 'Observation libre\nsur deux lignes.'
    },
    checks: [
      'Autocontrôle non exploitable',
      'Réintervention en cours',
      'Vestel BASIC heures creuses — type de contrat : Tarif Base (sans heures creuses), programmation horaire côté véhicule, information client sans ouverture de case pour le Service Technique',
      'Contrôle non confirmé',
      'Contrôle non confirmé'
    ]
  }, { title: 'Information fournie' });
  assert.match(comment, /Type de contrat : Tarif Base \(sans heures creuses\)/);
  assert.match(comment, /Appareil qui coupe : Disjoncteur de branchement/);
  assert.match(comment, /Autocontrôle : Non exploitable/);
  assert.match(comment, /Autocontrôle inexploitable : Photos illisibles/);
  assert.match(comment, /Réintervention : En cours/);
  assert.match(comment, /Programmation horaire côté véhicule, information client sans ouverture de case/i);
  assert.equal(comment.match(/Tarif Base/g).length, 1);
  assert.equal(comment.match(/Contrôle non confirmé/g).length, 1);
  assert.match(comment, /Observation libre\nsur deux lignes/);
});

test('un brouillon reste explicitement non finalisé sans conclusion inventée', () => {
  const comment = buildSalesforceSummary({ context: {symptom: 'Charge faible'}, checks: ['Essai demandé'] });
  assert.match(comment, /Statut : Qualification non finalisée/);
  assert.doesNotMatch(comment, /Conclusion :/);
  assert.match(comment, /Essai demandé/);
});
