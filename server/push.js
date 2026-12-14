import webPush from 'web-push';
import { config } from './config.js';
import { loadSubscriptions, saveSubscriptions } from './storage.js';

let pushReady = false;
const subscriptions = loadSubscriptions(); // { [policeId]: PushSubscription }

export function initWebPush() {
  if (config.vapidPublicKey && config.vapidPrivateKey) {
    try {
      webPush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
      pushReady = true;
      console.log('[push] Web Push initialized with VAPID keys.');
    } catch (err) {
      pushReady = false;
      console.warn('[push] Failed to initialize VAPID details:', err.message);
    }
  } else {
    pushReady = false;
    console.warn('[push] VAPID keys missing in .env — Web Push disabled until `npm run generate-vapid` is run.');
  }
}

export function isPushEnabled() {
  return pushReady;
}

export function getPublicVapidKey() {
  return config.vapidPublicKey || '';
}

export function registerOfficerSubscription(policeId, subscription) {
  if (!policeId || !subscription || !subscription.endpoint) {
    return false;
  }
  const id = policeId.trim().toUpperCase();
  subscriptions[id] = subscription;
  saveSubscriptions(subscriptions);
  return true;
}

export function removeOfficerSubscription(policeId) {
  const id = policeId.trim().toUpperCase();
  if (subscriptions[id]) {
    delete subscriptions[id];
    saveSubscriptions(subscriptions);
  }
}

export function getSubscribedOfficerIds() {
  return Object.keys(subscriptions);
}

export async function sendPushToOfficers(notifiedOfficers, incident) {
  if (!pushReady || !Array.isArray(notifiedOfficers) || notifiedOfficers.length === 0) {
    return { sent: 0, failed: 0 };
  }

  let sent = 0;
  let failed = 0;
  let mutated = false;

  await Promise.all(
    notifiedOfficers.map(async (entry) => {
      const sub = subscriptions[entry.policeId];
      if (!sub) return;

      const payload = JSON.stringify({
        title: `🚨 SOS ALERT · ${incident.citizenName}`,
        body: `${entry.distanceText} away (ETA ${entry.etaMinutes} min) · Call ${incident.citizenPhone}`,
        incidentId: incident.id,
        policeId: entry.policeId,
        url: `/police?incident=${encodeURIComponent(incident.id)}`,
        tag: `sos-${incident.id}`,
      });

      try {
        await webPush.sendNotification(sub, payload, {
          TTL: 120,
          urgency: 'high',
        });
        sent += 1;
      } catch (err) {
        failed += 1;
        // 404 or 410 means subscription is expired/unsubscribed
        if (err.statusCode === 404 || err.statusCode === 410) {
          delete subscriptions[entry.policeId];
          mutated = true;
        }
        console.warn(`[push] Failed to notify ${entry.policeId}:`, err.statusCode || err.message);
      }
    })
  );

  if (mutated) {
    saveSubscriptions(subscriptions);
  }

  return { sent, failed };
}
