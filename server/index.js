import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { Server as SocketIOServer } from 'socket.io';
import {
  applyAbuseControlAction,
  evaluateAndRecordSosAttempt,
  getAbuseWatchList,
  recordCancelRequestAbuse,
} from './abuse.js';
import { registerOrLoginCitizen } from './citizens.js';
import { config } from './config.js';
import {
  clearManualOverrides,
  getDemoState,
  getLockedPosition,
  isPositionLocked,
  overrideOfficerPosition,
  setDemoCenter,
  stepSimulatedOfficers,
  toggleSimulation,
} from './demoSim.js';
import {
  acceptIncident,
  addIncidentEvidence,
  createIncident,
  declineIncident,
  getActiveIncidents,
  getAllIncidents,
  getIncidentById,
  refreshAcceptedIncidentMetrics,
  requestCitizenCancel,
  resolveIncident,
  sanitizeIncidentForCitizen,
  updateIncidentCitizenPosition,
} from './incidents.js';
import {
  getPublicVapidKey,
  initWebPush,
  isPushEnabled,
  registerOfficerSubscription,
  sendPushToOfficers,
} from './push.js';
import { findAuthorizedOfficer, loadPoliceRoster } from './storage.js';
import { computeEtaMinutes, formatDistance, haversineMeters } from './utils/geo.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const TOKEN_SECRET = crypto.randomBytes(32);

function signCitizenToken(phone) {
  return crypto
    .createHmac('sha256', TOKEN_SECRET)
    .update(String(phone || ''))
    .digest('hex');
}

function verifyCitizenToken(phone, token) {
  if (!phone || !token || typeof token !== 'string') return false;
  const expected = signCitizenToken(phone);
  if (expected.length !== token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(token, 'hex'));
}

const app = express();
app.set('trust proxy', 1);
const httpServer = http.createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: {
    origin: (_origin, callback) => callback(null, true),
    methods: ['GET', 'POST'],
  },
  pingInterval: 10000,
  pingTimeout: 20000,
});

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-control-key');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  return next();
});

app.use(express.json({ limit: '4mb' }));

// In-memory table of on-duty police officers: policeId -> officer object
const onDutyOfficers = new Map();
// In-memory coarse proximity table of online citizens for nearby SOS alerts: socketId -> { phone, lat, lng, updatedAt }
const activeCitizens = new Map();
// Tracks which citizen sockets received a nearby alert per incident: incidentId -> Set<socketId>
const nearbyCitizenAlerts = new Map();
let activeTunnelUrl = (process.env.PUBLIC_TUNNEL_URL || '').trim();

initWebPush();

function isValidControlKey(key) {
  return Boolean(key && String(key).trim() === config.controlRoomKey);
}

function requireControlRoom(req, res, next) {
  const key = req.headers['x-control-key'] || req.query?.controlKey || req.body?.controlKey;
  if (!isValidControlKey(key)) {
    return res.status(401).json({ ok: false, error: 'Control Room authorization required.' });
  }
  return next();
}

function serializeOnDutyOfficers() {
  const activeIncidents = getActiveIncidents();
  return Array.from(onDutyOfficers.values()).map((officer) => {
    const assigned = activeIncidents.find(
      (inc) => inc.status !== 'RESOLVED' && inc.acceptedBy?.policeId === officer.policeId
    );
    return {
      policeId: officer.policeId,
      name: officer.name,
      lat: officer.lat,
      lng: officer.lng,
      accuracy: officer.accuracy ?? null,
      batteryLevel: officer.batteryLevel ?? null,
      deviceModel: officer.deviceModel || null,
      lastUpdate: officer.lastUpdate,
      isSimulated: Boolean(officer.isSimulated),
      isManualOverride: Boolean(officer.isManualOverride),
      dutyStatus: assigned ? 'RESPONDING' : 'PATROL',
      assignedIncidentId: assigned ? assigned.id : null,
    };
  });
}

function broadcastPositions() {
  const payload = {
    timestamp: Date.now(),
    officers: serializeOnDutyOfficers(),
  };
  if (config.demoMode) {
    io.emit('police:positions', payload);
  } else {
    // Hardened default: NEVER send police positions to citizen sockets
    io.to('role:privileged').emit('police:positions', payload);
  }
}

