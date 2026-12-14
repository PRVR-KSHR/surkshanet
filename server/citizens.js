import { loadCitizens, saveCitizens } from './storage.js';

const citizens = loadCitizens(); // phone -> { phone, name, deviceIds, createdAt, updatedAt }

export function getCitizenProfile(phone) {
  const key = String(phone || '').replace(/\D/g, '');
  return citizens[key] || null;
}

export function registerOrLoginCitizen({ name, phone, deviceId = null }) {
  const cleanName = String(name || '').trim();
  const cleanPhone = String(phone || '').replace(/\D/g, '');
  const cleanDevice = deviceId ? String(deviceId).trim() : null;

  if (cleanName.length < 2) {
    return { ok: false, error: 'Please enter your name (at least 2 characters).' };
  }
  if (!/^\d{10}$/.test(cleanPhone)) {
    return { ok: false, error: 'Mobile number must be exactly 10 digits.' };
  }

  const existing = citizens[cleanPhone];
  const deviceIds = Array.from(
    new Set([...(existing?.deviceIds || []), ...(cleanDevice ? [cleanDevice] : [])])
  );

  citizens[cleanPhone] = {
    phone: cleanPhone,
    name: cleanName,
    deviceIds,
    createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
  saveCitizens(citizens);

  return {
    ok: true,
    session: {
      role: 'citizen',
      name: cleanName,
      phone: cleanPhone,
      deviceId: cleanDevice,
    },
  };
}
