import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Device } from '@capacitor/device';
import { Geolocation } from '@capacitor/geolocation';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { getAppRole } from './serverConfig';

const BackgroundGeolocation = registerPlugin('BackgroundGeolocation');
const SurakshaDevice = registerPlugin('SurakshaDevice');

export const SOS_CHANNEL_ID = 'suraksha-sos-alarm';
const SOS_NOTIF_ID = 112911;

export function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function isNative() {
  return Capacitor.isNativePlatform();
}

export function isInsecureBrowserContext() {
  return !Capacitor.isNativePlatform() && typeof window !== 'undefined' && !window.isSecureContext;
}

export async function getDeviceTelemetry() {
  if (Capacitor.isNativePlatform()) {
    try {
      const [battery, info] = await Promise.all([
        Device.getBatteryInfo().catch(() => ({})),
        Device.getInfo().catch(() => ({})),
      ]);
      const batteryLevel =
        typeof battery?.batteryLevel === 'number' && battery.batteryLevel >= 0
          ? Math.round(battery.batteryLevel * 100)
          : null;
      const model = [info?.manufacturer, info?.model].filter(Boolean).join(' ').trim() || null;
      return { batteryLevel, deviceModel: model };
    } catch {
      return { batteryLevel: null, deviceModel: null };
    }
  }

  // Optional Chromium Web Battery API
  try {
    if (navigator.getBattery) {
      const b = await navigator.getBattery();
      return {
        batteryLevel: typeof b?.level === 'number' ? Math.round(b.level * 100) : null,
        deviceModel: 'Web Browser',
      };
    }
  } catch {
    // ignore
  }
  return { batteryLevel: null, deviceModel: null };
}

export async function triggerEmergencyHaptics() {
  if (Capacitor.isNativePlatform()) {
    try {
      await Haptics.vibrate({ duration: 550 });
      return;
    } catch {
      // fallback below
    }
  }
  if ('vibrate' in navigator) {
    try {
      navigator.vibrate([500, 200, 500, 200, 800]);
    } catch {
      // ignore
    }
  }
}

export async function triggerHapticImpact(style = 'heavy') {
  if (Capacitor.isNativePlatform()) {
    try {
      await Haptics.impact({
        style: style === 'light' ? ImpactStyle.Light : ImpactStyle.Heavy,
      });
      return;
    } catch {
      // fallback below
    }
  }
  if ('vibrate' in navigator) {
    try {
      navigator.vibrate(style === 'light' ? 25 : [150, 60, 220]);
    } catch {
      // ignore
    }
  }
}

export async function enableKeepAwake(webWakeLockRef) {
  if (Capacitor.isNativePlatform()) {
    try {
      await KeepAwake.keepAwake();
      return true;
    } catch {
      return false;
    }
  }
  if ('wakeLock' in navigator) {
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (webWakeLockRef) webWakeLockRef.current = sentinel;
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function disableKeepAwake(webWakeLockRef) {
  if (Capacitor.isNativePlatform()) {
    try {
      await KeepAwake.allowSleep();
    } catch {
      // ignore
    }
    return;
  }
  if (webWakeLockRef?.current) {
    try {
      await webWakeLockRef.current.release();
    } catch {
      // ignore
    }
    webWakeLockRef.current = null;
  }
}

export function subscribeAppStateChange(handler) {
  if (!Capacitor.isNativePlatform()) {
    const onVis = () => handler(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }

  let listenerHandle = null;
  App.addListener('appStateChange', ({ isActive }) => {
    handler(Boolean(isActive));
  }).then((h) => {
    listenerHandle = h;
  });

  return () => {
    if (listenerHandle) {
      listenerHandle.remove();
    }
  };
}

export async function isAppInForeground() {
  if (!Capacitor.isNativePlatform()) {
    return document.visibilityState === 'visible';
  }
  try {
    const state = await App.getState();
    return Boolean(state?.isActive);
  } catch {
    return document.visibilityState === 'visible';
  }
}

/**
 * Step-by-step permission check & request in proper Android order:
 * 1) Foreground location
 * 2) Notifications (Android 13+)
 */
export async function checkForegroundLocationPermission() {
  if (!Capacitor.isNativePlatform()) return 'granted';
  try {
    const status = await Geolocation.checkPermissions();
    return status.location || status.coarseLocation || 'prompt';
  } catch {
    return 'prompt';
  }
}

export async function requestForegroundLocationPermission() {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const cur = await Geolocation.checkPermissions();
    if (cur.location === 'granted') return true;
    const req = await Geolocation.requestPermissions({ permissions: ['location'] });
    return req.location === 'granted' || req.coarseLocation === 'granted';
  } catch {
    return false;
  }
}

export async function checkNotificationPermission() {
  if (!Capacitor.isNativePlatform()) {
    return typeof Notification !== 'undefined' ? Notification.permission : 'granted';
  }
  try {
    const status = await LocalNotifications.checkPermissions();
    return status.display || 'prompt';
  } catch {
    return 'prompt';
  }
}

export async function requestNotificationPermissionAndChannel() {
  if (!Capacitor.isNativePlatform()) return true;
  try {
    const cur = await LocalNotifications.checkPermissions();
    let granted = cur.display === 'granted';
    if (!granted) {
      const req = await LocalNotifications.requestPermissions();
      granted = req.display === 'granted';
    }
    if (granted && isNativeAndroid()) {
      await LocalNotifications.createChannel({
        id: SOS_CHANNEL_ID,
        name: 'Emergency SOS Alerts',
        description: 'High-priority siren alerts for nearby citizen SOS emergencies',
        importance: 5,
        visibility: 1,
        sound: 'siren.wav',
        vibration: true,
        lights: true,
        lightColor: '#E11D48',
      }).catch(() => {});
    }
    return granted;
  } catch {
    return false;
  }
}

export async function openAppSettings() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await BackgroundGeolocation.openSettings();
  } catch {
    // ignore
  }
}