function emitIncidentUpdate(incident) {
  if (!incident) return;
  io.to('role:privileged').emit('incident:update', incident);

  const sanitized = sanitizeIncidentForCitizen(incident, { demoMode: config.demoMode });
  if (incident.citizenPhone || incident.citizenSocketId) {
    let target = incident.citizenPhone
      ? io.to(`citizen:${incident.citizenPhone}`)
      : io.to(incident.citizenSocketId);
    if (incident.citizenPhone && incident.citizenSocketId) {
      target = target.to(incident.citizenSocketId);
    }
    target.emit('incident:update', sanitized);
  }
}

function emitAbuseWatch() {
  io.to('role:dashboard').emit('abuse:watch', {
    records: getAbuseWatchList(),
  });
}

function notifyNearbyCitizens(incident, senderSocketId) {
  if (!incident || incident.isSimulated) return;
  const now = Date.now();
  const maxMeters = config.citizenAlertRadiusKm * 1000;
  const alertedSet = nearbyCitizenAlerts.get(incident.id) || new Set();

  for (const [sockId, citizenPos] of activeCitizens.entries()) {
    if (sockId === senderSocketId) continue;
    if (citizenPos.phone && citizenPos.phone === incident.citizenPhone) continue;
    if (now - citizenPos.updatedAt > config.citizenPositionTimeoutMs) continue;

    const dist = haversineMeters(incident.lat, incident.lng, citizenPos.lat, citizenPos.lng);
    if (dist <= maxMeters) {
      alertedSet.add(sockId);
      const approxZoneText =
        dist < 200 ? 'nearby (< 0.2 km)' : `~${(dist / 1000).toFixed(1)} km away`;
      io.to(sockId).emit('citizen:nearby-sos', {
        incidentId: incident.id,
        status: 'ACTIVE',
        approxZoneText,
        message:
          'Nearby SOS alert! Someone near your area raised an emergency alert. Police have been notified — stay cautious and assist only if safe.',
        createdAt: incident.createdAt,
      });
    }
  }

  if (alertedSet.size > 0) {
    nearbyCitizenAlerts.set(incident.id, alertedSet);
  }
}

function emitNearbyCitizenUpdate(incident, nextStatus) {
  if (!incident) return;
  const alertedSet = nearbyCitizenAlerts.get(incident.id);
  if (!alertedSet || alertedSet.size === 0) return;

  const message =
    nextStatus === 'DISPATCHED'
      ? 'Police have been dispatched to the nearby SOS alert.'
      : 'Nearby SOS alert has been resolved.';

  for (const sockId of alertedSet) {
    io.to(sockId).emit('citizen:nearby-sos-update', {
      incidentId: incident.id,
      status: nextStatus,
      message,
      updatedAt: Date.now(),
    });
  }

  if (nextStatus === 'RESOLVED') {
    nearbyCitizenAlerts.delete(incident.id);
  }
}

function dispatchSosToOfficers(incident) {
  for (const entry of incident.notifiedOfficers) {
    io.to(`police:${entry.policeId}`).emit('sos:alert', {
      incident,
      officerDistanceMeters: entry.distanceMeters,
      officerDistanceText: entry.distanceText,
      etaMinutes: entry.etaMinutes,
    });
  }
  emitIncidentUpdate(incident);
  sendPushToOfficers(incident.notifiedOfficers, incident).catch((err) => {
    console.warn('[push] Dispatch error:', err.message);
  });
}

function getPendingAlertsForOfficer(policeId) {
  const active = getActiveIncidents();
  const result = [];
  for (const incident of active) {
    if (incident.acceptedBy?.policeId === policeId) {
      result.push({
        incident,
        officerDistanceMeters: incident.acceptedBy.distanceMeters,
        officerDistanceText: incident.acceptedBy.distanceText,
        etaMinutes: incident.acceptedBy.etaMinutes,
      });
    } else if (!incident.acceptedBy) {
      const entry = incident.notifiedOfficers.find((o) => o.policeId === policeId);
      const declined = incident.declinedBy.some((d) => d.policeId === policeId);
      if (entry && !declined) {
        result.push({
          incident,
          officerDistanceMeters: entry.distanceMeters,
          officerDistanceText: entry.distanceText,
          etaMinutes: entry.etaMinutes,
        });
      }
    }
  }
  return result;
}

