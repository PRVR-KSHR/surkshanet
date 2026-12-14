import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertOctagon,
  ArrowLeft,
  BatteryCharging,
  Bell,
  BellRing,
  CheckCircle2,
  Eye,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  Radio,
  Settings,
  Shield,
  ShieldAlert,
  UserCheck,
  Volume2,
  XCircle,
} from 'lucide-react';
import { BatteryGuidanceModal } from '../components/BatteryGuidanceModal';
import { CloseIncidentModal } from '../components/CloseIncidentModal';
import { ConnectionPill } from '../components/ConnectionPill';
import { Footer } from '../components/Footer';
import { SurakshaMap } from '../components/SurakshaMap';
import { computeEtaMinutes, formatDistance, haversineMeters } from '../lib/geo';
import {
  checkBatteryOptimizationIgnored,
  checkForegroundLocationPermission,
  checkNotificationPermission,
  clearNativeSosNotification,
  disableKeepAwake,
  enableKeepAwake,
  fireNativeSosNotification,
  getDeviceTelemetry,
  isAppInForeground,
  isInsecureBrowserContext,
  isNative,
  isNativeAndroid,
  openAppSettings,
  openBatteryOptimizationSettings,
  requestForegroundLocationPermission,
  requestNotificationPermissionAndChannel,
  startNativeBackgroundWatcher,
  stopNativeBackgroundWatcher,
  subscribeAppStateChange,
  subscribeNotificationTap,
} from '../lib/nativeBridge';
import { subscribePoliceWebPush } from '../lib/pushClient';
import { Link } from '../lib/router';
import { apiFetch } from '../lib/serverConfig';
import { clearPoliceSession, getPoliceSession, savePoliceSession } from '../lib/session';
import { playTestChirp, startSirenLoop, stopSirenLoop, unlockSirenAudio } from '../lib/siren';
import { getSocket } from '../lib/socket';

