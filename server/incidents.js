import { config } from './config.js';
import { loadIncidents, saveIncidents } from './storage.js';
import { computeEtaMinutes, formatDistance, haversineMeters } from './utils/geo.js';

const incidents = loadIncidents();

function makeIncidentId() {
  const num = Math.floor(1000 + Math.random() * 9000);
  const ts = Date.now().toString(36).toUpperCase().slice(-4);
  return `SOS-${ts}${num}`;
}

export function getAllIncidents() {
  return incidents;
}

export function getIncidentById(incidentId) {
  return incidents.find((inc) => inc.id === incidentId) || null;
}

export function getActiveIncidents() {
  return incidents.filter(
    (inc) =>
      inc.status === 'NEW' ||
      inc.status === 'ACCEPTED' ||
      inc.status === 'CANCEL_REQUESTED_VERIFY'
  );
}

export function toCoarseEtaRange(etaMinutes) {
  if (!Number.isFinite(Number(etaMinutes))) return null;
  const mins = Number(etaMinutes);
  if (mins <= 10) return 'within 10 min';
  if (mins <= 20) return 'within 20 min';
  return 'en route';
}

/**
 * Strict citizen projection.
 * When DEMO_MODE=false (default): citizen receives ONLY status (SENT, DISPATCHED,
 * VERIFICATION_PENDING, RESOLVED) and optional coarse ETA range ("within 10 min").
 * NEVER leaks officer position, distance, officer ID/name, duress flag, or internal audit/evidence.
 */
export function sanitizeIncidentForCitizen(incident, { demoMode = config.demoMode } = {}) {
  if (!incident) return null;

  if (demoMode) {
    let citizenStatus = 'SENT';
    if (incident.status === 'RESOLVED') citizenStatus = 'RESOLVED';
    else if (incident.status === 'CANCEL_REQUESTED_VERIFY') citizenStatus = 'VERIFICATION_PENDING';
    else if (incident.status === 'ACCEPTED') citizenStatus = 'DISPATCHED';

    return {
      id: incident.id,
      citizenStatus,
      status: incident.status,
      coarseEtaRange: toCoarseEtaRange(incident.acceptedBy?.etaMinutes),
      cancelRequested: Boolean(incident.cancelRequested),
      callbackRequired: Boolean(incident.callbackRequired),
      acceptedBy: incident.acceptedBy || null,
      notifiedCount: incident.notifiedOfficers?.length || 0,
      radiusKm: incident.radiusKm,
      demoMode: true,
      createdAt: incident.createdAt,
      updatedAt: incident.updatedAt,
      resolutionNote: incident.resolutionNote || null,
    };
  }

  let citizenStatus = 'SENT';
  let statusMessage = 'Alert sent. Police notified.';
  let coarseEtaRange = null;

  if (incident.status === 'RESOLVED') {
    citizenStatus = 'RESOLVED';
    statusMessage = 'Incident resolved by Police.';
  } else if (incident.cancelRequested || incident.status === 'CANCEL_REQUESTED_VERIFY') {
    citizenStatus = 'VERIFICATION_PENDING';
    statusMessage = 'Request received. Police will verify.';
  } else if (incident.status === 'ACCEPTED') {
    citizenStatus = 'DISPATCHED';
    statusMessage = 'Police dispatched and responding.';
    coarseEtaRange = toCoarseEtaRange(incident.acceptedBy?.etaMinutes);
  }

  return {
    id: incident.id,
    citizenStatus,
    status: citizenStatus,
    statusMessage,
    coarseEtaRange,
    cancelRequested: Boolean(incident.cancelRequested),
    callbackRequired: Boolean(incident.callbackRequired),
    createdAt: incident.createdAt,
    updatedAt: incident.updatedAt,
  };
}