// ---------------- REST API ----------------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    demoMode: config.demoMode,
    radiusKm: config.radiusKm,
    policeSpeedKmh: config.policeSpeedKmh,
    officerTimeoutMs: config.officerTimeoutMs,
    pushEnabled: isPushEnabled(),
    onDutyCount: onDutyOfficers.size,
    activeIncidentsCount: getActiveIncidents().length,
    tunnelUrl: activeTunnelUrl || null,
  });
});

app.post('/api/tunnel', (req, res) => {
  const url = String(req.body?.url || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+/i.test(url)) {
    return res.status(400).json({ ok: false, error: 'Valid https:// URL required.' });
  }
  activeTunnelUrl = url;
  return res.json({ ok: true, tunnelUrl: activeTunnelUrl });
});

app.get('/api/police/roster', (_req, res) => {
  const roster = loadPoliceRoster()
    .filter((p) => p.active !== false)
    .map((p) => ({
      policeId: p.policeId,
      defaultName: p.defaultName,
      rank: p.rank,
      unit: p.unit,
    }));
  res.json({ roster });
});

app.post('/api/login/citizen', (req, res) => {
  const result = registerOrLoginCitizen({
    name: req.body?.name,
    phone: req.body?.phone,
    deviceId: req.body?.deviceId,
  });

  if (!result.ok) {
    return res.status(400).json(result);
  }

  return res.json({
    ok: true,
    session: {
      ...result.session,
      citizenToken: signCitizenToken(result.session.phone),
    },
  });
});

app.post('/api/login/police', (req, res) => {
  const policeIdInput = String(req.body?.policeId || '').trim().toUpperCase();
  const nameInput = String(req.body?.name || '').trim();

  if (!policeIdInput) {
    return res.status(400).json({ ok: false, error: 'Police ID is required.' });
  }

  const authorized = findAuthorizedOfficer(policeIdInput);
  if (!authorized) {
    return res.status(401).json({
      ok: false,
      error: `Unauthorized Police ID "${policeIdInput}". Check data/police.json (e.g. BR-POL-101).`,
    });
  }

  const officerName = nameInput.length >= 2 ? nameInput : authorized.defaultName;

  return res.json({
    ok: true,
    session: {
      role: 'police',
      policeId: authorized.policeId,
      name: officerName,
      rank: authorized.rank,
      unit: authorized.unit,
    },
  });
});

app.post('/api/login/dashboard', (req, res) => {
  const key = String(req.body?.key || '').trim();
  if (!isValidControlKey(key)) {
    return res.status(401).json({ ok: false, error: 'Invalid Control Room key.' });
  }
  return res.json({ ok: true, role: 'dashboard' });
});

app.get('/api/push/vapid-public-key', (_req, res) => {
  res.json({
    enabled: isPushEnabled(),
    publicKey: getPublicVapidKey(),
  });
});

app.post('/api/police/push-subscribe', (req, res) => {
  const policeId = String(req.body?.policeId || '').trim().toUpperCase();
  const subscription = req.body?.subscription;

  if (!findAuthorizedOfficer(policeId)) {
    return res.status(401).json({ ok: false, error: 'Invalid Police ID.' });
  }
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ ok: false, error: 'Valid PushSubscription object is required.' });
  }

  const saved = registerOfficerSubscription(policeId, subscription);
  return res.json({ ok: saved });
});

