import dotenv from 'dotenv';

dotenv.config();

export const config = {
  port: Number(process.env.PORT) || 3000,
  radiusKm: Number(process.env.RADIUS_KM) || 5,
  citizenAlertRadiusKm:
    Number(process.env.CITIZEN_ALERT_RADIUS_KM) || Number(process.env.RADIUS_KM) || 5,
  citizenPositionTimeoutMs: 5 * 60 * 1000,
  policeSpeedKmh: Number(process.env.POLICE_SPEED_KMH) || 25,
  officerTimeoutMs: Number(process.env.OFFICER_TIMEOUT_MS) || 15000,
  demoMode: String(process.env.DEMO_MODE || 'false').toLowerCase() === 'true',
  controlRoomKey: (process.env.CONTROL_ROOM_KEY || 'CTRL-112').trim(),
  vapidPublicKey: (process.env.VAPID_PUBLIC_KEY || '').trim(),
  vapidPrivateKey: (process.env.VAPID_PRIVATE_KEY || '').trim(),
  vapidSubject: (process.env.VAPID_SUBJECT || 'mailto:demo@surakshanet.local').trim(),
  sosRateLimitCount: 3,
  sosRateLimitWindowMs: 10 * 60 * 1000,
  sosDailyLimitCount: 6,
  sosDailyWindowMs: 24 * 60 * 60 * 1000,
  abuseCooldownMs: 15 * 60 * 1000,
  defaultCenter: { lat: 25.5941, lng: 85.1376 }, // Patna, Bihar
};
