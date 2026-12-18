function valueText(value) {
  return value == null ? '' : String(value).trim();
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function autocontrolSummary(checks) {
  const availability = ['Autocontrôle exploitable', 'Autocontrôle non exploitable'].filter(check => checks.includes(check));
  const compliance = ['Autocontrôle conforme', 'Autocontrôle non conforme'].filter(check => checks.includes(check));
  // Do not collapse contradictory or absent information into a positive assessment.
  if (availability.length > 1 || compliance.length > 1) return { text: '', consumed: [] };
  const consumed = [...availability, ...compliance];
  return { text: capitalize(consumed.map(check => check.replace('Autocontrôle ', '')).join(' et ')), consumed };
}

function compactCheck(check, context, conclusion, consumed) {
  if (consumed.includes(check)) return '';
  const phase = valueText(context['installation.phase']);
  if (phase && check === `Installation ${phase.toLowerCase()} confirmée`) return '';
  const model = valueText(context.model);
  const symptom = valueText(context.symptom);
  const split = check.indexOf(' — ');
  if (split !== -1) {
    const prefix = check.slice(0, split);
    const detail = check.slice(split + 3);
    if (model && detail === model && /^Quel modèle(?: Wallbox)? \?$/i.test(prefix)) return '';
    if (symptom && detail === symptom && /^(?:Quel(?:le)? est le problème rencontré(?: avec votre (?:borne BASIC|Smartcharge)| Wallbox)?|Quel problème rencontrez-vous) \?$/i.test(prefix)) return '';
    if (symptom && valueText(context.brand) === 'Schneider Charge Pro' && prefix === 'Schneider Charge Pro' && detail.toLowerCase() === symptom.toLowerCase()) return '';
  }
  const reintervention = valueText(context['autocontrol.reintervention']);
  if (reintervention === 'En cours' && check === 'Réintervention en cours') return '';
  if (reintervention === 'Aucune réintervention en cours' && check === reintervention) return '';

  const contract = valueText(context['installation.contractType']);
  if (contract) {
    const duplicate = `Vestel BASIC heures creuses — type de contrat : ${contract}`;
    if (check === duplicate) return '';
    if (check.startsWith(duplicate + ', ')) return capitalize(check.slice(duplicate.length + 2));
  }

  if (symptom.toLowerCase() === 'charge faible') {
    // Only remove a model prefix when the equipment is already identified in the header.
    const repeated = /^(?:(?:Vestel BASIC|Vestel Smartcharge|Wallbox|Schneider Charge(?: Pro)?) )?charge faible — (.+)$/i.exec(check);
    if (repeated && (valueText(context.brand) || valueText(context.model) || /^charge faible — /i.test(check))) {
      let detail = repeated[1];
      if (conclusion?.status === 'technical_transfer' || conclusion?.title === 'Transmission Service Technique') {
        detail = detail.replace(/, transmission Service Technique$/i, '');
      }
      return capitalize(detail);
    }
  }
  return check;
}

export function buildSalesforceSummary(session, conclusion = {}) {
  const context = session?.context ?? {};
  const rawChecks = unique((Array.isArray(session?.checks) ? session.checks : []).map(valueText));
  const autocontrol = autocontrolSummary(rawChecks);
  const brand = valueText(context.brand);
  const model = valueText(context.model);
  const fields = [
    ['Symptôme', context.symptom],
    ['Borne', brand],
    ['Modèle', brand.toLowerCase() === model.toLowerCase() ? '' : model],
    ['Véhicule', context['vehicle.model']],
    ['Installation', context['installation.phase']],
    ['Abonnement', context['installation.power']],
    ['Type de contrat', context['installation.contractType']],
    ['Autocontrôle', autocontrol.text],
    ['Autocontrôle inexploitable', context['autocontrol.unusableReason']],
    ['Réintervention', context['autocontrol.reintervention']],
    ['Non-conformité AC', context['autocontrol.nonConformity']],
    ['Appareil qui coupe', context['wallbox.trip.device']],
    ['Description du problème', context['vestel.basic.otherDescription']],
    ['Problème application', context['vestel.smartcharge.applicationIssue']],
    ['Description du problème Smartcharge', context['vestel.smartcharge.otherDescription']]
  ];

  const sections = ['QUALIFICATION QUALIDIAG'];
  const header = fields.map(([label, value]) => [label, valueText(value)])
    .filter(([, value]) => value).map(([label, value]) => `${label} : ${value}`);
  if (header.length) sections.push(header.join('\n'));

  const checks = unique(rawChecks.map(check => compactCheck(check, context, conclusion, autocontrol.consumed)));
  if (checks.length) sections.push(['Contrôles et constats :', ...checks.map(check => `- ${check}`)].join('\n'));

  const attachments = unique(['attachments.wifiTest', 'attachments.mainBreakerPhoto', 'attachments.t2CablePhoto']
    .map(key => valueText(context[key])));
  if (attachments.length) sections.push(['Éléments demandés :', ...attachments.map(text => `- ${text}`)].join('\n'));

  const note = valueText(context['final.additionalInfo']);
  if (note) sections.push(`Informations complémentaires : ${note}`);

  const title = valueText(conclusion?.title);
  sections.push(title ? `Conclusion : ${title}` : 'Statut : Qualification non finalisée');
  return sections.join('\n\n');
}
