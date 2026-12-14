import { config } from './config.js';
import { getActiveIncidents } from './incidents.js';

const SIM_UNITS = [
  {
    policeId: 'SIM-POL-01',
    name: 'Insp. Aarav Verma (SIM)',
    bearing: 0.4,
    offsetLat: 0.0042,
    offsetLng: 0.0038,
  },
  {
    policeId: 'SIM-POL-02',
    name: 'SI Neha Sharma (SIM)',
    bearing: 2.3,
    offsetLat: -0.0035,
    offsetLng: 0.0052,
  },
  {
    policeId: 'SIM-POL-03',
    name: 'ASI Kabir Das (SIM)',
    bearing: 4.5,
    offsetLat: 0.0021,
    offsetLng: -0.0049,
  },
];

const simState = {
  enabled: false,
  center: { ...config.defaultCenter },
  officers: new Map(), // policeId -> { policeId, name, lat, lng, bearing }
  lockedOverrides: new Map(), // policeId -> { lat, lng, lockedAt }
};

export function getDemoState() {
  return {
    simEnabled: simState.enabled,
    center: simState.center,
    lockedOverrideIds: Array.from(simState.lockedOverrides.keys()),
  };
}

export function setDemoCenter(lat, lng, onDutyOfficers) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) return;
  simState.center = { lat: Number(lat), lng: Number(lng) };

  // Reposition existing simulated officers around the new center
  if (simState.enabled) {
    const now = Date.now();
    SIM_UNITS.forEach((unit) => {
      const latVal = simState.center.lat + unit.offsetLat;
      const lngVal = simState.center.lng + unit.offsetLng;
      const simObj = {
        policeId: unit.policeId,
        name: unit.name,
        lat: latVal,
        lng: lngVal,
        bearing: unit.bearing,
      };
      simState.officers.set(unit.policeId, simObj);
      onDutyOfficers.set(unit.policeId, {
        policeId: unit.policeId,
        name: unit.name,
        lat: latVal,
        lng: lngVal,
        accuracy: 8,
        lastUpdate: now,
        isSimulated: true,
        socketId: null,
      });
    });
  }
}

export function toggleSimulation(enabled, center, onDutyOfficers) {
  if (center && Number.isFinite(Number(center.lat)) && Number.isFinite(Number(center.lng))) {
    simState.center = { lat: Number(center.lat), lng: Number(center.lng) };
  }

  simState.enabled = Boolean(enabled);
  const now = Date.now();

  if (simState.enabled) {
    SIM_UNITS.forEach((unit) => {
      const lat = simState.center.lat + unit.offsetLat;
      const lng = simState.center.lng + unit.offsetLng;
      simState.officers.set(unit.policeId, {
        policeId: unit.policeId,
        name: unit.name,
        lat,
        lng,
        bearing: unit.bearing,
      });
      onDutyOfficers.set(unit.policeId, {
        policeId: unit.policeId,
        name: unit.name,
        lat,
        lng,
        accuracy: 8,
        lastUpdate: now,
        isSimulated: true,
        socketId: null,
      });
    });
  } else {
    SIM_UNITS.forEach((unit) => {
      simState.officers.delete(unit.policeId);
      onDutyOfficers.delete(unit.policeId);
      simState.lockedOverrides.delete(unit.policeId);
    });
  }

  return getDemoState();
}

export function overrideOfficerPosition({ policeId, lat, lng, lock = true }, onDutyOfficers) {
  const id = String(policeId || '').trim().toUpperCase();
  if (!id || !Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    return null;
  }

  const parsedLat = Number(lat);
  const parsedLng = Number(lng);
  const now = Date.now();

  if (simState.officers.has(id)) {
    const sim = simState.officers.get(id);
    sim.lat = parsedLat;
    sim.lng = parsedLng;
  }

  const existing = onDutyOfficers.get(id);
  if (!existing) return null;

  existing.lat = parsedLat;
  existing.lng = parsedLng;
  existing.lastUpdate = now;
  existing.isManualOverride = true;

  if (lock && !existing.isSimulated) {
    simState.lockedOverrides.set(id, { lat: parsedLat, lng: parsedLng, lockedAt: now });
  }

  return existing;
}

export function clearManualOverrides(onDutyOfficers) {
  for (const policeId of simState.lockedOverrides.keys()) {
    const officer = onDutyOfficers.get(policeId);
    if (officer) {
      officer.isManualOverride = false;
    }
  }
  simState.lockedOverrides.clear();
  return getDemoState();
}

export function isPositionLocked(policeId) {
  return simState.lockedOverrides.has(policeId);
}

export function getLockedPosition(policeId) {
  return simState.lockedOverrides.get(policeId) || null;
}

/**
 * Advance simulated officers once per tick.
 * If an officer is assigned to an ACCEPTED incident, glide toward the citizen;
 * otherwise random-walk smoothly around simState.center.
 */
export function stepSimulatedOfficers(onDutyOfficers) {
  if (!simState.enabled) return;

  const now = Date.now();
  const activeIncidents = getActiveIncidents();

  for (const [policeId, sim] of simState.officers.entries()) {
    const assigned = activeIncidents.find(
      (inc) => inc.status === 'ACCEPTED' && inc.acceptedBy?.policeId === policeId
    );

    if (assigned) {
      const dLat = assigned.lat - sim.lat;
      const dLng = assigned.lng - sim.lng;
      const distDeg = Math.hypot(dLat, dLng);
      // Move ~18 metres per second (~0.00016 deg/s) until close
      const stepDeg = 0.00016;
      if (distDeg > 0.0002) {
        sim.lat += (dLat / distDeg) * stepDeg;
        sim.lng += (dLng / distDeg) * stepDeg;
      }
    } else {
      // Smooth random walk biased back toward center if > ~1.5 km away
      sim.bearing += (Math.random() - 0.5) * 0.7;
      const dCenterLat = simState.center.lat - sim.lat;
      const dCenterLng = simState.center.lng - sim.lng;
      const distCenter = Math.hypot(dCenterLat, dCenterLng);
      if (distCenter > 0.012) {
        sim.bearing = Math.atan2(dCenterLng, dCenterLat);
      }

      const speedDeg = 0.00009; // ~10 m/s patrol pace
      sim.lat += Math.cos(sim.bearing) * speedDeg;
      sim.lng += Math.sin(sim.bearing) * speedDeg;
    }

    onDutyOfficers.set(policeId, {
      policeId: sim.policeId,
      name: sim.name,
      lat: Number(sim.lat.toFixed(6)),
      lng: Number(sim.lng.toFixed(6)),
      accuracy: 8,
      lastUpdate: now,
      isSimulated: true,
      socketId: null,
    });
  }
}