export function PolicePage({ roleLocked = false, serverUrl = '', onOpenServerSettings } = {}) {
  const [session, setSession] = useState(() => getPoliceSession());
  const [roster, setRoster] = useState([]);
  const [policeIdInput, setPoliceIdInput] = useState('BR-POL-101');
  const [nameInput, setNameInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [onDuty, setOnDuty] = useState(false);
  const [myPos, setMyPos] = useState(null);
  const [overriddenPos, setOverriddenPos] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [insecureOrigin] = useState(() => isInsecureBrowserContext());
  const [tunnelUrl, setTunnelUrl] = useState('');
  const [pickOnMap, setPickOnMap] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [showPermissionIntro, setShowPermissionIntro] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [audioReady, setAudioReady] = useState(false);
  const [pushStatus, setPushStatus] = useState(null); // { status, message }
  const [socketConnected, setSocketConnected] = useState(false);

  // Native battery optimization & guidance
  const [ignoringBatteryOpt, setIgnoringBatteryOpt] = useState(true);
  const [showBatteryModal, setShowBatteryModal] = useState(false);

  // Incoming SOS alert & active assigned incident
  const [ringingAlert, setRingingAlert] = useState(null);
  const [assignedIncident, setAssignedIncident] = useState(null);
  const [closingModalOpen, setClosingModalOpen] = useState(false);
  const [closingSubmitting, setClosingSubmitting] = useState(false);
  const [statusNotice, setStatusNotice] = useState('');

  const watcherHandleRef = useRef(null);
  const heartbeatRef = useRef(null);
  const telemetryIntervalRef = useRef(null);
  const telemetryRef = useRef({ batteryLevel: null, deviceModel: null });
  const latestPosRef = useRef(null);
  const lastEmitAtRef = useRef(0);
  const webWakeLockRef = useRef(null);
  const ringingRef = useRef(null);
  const assignedRef = useRef(null);
  const onDutyRef = useRef(false);
  ringingRef.current = ringingAlert;
  assignedRef.current = assignedIncident;
  onDutyRef.current = onDuty;

  // Load demo officer roster hints for login screen
  useEffect(() => {
    if (session) return;
    apiFetch('/api/police/roster')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.roster)) setRoster(d.roster);
      })
      .catch(() => {});
  }, [session]);

  const refreshBatteryStatus = useCallback(async () => {
    if (isNativeAndroid()) {
      const ignoring = await checkBatteryOptimizationIgnored();
      setIgnoringBatteryOpt(ignoring);
    }
  }, []);

  useEffect(() => {
    refreshBatteryStatus();
    if (insecureOrigin) {
      apiFetch('/api/health')
        .then((r) => r.json())
        .then((d) => {
          if (d?.tunnelUrl) setTunnelUrl(d.tunnelUrl);
        })
        .catch(() => {});
    }
  }, [refreshBatteryStatus, insecureOrigin]);

  // Re-acquire KeepAwake + refresh battery optimization check on foreground return
  useEffect(() => {
    const unsubApp = subscribeAppStateChange(async (isActive) => {
      if (isActive) {
        refreshBatteryStatus();
        if (onDutyRef.current) {
          const ok = await enableKeepAwake(webWakeLockRef);
          setWakeLockActive(ok);
        }
      }
    });
    return () => unsubApp();
  }, [refreshBatteryStatus]);

  const showNotice = useCallback((msg) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice(''), 4500);
  }, []);

  // Open alert cleanly when notification is tapped
  useEffect(() => {
    const unsubTap = subscribeNotificationTap((incidentId) => {
      if (incidentId && ringingRef.current?.incident?.id === incidentId) {
        startSirenLoop();
      } else if (session) {
        getSocket().emit('police:register', { policeId: session.policeId, name: session.name });
      }
    });
    return () => unsubTap();
  }, [session]);

  // Socket listeners for registration, incoming SOS alerts, and live updates
  useEffect(() => {
    if (!session) return undefined;
    const socket = getSocket();

    const handleAlertPayload = async (payload) => {
      if (!payload?.incident) return;
      const inc = payload.incident;

      if (inc.acceptedBy?.policeId === session.policeId) {
        stopSirenLoop();
        clearNativeSosNotification();
        setRingingAlert(null);
        setAssignedIncident(inc);
        return;
      }

      if (inc.status === 'NEW' || inc.status === 'CANCEL_REQUESTED_VERIFY') {
        const alreadyDeclined = inc.declinedBy?.some((d) => d.policeId === session.policeId);
        if (alreadyDeclined) return;

        setRingingAlert(payload);
        startSirenLoop();

        // When backgrounded or locked on native Android, fire full-screen alarm local notification
        const inForeground = await isAppInForeground();
        if (isNative() && !inForeground) {
          fireNativeSosNotification({
            incident: inc,
            distanceText: payload.officerDistanceText,
            etaMinutes: payload.etaMinutes,
          });
        }
      }
    };

    const onConnect = () => {
      setSocketConnected(true);
      socket.emit('police:register', { policeId: session.policeId, name: session.name });
    };
    const onDisconnect = () => setSocketConnected(false);

    const onPendingAlerts = (alerts) => {
      if (!Array.isArray(alerts) || alerts.length === 0) return;
      const acceptedMine = alerts.find(
        (a) => a.incident?.acceptedBy?.policeId === session.policeId && a.incident?.status !== 'RESOLVED'
      );
      if (acceptedMine) {
        handleAlertPayload(acceptedMine);
        return;
      }
      handleAlertPayload(alerts[0]);
    };

    const onIncidentUpdate = (incident) => {
      if (!incident) return;

      const curRing = ringingRef.current;
      if (curRing && !curRing.isTest && curRing.incident.id === incident.id) {
        if (incident.acceptedBy && incident.acceptedBy.policeId === session.policeId) {
          stopSirenLoop();
          clearNativeSosNotification();
          setRingingAlert(null);
          setAssignedIncident(incident);
        } else if (incident.acceptedBy && incident.acceptedBy.policeId !== session.policeId) {
          stopSirenLoop();
          clearNativeSosNotification();
          setRingingAlert(null);
          showNotice(`Accepted by ${incident.acceptedBy?.name || 'another officer'}.`);
        } else if (incident.status === 'RESOLVED') {
          stopSirenLoop();
          clearNativeSosNotification();
          setRingingAlert(null);
          showNotice(incident.resolutionNote || 'SOS incident resolved.');
        } else {
          const me = incident.notifiedOfficers?.find((o) => o.policeId === session.policeId);
          setRingingAlert((prev) =>
            prev
              ? {
                  ...prev,
                  incident,
                  officerDistanceText: me?.distanceText || prev.officerDistanceText,
                  etaMinutes: me?.etaMinutes || prev.etaMinutes,
                }
              : prev
          );
          if (incident.duress && !curRing.incident.duress) {
            startSirenLoop();
          }
        }
      }

      const curAssigned = assignedRef.current;
      if (curAssigned && curAssigned.id === incident.id) {
        if (incident.status === 'RESOLVED') {
          setAssignedIncident(null);
          setClosingModalOpen(false);
          showNotice(incident.resolutionNote || 'Incident marked resolved.');
        } else {
          if (incident.duress && !curAssigned.duress) {
            startSirenLoop();
            showNotice('CRITICAL: Citizen triggered DURESS PIN! Keep responding.');
          } else if (incident.cancelRequested && !curAssigned.cancelRequested) {
            showNotice('Cancel requested - verify identity before standing down.');
          }
          setAssignedIncident(incident);
        }
      }
    };

    const onPositions = (payload) => {
      if (!Array.isArray(payload?.officers)) return;
      const me = payload.officers.find((o) => o.policeId === session.policeId);
      if (me && me.isManualOverride) {
        setOverriddenPos({ lat: me.lat, lng: me.lng, accuracy: 10 });
      } else {
        setOverriddenPos(null);
      }
    };

    setSocketConnected(socket.connected);
    if (socket.connected) {
      socket.emit('police:register', { policeId: session.policeId, name: session.name });
    }

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('sos:alert', handleAlertPayload);
    socket.on('police:pending-alerts', onPendingAlerts);
    socket.on('incident:update', onIncidentUpdate);
    socket.on('police:positions', onPositions);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('sos:alert', handleAlertPayload);
      socket.off('police:pending-alerts', onPendingAlerts);
      socket.off('incident:update', onIncidentUpdate);
      socket.off('police:positions', onPositions);
    };
  }, [session, showNotice]);

  const emitPosition = useCallback(
    (posObj) => {
      if (!session || !posObj) return;
      const socket = getSocket();
      socket.emit('police:position', {
        policeId: session.policeId,
        name: session.name,
        lat: posObj.lat,
        lng: posObj.lng,
        accuracy: posObj.accuracy,
        batteryLevel: telemetryRef.current.batteryLevel,
        deviceModel: telemetryRef.current.deviceModel,
      });
      lastEmitAtRef.current = Date.now();
    },
    [session]
  );

  const stopDuty = useCallback(async () => {
    setOnDuty(false);
    stopSirenLoop();
    clearNativeSosNotification();
    setRingingAlert(null);

    if (watcherHandleRef.current) {
      await stopNativeBackgroundWatcher(watcherHandleRef.current);
      watcherHandleRef.current = null;
    }
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    if (telemetryIntervalRef.current) {
      clearInterval(telemetryIntervalRef.current);
      telemetryIntervalRef.current = null;
    }

    await disableKeepAwake(webWakeLockRef);
    setWakeLockActive(false);

    if (session) {
      getSocket().emit('police:duty-stop', { policeId: session.policeId });
    }
  }, [session]);

  useEffect(() => {
    return () => {
      stopSirenLoop();
      if (watcherHandleRef.current) {
        stopNativeBackgroundWatcher(watcherHandleRef.current);
      }
      if (heartbeatRef.current) clearInterval(heartbeatRef.current);
      if (telemetryIntervalRef.current) clearInterval(telemetryIntervalRef.current);
      disableKeepAwake(webWakeLockRef);
    };
  }, []);

  const beginLiveDuty = async () => {
    if (!session) return;
    setGpsError('');
    setPermissionDenied(false);
    setShowPermissionIntro(false);

    // 1. Unlock audio inside direct tap gesture
    const unlocked = await unlockSirenAudio();
    setAudioReady(unlocked);

    // 2. Native Android permission sequence: Foreground Location -> Notifications -> Background Watcher
    if (isNative()) {
      const locGranted = await requestForegroundLocationPermission();
      if (!locGranted) {
        setPermissionDenied(true);
        setGpsError(
          'Precise location permission is required to go on duty. Allow Location in Settings.'
        );
        return;
      }

      const notifGranted = await requestNotificationPermissionAndChannel();
      if (!notifGranted) {
        setPushStatus({
          status: 'denied',
          message: 'Notifications denied — foreground service badge & locked SOS alarms may not show.',
        });
      } else {
        setPushStatus({
          status: 'subscribed',
          message: 'Native alarm notification channel ready.',
        });
      }
    } else {
      // Web browser: Web Push subscription
      subscribePoliceWebPush(session.policeId).then((res) => {
        setPushStatus(res);
      });
    }

    // 3. Keep screen awake while app is in foreground
    const awake = await enableKeepAwake(webWakeLockRef);
    setWakeLockActive(awake);

    // 4. Refresh device battery & model telemetry
    telemetryRef.current = await getDeviceTelemetry();
    telemetryIntervalRef.current = setInterval(async () => {
      telemetryRef.current = await getDeviceTelemetry();
    }, 30000);

    setOnDuty(true);
    getSocket().emit('police:register', { policeId: session.policeId, name: session.name });

    // 5. Start background-capable foreground service watcher (or web watchPosition)
    try {
      watcherHandleRef.current = await startNativeBackgroundWatcher(
        {
          backgroundTitle: 'SurakshaNet Police · ON DUTY',
          backgroundMessage: 'On duty: sharing live location',
          distanceFilter: 5,
          requestPermissions: true,
        },
        (next) => {
          setGpsError('');
          setPermissionDenied(false);
          latestPosRef.current = next;
          setMyPos(next);
          if (Date.now() - lastEmitAtRef.current >= 2000) {
            emitPosition(next);
          }
        },
        (err) => {
          if (err?.code === 'NOT_AUTHORIZED') {
            setPermissionDenied(true);
            setGpsError(
              'Background location ("Allow all the time") was denied. Tap Open Settings to grant it.'
            );
          } else {
            setGpsError(err?.message || 'GPS signal unavailable. Enable High Accuracy Location.');
          }
        }
      );
    } catch (err) {
      setGpsError(err?.message || 'Unable to start live location tracker.');
    }

    // Heartbeat every 2.5s so stationary phones stay online (distanceFilter=5 only fires when moving)
    heartbeatRef.current = setInterval(() => {
      if (latestPosRef.current) {
        emitPosition(latestPosRef.current);
      }
    }, 2500);

    refreshBatteryStatus();
  };

  const handleStartDutyTap = async () => {
    // Unlock audio immediately on tap
    const unlocked = await unlockSirenAudio();
    setAudioReady(unlocked);

    if (isNative()) {
      const [locStatus, notifStatus] = await Promise.all([
        checkForegroundLocationPermission(),
        checkNotificationPermission(),
      ]);
      if (locStatus !== 'granted' || notifStatus !== 'granted') {
        setShowPermissionIntro(true);
        return;
      }
    }

    await beginLiveDuty();
  };

  const triggerTestAlert = async ({ delayedBackground = false } = {}) => {
    await unlockSirenAudio();
    setAudioReady(true);

    const testIncident = {
      id: 'TEST-112',
      status: 'NEW',
      citizenName: 'Test Citizen (Demo Alert)',
      citizenPhone: '9876543210',
      lat: myPos?.lat || 25.5941,
      lng: myPos?.lng || 85.1376,
      isSimulated: true,
    };

    if (delayedBackground && isNative()) {
      await requestNotificationPermissionAndChannel();
      await fireNativeSosNotification({
        incident: testIncident,
        distanceText: '350 m',
        etaMinutes: 2,
        delaySeconds: 3,
      });
      showNotice('Background notification scheduled in 3s — lock your screen now to test!');
      return;
    }

    setRingingAlert({
      isTest: true,
      incident: testIncident,
      officerDistanceText: '350 m',
      etaMinutes: 2,
    });
    startSirenLoop();
  };

  const handleAcceptSos = () => {
    if (!ringingAlert?.incident || !session) return;
    stopSirenLoop();
    clearNativeSosNotification();

    if (ringingAlert.isTest) {
      setRingingAlert(null);
      showNotice('Test alert verified (Audio + Vibration OK).');
      return;
    }

    const incidentId = ringingAlert.incident.id;
    getSocket().emit(
      'police:accept',
      { incidentId, policeId: session.policeId },
      (res) => {
        setRingingAlert(null);
        if (!res?.ok) {
          showNotice(res?.error || 'Could not accept alert.');
          return;
        }
        setAssignedIncident(res.incident);
      }
    );
  };

  const handleDeclineSos = () => {
    if (!ringingAlert?.incident || !session) return;
    stopSirenLoop();
    clearNativeSosNotification();

    if (ringingAlert.isTest) {
      setRingingAlert(null);
      showNotice('Test alert dismissed.');
      return;
    }

    const incidentId = ringingAlert.incident.id;
    getSocket().emit(
      'police:decline',
      { incidentId, policeId: session.policeId },
      () => {
        setRingingAlert(null);
        showNotice('Marked as Cannot Attend.');
      }
    );
  };

  const handleConfirmCloseIncident = ({ incidentId, closingReason, closingNote }) => {
    if (!session) return;
    setClosingSubmitting(true);
    getSocket().emit(
      'incident:resolve',
      {
        incidentId,
        resolvedBy: `${session.name} (${session.policeId})`,
        closingReason,
        closingNote,
      },
      (res) => {
        setClosingSubmitting(false);
        if (!res?.ok) {
          showNotice(res?.error || 'Failed to close incident.');
          return;
        }
        setClosingModalOpen(false);
        setAssignedIncident(null);
        stopSirenLoop();
        showNotice('Incident closed with audit note.');
      }
    );
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoggingIn(true);
    try {
      const res = await apiFetch('/api/login/police', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          policeId: policeIdInput.trim().toUpperCase(),
          name: nameInput.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setLoginError(data.error || 'Police login failed');
        return;
      }
      savePoliceSession(data.session);
      setSession(data.session);
    } catch {
      setLoginError('Network error connecting to server.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await stopDuty();
    clearPoliceSession();
    setSession(null);
    setMyPos(null);
    setAssignedIncident(null);
  };

  const effectivePos = overriddenPos || myPos;

  const liveNavDistance =
    assignedIncident && effectivePos
      ? haversineMeters(effectivePos.lat, effectivePos.lng, assignedIncident.lat, assignedIncident.lng)
      : assignedIncident?.acceptedBy?.distanceMeters ?? null;
  const liveNavEta =
    liveNavDistance !== null
      ? computeEtaMinutes(liveNavDistance, 25)
      : assignedIncident?.acceptedBy?.etaMinutes ?? null;

  if (!session) {
    return (
      <div className="flex min-h-[100dvh] flex-col bg-[#080C15] text-slate-100">
        <header className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
          {!roleLocked ? (
            <Link
              to="/"
              className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-300 hover:bg-slate-800/70 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              Home
            </Link>
          ) : (
            <span className="font-display text-sm font-bold text-white">SurakshaNet Police</span>
          )}
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs uppercase tracking-wider text-blue-400">
              Police Dispatch Terminal
            </span>
            {onOpenServerSettings && (
              <button
                type="button"
                onClick={onOpenServerSettings}
                title={serverUrl ? `Server: ${serverUrl}` : 'Server settings'}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
              >
                <Settings className="h-4 w-4" />
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-8">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white">
                <Shield className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-xl font-bold text-white">Police Sign In</h1>
                <p className="text-xs text-slate-400">Validated against data/police.json</p>
              </div>
            </div>

            {roster.length > 0 && (
              <div className="mb-4">
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Fill Demo Units
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {roster.map((unit) => (
                    <button
                      key={unit.policeId}
                      type="button"
                      onClick={() => {
                        setPoliceIdInput(unit.policeId);
                        setNameInput(unit.defaultName);
                      }}
                      className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                        policeIdInput.toUpperCase() === unit.policeId
                          ? 'border-blue-400 bg-blue-600/30 text-blue-200'
                          : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
                      }`}
                    >
                      {unit.policeId}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Police ID
                </label>
                <input
                  type="text"
                  required
                  value={policeIdInput}
                  onChange={(e) => setPoliceIdInput(e.target.value.toUpperCase())}
                  placeholder="BR-POL-101"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-sm uppercase text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Officer Name
                </label>
                <div className="relative">
                  <UserCheck className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    required
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Inspector Vikram Singh"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 py-3 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {loginError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                  {loginError}
                </div>
              )}

              <button
                type="submit"
                disabled={loggingIn}
                className="w-full rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white shadow-lg shadow-blue-950/50 transition hover:bg-blue-500 active:scale-[0.99] disabled:opacity-60"
              >
                {loggingIn ? 'Verifying ID...' : 'Enter Patrol Terminal'}
              </button>
            </form>
          </div>
        </main>

        <Footer />
      </div>
    );
  }

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[#080C15] text-slate-100">
      <BatteryGuidanceModal
        open={showBatteryModal}
        onClose={() => setShowBatteryModal(false)}
        ignoringBatteryOpt={ignoringBatteryOpt}
      />

      <CloseIncidentModal
        incident={closingModalOpen ? assignedIncident : null}
        onClose={() => setClosingModalOpen(false)}
        onConfirm={handleConfirmCloseIncident}
        submitting={closingSubmitting}
      />

      {/* Step-by-step Permission Explanation Modal before requesting native permissions */}
      {showPermissionIntro && (
        <div className="fixed inset-0 z-[940] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-blue-500/40 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white">
                <Shield className="h-6 w-6" />
              </div>
              <div>
                <h2 className="font-display text-lg font-bold text-white">
                  Patrol Permissions Needed
                </h2>
                <p className="text-xs text-slate-400">
                  Android will prompt for these in order:
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-2.5 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <div className="font-bold text-sky-300">1. Precise Location</div>
                <div className="mt-0.5 text-slate-300">
                  Shows your patrol pin to citizens and calculates accurate SOS distance &amp; ETA.
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <div className="font-bold text-emerald-300">2. Notifications (Android 13+)</div>
                <div className="mt-0.5 text-slate-300">
                  Displays the live &quot;On duty&quot; foreground service badge and wakes locked
                  screens for SOS alarms.
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3">
                <div className="font-bold text-amber-300">
                  3. Background Location (&quot;Allow all the time&quot;)
                </div>
                <div className="mt-0.5 text-slate-300">
                  Keeps live patrol GPS streaming if your screen dims or another app opens.
                </div>
              </div>
            </div>

            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                onClick={() => setShowPermissionIntro(false)}
                className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-3 text-xs font-bold text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={beginLiveDuty}
                className="flex-[2] rounded-xl bg-emerald-600 py-3 text-xs font-extrabold uppercase tracking-wider text-white shadow-lg hover:bg-emerald-500"
              >
                Allow &amp; Start Duty
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FULL-SCREEN RED SOS ALERT MODAL */}
      {ringingAlert?.incident && (
        <div className="animate-siren-flash fixed inset-0 z-[1000] flex flex-col justify-between p-4 text-white">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 rounded-full bg-black/35 px-3 py-1.5 font-mono text-xs font-bold tracking-wider">
              <AlertOctagon className="h-4 w-4 animate-bounce text-amber-300" />
              <span>
                {ringingAlert.isTest ? 'TEST SOS ALERT' : `INCOMING SOS ALERT · ${ringingAlert.incident.id}`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => stopSirenLoop()}
              className="rounded-lg bg-black/35 px-2.5 py-1 text-xs font-semibold text-rose-100 hover:bg-black/55"
            >
              Mute Siren
            </button>
          </div>

          <div className="my-3 flex flex-1 flex-col justify-center gap-3 overflow-y-auto">
            <div className="rounded-2xl border border-white/25 bg-black/40 p-4 backdrop-blur">
              <div className="text-xs font-semibold uppercase tracking-wider text-rose-200">
                Citizen in Distress
              </div>
              {ringingAlert.incident.duress && (
                <div className="mt-2 rounded-xl border border-rose-300/80 bg-rose-900/90 px-3 py-2 text-xs font-extrabold uppercase tracking-wider text-white">
                  DURESS · CRITICAL — Covert pin entered! Citizen screen shows fake cancel.
                </div>
              )}
              {ringingAlert.incident.cancelRequested && !ringingAlert.incident.duress && (
                <div className="mt-2 rounded-xl border border-amber-300/80 bg-amber-900/85 px-3 py-2 text-xs text-amber-100">
                  <div className="font-extrabold uppercase">
                    Cancel requested - verify before standing down
                  </div>
                  <div className="mt-0.5 font-medium">
                    Proceed with caution. Verify identity before standing down.
                  </div>
                </div>
              )}
              {ringingAlert.incident.callbackRequired && (
                <div className="mt-2 inline-block rounded-lg bg-amber-500/25 px-2.5 py-1 font-mono text-[11px] font-bold text-amber-200">
                  Callback verification required
                </div>
              )}
              <div className="mt-1 font-display text-2xl font-extrabold text-white">
                {ringingAlert.incident.citizenName}
              </div>
              <a
                href={`tel:${ringingAlert.incident.citizenPhone}`}
                className="mt-2 inline-flex items-center gap-2 rounded-xl bg-white/15 px-3.5 py-2 font-mono text-sm font-bold text-white hover:bg-white/25"
              >
                <Phone className="h-4 w-4 text-emerald-300" />
                {ringingAlert.incident.citizenPhone}
              </a>

              <div className="mt-4 grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-black/35 p-3">
                  <div className="text-[11px] uppercase tracking-wider text-rose-200">Distance</div>
                  <div className="font-mono text-xl font-bold text-amber-300">
                    {ringingAlert.officerDistanceText || '—'}
                  </div>
                </div>
                <div className="rounded-xl bg-black/35 p-3">
                  <div className="text-[11px] uppercase tracking-wider text-rose-200">Est. ETA</div>
                  <div className="font-mono text-xl font-bold text-emerald-300">
                    {ringingAlert.etaMinutes ? `${ringingAlert.etaMinutes} min` : '—'}
                  </div>
                </div>
              </div>
            </div>

            {/* Mini-Map inside SOS Alert */}
            <div className="h-44 w-full overflow-hidden rounded-2xl border-2 border-white/30 shadow-2xl sm:h-52">
              <SurakshaMap
                center={{ lat: ringingAlert.incident.lat, lng: ringingAlert.incident.lng }}
                zoom={15}
                selfPosition={effectivePos}
                selfRole="police"
                incidents={[ringingAlert.incident]}
                focusTarget={{
                  lat: ringingAlert.incident.lat,
                  lng: ringingAlert.incident.lng,
                  zoom: 15,
                  key: ringingAlert.incident.id,
                }}
                showControls={false}
                className="h-full w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pb-1">
            <button
              type="button"
              onClick={handleDeclineSos}
              className="flex items-center justify-center gap-2 rounded-2xl border border-white/30 bg-slate-900/90 py-4 font-display text-sm font-bold text-slate-200 shadow-lg active:scale-[0.98]"
            >
              <XCircle className="h-5 w-5 text-rose-300" />
              {ringingAlert.isTest ? 'DISMISS TEST' : 'CANNOT ATTEND'}
            </button>
            <button
              type="button"
              onClick={handleAcceptSos}
              className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-4 font-display text-base font-extrabold text-slate-950 shadow-xl shadow-black/40 active:scale-[0.98]"
            >
              <CheckCircle2 className="h-5 w-5" />
              {ringingAlert.isTest ? 'TEST OK' : 'ON MY WAY'}
            </button>
          </div>
        </div>
      )}

      {/* Header */}
      <header className="flex items-center justify-between border-b border-slate-800 bg-slate-900/95 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          {!roleLocked && (
            <Link
              to="/"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-xs font-bold text-blue-400">{session.policeId}</span>
              <span
                className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-bold ${
                  onDuty
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {onDuty ? 'ON DUTY' : 'OFF DUTY'}
              </span>
              <ConnectionPill compact />
            </div>
            <div className="truncate text-sm font-bold text-white">{session.name}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => triggerTestAlert({ delayedBackground: false })}
            title="Test Alert Siren & Modal"
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:text-white"
          >
            <BellRing className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Test Alert</span>
          </button>
          {onOpenServerSettings && (
            <button
              type="button"
              onClick={onOpenServerSettings}
              title={serverUrl ? `Server: ${serverUrl}` : 'Server settings'}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800 text-slate-300 hover:text-white"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout
          </button>
        </div>
      </header>

      {/* Insecure http:// LAN IP warning (browser GPS requires HTTPS on non-localhost) */}
      {insecureOrigin && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/50 bg-rose-950/80 px-3.5 py-2 text-xs text-rose-100">
          <div>
            <strong>GPS blocked on http:// LAN IP:</strong> mobile browsers require HTTPS for live
            GPS.
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {tunnelUrl && (
              <a
                href={`${tunnelUrl}/police`}
                className="rounded-lg bg-emerald-500 px-3 py-1 font-bold text-slate-950 hover:bg-emerald-400"
              >
                Open HTTPS Link -&gt;
              </a>
            )}
            {onDuty && (
              <button
                type="button"
                onClick={() => setPickOnMap((v) => !v)}
                className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold ${
                  pickOnMap
                    ? 'bg-sky-400 text-slate-950'
                    : 'border border-rose-300/40 bg-black/30 text-white'
                }`}
              >
                {pickOnMap ? 'Tap Map Now...' : 'Pick Location on Map'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Battery Optimisation Warning Banner (Android native) */}
      {isNativeAndroid() && !ignoringBatteryOpt && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-950/60 px-3.5 py-2 text-xs text-amber-100">
          <div className="flex items-center gap-2">
            <BatteryCharging className="h-4 w-4 shrink-0 text-amber-400" />
            <span>Battery optimisation is ON — disable so SOS alerts work when locked.</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => openBatteryOptimizationSettings()}
              className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
            >
              Disable Now
            </button>
            <button
              type="button"
              onClick={() => setShowBatteryModal(true)}
              className="rounded-lg border border-amber-500/40 bg-slate-900/70 px-2.5 py-1 text-[11px] font-semibold text-amber-200"
            >
              Brand Steps
            </button>
          </div>
        </div>
      )}

      {/* Duty Status Bar */}
      {onDuty && (
        <div className="border-b border-emerald-500/30 bg-emerald-950/40 px-3.5 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-semibold text-emerald-200">
              <Radio className="h-4 w-4 animate-pulse text-emerald-400" />
              <span>
                {isNative()
                  ? 'On duty: background location service active'
                  : 'Keep this app open to stay live'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
              <span className="rounded bg-slate-900/90 px-2 py-0.5 text-sky-300">
                GPS: {myPos ? `±${myPos.accuracy} m` : 'Waiting...'}
              </span>
              <span
                className={`flex items-center gap-1 rounded px-2 py-0.5 ${
                  wakeLockActive
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                <Eye className="h-3 w-3" />
                {wakeLockActive ? 'Awake' : 'No WakeLock'}
              </span>
              {audioReady && (
                <span className="rounded bg-blue-500/20 px-2 py-0.5 text-blue-300">Audio OK</span>
              )}
              {pushStatus && (
                <span
                  title={pushStatus.message}
                  className={`flex items-center gap-1 rounded px-2 py-0.5 ${
                    pushStatus.status === 'subscribed'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/20 text-amber-200'
                  }`}
                >
                  <Bell className="h-3 w-3" />
                  {pushStatus.status === 'subscribed'
                    ? isNative()
                      ? 'Alerts On'
                      : 'Push On'
                    : 'Alerts Off'}
                </span>
              )}
              <span
                className={`h-2 w-2 rounded-full ${
                  socketConnected ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
            </div>
          </div>
          {pushStatus && pushStatus.status !== 'subscribed' && (
            <div className="mt-1 text-[11px] text-amber-200/90">{pushStatus.message}</div>
          )}
          {gpsError && (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-300">
              <div className="flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span>{gpsError}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {permissionDenied && isNative() && (
                  <button
                    type="button"
                    onClick={() => openAppSettings()}
                    className="shrink-0 rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] font-bold text-white hover:bg-slate-700"
                  >
                    Open Settings
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPickOnMap((v) => !v)}
                  className={`shrink-0 rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                    pickOnMap
                      ? 'bg-sky-400 text-slate-950'
                      : 'bg-slate-800 text-sky-200 hover:bg-slate-700'
                  }`}
                >
                  {pickOnMap ? 'Tap Map...' : 'Pick on Map'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const demoPos = { lat: 25.5965, lng: 85.1392, accuracy: 15 };
                    setGpsError('');
                    latestPosRef.current = demoPos;
                    setMyPos(demoPos);
                    emitPosition(demoPos);
                  }}
                  className="shrink-0 rounded bg-amber-500/25 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-100 hover:bg-amber-500/40"
                >
                  Use Demo GPS
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {statusNotice && (
        <div className="border-b border-sky-500/30 bg-sky-950/70 px-4 py-2 text-center text-xs font-medium text-sky-200">
          {statusNotice}
        </div>
      )}

      {/* Map + Duty / Active Assignment */}
      <div className="relative flex-1">
        {!onDuty && !assignedIncident ? (
          <div className="flex h-full flex-col items-center justify-center overflow-y-auto px-6 py-6 text-center">
            <div className="mb-4 flex h-20 w-20 items-center justify-center rounded-3xl border border-blue-500/40 bg-blue-500/15 shadow-2xl shadow-blue-950/60">
              <ShieldAlert className="h-10 w-10 text-blue-400" />
            </div>
            <h2 className="font-display text-2xl font-bold text-white">Ready for Patrol</h2>
            <p className="mt-2 max-w-sm text-sm text-slate-400">
              Tap START DUTY to broadcast live GPS every 2–3 seconds, keep your screen awake, and
              enable siren &amp; locked-screen SOS alerts.
            </p>
            <button
              type="button"
              onClick={handleStartDutyTap}
              className="mt-6 w-full max-w-xs rounded-2xl bg-emerald-600 px-6 py-4 font-display text-lg font-bold tracking-wide text-white shadow-xl shadow-emerald-950/60 transition hover:bg-emerald-500 active:scale-[0.98]"
            >
              START DUTY
            </button>

            <div className="mt-4 flex w-full max-w-xs flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => triggerTestAlert({ delayedBackground: false })}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-sky-300 hover:bg-slate-800"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Test Alert
              </button>
              {isNative() && (
                <button
                  type="button"
                  onClick={() => triggerTestAlert({ delayedBackground: true })}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2.5 text-xs font-semibold text-amber-300 hover:bg-slate-800"
                >
                  <BellRing className="h-3.5 w-3.5" />
                  BG Alert (3s)
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowBatteryModal(true)}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-amber-300/90 underline-offset-4 hover:underline"
            >
              <BatteryCharging className="h-3.5 w-3.5" />
              Battery Optimisation Guide (Samsung/Xiaomi/Oppo/Vivo)
            </button>
          </div>
        ) : (
          <>
            <SurakshaMap
              selfPosition={effectivePos}
              selfRole="police"
              incidents={assignedIncident ? [assignedIncident] : []}
              officers={[]}
              fitPairKey={assignedIncident?.id || null}
              onMapClick={
                pickOnMap || (!myPos && insecureOrigin)
                  ? (lat, lng) => {
                      const picked = { lat, lng, accuracy: 15 };
                      setGpsError('');
                      setPickOnMap(false);
                      latestPosRef.current = picked;
                      setMyPos(picked);
                      emitPosition(picked);
                      showNotice('Location updated from map tap.');
                    }
                  : undefined
              }
              className="h-full w-full"
            />

            {assignedIncident ? (
              <div
                className={`absolute bottom-3 left-3 right-3 z-[450] mx-auto max-w-md rounded-2xl border p-4 shadow-2xl backdrop-blur ${
                  assignedIncident.duress
                    ? 'border-rose-500 bg-rose-950/95'
                    : assignedIncident.cancelRequested
                    ? 'border-amber-400 bg-slate-900/95'
                    : 'border-emerald-500/50 bg-slate-900/95'
                }`}
              >
                {assignedIncident.duress && (
                  <div className="mb-2.5 flex items-center justify-between rounded-xl border border-rose-400 bg-rose-600/35 px-3 py-2 text-xs font-extrabold text-white">
                    <span>DURESS · CRITICAL</span>
                    <button
                      type="button"
                      onClick={() => stopSirenLoop()}
                      className="rounded bg-black/40 px-2 py-0.5 text-[10px]"
                    >
                      Silence Siren
                    </button>
                  </div>
                )}

                {!assignedIncident.duress && assignedIncident.cancelRequested && (
                  <div className="mb-2.5 rounded-xl border border-amber-400/70 bg-amber-950/80 px-3 py-2 text-xs text-amber-100">
                    <div className="font-extrabold">
                      Cancel requested - verify before standing down
                    </div>
                    <div className="mt-0.5 text-[11px] text-amber-200">
                      Proceed with caution. Verify identity before standing down.
                    </div>
                  </div>
                )}

                {assignedIncident.callbackRequired && (
                  <div className="mb-2 inline-block rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                    Callback verification required
                  </div>
                )}

                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                      NAVIGATING TO SOS · {assignedIncident.id}
                    </div>
                    <div className="mt-0.5 font-display text-lg font-bold text-white">
                      {assignedIncident.citizenName}
                    </div>
                  </div>
                  <a
                    href={`tel:${assignedIncident.citizenPhone}`}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600/30 px-3 py-1.5 font-mono text-xs font-bold text-blue-200 hover:bg-blue-600/50"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    Call
                  </a>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <div className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Live Distance
                    </div>
                    <div className="font-mono text-lg font-bold text-sky-300">
                      {formatDistance(liveNavDistance)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-wider text-slate-400">
                      Est. ETA
                    </div>
                    <div className="font-mono text-lg font-bold text-emerald-300">
                      {liveNavEta ? `${liveNavEta} min` : '—'}
                    </div>
                  </div>
                </div>

                {assignedIncident.evidence?.length > 0 && (
                  <div className="mt-2 font-mono text-[11px] text-sky-300">
                    Evidence recorded: {assignedIncident.evidence.length} item(s)
                  </div>
                )}

                <div className="mt-3 flex gap-2">
                  <a
                    href={`https://www.google.com/maps/dir/?api=1&destination=${assignedIncident.lat},${assignedIncident.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 py-3 text-xs font-bold text-slate-200 hover:bg-slate-700"
                  >
                    <Navigation className="h-4 w-4 text-sky-400" />
                    Directions
                  </a>
                  <button
                    type="button"
                    onClick={() => setClosingModalOpen(true)}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 py-3 text-xs font-bold uppercase tracking-wider text-white shadow-lg hover:bg-emerald-500 active:scale-[0.98]"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Resolve
                  </button>
                </div>
              </div>
            ) : (
              <div className="absolute bottom-4 left-4 right-4 z-[450] flex justify-center gap-2">
                {isNative() && (
                  <button
                    type="button"
                    onClick={() => triggerTestAlert({ delayedBackground: true })}
                    className="rounded-xl border border-slate-700 bg-slate-900/95 px-4 py-3 text-xs font-bold text-amber-300 shadow-xl backdrop-blur hover:bg-slate-800"
                  >
                    BG Alert (3s)
                  </button>
                )}
                <button
                  type="button"
                  onClick={stopDuty}
                  className="rounded-xl border border-slate-700 bg-slate-900/95 px-5 py-3 text-xs font-bold uppercase tracking-wider text-rose-300 shadow-xl backdrop-blur hover:bg-slate-800"
                >
                  Stop Duty
                </button>
              </div>
            )}
          </>
        )}
      </div>

      <Footer compact />
    </div>
  );
}
