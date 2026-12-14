import { config } from './config.js';
import { loadAbuseState, saveAbuseState } from './storage.js';

const state = loadAbuseState();
if (!state.citizens) state.citizens = {};
if (!state.devices) state.devices = {};

function makeRecord(id, type) {
  return {
    id,
    type, // 'citizen' | 'device'
    totalSos: 0,
    cancelRequestedCount: 0,
    cancelWithin60sCount: 0,
    repeatedAfterCancelCount: 0,
    associatedIds: [], // deviceIds for citizen, phones for device
    multiAccountDevice: false,
    lastIncidentHadCancelVerify: false,
    sosTimestamps: [],
    riskScore: 0,
    flagged: false,
    callbackRequired: false,
    throttledUntil: null,
    blocked: false,
    action: 'NONE', // NONE | THROTTLED | CALLBACK_REQUIRED | BLOCKED
    auditLog: [],
    updatedAt: Date.now(),
  };
}

function getOrCreateCitizen(phone) {
  const key = String(phone || '').replace(/\D/g, '');
  if (!state.citizens[key]) {
    state.citizens[key] = makeRecord(key, 'citizen');
  }
  return state.citizens[key];
}

function getOrCreateDevice(deviceId) {
  const key = String(deviceId || '').trim();
  if (!key) return null;
  if (!state.devices[key]) {
    state.devices[key] = makeRecord(key, 'device');
  }
  return state.devices[key];
}

function computeRiskScore(rec) {
  let score = 0;
  score += Math.min(20, rec.totalSos * 5);
  score += rec.cancelRequestedCount * 15;
  score += rec.cancelWithin60sCount * 25;
  score += rec.repeatedAfterCancelCount * 20;
  if (rec.type === 'device' && rec.associatedIds.length > 1) {
    score += 25 + (rec.associatedIds.length - 2) * 10;
  }
  if (rec.type === 'citizen' && rec.multiAccountDevice) {
    score += 20;
  }
  rec.riskScore = Math.min(100, score);

  if (rec.riskScore >= 40) {
    rec.flagged = true;
    rec.callbackRequired = true;
    if (rec.action === 'NONE') {
      rec.action = 'CALLBACK_REQUIRED';
    }
  }
  return rec.riskScore;
}

function pruneTimestamps(rec, now) {
  const dayStart = now - config.sosDailyWindowMs;
  rec.sosTimestamps = (rec.sosTimestamps || []).filter((ts) => ts >= dayStart);
}

function checkLimitsForRecord(rec, now) {
  if (!rec) return { allowed: true };
  if (rec.blocked) {
    return {
      allowed: false,
      code: 'BLOCKED',
      error: 'SOS blocked due to misuse flag. Contact Control Room.',
    };
  }
  if (rec.throttledUntil && rec.throttledUntil > now) {
    const mins = Math.ceil((rec.throttledUntil - now) / 60000);
    return {
      allowed: false,
      code: 'THROTTLED',
      error: `Cooldown active (${mins} min remaining) due to repeated SOS/cancel pattern.`,
    };
  }

  pruneTimestamps(rec, now);
  const tenMinStart = now - config.sosRateLimitWindowMs;
  const last10m = rec.sosTimestamps.filter((ts) => ts >= tenMinStart);
  if (last10m.length >= config.sosRateLimitCount) {
    const waitMin = Math.ceil((last10m[0] + config.sosRateLimitWindowMs - now) / 60000);
    return {
      allowed: false,
      code: 'RATE_LIMIT_10M',
      error: `SOS rate limit reached (max 3 in 10 minutes). Try again in ${waitMin} min.`,
    };
  }

  if (rec.sosTimestamps.length >= config.sosDailyLimitCount) {
    return {
      allowed: false,
      code: 'RATE_LIMIT_24H',
      error: `Daily SOS limit reached (max ${config.sosDailyLimitCount} per 24 hours).`,
    };
  }

  return { allowed: true };
}