/**
 * Start native foreground-service background geolocation watcher.
 * Falls back cleanly in browsers.
 */
export async function startNativeBackgroundWatcher(
  {
    backgroundTitle = 'SurakshaNet Live Tracking',
    backgroundMessage = 'Sharing live location',
    distanceFilter = 5,
    requestPermissions = true,
  },
  onLocation,
  onError
) {
  if (!Capacitor.isNativePlatform()) {
    if (isInsecureBrowserContext()) {
      if (onError) {
        onError({
          code: 'INSECURE_ORIGIN',
          message:
            'Mobile browsers block GPS on http:// local IPs. Open the https:// link from starter.bat or tap the map to set your pin.',
        });
      }
      return null;
    }
    if (!('geolocation' in navigator)) {
      if (onError) onError({ code: 'UNSUPPORTED', message: 'Geolocation not supported.' });
      return null;
    }

    let gotHighAccuracy = false;
    // Fast Wi-Fi/cell warm-start so indoor phones appear immediately while high-accuracy GPS locks
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!gotHighAccuracy && pos?.coords) {
          onLocation({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy || 50),
          });
        }
      },
      () => {},
      { enableHighAccuracy: false, maximumAge: 30000, timeout: 8000 }
    );

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        gotHighAccuracy = true;
        onLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => {
        if (onError) onError({ code: 'GPS_ERROR', message: err.message });
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 25000 }
    );
    return { type: 'web', id };
  }

  // First grab an immediate GPS fix so stationary devices don't wait for distanceFilter movement
  Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 })
    .then((pos) => {
      if (pos?.coords) {
        onLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      }
    })
    .catch(() => {});

  const watcherId = await BackgroundGeolocation.addWatcher(
    {
      backgroundTitle,
      backgroundMessage,
      requestPermissions,
      stale: false,
      distanceFilter,
    },
    (location, error) => {
      if (error) {
        if (onError) onError(error);
        return;
      }
      if (location) {
        onLocation({
          lat: location.latitude,
          lng: location.longitude,
          accuracy: Math.round(location.accuracy || 0),
        });
      }
    }
  );

  return { type: 'bg', id: watcherId };
}

export async function stopNativeBackgroundWatcher(handle) {
  if (!handle) return;
  if (handle.type === 'web') {
    if ('geolocation' in navigator) {
      navigator.geolocation.clearWatch(handle.id);
    }
    return;
  }
  if (handle.type === 'bg' && handle.id) {
    try {
      await BackgroundGeolocation.removeWatcher({ id: handle.id });
    } catch {
      // ignore
    }
  }
}

/**
 * Foreground GPS watch (used by Citizen before SOS is active so no background service runs).
 */
