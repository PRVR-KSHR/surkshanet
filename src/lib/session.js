const CITIZEN_KEY = 'surakshanet_citizen_session';
const POLICE_KEY = 'surakshanet_police_session';
const CONTROL_KEY = 'surakshanet_control_key';

export function getCitizenSession() {
  try {
    const raw = localStorage.getItem(CITIZEN_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveCitizenSession(session) {
  localStorage.setItem(CITIZEN_KEY, JSON.stringify(session));
}

export function clearCitizenSession() {
  localStorage.removeItem(CITIZEN_KEY);
}

export function getPoliceSession() {
  try {
    const raw = localStorage.getItem(POLICE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function savePoliceSession(session) {
  localStorage.setItem(POLICE_KEY, JSON.stringify(session));
}

export function clearPoliceSession() {
  localStorage.removeItem(POLICE_KEY);
}

export function getControlRoomKey() {
  try {
    return localStorage.getItem(CONTROL_KEY) || '';
  } catch {
    return '';
  }
}

export function saveControlRoomKey(key) {
  localStorage.setItem(CONTROL_KEY, String(key || '').trim());
}

export function clearControlRoomKey() {
  localStorage.removeItem(CONTROL_KEY);
}