app.post('/api/incidents/:id/evidence', (req, res) => {
  const incidentId = req.params.id;
  const incident = getIncidentById(incidentId);
  if (!incident) {
    return res.status(404).json({ ok: false, error: 'Incident not found.' });
  }

  const dataUrl = req.body?.dataUrl || null;
  if (dataUrl && String(dataUrl).length > 3 * 1024 * 1024) {
    return res.status(413).json({ ok: false, error: 'Evidence payload exceeds 3 MB limit.' });
  }

  const result = addIncidentEvidence(incidentId, {
    type: req.body?.type,
    mimeType: req.body?.mimeType,
    dataUrl,
    durationSec: req.body?.durationSec,
    status: req.body?.status,
    capturedAt: req.body?.capturedAt,
    deviceId: req.body?.deviceId,
  });

  if (!result.ok) {
    return res.status(400).json(result);
  }

  // Send evidence update ONLY to privileged roles (Police & Control Room), never Citizen
  io.to('role:privileged').emit('incident:update', result.incident);
  return res.json({ ok: true, evidenceId: result.entry.id });
});

app.get('/api/incidents', requireControlRoom, (_req, res) => {
  res.json({ incidents: getAllIncidents() });
});

app.get('/api/abuse/watch', requireControlRoom, (_req, res) => {
  res.json({ records: getAbuseWatchList() });
});

app.post('/api/abuse/action', requireControlRoom, (req, res) => {
  const result = applyAbuseControlAction({
    targetType: req.body?.targetType,
    targetId: req.body?.targetId,
    action: req.body?.action,
    operator: req.body?.operator || 'Control Room',
  });
  if (!result.ok) {
    return res.status(400).json(result);
  }
  emitAbuseWatch();
  return res.json(result);
});

app.get('/api/demo/state', requireControlRoom, (_req, res) => {
  res.json({
    ...getDemoState(),
    demoMode: config.demoMode,
    officers: serializeOnDutyOfficers(),
    radiusKm: config.radiusKm,
  });
});

app.post('/api/demo/simulate', requireControlRoom, (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  const center = req.body?.center;
  const state = toggleSimulation(enabled, center, onDutyOfficers);
  broadcastPositions();
  io.to('role:privileged').emit('demo:state', { ...state, demoMode: config.demoMode });
  res.json({ ok: true, ...state, demoMode: config.demoMode, officers: serializeOnDutyOfficers() });
});

app.post('/api/demo/center', requireControlRoom, (req, res) => {
  const { lat, lng } = req.body || {};
  setDemoCenter(lat, lng, onDutyOfficers);
  broadcastPositions();
  const state = getDemoState();
  io.to('role:privileged').emit('demo:state', { ...state, demoMode: config.demoMode });
  res.json({ ok: true, ...state });
});

app.post('/api/demo/override-position', requireControlRoom, (req, res) => {
  const updated = overrideOfficerPosition(req.body || {}, onDutyOfficers);
  if (!updated) {
    return res
      .status(404)
      .json({ ok: false, error: 'Officer not currently on duty or invalid coordinates.' });
  }
  const changed = refreshAcceptedIncidentMetrics(onDutyOfficers);
  changed.forEach((inc) => emitIncidentUpdate(inc));
  broadcastPositions();
  io.to('role:privileged').emit('demo:state', { ...getDemoState(), demoMode: config.demoMode });
  return res.json({ ok: true, officer: updated });
});

app.post('/api/demo/clear-overrides', requireControlRoom, (_req, res) => {
  const state = clearManualOverrides(onDutyOfficers);
  broadcastPositions();
  io.to('role:privileged').emit('demo:state', { ...state, demoMode: config.demoMode });
  res.json({ ok: true, ...state });
});

app.post('/api/demo/fake-sos', requireControlRoom, (req, res) => {
  let lat = Number(req.body?.lat);
  let lng = Number(req.body?.lng);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    const firstOfficer = Array.from(onDutyOfficers.values())[0];
    const base = firstOfficer || getDemoState().center;
    lat = base.lat + (Math.random() - 0.5) * 0.006;
    lng = base.lng + (Math.random() - 0.5) * 0.006;
  }

  const names = ['Asha Kumari', 'Rohan Mehta', 'Sunita Devi', 'Arjun Kumar'];
  const citizenName =
    String(req.body?.citizenName || '').trim() ||
    `${names[Math.floor(Math.random() * names.length)]} (DEMO)`;
  const citizenPhone =
    String(req.body?.citizenPhone || '').replace(/\D/g, '') ||
    `98765${Math.floor(10000 + Math.random() * 89999)}`;

  const incident = createIncident({
    citizenName,
    citizenPhone,
    lat,
    lng,
    accuracy: 10,
    deviceId: 'DEMO-SIM-DEVICE',
    onDutyOfficers,
    isSimulated: true,
  });

  dispatchSosToOfficers(incident);
  res.json({ ok: true, incident });
});