export async function startForegroundLocationWatch(onLocation, onError) {
  if (!Capacitor.isNativePlatform()) {
    if (isInsecureBrowserContext()) {
      if (onError) {
        onError(
          'Mobile browsers block GPS on http:// local IPs. Open the https:// link from starter.bat or tap the map to set your location.'
        );
      }
      return null;
    }
    if (!('geolocation' in navigator)) {
      if (onError) onError('Geolocation is not supported on this browser.');
      return null;
    }

    let gotHighAccuracy = false;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (!gotHighAccuracy && pos?.coords) {
          onLocation({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy || 50),
          });
        }
      },
      () => {},
      { enableHighAccuracy: false, maximumAge: 30000, timeout: 8000 }
    );

    const id = navigator.geolocation.watchPosition(
      (pos) => {
        gotHighAccuracy = true;
        onLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => {
        if (onError) onError(err.message || 'Unable to access GPS location.');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 25000 }
    );
    return { type: 'web', id };
  }

  const granted = await requestForegroundLocationPermission();
  if (!granted) {
    if (onError) onError('Location permission denied. Tap Settings to enable Precise Location.');
    return null;
  }

  const watchId = await Geolocation.watchPosition(
    { enableHighAccuracy: true, timeout: 12000, maximumAge: 3000 },
    (pos, err) => {
      if (err) {
        if (onError) onError(err.message || 'GPS signal unavailable.');
        return;
      }
      if (pos?.coords) {
        onLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      }
    }
  );

  return { type: 'cap-fg', id: watchId };
}

export async function stopForegroundLocationWatch(handle) {
  if (!handle) return;
  if (handle.type === 'web') {
    if ('geolocation' in navigator) navigator.geolocation.clearWatch(handle.id);
  } else if (handle.type === 'cap-fg' && handle.id) {
    try {
      await Geolocation.clearWatch({ id: handle.id });
    } catch {
      // ignore
    }
  }
}

export async function fireNativeSosNotification({ incident, distanceText, etaMinutes, delaySeconds = 0 }) {
  if (!Capacitor.isNativePlatform()) return;

  const title = `SOS ALERT · ${incident.citizenName}`;
  const body = `${distanceText || 'Nearby'} away (ETA ${etaMinutes || '?'} min) · Phone ${
    incident.citizenPhone
  }. Tap to respond.`;

  // Try fullScreenIntent native plugin on Police Android when firing immediately
  if (delaySeconds === 0 && isNativeAndroid() && getAppRole() === 'police') {
    try {
      await SurakshaDevice.showFullScreenSosAlert({
        title,
        body,
        incidentId: incident.id,
      });
      return;
    } catch {
      // Fallback to @capacitor/local-notifications below
    }
  }

  try {
    await requestNotificationPermissionAndChannel();
    await LocalNotifications.schedule({
      notifications: [
        {
          id: SOS_NOTIF_ID,
          title,
          body,
          largeBody: body,
          channelId: SOS_CHANNEL_ID,
          sound: 'siren.wav',
          smallIcon: 'ic_stat_suraksha',
          iconColor: '#E11D48',
          autoCancel: true,
          extra: { incidentId: incident.id },
          ...(delaySeconds > 0
            ? {
                schedule: {
                  at: new Date(Date.now() + delaySeconds * 1000),
                  allowWhileIdle: true,
                },
              }
            : {}),
        },
      ],
    });
  } catch {
    // ignore
  }
}

export async function clearNativeSosNotification() {
  if (!Capacitor.isNativePlatform()) return;
  if (isNativeAndroid()) {
    try {
      await SurakshaDevice.cancelSosAlertNotification();
    } catch {
      // ignore
    }
  }
  try {
    await LocalNotifications.cancel({ notifications: [{ id: SOS_NOTIF_ID }] });
  } catch {
    // ignore
  }
}

export function subscribeNotificationTap(callback) {
  if (!Capacitor.isNativePlatform()) return () => {};
  let handle = null;
  LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    const incidentId = action?.notification?.extra?.incidentId || null;
    callback(incidentId);
  }).then((h) => {
    handle = h;
  });
  return () => {
    if (handle) handle.remove();
  };
}

export async function checkBatteryOptimizationIgnored() {
  if (!isNativeAndroid()) return true;
  try {
    const res = await SurakshaDevice.isIgnoringBatteryOptimizations();
    return Boolean(res?.ignoring);
  } catch {
    return true;
  }
}

export async function openBatteryOptimizationSettings() {
  if (!isNativeAndroid()) return;
  try {
    await SurakshaDevice.openBatteryOptimizationSettings();
  } catch {
    await openAppSettings();
  }
}
