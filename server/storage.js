import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');

const POLICE_FILE = path.join(DATA_DIR, 'police.json');
const INCIDENTS_FILE = path.join(DATA_DIR, 'incidents.json');
const SUBSCRIPTIONS_FILE = path.join(DATA_DIR, 'subscriptions.json');
const CITIZENS_FILE = path.join(DATA_DIR, 'citizens.json');
const ABUSE_FILE = path.join(DATA_DIR, 'abuse.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch (err) {
    console.error(`[storage] Failed reading ${filePath}:`, err.message);
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  if (process.env.SURAKSHANET_NO_PERSIST === '1') return;
  ensureDataDir();
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function loadPoliceRoster() {
  return readJsonSafe(POLICE_FILE, []);
}

export function findAuthorizedOfficer(policeId) {
  if (!policeId || typeof policeId !== 'string') return null;
  const normalized = policeId.trim().toUpperCase();
  const roster = loadPoliceRoster();
  return roster.find((p) => p.active !== false && p.policeId.toUpperCase() === normalized) || null;
}

export function loadIncidents() {
  if (process.env.SURAKSHANET_NO_PERSIST === '1') return [];
  return readJsonSafe(INCIDENTS_FILE, []);
}

export function saveIncidents(incidents) {
  writeJsonAtomic(INCIDENTS_FILE, incidents);
}

export function loadSubscriptions() {
  return readJsonSafe(SUBSCRIPTIONS_FILE, {});
}

export function saveSubscriptions(subscriptionsMap) {
  writeJsonAtomic(SUBSCRIPTIONS_FILE, subscriptionsMap);
}

export function loadCitizens() {
  if (process.env.SURAKSHANET_NO_PERSIST === '1') return {};
  return readJsonSafe(CITIZENS_FILE, {});
}

export function saveCitizens(citizensMap) {
  writeJsonAtomic(CITIZENS_FILE, citizensMap);
}

export function loadAbuseState() {
  if (process.env.SURAKSHANET_NO_PERSIST === '1') return { citizens: {}, devices: {} };
  return readJsonSafe(ABUSE_FILE, { citizens: {}, devices: {} });
}

export function saveAbuseState(abuseState) {
  writeJsonAtomic(ABUSE_FILE, abuseState);
}
