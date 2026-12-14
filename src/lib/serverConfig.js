import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const SERVER_URL_KEY = 'surakshanet_server_url';
const ENV_SERVER_URL = normalizeServerUrl(import.meta.env.VITE_SERVER_URL || '');

let cachedServerUrl = null;

export function getAppRole() {
  const role = (import.meta.env.VITE_APP_ROLE || '').trim().toLowerCase();
  if (role === 'citizen' || role === 'police') return role;
  return '';
}

export function isNativeApp() {
  return Capacitor.isNativePlatform();
}

export function requiresServerSetup() {
  return isNativeApp() || Boolean(getAppRole());
}

export function getEnvServerUrl() {
  return ENV_SERVER_URL;
}

export function normalizeServerUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  // Remove trailing slashes
  return trimmed.replace(/\/+$/, '');
}

export function readQueryServerParam() {
  try {
    const params = new URLSearchParams(window.location.search);
    const param = normalizeServerUrl(params.get('server') || params.get('backend') || '');
    if (/^https?:\/\/[^/\s]+/i.test(param)) {
      return param;
    }
  } catch {
    // ignore
  }
  return '';
}

export function getServerBaseUrl() {
  if (cachedServerUrl) {
    return cachedServerUrl;
  }
  if (ENV_SERVER_URL) {
    return ENV_SERVER_URL;
  }
  return window.location.origin;
}

export async function probeSameOriginBackend() {
  try {
    const res = await fetch(`${window.location.origin}/api/health`, { method: 'GET' });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return false;
    const data = await res.json();
    return Boolean(data && data.ok === true);
  } catch {
    return false;
  }
}

export async function loadSavedServerUrl() {
  const fromQuery = readQueryServerParam();
  if (fromQuery) {
    await saveServerUrl(fromQuery);
    return fromQuery;
  }

  try {
    const { value } = await Preferences.get({ key: SERVER_URL_KEY });
    const normalized = normalizeServerUrl(value);
    if (normalized) {
      cachedServerUrl = normalized;
      return normalized;
    }
  } catch {
    // Fallback to localStorage if Preferences fails
    try {
      const val = normalizeServerUrl(localStorage.getItem(SERVER_URL_KEY));
      if (val) {
        cachedServerUrl = val;
        return val;
      }
    } catch {
      // ignore
    }
  }
  if (ENV_SERVER_URL) {
    return ENV_SERVER_URL;
  }
  return '';
}

export async function saveServerUrl(rawUrl) {
  const normalized = normalizeServerUrl(rawUrl);
  cachedServerUrl = normalized || null;
  try {
    if (normalized) {
      await Preferences.set({ key: SERVER_URL_KEY, value: normalized });
    } else {
      await Preferences.remove({ key: SERVER_URL_KEY });
    }
  } catch {
    if (normalized) {
      localStorage.setItem(SERVER_URL_KEY, normalized);
    } else {
      localStorage.removeItem(SERVER_URL_KEY);
    }
  }
  return normalized;
}

export function apiFetch(path, options = {}) {
  const base = getServerBaseUrl();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  return fetch(`${base}${cleanPath}`, options);
}

export async function testServerConnection(rawUrl) {
  const normalized = normalizeServerUrl(rawUrl);
  if (!/^https?:\/\/[^/\s]+/i.test(normalized)) {
    return {
      ok: false,
      url: normalized,
      error: 'Enter a valid URL starting with http:// or https:// (e.g. http://192.168.1.10:3000).',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  const start = performance.now();

  try {
    const res = await fetch(`${normalized}/api/health`, {
      method: 'GET',
      signal: controller.signal,
    });
    const latencyMs = Math.round(performance.now() - start);
    if (!res.ok) {
      return {
        ok: false,
        url: normalized,
        error: `Server responded with HTTP ${res.status}.`,
      };
    }
    const data = await res.json();
    if (!data?.ok) {
      return {
        ok: false,
        url: normalized,
        error: 'Unexpected /api/health response from server.',
      };
    }
    return { ok: true, url: normalized, data, latencyMs };
  } catch (err) {
    const msg =
      err?.name === 'AbortError'
        ? 'Connection timed out after 6s. Check IP, Wi-Fi/hotspot, and firewall port 3000.'
        : err?.message || 'Unable to reach server.';
    return { ok: false, url: normalized, error: msg };
  } finally {
    clearTimeout(timeout);
  }
}
