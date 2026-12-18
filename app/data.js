export const NODE_FILES = [
  'diagnostics/common.json',
  'diagnostics/vestel.json',
  'diagnostics/wallbox.json',
  'diagnostics/free2move.json',
  'diagnostics/hager.json',
  'diagnostics/schneider-charge.json',
  'diagnostics/schneider-charge-pro.json'
];

export const AGCP_PHOTO_REMINDER = 'Pour la prise en charge, joindre une photo lisible du disjoncteur de branchement, avec le calibre clairement visible.';

const DATA_FILES = {
  brands: 'brands.json',
  models: 'models.json',
  nodes: NODE_FILES,
  powerPolicy: 'power-policy.json',
  autocontrolPolicy: 'autocontrol-policy.json',
  vehiclePolicy: 'vehicle-policy.json',
  vestelBasicPolicy: 'vestel-basic-policy.json',
  vestelBasicLowChargePolicy: 'vestel-basic-low-charge-policy.json',
  vestelBasicOffpeakPolicy: 'vestel-basic-offpeak-policy.json',
  vestelBasicRfidPolicy: 'vestel-basic-rfid-policy.json',
  vestelBasicOtherPolicy: 'vestel-basic-other-policy.json',
  vestelSmartchargeVioletPolicy: 'vestel-smartcharge-violet-policy.json',
  vestelSmartchargeTripPolicy: 'vestel-smartcharge-trip-policy.json',
  vestelSmartchargeLowChargePolicy: 'vestel-smartcharge-low-charge-policy.json',
  vestelSmartchargeNoStartPolicy: 'vestel-smartcharge-no-start-policy.json',
  vestelSmartchargeApplicationPolicy: 'vestel-smartcharge-application-policy.json',
  vestelSmartchargeOtherPolicy: 'vestel-smartcharge-other-policy.json',
  schneiderChargePolicy: 'schneider-charge-policy.json',
  schneiderWiserPolicy: 'schneider-wiser-policy.json',
  schneiderSmartchargePolicy: 'schneider-smartcharge-policy.json',
  schneiderWifiAttachmentPolicy: 'schneider-wifi-attachment-policy.json',
  schneiderChargeProPolicy: 'schneider-charge-pro-policy.json',
  procedures: 'procedures.json',
  conclusions: 'conclusions.json',
  resources: 'resources.json'
};

async function fetchJson(file, base) {
  const response = await fetch(new URL(file, base), { cache: 'no-store' });
  if (!response.ok) throw new Error(`Chargement impossible: ${file} (${response.status})`);
  return response.json();
}

export function applyPowerPolicy(nodes = [], policy = {}) {
  const output = nodes.map(node => ({
    ...node,
    answers: Array.isArray(node.answers) ? node.answers.map(answer => ({ ...answer })) : node.answers
  }));
  const byId = new Map(output.map(node => [node.id, node]));
  const existingIds = new Set(byId.keys());
  const alerts = [];

  for (const group of Object.values(policy ?? {})) {
    const node = byId.get(group?.nodeId);
    if (!node || !Array.isArray(node.answers)) continue;

    const allowed = new Set(group.allowed ?? []);
    const warnings = group.warnings ?? {};
    node.answers = node.answers
      .filter(answer => allowed.has(answer.id))
      .map(answer => {
        const warning = warnings[answer.id];
        if (!warning?.nodeId) return answer;

        if (!existingIds.has(warning.nodeId)) {
          alerts.push({
            id: warning.nodeId,
            type: 'action',
            title: warning.title ?? '⚠️ Alerte puissance',
            body: warning.body ?? '',
            source: 'Validation métier',
            validation: 'valide',
            answers: [{
              id: 'continue',
              label: 'J’ai vérifié, continuer',
              next: answer.next,
              check: warning.check
            }]
          });
          existingIds.add(warning.nodeId);
        }

        return { ...answer, next: warning.nodeId };
      });
  }

  return [...output, ...alerts];
}

export function applySchneiderChargePolicy(nodes = [], policy = {}) {
  const overrides = policy?.nodes ?? {};
  const output = nodes.map(node => {
    const override = overrides[node.id];
    if (!override) return node;

    const { answerOverrides, ...nodeOverride } = override;
    let answers = Array.isArray(node.answers)
      ? node.answers.map(answer => ({ ...answer }))
      : node.answers;

    if (Array.isArray(nodeOverride.answers)) {
      answers = nodeOverride.answers.map(answer => ({ ...answer }));
    }

    if (Array.isArray(answerOverrides) && Array.isArray(answers)) {
      const byId = new Map(
        answerOverrides
          .filter(answer => answer?.id)
          .map(answer => [answer.id, answer])
      );
      answers = answers.map(answer => {
        const answerOverride = byId.get(answer.id);
        return answerOverride ? { ...answer, ...answerOverride } : answer;
      });
    }

    return {
      ...node,
      ...nodeOverride,
      answers
    };
  });

  const existingIds = new Set(output.map(node => node.id));
  const additions = (policy?.addNodes ?? [])
    .filter(node => node?.id && !existingIds.has(node.id))
    .map(node => ({
      ...node,
      answers: Array.isArray(node.answers) ? node.answers.map(answer => ({ ...answer })) : node.answers
    }));

  return [...output, ...additions];
}

function isAgcpCalibrationQuestion(node) {
  const title = node?.title ?? '';
  return /(AGCP|disjoncteur de branchement)/i.test(title) && /calibr/i.test(title);
}