export function createIncident({
  citizenName,
  citizenPhone,
  lat,
  lng,
  accuracy = null,
  deviceId = null,
  callbackRequired = false,
  riskScore = 0,
  onDutyOfficers,
  isSimulated = false,
  citizenSocketId = null,
}) {
  const now = Date.now();
  const radiusMeters = config.radiusKm * 1000;

  const allDistances = Array.from(onDutyOfficers.values()).map((officer) => {
    const distanceMeters = haversineMeters(lat, lng, officer.lat, officer.lng);
    const etaMinutes = computeEtaMinutes(distanceMeters, config.policeSpeedKmh);
    return {
      policeId: officer.policeId,
      name: officer.name,
      isSimulated: Boolean(officer.isSimulated),
      distanceMeters,
      distanceText: formatDistance(distanceMeters),
      etaMinutes,
      officerLat: officer.lat,
      officerLng: officer.lng,
    };
  });

  const notifiedOfficers = allDistances
    .filter((item) => item.distanceMeters <= radiusMeters)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);

  const incident = {
    id: makeIncidentId(),
    status: 'NEW', // NEW | ACCEPTED | CANCEL_REQUESTED_VERIFY | RESOLVED
    priority: 'NORMAL', // NORMAL | CRITICAL
    duress: false,
    cancelRequested: false,
    cancelRequestedAt: null,
    callbackRequired: Boolean(callbackRequired),
    riskScoreAtCreation: Number(riskScore) || 0,
    citizenName: String(citizenName || 'Citizen').trim(),
    citizenPhone: String(citizenPhone || '').trim(),
    deviceId: deviceId ? String(deviceId).trim() : null,
    lat: Number(lat),
    lng: Number(lng),
    accuracy: Number.isFinite(Number(accuracy)) ? Math.round(Number(accuracy)) : null,
    isSimulated: Boolean(isSimulated),
    citizenSocketId,
    radiusKm: config.radiusKm,
    createdAt: now,
    updatedAt: now,
    notifiedOfficers,
    declinedBy: [],
    acceptedBy: null,
    evidence: [],
    resolvedAt: null,
    closingReason: null,
    closingNote: null,
    closedBy: null,
    resolutionNote: null,
    timeline: [
      {
        at: now,
        type: 'NEW',
        message: `${isSimulated ? '[SIM] ' : ''}SOS raised by ${String(citizenName || 'Citizen').trim()} (device ${
          deviceId || 'unknown'
        }) — alerted ${notifiedOfficers.length} officer(s) within ${config.radiusKm} km${
          callbackRequired ? ' · Callback verification required' : ''
        }`,
      },
    ],
  };

  incidents.unshift(incident);
  if (incidents.length > 200) {
    incidents.length = 200;
  }
  saveIncidents(incidents);
  return incident;
}

export function updateIncidentCitizenPosition(incidentId, lat, lng, accuracy) {
  const incident = getIncidentById(incidentId);
  if (!incident || incident.status === 'RESOLVED') return null;

  incident.lat = Number(lat);
  incident.lng = Number(lng);
  if (Number.isFinite(Number(accuracy))) {
    incident.accuracy = Math.round(Number(accuracy));
  }
  incident.updatedAt = Date.now();
  return incident;
}

export function acceptIncident({ incidentId, policeId, officer }) {
  const incident = getIncidentById(incidentId);
  if (!incident) return { ok: false, error: 'Incident not found' };
  if (incident.status === 'RESOLVED') {
    return { ok: false, error: 'Incident is already resolved' };
  }
  if (incident.acceptedBy && incident.acceptedBy.policeId !== policeId) {
    return {
      ok: false,
      error: `Already accepted by ${incident.acceptedBy.name} (${incident.acceptedBy.policeId})`,
    };
  }

  const now = Date.now();
  const notifiedEntry = incident.notifiedOfficers.find((o) => o.policeId === policeId);
  const officerName = officer?.name || notifiedEntry?.name || policeId;
  const distanceMeters = officer
    ? haversineMeters(incident.lat, incident.lng, officer.lat, officer.lng)
    : notifiedEntry?.distanceMeters ?? 0;
  const etaMinutes = computeEtaMinutes(distanceMeters, config.policeSpeedKmh);

  // Preserve CANCEL_REQUESTED_VERIFY if citizen requested cancel before acceptance
  if (incident.status === 'NEW') {
    incident.status = 'ACCEPTED';
  }
  incident.updatedAt = now;
  incident.acceptedBy = {
    policeId,
    name: officerName,
    isSimulated: Boolean(officer?.isSimulated || notifiedEntry?.isSimulated),
    distanceMeters,
    distanceText: formatDistance(distanceMeters),
    etaMinutes,
    officerLat: officer?.lat ?? null,
    officerLng: officer?.lng ?? null,
    acceptedAt: now,
  };
  incident.timeline.push({
    at: now,
    type: 'ACCEPTED',
    message: `${officerName} (${policeId}) accepted — ${formatDistance(distanceMeters)} away, ETA ${etaMinutes} min`,
  });

  saveIncidents(incidents);
  return { ok: true, incident };
}

export function declineIncident({ incidentId, policeId, officerName }) {
  const incident = getIncidentById(incidentId);
  if (!incident) return { ok: false, error: 'Incident not found' };

  const alreadyDeclined = incident.declinedBy.some((d) => d.policeId === policeId);
  if (!alreadyDeclined) {
    const now = Date.now();
    incident.declinedBy.push({ policeId, name: officerName || policeId, at: now });
    incident.updatedAt = now;
    incident.timeline.push({
      at: now,
      type: 'DECLINED',
      message: `${officerName || policeId} (${policeId}) cannot attend`,
    });
    saveIncidents(incidents);
  }

  return { ok: true, incident };
}