export function evaluateAndRecordSosAttempt({ phone, deviceId = null, citizenName = '' }) {
  const now = Date.now();
  const cRec = getOrCreateCitizen(phone);
  const dRec = getOrCreateDevice(deviceId);

  if (citizenName) cRec.name = citizenName;

  // Enforce limits on BOTH citizen phone and deviceId
  const cCheck = checkLimitsForRecord(cRec, now);
  if (!cCheck.allowed) return cCheck;
  const dCheck = checkLimitsForRecord(dRec, now);
  if (!dCheck.allowed) return dCheck;

  // Link accounts <-> device
  if (dRec) {
    if (!cRec.associatedIds.includes(dRec.id)) cRec.associatedIds.push(dRec.id);
    if (!dRec.associatedIds.includes(cRec.id)) dRec.associatedIds.push(cRec.id);
    if (dRec.associatedIds.length > 1) {
      dRec.multiAccountDevice = true;
      // Mark all citizens sharing this device
      for (const linkedPhone of dRec.associatedIds) {
        const linked = getOrCreateCitizen(linkedPhone);
        linked.multiAccountDevice = true;
        computeRiskScore(linked);
      }
    }
  }

  // Track SOS attempt & repeat-after-cancel
  cRec.sosTimestamps.push(now);
  cRec.totalSos += 1;
  if (cRec.lastIncidentHadCancelVerify) {
    cRec.repeatedAfterCancelCount += 1;
  }
  cRec.updatedAt = now;
  computeRiskScore(cRec);

  if (dRec) {
    dRec.sosTimestamps.push(now);
    dRec.totalSos += 1;
    if (dRec.lastIncidentHadCancelVerify) {
      dRec.repeatedAfterCancelCount += 1;
    }
    dRec.updatedAt = now;
    computeRiskScore(dRec);
  }

  saveAbuseState(state);

  const combinedScore = Math.max(cRec.riskScore, dRec?.riskScore || 0);
  const callbackRequired = Boolean(cRec.callbackRequired || dRec?.callbackRequired);
  const flagged = Boolean(cRec.flagged || dRec?.flagged);

  return {
    allowed: true,
    riskScore: combinedScore,
    flagged,
    callbackRequired,
    remaining10m:
      config.sosRateLimitCount -
      cRec.sosTimestamps.filter((t) => t >= now - config.sosRateLimitWindowMs).length,
    remaining24h: config.sosDailyLimitCount - cRec.sosTimestamps.length,
  };
}

export function recordCancelRequestAbuse({ phone, deviceId = null, incidentCreatedAt }) {
  const now = Date.now();
  const cRec = getOrCreateCitizen(phone);
  const dRec = getOrCreateDevice(deviceId);
  const within60s = Number.isFinite(incidentCreatedAt) && now - incidentCreatedAt <= 60000;

  for (const rec of [cRec, dRec].filter(Boolean)) {
    rec.cancelRequestedCount += 1;
    if (within60s) {
      rec.cancelWithin60sCount += 1;
    }
    rec.lastIncidentHadCancelVerify = true;
    rec.updatedAt = now;
    computeRiskScore(rec);

    // Auto-throttle 15 minutes when risk score reaches >= 70
    if (rec.riskScore >= 70 && !rec.blocked) {
      rec.action = 'THROTTLED';
      rec.throttledUntil = now + config.abuseCooldownMs;
      rec.auditLog.push({
        at: now,
        message: `Auto-throttled 15 min (risk score ${rec.riskScore})`,
      });
    }
  }

  saveAbuseState(state);
  return {
    citizenRecord: cRec,
    deviceRecord: dRec,
  };
}

export function applyAbuseControlAction({ targetType, targetId, action, operator = 'Control Room' }) {
  const now = Date.now();
  const cleanId =
    targetType === 'citizen'
      ? String(targetId || '').replace(/\D/g, '')
      : String(targetId || '').trim();
  const rec =
    targetType === 'device' ? state.devices[cleanId] : state.citizens[cleanId];

  if (!rec) {
    return { ok: false, error: 'Target user/device not found in abuse tracker.' };
  }

  if (action === 'throttle') {
    rec.flagged = true;
    rec.action = 'THROTTLED';
    rec.throttledUntil = now + config.abuseCooldownMs;
    rec.auditLog.push({ at: now, message: `Throttled 15 min by ${operator}` });
  } else if (action === 'require_callback') {
    rec.flagged = true;
    rec.callbackRequired = true;
    if (!rec.blocked) rec.action = 'CALLBACK_REQUIRED';
    rec.auditLog.push({ at: now, message: `Callback verification required by ${operator}` });
  } else if (action === 'block') {
    rec.flagged = true;
    rec.blocked = true;
    rec.action = 'BLOCKED';
    rec.auditLog.push({ at: now, message: `Blocked by ${operator}` });
  } else if (action === 'unblock') {
    rec.blocked = false;
    rec.throttledUntil = null;
    rec.action = rec.callbackRequired ? 'CALLBACK_REQUIRED' : 'NONE';
    rec.auditLog.push({ at: now, message: `Unblocked by ${operator}` });
  } else {
    return { ok: false, error: 'Invalid abuse control action.' };
  }

  rec.updatedAt = now;
  saveAbuseState(state);
  return { ok: true, record: rec };
}

export function getAbuseWatchList() {
  const all = [
    ...Object.values(state.citizens),
    ...Object.values(state.devices),
  ];
  return all
    .filter((r) => r.flagged || r.riskScore > 0 || r.blocked || r.throttledUntil)
    .sort((a, b) => b.riskScore - a.riskScore || b.updatedAt - a.updatedAt);
}
