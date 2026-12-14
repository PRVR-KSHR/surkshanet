import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Camera,
  CheckCircle2,
  Lock,
  LogOut,
  MapPin,
  Mic,
  Navigation,
  Phone,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { ConnectionPill } from '../components/ConnectionPill';
import { Footer } from '../components/Footer';
import { SurakshaMap } from '../components/SurakshaMap';
import { getOrCreateDeviceId } from '../lib/deviceIdentity';
import {
  captureAudioEvidenceClip,
  compressImageFileToDataUrl,
  uploadEvidenceToIncident,
} from '../lib/evidenceCapture';
import { formatDistance, haversineMeters } from '../lib/geo';
import {
  isInsecureBrowserContext,
  isNative,
  openAppSettings,
  startForegroundLocationWatch,
  startNativeBackgroundWatcher,
  stopForegroundLocationWatch,
  stopNativeBackgroundWatcher,
  triggerHapticImpact,
} from '../lib/nativeBridge';
import { Link } from '../lib/router';
import { apiFetch } from '../lib/serverConfig';
import { clearCitizenSession, getCitizenSession, saveCitizenSession } from '../lib/session';
import { getSocket } from '../lib/socket';

const HOLD_DURATION_MS = 1500;
const RING_RADIUS = 44;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const LEGAL_NOTICE = 'Every alert is recorded. False or misleading alerts may be legally actionable.';

function normalizeCitizenStatus(inc) {
  if (!inc) return null;
  const raw = inc.citizenStatus || inc.status;
  if (raw === 'NEW') return 'SENT';
  if (raw === 'ACCEPTED') return 'DISPATCHED';
  if (raw === 'CANCEL_REQUESTED_VERIFY') return 'VERIFICATION_PENDING';
  return raw;
}

function getCoarseEtaDisplay(inc) {
  if (!inc) return null;
  if (inc.coarseEtaRange) return inc.coarseEtaRange;
  const mins = Number(inc.acceptedBy?.etaMinutes);
  if (!Number.isFinite(mins)) return null;
  if (mins <= 10) return 'within 10 min';
  if (mins <= 20) return 'within 20 min';
  return 'en route';
}

function playDispatchedChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.14;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.26);
    });
  } catch {
    // Ignore blocked audio if user hasn't interacted
  }
}

function playNearbySosTone() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [784, 659.25, 784].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const start = ctx.currentTime + idx * 0.18;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.17);
    });
  } catch {
    // Ignore blocked audio
  }
}

