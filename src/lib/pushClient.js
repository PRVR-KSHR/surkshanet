import { apiFetch } from './serverConfig';

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch (err) {
    console.warn('[pwa] Service worker registration failed:', err);
    return null;
  }
}

export function isStandalonePwa() {
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

/**
 * Subscribe an officer's browser/PWA to Web Push and register with the server.
 * Returns { status: 'subscribed' | 'denied' | 'unsupported' | 'disabled' | 'error', message }
 */
export async function subscribePoliceWebPush(policeId) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    return {
      status: 'unsupported',
      message: isIos && !isStandalonePwa()
        ? 'On iPhone, tap Share -> Add to Home Screen first for background push.'
        : 'Web Push not supported in this browser.',
    };
  }

  try {
    const keyRes = await apiFetch('/api/push/vapid-public-key');
    const keyData = await keyRes.json();
    if (!keyData?.enabled || !keyData?.publicKey) {
      return {
        status: 'disabled',
        message: 'Server VAPID keys not set yet (run npm run generate-vapid).',
      };
    }

    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();

    if (permission !== 'granted') {
      return {
        status: 'denied',
        message: 'Notification permission denied. Allow notifications in browser settings.',
      };
    }

    const registration = (await navigator.serviceWorker.ready) || (await registerServiceWorker());
    if (!registration) {
      return { status: 'error', message: 'Service Worker not ready.' };
    }

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
      });
    }

    const saveRes = await apiFetch('/api/police/push-subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ policeId, subscription }),
    });
    const saveData = await saveRes.json();
    if (!saveRes.ok || !saveData.ok) {
      return { status: 'error', message: saveData?.error || 'Server rejected subscription.' };
    }

    return { status: 'subscribed', message: 'Background push notifications active.' };
  } catch (err) {
    return { status: 'error', message: err?.message || 'Push subscription failed.' };
  }
}