export function applyAgcpPhotoAlert(nodes = []) {
  return nodes.map(node => {
    if (!isAgcpCalibrationQuestion(node)) return node;

    return {
      ...node,
      alert: AGCP_PHOTO_REMINDER,
      answers: Array.isArray(node.answers)
        ? node.answers.map(answer => ({
            ...answer,
            set: {
              ...(answer.set ?? {}),
              'attachments.mainBreakerPhoto': AGCP_PHOTO_REMINDER
            }
          }))
        : node.answers
    };
  });
}

export function applyFinalNotePolicy(nodes = []) {
  const conclusionIds = new Set(
    nodes.filter(node => node?.type === 'conclusion' && node.id).map(node => node.id)
  );

  const output = nodes.map(node => ({
    ...node,
    answers: Array.isArray(node.answers)
      ? node.answers.map(answer => {
          let next = answer.next;
          if (next === 'F-106') next = 'F-107';
          if (conclusionIds.has(next)) next = `FINAL-NOTE-${next}`;
          return { ...answer, next };
        })
      : node.answers
  }));

  const finalNotes = [...conclusionIds].map(endId => ({
    id: `FINAL-NOTE-${endId}`,
    type: 'action',
    title: 'Informations complémentaires',
    body: 'Ajoutez si nécessaire tout élément utile non couvert par le parcours : véhicule, contexte client, essai déjà réalisé, comportement particulier ou autre précision utile.',
    source: 'Validation métier',
    validation: 'valide',
    input: {
      type: 'textarea',
      key: 'final.additionalInfo',
      label: 'Informations complémentaires',
      placeholder: 'Ajouter une précision utile…',
      required: false
    },
    answers: [{
      id: 'continue',
      label: 'Terminer la qualification',
      next: endId
    }]
  }));

  return [...output, ...finalNotes];
}

export async function loadData(baseUrl = '../data/') {
  const base = baseUrl instanceof URL ? baseUrl : new URL(baseUrl, import.meta.url);
  const entries = await Promise.all(Object.entries(DATA_FILES).map(async ([key, file]) => {
    if (Array.isArray(file)) {
      const chunks = await Promise.all(file.map(path => fetchJson(path, base)));
      return [key, chunks.flat()];
    }
    return [key, await fetchJson(file, base)];
  }));
  const data = Object.fromEntries(entries);
  data.nodes = applyPowerPolicy(data.nodes, data.powerPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.autocontrolPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vehiclePolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelBasicPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelBasicLowChargePolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelBasicOffpeakPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelBasicRfidPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelBasicOtherPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelSmartchargeVioletPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelSmartchargeTripPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelSmartchargeLowChargePolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelSmartchargeNoStartPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelSmartchargeApplicationPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.vestelSmartchargeOtherPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.schneiderChargePolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.schneiderWiserPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.schneiderSmartchargePolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.schneiderWifiAttachmentPolicy);
  data.nodes = applySchneiderChargePolicy(data.nodes, data.schneiderChargeProPolicy);
  data.nodes = applyAgcpPhotoAlert(data.nodes);
  data.nodes = applyFinalNotePolicy(data.nodes);
  return data;
}

export function findGraphCycles(nodes = []) {
  const byId = new Map(nodes.filter(node => node?.id).map(node => [node.id, node]));
  const state = new Map();
  const stack = [];
  const cycles = [];

  function visit(id) {
    if (state.get(id) === 'visiting') {
      const start = stack.indexOf(id);
      cycles.push([...stack.slice(start), id]);
      return;
    }
    if (state.get(id) === 'visited') return;

    state.set(id, 'visiting');
    stack.push(id);
    const node = byId.get(id);
    if (node.type !== 'conclusion') {
      for (const answer of node.answers ?? []) {
        if (!answer.disabled && byId.has(answer.next)) visit(answer.next);
      }
    }
    stack.pop();
    state.set(id, 'visited');
  }

  for (const id of byId.keys()) visit(id);
  return cycles;
}

export function validateData(data, { checkCycles = true } = {}) {
  const errors = [];
  const brands = Array.isArray(data?.brands) ? data.brands : [];
  const models = Array.isArray(data?.models) ? data.models : [];
  const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
  const conclusions = Array.isArray(data?.conclusions) ? data.conclusions : [];
  const nodeIds = new Set();
  const conclusionIds = new Set(conclusions.map(item => item.id));
  const brandIds = new Set(brands.map(item => item.id));
  const allowedTypes = new Set(['question', 'action', 'conclusion']);

  for (const node of nodes) {
    if (!node?.id) {
      errors.push('Nœud sans identifiant.');
      continue;
    }
    if (nodeIds.has(node.id)) errors.push(`Identifiant de nœud dupliqué: ${node.id}`);
    nodeIds.add(node.id);
    if (!allowedTypes.has(node.type)) errors.push(`Type de nœud invalide pour ${node.id}: ${node.type}`);
  }

  for (const node of nodes) {
    for (const answer of node.answers ?? []) {
      if (!answer.next) errors.push(`Destination absente pour ${node.id}/${answer.id ?? '?'}`);
      else if (!nodeIds.has(answer.next)) errors.push(`Destination inconnue ${answer.next} depuis ${node.id}`);
    }
    if (node.type === 'conclusion' && !conclusionIds.has(node.conclusionId)) {
      errors.push(`Conclusion inconnue ${node.conclusionId} pour ${node.id}`);
    }
  }

  for (const model of models) {
    if (!brandIds.has(model.brandId)) errors.push(`Marque inconnue ${model.brandId} pour le modèle ${model.id}`);
  }

  // The operational graph is checked after all policies are applied.
  // Archived Forms snapshots may be checked structurally with checkCycles: false.
  if (checkCycles) {
    for (const cycle of findGraphCycles(nodes)) {
      errors.push(`Cycle de diagnostic détecté : ${cycle.join(' → ')}`);
    }
  }

  return errors;
}