// ---------------- SOCKET.IO ----------------

io.on('connection', (socket) => {
  // Every socket starts with least privilege: 'citizen'
  socket.data.role = 'citizen';

  // Only expose demoMode flag publicly on connect (NEVER police positions unless DEMO_MODE=true)
  socket.emit('demo:state', { demoMode: config.demoMode });
  if (config.demoMode) {
    socket.emit('police:positions', {
      timestamp: Date.now(),
      officers: serializeOnDutyOfficers(),
    });
  }

  socket.on('dashboard:join', (payload = {}, ack) => {
    const key = String(payload.key || '').trim();
    if (!isValidControlKey(key)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Invalid Control Room key.' });
      return;
    }

    socket.data.role = 'dashboard';
    socket.join('role:privileged');
    socket.join('role:dashboard');

    socket.emit('police:positions', {
      timestamp: Date.now(),
      officers: serializeOnDutyOfficers(),
    });
    socket.emit('incidents:snapshot', {
      incidents: getAllIncidents(),
    });
    socket.emit('demo:state', { ...getDemoState(), demoMode: config.demoMode });
    socket.emit('abuse:watch', { records: getAbuseWatchList() });

    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('citizen:register', (payload = {}, ack) => {
    const phone = String(payload.phone || '').replace(/\D/g, '');
    const token = payload.citizenToken;
    if (!/^\d{10}$/.test(phone) || !verifyCitizenToken(phone, token)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Invalid citizen session token.' });
      return;
    }

    socket.data.role = 'citizen';
    socket.data.citizenPhone = phone;
    socket.join(`citizen:${phone}`);

    // Restore ONLY this citizen's own active incident (sanitized)
    const mine = getAllIncidents().find(
      (inc) => inc.citizenPhone === phone && inc.status !== 'RESOLVED'
    );
    if (mine) {
      socket.emit('incidents:snapshot', {
        incidents: [sanitizeIncidentForCitizen(mine, { demoMode: config.demoMode })],
      });
    } else {
      socket.emit('incidents:snapshot', { incidents: [] });
    }

    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('citizen:position', (payload = {}, ack) => {
    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Invalid coordinates.' });
      return;
    }

    const reqPhone = String(payload.phone || socket.data.citizenPhone || '').replace(/\D/g, '');
    if (payload.citizenToken) {
      if (!/^\d{10}$/.test(reqPhone) || !verifyCitizenToken(reqPhone, payload.citizenToken)) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Invalid session token.' });
        return;
      }
      socket.data.citizenPhone = reqPhone;
      socket.join(`citizen:${reqPhone}`);
    }

    activeCitizens.set(socket.id, {
      phone: socket.data.citizenPhone || reqPhone || null,
      lat,
      lng,
      updatedAt: Date.now(),
    });
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('police:register', (payload = {}) => {
    const policeId = String(payload.policeId || '').trim().toUpperCase();
    if (!findAuthorizedOfficer(policeId)) return;

    socket.data.role = 'police';
    socket.data.policeId = policeId;
    socket.join('role:privileged');
    socket.join(`police:${policeId}`);

    socket.emit('police:positions', {
      timestamp: Date.now(),
      officers: serializeOnDutyOfficers(),
    });

    const pending = getPendingAlertsForOfficer(policeId);
    if (pending.length > 0) {
      socket.emit('police:pending-alerts', pending);
    }
  });

  socket.on('police:position', (payload = {}, ack) => {
    const policeId = String(payload.policeId || '').trim().toUpperCase();
    const authorized = findAuthorizedOfficer(policeId);
    if (!authorized) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized Police ID' });
      return;
    }

    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Invalid coordinates' });
      return;
    }

    socket.data.role = 'police';
    socket.data.policeId = policeId;
    socket.join('role:privileged');
    socket.join(`police:${policeId}`);

    const locked = isPositionLocked(policeId) ? getLockedPosition(policeId) : null;
    const finalLat = locked ? locked.lat : lat;
    const finalLng = locked ? locked.lng : lng;

    const existing = onDutyOfficers.get(policeId);
    const officer = {
      policeId,
      name: String(payload.name || '').trim() || existing?.name || authorized.defaultName,
      lat: finalLat,
      lng: finalLng,
      accuracy: Number.isFinite(Number(payload.accuracy)) ? Math.round(Number(payload.accuracy)) : null,
      batteryLevel: Number.isFinite(Number(payload.batteryLevel))
        ? Math.round(Number(payload.batteryLevel))
        : existing?.batteryLevel ?? null,
      deviceModel:
        typeof payload.deviceModel === 'string' && payload.deviceModel.trim()
          ? payload.deviceModel.trim()
          : existing?.deviceModel || null,
      lastUpdate: Date.now(),
      socketId: socket.id,
      isSimulated: false,
      isManualOverride: Boolean(locked),
    };

    onDutyOfficers.set(policeId, officer);

    const changed = refreshAcceptedIncidentMetrics(onDutyOfficers);
    changed.forEach((inc) => emitIncidentUpdate(inc));

    if (typeof ack === 'function') ack({ ok: true, officer });
  });

  socket.on('police:duty-stop', (payload = {}, ack) => {
    if (socket.data.role !== 'police' && socket.data.role !== 'dashboard') {
      if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized' });
      return;
    }
    const policeId = String(payload.policeId || socket.data.policeId || '').trim().toUpperCase();
    if (policeId && onDutyOfficers.has(policeId)) {
      const existing = onDutyOfficers.get(policeId);
      if (!existing?.isSimulated) {
        onDutyOfficers.delete(policeId);
        broadcastPositions();
      }
    }
    if (typeof ack === 'function') ack({ ok: true });
  });

  socket.on('citizen:sos', (payload = {}, ack) => {
    const citizenName = String(payload.citizenName || '').trim();
    const citizenPhone = String(payload.citizenPhone || '').replace(/\D/g, '');
    const deviceId = payload.deviceId ? String(payload.deviceId).trim() : null;
    const lat = Number(payload.lat);
    const lng = Number(payload.lng);

    if (citizenName.length < 2 || !/^\d{10}$/.test(citizenPhone)) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Valid name and 10-digit mobile number are required.' });
      }
      return;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Waiting for GPS location before sending SOS.' });
      }
      return;
    }

    // Enforce citizen token if session registered or verify passed token
    if (payload.citizenToken && !verifyCitizenToken(citizenPhone, payload.citizenToken)) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: 'Invalid session token. Please sign in again.' });
      }
      return;
    }

    socket.data.citizenPhone = citizenPhone;
    socket.join(`citizen:${citizenPhone}`);

    const abuseEval = evaluateAndRecordSosAttempt({
      phone: citizenPhone,
      deviceId,
      citizenName,
    });

    if (!abuseEval.allowed) {
      if (typeof ack === 'function') {
        ack({ ok: false, error: abuseEval.error, code: abuseEval.code });
      }
      return;
    }

    const incident = createIncident({
      citizenName,
      citizenPhone,
      lat,
      lng,
      accuracy: payload.accuracy,
      deviceId,
      callbackRequired: abuseEval.callbackRequired,
      riskScore: abuseEval.riskScore,
      onDutyOfficers,
      isSimulated: false,
      citizenSocketId: socket.id,
    });

    dispatchSosToOfficers(incident);
    notifyNearbyCitizens(incident, socket.id);
    emitAbuseWatch();

    if (typeof ack === 'function') {
      ack({
        ok: true,
        incident: sanitizeIncidentForCitizen(incident, { demoMode: config.demoMode }),
        remaining10m: abuseEval.remaining10m,
        remaining24h: abuseEval.remaining24h,
      });
    }
  });

  socket.on('citizen:sos-location', (payload = {}, ack) => {
    const existingInc = getIncidentById(payload.incidentId);
    if (
      !existingInc ||
      existingInc.status === 'RESOLVED' ||
      (socket.data.citizenPhone && existingInc.citizenPhone !== socket.data.citizenPhone)
    ) {
      if (typeof ack === 'function') ack({ active: false });
      return;
    }

    const incident = updateIncidentCitizenPosition(
      payload.incidentId,
      payload.lat,
      payload.lng,
      payload.accuracy
    );
    if (!incident) {
      if (typeof ack === 'function') ack({ active: false });
      return;
    }

    if (incident.acceptedBy?.policeId) {
      const officer = onDutyOfficers.get(incident.acceptedBy.policeId);
      if (officer) {
        const dist = haversineMeters(incident.lat, incident.lng, officer.lat, officer.lng);
        incident.acceptedBy.distanceMeters = dist;
        incident.acceptedBy.distanceText = formatDistance(dist);
        incident.acceptedBy.etaMinutes = computeEtaMinutes(dist, config.policeSpeedKmh);
        incident.acceptedBy.officerLat = officer.lat;
        incident.acceptedBy.officerLng = officer.lng;
      }
    } else if (Array.isArray(incident.notifiedOfficers)) {
      for (const entry of incident.notifiedOfficers) {
        const officer = onDutyOfficers.get(entry.policeId);
        if (officer) {
          const dist = haversineMeters(incident.lat, incident.lng, officer.lat, officer.lng);
          entry.distanceMeters = dist;
          entry.distanceText = formatDistance(dist);
          entry.etaMinutes = computeEtaMinutes(dist, config.policeSpeedKmh);
          entry.officerLat = officer.lat;
          entry.officerLng = officer.lng;
        }
      }
    }

    // Location updates on an active SOS go ONLY to Police & Dashboard (no need to bounce to Citizen)
    io.to('role:privileged').emit('incident:update', incident);
    if (typeof ack === 'function') ack({ active: true });
  });

  socket.on('citizen:cancel-request', (payload = {}, ack) => {
    const incidentId = payload.incidentId;
    const deviceId = payload.deviceId ? String(payload.deviceId).trim() : null;

    const existing = getIncidentById(incidentId);
    if (!existing) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Incident not found.' });
      return;
    }
    if (existing.status === 'RESOLVED') {
      if (typeof ack === 'function') ack({ ok: false, error: 'Incident is already closed.' });
      return;
    }

    if (payload.citizenToken && !verifyCitizenToken(existing.citizenPhone, payload.citizenToken)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Invalid session token.' });
      return;
    }
    if (socket.data.citizenPhone && socket.data.citizenPhone !== existing.citizenPhone) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized cancel request.' });
      return;
    }

    const result = requestCitizenCancel({
      incidentId,
      deviceId: deviceId || existing.deviceId,
    });
    if (!result.ok) {
      if (typeof ack === 'function') ack(result);
      return;
    }

    recordCancelRequestAbuse({
      phone: existing.citizenPhone,
      deviceId: deviceId || existing.deviceId,
      incidentCreatedAt: existing.createdAt,
    });
    emitAbuseWatch();
    emitIncidentUpdate(result.incident);

    if (typeof ack === 'function') {
      ack({
        ok: true,
        incident: sanitizeIncidentForCitizen(result.incident, { demoMode: config.demoMode }),
      });
    }
  });

  socket.on('police:accept', (payload = {}, ack) => {
    const policeId = String(payload.policeId || '').trim().toUpperCase();
    const isAuthorizedReal = Boolean(findAuthorizedOfficer(policeId));
    const isDashboardSim =
      socket.data.role === 'dashboard' && Boolean(onDutyOfficers.get(policeId)?.isSimulated);

    if (!isAuthorizedReal && !isDashboardSim) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized Police ID.' });
      return;
    }
    if (isAuthorizedReal && socket.data.role !== 'dashboard') {
      socket.data.role = 'police';
      socket.data.policeId = policeId;
      socket.join('role:privileged');
      socket.join(`police:${policeId}`);
    }

    const officer = onDutyOfficers.get(policeId) || {
      policeId,
      name: findAuthorizedOfficer(policeId)?.defaultName || policeId,
    };

    const result = acceptIncident({
      incidentId: payload.incidentId,
      policeId,
      officer,
    });
    if (!result.ok) {
      if (typeof ack === 'function') ack(result);
      return;
    }

    emitIncidentUpdate(result.incident);
    emitNearbyCitizenUpdate(result.incident, 'DISPATCHED');
    if (typeof ack === 'function') ack({ ok: true, incident: result.incident });
  });

  socket.on('police:decline', (payload = {}, ack) => {
    const policeId = String(payload.policeId || '').trim().toUpperCase();
    if (!findAuthorizedOfficer(policeId)) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Unauthorized Police ID.' });
      return;
    }

    const officer = onDutyOfficers.get(policeId);
    const officerName = officer?.name || findAuthorizedOfficer(policeId)?.defaultName || policeId;

    const result = declineIncident({
      incidentId: payload.incidentId,
      policeId,
      officerName,
    });
    if (!result.ok) {
      if (typeof ack === 'function') ack(result);
      return;
    }

    emitIncidentUpdate(result.incident);
    if (typeof ack === 'function') ack({ ok: true, incident: result.incident });
  });

  socket.on('incident:resolve', (payload = {}, ack) => {
    // Server-enforced: ONLY police or control room may close an incident!
    if (socket.data.role !== 'police' && socket.data.role !== 'dashboard') {
      if (typeof ack === 'function') {
        ack({
          ok: false,
          error: 'Unauthorized: only a police officer or control room may close an incident.',
        });
      }
      return;
    }

    const { incidentId, resolvedBy, closingReason, closingNote } = payload;
    const result = resolveIncident({
      incidentId,
      resolvedBy: resolvedBy || socket.data.policeId || 'Control Room',
      closingReason,
      closingNote,
    });
    if (!result.ok) {
      if (typeof ack === 'function') ack(result);
      return;
    }

    emitIncidentUpdate(result.incident);
    emitNearbyCitizenUpdate(result.incident, 'RESOLVED');
    if (typeof ack === 'function') ack({ ok: true, incident: result.incident });
  });

  socket.on('disconnect', () => {
    activeCitizens.delete(socket.id);
    for (const sockSet of nearbyCitizenAlerts.values()) {
      sockSet.delete(socket.id);
    }
  });

  socket.on('demo:override-position', (payload = {}, ack) => {
    if (socket.data.role !== 'dashboard') {
      if (typeof ack === 'function') ack({ ok: false, error: 'Control Room authorization required.' });
      return;
    }
    const updated = overrideOfficerPosition(payload, onDutyOfficers);
    if (!updated) {
      if (typeof ack === 'function') ack({ ok: false, error: 'Unable to override position' });
      return;
    }
    const changed = refreshAcceptedIncidentMetrics(onDutyOfficers);
    changed.forEach((inc) => emitIncidentUpdate(inc));
    broadcastPositions();
    if (typeof ack === 'function') ack({ ok: true, officer: updated });
  });
});

