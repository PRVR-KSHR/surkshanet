import { Capacitor } from '@capacitor/core';
import { Device } from '@capacitor/device';

const DEVICE_ID_KEY = 'surakshanet_device_id';

let cachedDeviceId = null;

export async function getOrCreateDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;

  if (Capacitor.isNativePlatform()) {
    try {
      const res = await Device.getId();
      if (res?.identifier) {
        cachedDeviceId = `DEV-${String(res.identifier).slice(0, 12).toUpperCase()}`;
        return cachedDeviceId;
      }
    } catch {
      // fallback below
    }
  }

  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) {
      cachedDeviceId = existing;
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()
        : `${Date.now().toString(36).toUpperCase()}${Math.floor(1000 + Math.random() * 9000)}`;
    const created = `DEV-${randomPart}`;
    localStorage.setItem(DEVICE_ID_KEY, created);
    cachedDeviceId = created;
    return created;
  } catch {
    cachedDeviceId = `DEV-${Date.now().toString(36).toUpperCase()}`;
    return cachedDeviceId;
  }
}