export function requestCitizenCancel({ incidentId, deviceId = null }) {
  const incident = getIncidentById(incidentId);
  if (!incident) return { ok: false, error: 'Incident not found' };
  if (incident.status === 'RESOLVED') {
    return { ok: false, error: 'Incident is already closed' };
  }

  const now = Date.now();
  incident.cancelRequested = true;
  incident.cancelRequestedAt = incident.cancelRequestedAt || now;
  incident.status = 'CANCEL_REQUESTED_VERIFY';
  incident.updatedAt = now;
  incident.timeline.push({
    at: now,
    type: 'CANCEL_REQUESTED',
    message: `Cancel requested - verify before standing down (device ${
      deviceId || incident.deviceId || 'unknown'
    })`,
  });

  saveIncidents(incidents);
  return { ok: true, incident };
}

export function addIncidentEvidence(incidentId, item) {
  const incident = getIncidentById(incidentId);
  if (!incident) return { ok: false, error: 'Incident not found' };
  if (incident.status === 'RESOLVED') {
    return { ok: false, error: 'Incident already closed' };
  }

  const now = Date.now();
  const entry = {
    id: `EV-${now.toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`,
    type: item.type || 'audio', // 'audio' | 'photo' | 'note'
    mimeType: item.mimeType || null,
    dataUrl: item.dataUrl || null,
    durationSec: item.durationSec ?? null,
    status: item.status || 'CAPTURED', // 'CAPTURED' | 'PERMISSION_DENIED' | 'UNAVAILABLE'
    capturedAt: item.capturedAt || now,
    uploadedAt: now,
    deviceId: item.deviceId || incident.deviceId || null,
  };

  if (!Array.isArray(incident.evidence)) incident.evidence = [];
  incident.evidence.push(entry);
  if (incident.evidence.length > 20) {
    incident.evidence.shift();
  }
  incident.updatedAt = now;
  incident.timeline.push({
    at: now,
    type: 'EVIDENCE',
    message:
      entry.status === 'CAPTURED'
        ? `Evidence attached: ${entry.type}${
            entry.durationSec ? ` (${entry.durationSec}s)` : ''
          } from ${entry.deviceId || 'device'}`
        : `Evidence status (${entry.type}): ${entry.status}`,
  });

  saveIncidents(incidents);
  return { ok: true, entry, incident };
}

export function resolveIncident({
  incidentId,
  resolvedBy,
  closingReason,
  closingNote,
}) {
  const incident = getIncidentById(incidentId);
  if (!incident) return { ok: false, error: 'Incident not found' };
  if (incident.status === 'RESOLVED') {
    return { ok: true, incident };
  }

  const cleanReason = String(closingReason || '').trim();
  const cleanNote = String(closingNote || '').trim();
  if (!cleanReason || cleanNote.length < 3) {
    return {
      ok: false,
      error: 'Mandatory closing reason and note (at least 3 characters) are required.',
    };
  }

  const now = Date.now();
  incident.status = 'RESOLVED';
  incident.resolvedAt = now;
  incident.updatedAt = now;
  incident.closingReason = cleanReason;
  incident.closingNote = cleanNote;
  incident.closedBy = resolvedBy || 'Police / Control Room';
  incident.resolutionNote = `${cleanReason} — ${cleanNote}`;
  incident.timeline.push({
    at: now,
    type: 'RESOLVED',
    message: `Closed by ${incident.closedBy} · Reason: ${cleanReason} · Note: ${cleanNote}`,
  });

  saveIncidents(incidents);
  return { ok: true, incident };
}

export function refreshAcceptedIncidentMetrics(onDutyOfficers) {
  const changed = [];
  for (const incident of incidents) {
    if (
      (incident.status !== 'ACCEPTED' && incident.status !== 'CANCEL_REQUESTED_VERIFY') ||
      !incident.acceptedBy?.policeId
    ) {
      continue;
    }
    const officer = onDutyOfficers.get(incident.acceptedBy.policeId);
    if (!officer) continue;

    const distanceMeters = haversineMeters(incident.lat, incident.lng, officer.lat, officer.lng);
    const etaMinutes = computeEtaMinutes(distanceMeters, config.policeSpeedKmh);

    if (
      incident.acceptedBy.distanceMeters !== distanceMeters ||
      incident.acceptedBy.etaMinutes !== etaMinutes ||
      incident.acceptedBy.officerLat !== officer.lat ||
      incident.acceptedBy.officerLng !== officer.lng
    ) {
      incident.acceptedBy.distanceMeters = distanceMeters;
      incident.acceptedBy.distanceText = formatDistance(distanceMeters);
      incident.acceptedBy.etaMinutes = etaMinutes;
      incident.acceptedBy.officerLat = officer.lat;
      incident.acceptedBy.officerLng = officer.lng;
      incident.updatedAt = Date.now();
      changed.push(incident);
    }
  }
  return changed;
}