// ---------------- 1-SECOND BROADCAST & STALE CLEANUP ----------------

setInterval(() => {
  const now = Date.now();

  stepSimulatedOfficers(onDutyOfficers);

  for (const [policeId, officer] of onDutyOfficers.entries()) {
    if (!officer.isSimulated && now - officer.lastUpdate > config.officerTimeoutMs) {
      onDutyOfficers.delete(policeId);
      console.log(`[duty] Marked ${policeId} offline (no update for ${config.officerTimeoutMs}ms)`);
    }
  }

  const changedIncidents = refreshAcceptedIncidentMetrics(onDutyOfficers);
  for (const inc of changedIncidents) {
    emitIncidentUpdate(inc);
  }

  broadcastPositions();
}, 1000);

// ---------------- STATIC FRONTEND + SPA FALLBACK ----------------

if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR, { maxAge: '1h' }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
      return next();
    }
    return res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res
      .status(200)
      .send('SurakshaNet server is running. Build the frontend first with: npm run build');
  });
}

httpServer.listen(config.port, '0.0.0.0', () => {
  console.log(`SurakshaNet server listening on http://localhost:${config.port}`);
  console.log(
    `Config: DEMO_MODE=${config.demoMode} | RADIUS_KM=${config.radiusKm}km | SPEED=${config.policeSpeedKmh}km/h | TIMEOUT=${config.officerTimeoutMs}ms`
  );
});