export function CitizenPage({ roleLocked = false, serverUrl = '', onOpenServerSettings } = {}) {
  const [session, setSession] = useState(() => {
    const saved = getCitizenSession();
    if (saved && saved.name && saved.phone && saved.citizenToken) return saved;
    return null;
  });

  const savedDraft = getCitizenSession();
  const [nameInput, setNameInput] = useState(savedDraft?.name || '');
  const [phoneInput, setPhoneInput] = useState(savedDraft?.phone || '');
  const [loginError, setLoginError] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [deviceId, setDeviceId] = useState('');
  const [demoMode, setDemoMode] = useState(false);
  const [myPos, setMyPos] = useState(null);
  const [gpsError, setGpsError] = useState('');
  const [insecureOrigin] = useState(() => isInsecureBrowserContext());
  const [tunnelUrl, setTunnelUrl] = useState('');
  const [pickOnMap, setPickOnMap] = useState(false);
  const [officers, setOfficers] = useState([]);
  const [socketConnected, setSocketConnected] = useState(false);
  const [selectedOfficer, setSelectedOfficer] = useState(null);

  // SOS hold & incident state
  const [holdProgress, setHoldProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const [holdHint, setHoldHint] = useState('');
  const [sendingSos, setSendingSos] = useState(false);
  const [sosError, setSosError] = useState('');
  const [activeIncident, setActiveIncident] = useState(null);
  const [submittingCancel, setSubmittingCancel] = useState(false);

  // Nearby community SOS alerts triggered by other citizens near this user
  const [nearbyAlerts, setNearbyAlerts] = useState([]);

  // Photo & audio evidence status
  const [photoStatus, setPhotoStatus] = useState('');
  const [audioStatus, setAudioStatus] = useState('');

  const holdRafRef = useRef(null);
  const holdStartRef = useRef(0);
  const activeIncidentRef = useRef(null);
  const myPosRef = useRef(null);
  const bgSosWatcherRef = useRef(null);
  const deviceIdRef = useRef('');
  activeIncidentRef.current = activeIncident;
  myPosRef.current = myPos;
  deviceIdRef.current = deviceId;

  useEffect(() => {
    getOrCreateDeviceId().then((id) => setDeviceId(id));
  }, []);

  useEffect(() => {
    apiFetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        setDemoMode(Boolean(d?.demoMode));
        if (d?.tunnelUrl) setTunnelUrl(d.tunnelUrl);
      })
      .catch(() => {});
  }, []);

  // Socket connection: register citizen token & receive sanitized incident updates only
  useEffect(() => {
    if (!session) return undefined;

    const socket = getSocket();

    const registerCitizen = () => {
      socket.emit('citizen:register', {
        phone: session.phone,
        citizenToken: session.citizenToken,
      });
      if (myPosRef.current) {
        socket.emit('citizen:position', {
          phone: session.phone,
          citizenToken: session.citizenToken,
          lat: Math.round(myPosRef.current.lat * 500) / 500,
          lng: Math.round(myPosRef.current.lng * 500) / 500,
        });
      }
    };

    const onConnect = () => {
      setSocketConnected(true);
      registerCitizen();
    };
    const onDisconnect = () => setSocketConnected(false);
    const onDemoState = (st) => {
      if (typeof st?.demoMode === 'boolean') {
        setDemoMode(st.demoMode);
      }
    };
    const onPositions = (payload) => {
      // Only populate police markers if server explicitly runs in DEMO_MODE=true
      if (Array.isArray(payload?.officers)) {
        setOfficers(payload.officers);
      }
    };
    const onSnapshot = (payload) => {
      if (!Array.isArray(payload?.incidents)) return;
      const mine = payload.incidents[0];
      if (mine && mine.citizenStatus !== 'RESOLVED') {
        setActiveIncident(mine);
      }
    };
    const onIncidentUpdate = (incident) => {
      if (!incident) return;
      const nextStatus = normalizeCitizenStatus(incident);
      const current = activeIncidentRef.current;
      const prevStatus = normalizeCitizenStatus(current);
      if (!current || incident.id === current.id) {
        if (nextStatus === 'DISPATCHED' && prevStatus !== 'DISPATCHED') {
          triggerHapticImpact('Heavy');
          playDispatchedChime();
        }
        setActiveIncident(incident);
      }
    };
    const onNearbySos = (alert) => {
      if (!alert?.incidentId) return;
      triggerHapticImpact('Heavy');
      if (navigator.vibrate) {
        navigator.vibrate([250, 120, 250]);
      }
      playNearbySosTone();
      setNearbyAlerts((prev) => {
        const filtered = prev.filter((item) => item.incidentId !== alert.incidentId);
        return [alert, ...filtered].slice(0, 3);
      });
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification('SurakshaNet · Nearby SOS Alert', {
            body: `${alert.approxZoneText ? `(${alert.approxZoneText}) ` : ''}${alert.message}`,
            tag: `nearby-${alert.incidentId}`,
          });
        } catch {
          // Ignore browser notification failure
        }
      }
    };
    const onNearbySosUpdate = (update) => {
      if (!update?.incidentId) return;
      setNearbyAlerts((prev) =>
        prev.map((item) =>
          item.incidentId === update.incidentId
            ? { ...item, status: update.status, message: update.message }
            : item
        )
      );
    };

    setSocketConnected(socket.connected);
    if (socket.connected) registerCitizen();

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('demo:state', onDemoState);
    socket.on('police:positions', onPositions);
    socket.on('incidents:snapshot', onSnapshot);
    socket.on('incident:update', onIncidentUpdate);
    socket.on('citizen:nearby-sos', onNearbySos);
    socket.on('citizen:nearby-sos-update', onNearbySosUpdate);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('demo:state', onDemoState);
      socket.off('police:positions', onPositions);
      socket.off('incidents:snapshot', onSnapshot);
      socket.off('incident:update', onIncidentUpdate);
      socket.off('citizen:nearby-sos', onNearbySos);
      socket.off('citizen:nearby-sos-update', onNearbySosUpdate);
    };
  }, [session]);

  const activeTrackingIncidentId = useMemo(() => {
    if (
      activeIncident &&
      activeIncident.citizenStatus !== 'RESOLVED' &&
      activeIncident.status !== 'RESOLVED'
    ) {
      return activeIncident.id;
    }
    return null;
  }, [activeIncident]);

  // Share coarse ~220m proximity coordinates while logged in so nearby citizens can be alerted
  useEffect(() => {
    if (!session || !myPos) return undefined;
    getSocket().emit('citizen:position', {
      phone: session.phone,
      citizenToken: session.citizenToken,
      lat: Math.round(myPos.lat * 500) / 500,
      lng: Math.round(myPos.lng * 500) / 500,
    });
    return undefined;
  }, [session, myPos?.lat, myPos?.lng]);

  // Local GPS watch: exact coordinates are sent to server ONLY when SOS is active
  useEffect(() => {
    if (!session) return undefined;
    let cancelled = false;
    let fgHandle = null;

    startForegroundLocationWatch(
      (nextPos) => {
        if (cancelled) return;
        setGpsError('');
        setMyPos(nextPos);

        const targetId =
          activeIncidentRef.current &&
          activeIncidentRef.current.citizenStatus !== 'RESOLVED' &&
          activeIncidentRef.current.status !== 'RESOLVED'
            ? activeIncidentRef.current.id
            : null;

        if (targetId) {
          getSocket().emit('citizen:sos-location', {
            incidentId: targetId,
            lat: nextPos.lat,
            lng: nextPos.lng,
            accuracy: nextPos.accuracy,
          });
        }
      },
      (errMsg) => {
        if (cancelled) return;
        setGpsError(errMsg || 'Unable to access GPS location. Enable Location permissions.');
      }
    ).then((handle) => {
      if (cancelled) {
        stopForegroundLocationWatch(handle);
      } else {
        fgHandle = handle;
      }
    });

    return () => {
      cancelled = true;
      stopForegroundLocationWatch(fgHandle);
    };
  }, [session]);

  // Heartbeat exact location ONLY while SOS incident is active
  useEffect(() => {
    if (!session || !activeTrackingIncidentId) return undefined;

    const hb = setInterval(() => {
      const p = myPosRef.current;
      if (p) {
        getSocket().emit('citizen:sos-location', {
          incidentId: activeTrackingIncidentId,
          lat: p.lat,
          lng: p.lng,
          accuracy: p.accuracy,
        });
      }
    }, 2500);

    return () => clearInterval(hb);
  }, [session, activeTrackingIncidentId]);

  // Native background foreground service ONLY while visible SOS is active
  useEffect(() => {
    if (!session || !isNative()) return undefined;
    const visibleActive =
      activeIncident &&
      activeIncident.citizenStatus !== 'RESOLVED' &&
      activeIncident.status !== 'RESOLVED';

    if (!visibleActive) {
      if (bgSosWatcherRef.current) {
        stopNativeBackgroundWatcher(bgSosWatcherRef.current);
        bgSosWatcherRef.current = null;
      }
      return undefined;
    }

    let cancelled = false;
    const incId = activeIncident.id;

    startNativeBackgroundWatcher(
      {
        backgroundTitle: 'SurakshaNet · SOS Active',
        backgroundMessage: 'Sharing your live location with Police',
        distanceFilter: 5,
        requestPermissions: false,
      },
      (nextPos) => {
        if (cancelled) return;
        setMyPos(nextPos);
        getSocket().emit('citizen:sos-location', {
          incidentId: incId,
          lat: nextPos.lat,
          lng: nextPos.lng,
          accuracy: nextPos.accuracy,
        });
      },
      () => {}
    ).then((handle) => {
      if (cancelled) {
        stopNativeBackgroundWatcher(handle);
      } else {
        bgSosWatcherRef.current = handle;
      }
    });

    return () => {
      cancelled = true;
      if (bgSosWatcherRef.current) {
        stopNativeBackgroundWatcher(bgSosWatcherRef.current);
        bgSosWatcherRef.current = null;
      }
    };
  }, [session, activeIncident?.id, activeIncident?.citizenStatus, activeIncident?.status]);

  const nearestOfficer = useMemo(() => {
    if (!demoMode || !myPos || officers.length === 0) return null;
    let best = null;
    for (const o of officers) {
      const dist = haversineMeters(myPos.lat, myPos.lng, o.lat, o.lng);
      if (!best || dist < best.distanceMeters) {
        best = { ...o, distanceMeters: dist };
      }
    }
    return best;
  }, [demoMode, myPos, officers]);

  const startEvidenceCaptureOnSos = useCallback(async (incidentId) => {
    setAudioStatus('Recording 10s audio evidence...');
    const clip = await captureAudioEvidenceClip(10000);
    await uploadEvidenceToIncident(incidentId, {
      ...clip,
      type: 'audio',
      deviceId: deviceIdRef.current,
    });
    setAudioStatus(
      clip.ok
        ? '10s audio evidence attached.'
        : clip.status === 'PERMISSION_DENIED'
        ? 'Mic permission denied (logged).'
        : 'Audio unavailable (logged).'
    );
  }, []);

  const triggerSos = useCallback(() => {
    if (!session || !myPos || sendingSos) return;
    setSendingSos(true);
    setSosError('');
    setHoldHint('');
    setAudioStatus('');
    setPhotoStatus('');

    triggerHapticImpact('heavy');

    getSocket().emit(
      'citizen:sos',
      {
        citizenName: session.name,
        citizenPhone: session.phone,
        citizenToken: session.citizenToken,
        deviceId: deviceIdRef.current,
        lat: myPos.lat,
        lng: myPos.lng,
        accuracy: myPos.accuracy,
      },
      (res) => {
        setSendingSos(false);
        if (!res?.ok) {
          setSosError(res?.error || 'Could not send SOS. Please try again.');
          return;
        }
        setActiveIncident(res.incident);
        setSelectedOfficer(null);
        startEvidenceCaptureOnSos(res.incident.id);
      }
    );
  }, [session, myPos, sendingSos, startEvidenceCaptureOnSos]);

  const cancelHold = useCallback((showShortTapHint = false) => {
    if (holdRafRef.current) {
      cancelAnimationFrame(holdRafRef.current);
      holdRafRef.current = null;
    }
    setIsHolding(false);
    setHoldProgress(0);
    if (showShortTapHint) {
      setHoldHint('Hold the SOS button for 1.5 seconds to send alert.');
      setTimeout(() => setHoldHint(''), 2500);
    }
  }, []);

  const startHold = useCallback(
    (e) => {
      e.preventDefault();
      if (!myPos || sendingSos || activeIncident) return;
      setSosError('');
      setHoldHint('');
      setIsHolding(true);
      holdStartRef.current = performance.now();

      triggerHapticImpact('light');

      const tick = (now) => {
        const elapsed = now - holdStartRef.current;
        const pct = Math.min(1, elapsed / HOLD_DURATION_MS);
        setHoldProgress(pct);
        if (pct >= 1) {
          holdRafRef.current = null;
          setIsHolding(false);
          setHoldProgress(0);
          triggerSos();
        } else {
          holdRafRef.current = requestAnimationFrame(tick);
        }
      };

      holdRafRef.current = requestAnimationFrame(tick);
    },
    [myPos, sendingSos, activeIncident, triggerSos]
  );

  useEffect(() => {
    return () => {
      if (holdRafRef.current) cancelAnimationFrame(holdRafRef.current);
    };
  }, []);

  // Direct cancel request without PIN; Police verify before formal incident closure
  const handleCancelRequest = () => {
    if (!activeIncident || !session || submittingCancel) return;
    setSosError('');
    setSubmittingCancel(true);

    getSocket().emit(
      'citizen:cancel-request',
      {
        incidentId: activeIncident.id,
        citizenToken: session.citizenToken,
        deviceId: deviceIdRef.current,
      },
      (res) => {
        setSubmittingCancel(false);
        if (!res?.ok) {
          setSosError(res?.error || 'Could not send cancel request.');
          return;
        }
        setActiveIncident(res.incident);
      }
    );
  };

  const handlePhotoSelected = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeIncident) return;
    setPhotoStatus('Uploading photo evidence...');
    try {
      const compressed = await compressImageFileToDataUrl(file);
      const res = await uploadEvidenceToIncident(activeIncident.id, {
        ...compressed,
        deviceId: deviceIdRef.current,
      });
      setPhotoStatus(res?.ok ? 'Photo evidence attached.' : 'Failed to upload photo.');
    } catch {
      setPhotoStatus('Unable to process photo.');
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoggingIn(true);
    try {
      const devId = deviceId || (await getOrCreateDeviceId());
      const res = await apiFetch('/api/login/citizen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: nameInput.trim(),
          phone: phoneInput.replace(/\D/g, ''),
          deviceId: devId,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setLoginError(data.error || 'Login failed');
        return;
      }
      saveCitizenSession(data.session);
      setSession(data.session);
    } catch {
      setLoginError('Network error connecting to server.');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = () => {
    clearCitizenSession();
    setSession(null);
    setMyPos(null);
    setActiveIncident(null);
    setNearbyAlerts([]);
  };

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
            <span className="font-display text-sm font-bold text-white">SurakshaNet Citizen</span>
          )}
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs uppercase tracking-wider text-rose-400">
              Citizen Onboarding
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

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-5 py-6">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-600 text-white">
                <User className="h-5 w-5" />
              </div>
              <div>
                <h1 className="font-display text-xl font-bold text-white">Citizen Login</h1>
                <p className="text-xs text-slate-400">Name &amp; 10-digit mobile number (no OTP/PIN)</p>
              </div>
            </div>

            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Full Name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    required
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="e.g. Ananya Kumari"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 py-3 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Mobile Number (10 digits)
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-500" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="9876543210"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 py-3 pl-10 pr-4 font-mono text-sm text-white placeholder-slate-500 focus:border-rose-500 focus:outline-none"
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
                className="w-full rounded-xl bg-rose-600 py-3.5 text-sm font-bold text-white shadow-lg shadow-rose-950/50 transition hover:bg-rose-500 active:scale-[0.99] disabled:opacity-60"
              >
                {loggingIn ? 'Signing In...' : 'Open Safety Map'}
              </button>
            </form>

            <div className="mt-4 flex items-start gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-[11px] leading-relaxed text-slate-400">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>
                Exact GPS stays on your device until SOS is active; coarse area enables nearby
                citizen community alerts. {LEGAL_NOTICE}
              </span>
            </div>
          </div>
        </main>

        <Footer />
      </div>
    );
  }

  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - holdProgress);
  const citizenStatus = normalizeCitizenStatus(activeIncident);
  const coarseEta = getCoarseEtaDisplay(activeIncident);

  return (
    <div className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Full-screen map */}
      <div className="relative flex-1">
        <SurakshaMap
          selfPosition={myPos}
          selfRole="citizen"
          officers={demoMode ? officers : []}
          incidents={
            demoMode && activeIncident && citizenStatus !== 'RESOLVED' ? [activeIncident] : []
          }
          citizenDistanceFrom={demoMode ? myPos : null}
          highlightedOfficerId={demoMode ? activeIncident?.acceptedBy?.policeId || null : null}
          onSelectOfficer={demoMode ? (officer) => setSelectedOfficer(officer) : undefined}
          onMapClick={
            pickOnMap || (!myPos && insecureOrigin)
              ? (lat, lng) => {
                  const picked = { lat, lng, accuracy: 15 };
                  setGpsError('');
                  setPickOnMap(false);
                  setMyPos(picked);
                }
              : undefined
          }
          className="h-full w-full"
        />

        {/* Floating Top HUD */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-[450] mx-auto flex w-full max-w-2xl flex-col gap-2 p-3">
          {demoMode && (
            <div className="pointer-events-auto rounded-xl border border-amber-400 bg-amber-500 px-3 py-1.5 text-center font-mono text-[11px] font-extrabold uppercase tracking-wider text-slate-950 shadow-lg">
              DEMO MODE ACTIVE — Police markers &amp; exact ETA visible for demonstration only
            </div>
          )}

          <div className="pointer-events-auto flex items-center justify-between gap-2 rounded-2xl border border-slate-700 bg-[#0B1220]/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-2.5">
              {!roleLocked && (
                <Link
                  to="/"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:text-white"
                  title="Back to Home"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Link>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <div className="truncate text-sm font-bold text-white">{session.name}</div>
                  <ConnectionPill compact />
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      socketConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                    }`}
                  />
                  <span>{demoMode ? `${officers.length} patrol(s) live` : 'Protected mode'}</span>
                  {myPos && <span>· ±{myPos.accuracy}m</span>}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {onOpenServerSettings && (
                <button
                  type="button"
                  onClick={onOpenServerSettings}
                  title={serverUrl ? `Server: ${serverUrl}` : 'Server settings'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/90 text-slate-300 hover:text-white"
                >
                  <Settings className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={handleLogout}
                className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5" />
                Exit
              </button>
            </div>
          </div>

          {/* Top Status / Nearest Police Banner */}
          {activeIncident && citizenStatus !== 'RESOLVED' ? (
            <div
              className={`pointer-events-auto flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 shadow-xl backdrop-blur-md ${
                citizenStatus === 'DISPATCHED'
                  ? 'border-emerald-400/70 bg-emerald-950/90 text-emerald-100'
                  : citizenStatus === 'VERIFICATION_PENDING'
                  ? 'border-amber-400/70 bg-amber-950/90 text-amber-100'
                  : 'border-rose-400/70 bg-rose-950/90 text-rose-100'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {citizenStatus === 'DISPATCHED' ? (
                  <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-300" />
                ) : citizenStatus === 'VERIFICATION_PENDING' ? (
                  <ShieldAlert className="h-5 w-5 shrink-0 text-amber-300" />
                ) : (
                  <span className="h-3 w-3 shrink-0 rounded-full bg-rose-400 animate-ping" />
                )}
                <div className="min-w-0 text-xs sm:text-sm font-semibold">
                  {citizenStatus === 'DISPATCHED' ? (
                    <span>
                      Police on the way!
                      {coarseEta ? (
                        <span className="ml-1.5 font-mono font-bold text-emerald-300">
                          (ETA: {coarseEta})
                        </span>
                      ) : null}
                    </span>
                  ) : citizenStatus === 'VERIFICATION_PENDING' ? (
                    <span>Cancel requested — officer will verify before closing</span>
                  ) : (
                    <span>SOS sent — waiting for nearest patrol unit to respond...</span>
                  )}
                </div>
              </div>
              {myPos && (
                <span className="shrink-0 rounded-md bg-black/30 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                  SOS LIVE
                </span>
              )}
            </div>
          ) : demoMode ? (
            <div className="pointer-events-auto flex items-center justify-between gap-3 rounded-xl border border-blue-500/50 bg-[#0B1220]/95 px-3.5 py-2.5 shadow-xl backdrop-blur-md">
              <div className="flex min-w-0 items-center gap-2.5">
                <Shield className="h-5 w-5 shrink-0 text-blue-400" />
                {nearestOfficer ? (
                  <div className="truncate text-xs sm:text-sm">
                    <span className="text-slate-300">Nearest police: </span>
                    <strong className="text-white">{nearestOfficer.name}</strong>
                    <span className="ml-1.5 font-mono font-bold text-sky-300">
                      {formatDistance(nearestOfficer.distanceMeters)}
                    </span>
                  </div>
                ) : (
                  <div className="text-xs text-slate-300">
                    {myPos ? 'No officers currently on duty nearby.' : 'Acquiring your GPS position...'}
                  </div>
                )}
              </div>
              {myPos && (
                <span className="shrink-0 rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                  GPS READY
                </span>
              )}
            </div>
          ) : (
            <div className="pointer-events-auto flex items-center justify-between gap-3 rounded-xl border border-slate-700 bg-[#0B1220]/95 px-3.5 py-2 shadow-xl backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs text-slate-200">
                <Shield className="h-4 w-4 shrink-0 text-blue-400" />
                <span>Patrol positions hidden for operational security.</span>
              </div>
              {myPos && (
                <span className="shrink-0 rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                  GPS READY
                </span>
              )}
            </div>
          )}

          {/* Privacy + Legal Notice */}
          <div className="pointer-events-auto flex flex-col gap-1 rounded-lg border border-slate-700/90 bg-[#060A14]/90 px-3 py-1.5 text-[11px] text-slate-200 shadow-lg backdrop-blur-md">
            <div className="flex items-center gap-2">
              <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
              <span>
                {activeIncident && citizenStatus !== 'RESOLVED'
                  ? 'SOS active — sharing live location with responding police.'
                  : 'Exact GPS stays on phone until SOS; coarse area enables nearby alerts.'}
              </span>
            </div>
            <div className="text-[10px] text-amber-300/90">{LEGAL_NOTICE}</div>
          </div>

          {/* Nearby Citizen SOS Community Alerts */}
          {nearbyAlerts.map((alert) => {
            const isResolved = alert.status === 'RESOLVED';
            const isDispatched = alert.status === 'DISPATCHED';
            return (
              <div
                key={alert.incidentId}
                className={`pointer-events-auto flex items-start justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 shadow-xl backdrop-blur-md ${
                  isResolved
                    ? 'border-emerald-500/50 bg-emerald-950/90 text-emerald-100'
                    : isDispatched
                    ? 'border-sky-400/70 bg-sky-950/90 text-sky-100'
                    : 'border-amber-400/80 bg-[#231404]/95 text-amber-100'
                }`}
              >
                <div className="flex min-w-0 items-start gap-2.5">
                  <BellRing
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      isResolved
                        ? 'text-emerald-300'
                        : isDispatched
                        ? 'text-sky-300'
                        : 'animate-bounce text-amber-400'
                    }`}
                  />
                  <div className="min-w-0 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5 font-bold">
                      <span>
                        {isResolved
                          ? 'Nearby Alert Resolved'
                          : isDispatched
                          ? 'Nearby SOS · Police Responding'
                          : 'Nearby Citizen SOS Alert'}
                      </span>
                      {alert.approxZoneText && !isResolved && (
                        <span className="rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-amber-200">
                          {alert.approxZoneText}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 leading-snug text-slate-200">{alert.message}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setNearbyAlerts((prev) =>
                      prev.filter((item) => item.incidentId !== alert.incidentId)
                    )
                  }
                  className="shrink-0 rounded-lg bg-black/25 p-1 text-slate-300 hover:text-white"
                  aria-label="Dismiss nearby alert"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}

          {(gpsError || insecureOrigin) && (
            <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/60 bg-[#1B1307]/95 px-3 py-2 text-xs text-amber-100 shadow-xl backdrop-blur-md">
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  {insecureOrigin
                    ? 'GPS blocked on http:// LAN IP — mobile browsers require HTTPS.'
                    : gpsError}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {insecureOrigin && tunnelUrl && (
                  <a
                    href={`${tunnelUrl}/citizen`}
                    className="shrink-0 rounded-lg bg-emerald-500 px-2.5 py-1 font-bold text-slate-950 hover:bg-emerald-400"
                  >
                    Open HTTPS Link -&gt;
                  </a>
                )}
                {isNative() && (
                  <button
                    type="button"
                    onClick={() => openAppSettings()}
                    className="shrink-0 rounded-lg bg-slate-800 px-2.5 py-1 font-mono text-[10px] font-bold text-white hover:bg-slate-700"
                  >
                    Settings
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setPickOnMap((v) => !v)}
                  className={`shrink-0 rounded-lg px-2.5 py-1 font-mono text-[10px] font-bold ${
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
                    setGpsError('');
                    setMyPos({ lat: 25.5941, lng: 85.1376, accuracy: 15 });
                  }}
                  className="shrink-0 rounded-lg bg-amber-500/25 px-2.5 py-1 font-mono text-[10px] font-bold text-amber-100 hover:bg-amber-500/40"
                >
                  Use Demo GPS
                </button>
              </div>
            </div>
          )}

          {sosError && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-rose-500/60 bg-rose-950/95 px-3 py-2 text-xs text-rose-100 shadow-lg">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
              <span>{sosError}</span>
            </div>
          )}
        </div>

        {/* Selected Officer Info Pill (DEMO_MODE only) */}
        {demoMode && selectedOfficer && !activeIncident && (
          <div className="absolute bottom-36 left-3 right-3 z-[450] mx-auto max-w-md rounded-2xl border border-slate-700 bg-[#0B1220]/95 p-3.5 shadow-2xl backdrop-blur-md">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-blue-400">
                    {selectedOfficer.policeId}
                  </span>
                  {selectedOfficer.isSimulated && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                      SIMULATED
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-sm font-bold text-white">{selectedOfficer.name}</div>
                {myPos && (
                  <div className="mt-1 flex items-center gap-1 text-xs text-sky-300">
                    <Navigation className="h-3.5 w-3.5" />
                    <span>
                      {formatDistance(
                        haversineMeters(
                          myPos.lat,
                          myPos.lng,
                          selectedOfficer.lat,
                          selectedOfficer.lng
                        )
                      )}{' '}
                      from you
                    </span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedOfficer(null)}
                className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-300"
              >
                Close
              </button>
            </div>
          </div>
        )}

        {/* Bottom Dock: Hold-for-1.5s SOS OR Sanitized Active Incident Status */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-[460] flex flex-col items-center px-4">
          {!activeIncident ? (
            <div className="pointer-events-auto flex flex-col items-center">
              {holdHint && (
                <div className="mb-2 rounded-full border border-rose-500/50 bg-slate-950/90 px-3.5 py-1 text-xs font-medium text-rose-200 shadow-lg">
                  {holdHint}
                </div>
              )}

              <button
                type="button"
                disabled={!myPos || sendingSos}
                onPointerDown={startHold}
                onPointerUp={() => {
                  if (isHolding) cancelHold(true);
                }}
                onPointerLeave={() => {
                  if (isHolding) cancelHold(false);
                }}
                onPointerCancel={() => {
                  if (isHolding) cancelHold(false);
                }}
                onContextMenu={(e) => e.preventDefault()}
                aria-label="Hold for 1.5 seconds to send SOS"
                className={`no-touch-callout relative flex h-28 w-28 items-center justify-center rounded-full shadow-2xl transition-transform ${
                  isHolding ? 'scale-105' : 'active:scale-95'
                } ${
                  !myPos
                    ? 'cursor-not-allowed bg-slate-800 text-slate-400'
                    : 'bg-gradient-to-b from-rose-500 to-rose-700 text-white shadow-rose-950/70'
                }`}
              >
                <svg
                  className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
                  viewBox="0 0 104 104"
                >
                  <circle
                    cx="52"
                    cy="52"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="rgba(255,255,255,0.22)"
                    strokeWidth="6"
                  />
                  <circle
                    cx="52"
                    cy="52"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={RING_CIRCUMFERENCE}
                    strokeDashoffset={strokeDashoffset}
                  />
                </svg>

                <div className="pointer-events-none flex flex-col items-center text-center">
                  <span className="font-display text-2xl font-extrabold tracking-wider">
                    {sendingSos ? '...' : 'SOS'}
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-rose-100">
                    {!myPos ? 'Wait GPS' : isHolding ? 'Keep Holding' : 'Hold 1.5s'}
                  </span>
                </div>
              </button>
            </div>
          ) : (
            <div className="pointer-events-auto w-full max-w-md rounded-2xl border border-slate-700 bg-[#0B1220]/95 p-4 shadow-2xl backdrop-blur-md">
              {citizenStatus === 'SENT' && (
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-2 rounded-full bg-rose-500/20 px-2.5 py-1 font-mono text-[11px] font-bold text-rose-300">
                      <span className="h-2 w-2 rounded-full bg-rose-400 animate-ping" />
                      STATUS: SENT · {activeIncident.id}
                    </span>
                  </div>
                  <div className="mt-2.5 text-base font-bold text-white">
                    Emergency alert sent
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    Your emergency alert has been recorded and forwarded to nearby units.
                  </p>
                </div>
              )}

              {citizenStatus === 'DISPATCHED' && (
                <div className="rounded-xl border border-emerald-500/50 bg-emerald-950/35 p-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/25 px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-200">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      POLICE DISPATCHED · {activeIncident.id}
                    </span>
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  </div>
                  <div className="mt-2 text-base font-extrabold text-white">
                    Help is on the way!
                    {coarseEta ? (
                      <span className="ml-1.5 text-emerald-300">({coarseEta})</span>
                    ) : null}
                  </div>
                  {demoMode && activeIncident.acceptedBy && (
                    <div className="mt-1 font-mono text-xs text-amber-300">
                      [DEMO] {activeIncident.acceptedBy.name} · {activeIncident.acceptedBy.distanceText} ·
                      ETA {activeIncident.acceptedBy.etaMinutes}m
                    </div>
                  )}
                  <p className="mt-1 text-xs text-emerald-100/90">
                    An officer has accepted your SOS and is responding to your location. Keep this
                    screen open until verified.
                  </p>
                </div>
              )}

              {citizenStatus === 'VERIFICATION_PENDING' && (
                <div>
                  <div className="flex items-center gap-2 text-amber-300">
                    <ShieldAlert className="h-5 w-5" />
                    <span className="font-mono text-xs font-bold uppercase tracking-wider">
                      STATUS: VERIFICATION_PENDING
                    </span>
                  </div>
                  <div className="mt-2 text-base font-bold text-white">
                    Request received. Police will verify.
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    An officer will verify your identity before closing this alert.
                  </p>
                </div>
              )}

              {citizenStatus === 'RESOLVED' && (
                <div>
                  <div className="flex items-center gap-2 text-emerald-300">
                    <CheckCircle2 className="h-5 w-5" />
                    <span className="font-display text-base font-bold">Incident Resolved</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    {activeIncident.statusMessage || 'Incident closed by Police.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveIncident(null)}
                    className="mt-3 w-full rounded-xl bg-slate-800 py-2.5 text-xs font-bold text-white hover:bg-slate-700"
                  >
                    Back to Safety Map
                  </button>
                </div>
              )}

              {citizenStatus !== 'RESOLVED' && (
                <>
                  {/* Audio & Optional Photo Evidence Bar */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/75 px-3 py-2 text-[11px]">
                    <div className="flex items-center gap-1.5 text-slate-300">
                      <Mic className="h-3.5 w-3.5 text-rose-400" />
                      <span>{audioStatus || 'Audio evidence ready'}</span>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 font-semibold text-sky-300 hover:bg-slate-700">
                      <Camera className="h-3.5 w-3.5" />
                      <span>Add Photo</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handlePhotoSelected}
                        className="hidden"
                      />
                    </label>
                  </div>
                  {photoStatus && (
                    <div className="mt-1 text-[11px] text-sky-300">{photoStatus}</div>
                  )}

                  <div className="mt-2 text-[10px] text-amber-300/90">{LEGAL_NOTICE}</div>

                  {citizenStatus !== 'VERIFICATION_PENDING' && (
                    <button
                      type="button"
                      disabled={submittingCancel}
                      onClick={handleCancelRequest}
                      className="mt-2.5 w-full rounded-xl border border-emerald-500/40 bg-emerald-600/20 py-2.5 text-xs font-bold uppercase tracking-wider text-emerald-200 transition hover:bg-emerald-600/30 active:scale-[0.99] disabled:opacity-60"
                    >
                      {submittingCancel ? 'Sending Cancel Request...' : "I'm Safe / Cancel SOS"}
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <Footer compact />
    </div>
  );
}
