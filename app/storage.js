// Keep the original key so previous drafts can be recovered, not silently lost.
const DRAFT_KEY = 'qualidiag:draft:v1';
const DRAFT_SCHEMA_VERSION = 2;

// Deterministic compatibility fingerprint, not a security or authentication token.
// Include all effective nodes and conclusions after policy application.
export function graphRevision(data) {
  const serialized = JSON.stringify([data.nodes, data.conclusions]);
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < serialized.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(serialized.charCodeAt(i))) * 0x100000001b3n);
  }
  return `${serialized.length}-${hash.toString(16)}`;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isChecks(value) {
  return Array.isArray(value) && value.every(check => typeof check === 'string');
}

function isSession(session) {
  return isRecord(session)
    && typeof session.currentNodeId === 'string' && session.currentNodeId.length > 0
    && isRecord(session.context)
    && isChecks(session.checks)
    && Array.isArray(session.history)
    && session.history.every(entry =>
      isRecord(entry) && typeof entry.nodeId === 'string'
      && isRecord(entry.context) && isChecks(entry.checks));
}

export function saveDraft(storage, session, revision) {
  try {
    storage.setItem(DRAFT_KEY, JSON.stringify({
      schemaVersion: DRAFT_SCHEMA_VERSION,
      graphRevision: revision,
      session
    }));
  } catch {
    // Le stockage local ne doit jamais bloquer la qualification.
  }
}

export function loadDraft(storage, revision, graph) {
  let raw;
  try {
    raw = storage.getItem(DRAFT_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  let stored;
  try {
    stored = JSON.parse(raw);
  } catch {
    clearDraft(storage);
    return null;
  }

  const isEnvelope = isRecord(stored) && 'session' in stored;
  const session = isEnvelope ? stored.session : stored;
  if (!isSession(session)) {
    clearDraft(storage);
    return null;
  }

  let reason = null;
  if (!isEnvelope || stored.schemaVersion !== DRAFT_SCHEMA_VERSION) reason = 'schema';
  else if (typeof revision !== 'string' || stored.graphRevision !== revision) reason = 'revision';
  else if (!graph?.has(session.currentNodeId) || session.history.some(entry => !graph.has(entry.nodeId))) reason = 'path';

  // An old but readable draft remains available for copying until the user restarts.
  return { session, compatible: reason === null, reason };
}

export function clearDraft(storage) {
  try {
    storage.removeItem(DRAFT_KEY);
  } catch {
    // Ignoré : la qualification reste utilisable.
  }
}
