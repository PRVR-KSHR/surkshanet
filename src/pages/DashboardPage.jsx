import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Ban,
  Battery,
  Camera,
  CheckCircle2,
  Clock,
  Crosshair,
  LogOut,
  Move,
  Phone,
  PhoneCall,
  Play,
  Shield,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  Square,
  Timer,
  Volume2,
  Zap,
} from 'lucide-react';
import { CloseIncidentModal } from '../components/CloseIncidentModal';
import { ControlRoomGate } from '../components/ControlRoomGate';
import { Footer } from '../components/Footer';
import { SurakshaMap } from '../components/SurakshaMap';
import { Link } from '../lib/router';
import { apiFetch } from '../lib/serverConfig';
import { clearControlRoomKey, getControlRoomKey } from '../lib/session';
import { getSocket } from '../lib/socket';

function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function DashboardPage() {
  const [controlKey, setControlKey] = useState(() => getControlRoomKey());
  const [officers, setOfficers] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [abuseRecords, setAbuseRecords] = useState([]);
  const [demoState, setDemoState] = useState({
    demoMode: false,
    simEnabled: false,
    lockedOverrideIds: [],
  });
  const [socketConnected, setSocketConnected] = useState(false);
  const [lastTickAt, setLastTickAt] = useState(Date.now());
  const [nowMs, setNowMs] = useState(Date.now());

  const [rightTab, setRightTab] = useState('incidents'); // 'incidents' | 'abuse'
  const [showDemoDrawer, setShowDemoDrawer] = useState(false);
  const [dragEnabled, setDragEnabled] = useState(false);
  const [showResolvedOnMap, setShowResolvedOnMap] = useState(false);
  const [selectedIncidentId, setSelectedIncidentId] = useState(null);
  const [focusTarget, setFocusTarget] = useState(null);
  const [closingIncident, setClosingIncident] = useState(null);
  const [closingSubmitting, setClosingSubmitting] = useState(false);
  const [actionToast, setActionToast] = useState('');

  const showToast = (msg) => {
    setActionToast(msg);
    setTimeout(() => setActionToast(''), 3500);
  };

  useEffect(() => {
    if (!controlKey) return undefined;
    const socket = getSocket();

    const joinDashboard = () => {
      socket.emit('dashboard:join', { key: controlKey }, (ack) => {
        if (!ack?.ok) {
          clearControlRoomKey();
          setControlKey('');
        }
      });
    };

    const onConnect = () => {
      setSocketConnected(true);
      joinDashboard();
    };
    const onDisconnect = () => setSocketConnected(false);
    const onPositions = (payload) => {
      if (Array.isArray(payload?.officers)) setOfficers(payload.officers);
      setLastTickAt(Date.now());
    };
    const onSnapshot = (payload) => {
      if (Array.isArray(payload?.incidents)) setIncidents(payload.incidents);
    };
    const onIncidentUpdate = (updated) => {
      if (!updated) return;
      setIncidents((prev) => {
        const idx = prev.findIndex((item) => item.id === updated.id);
        if (idx === -1) return [updated, ...prev];
        const next = [...prev];
        next[idx] = updated;
        return next;
      });
    };
    const onDemoState = (st) => {
      if (st) setDemoState((prev) => ({ ...prev, ...st }));
    };
    const onAbuseWatch = (payload) => {
      if (Array.isArray(payload?.records)) setAbuseRecords(payload.records);
    };

    setSocketConnected(socket.connected);
    if (socket.connected) {
      joinDashboard();
    }

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('police:positions', onPositions);
    socket.on('incidents:snapshot', onSnapshot);
    socket.on('incident:update', onIncidentUpdate);
    socket.on('demo:state', onDemoState);
    socket.on('abuse:watch', onAbuseWatch);

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('police:positions', onPositions);
      socket.off('incidents:snapshot', onSnapshot);
      socket.off('incident:update', onIncidentUpdate);
      socket.off('demo:state', onDemoState);
      socket.off('abuse:watch', onAbuseWatch);
    };
  }, [controlKey]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const streamAgeSec = Math.max(0, Math.round((nowMs - lastTickAt) / 1000));
  const streamHealthy = socketConnected && streamAgeSec <= 3;

  const activeIncidents = useMemo(
    () => incidents.filter((inc) => inc.status !== 'RESOLVED'),
    [incidents]
  );

  const duressCount = useMemo(
    () => activeIncidents.filter((inc) => inc.duress).length,
    [activeIncidents]
  );

  const flaggedAbuseCount = useMemo(
    () => abuseRecords.filter((r) => r.flagged || r.blocked).length,
    [abuseRecords]
  );

  const resolvedIncidents = useMemo(
    () => incidents.filter((inc) => inc.status === 'RESOLVED'),
    [incidents]
  );

  const visibleMapIncidents = useMemo(
    () => (showResolvedOnMap ? incidents : activeIncidents),
    [showResolvedOnMap, incidents, activeIncidents]
  );

  const mapCenter = useMemo(() => {
    if (activeIncidents[0]) {
      return { lat: activeIncidents[0].lat, lng: activeIncidents[0].lng };
    }
    if (officers[0]) {
      return { lat: officers[0].lat, lng: officers[0].lng };
    }
    return { lat: 25.5941, lng: 85.1376 };
  }, [activeIncidents.length, officers.length]);

  const controlHeaders = {
    'Content-Type': 'application/json',
    'x-control-key': controlKey,
  };

  const toggleSimulation = async () => {
    const res = await apiFetch('/api/demo/simulate', {
      method: 'POST',
      headers: controlHeaders,
      body: JSON.stringify({ enabled: !demoState.simEnabled }),
    });
    if (res.status === 401) {
      clearControlRoomKey();
      setControlKey('');
    }
  };

  const triggerFakeSos = async () => {
    const res = await apiFetch('/api/demo/fake-sos', {
      method: 'POST',
      headers: controlHeaders,
      body: JSON.stringify({}),
    });
    if (res.status === 401) {
      clearControlRoomKey();
      setControlKey('');
      return;
    }
    const data = await res.json();
    if (data?.incident) {
      setSelectedIncidentId(data.incident.id);
      setFocusTarget({
        lat: data.incident.lat,
        lng: data.incident.lng,
        zoom: 15,
        key: Date.now(),
      });
    }
  };

  const handleDragOfficer = (policeId, lat, lng) => {
    getSocket().emit('demo:override-position', { policeId, lat, lng, lock: true });
  };

  const handleConfirmClose = ({ incidentId, closingReason, closingNote }) => {
    setClosingSubmitting(true);
    getSocket().emit(
      'incident:resolve',
      {
        incidentId,
        resolvedBy: 'Control Room',
        closingReason,
        closingNote,
      },
      (ack) => {
        setClosingSubmitting(false);
        if (ack?.ok) {
          setClosingIncident(null);
          showToast(`Incident ${incidentId} closed (${closingReason}).`);
        } else {
          showToast(ack?.error || 'Failed to close incident.');
        }
      }
    );
  };

  const handleAbuseAction = async (rec, action) => {
    const res = await apiFetch('/api/abuse/action', {
      method: 'POST',
      headers: controlHeaders,
      body: JSON.stringify({
        targetType: rec.type,
        targetId: rec.id,
        action,
        operator: 'Control Room',
      }),
    });
    if (res.status === 401) {
      clearControlRoomKey();
      setControlKey('');
      return;
    }
    const data = await res.json();
    if (data?.ok) {
      showToast(`Applied "${action}" to ${rec.type} ${rec.id}.`);
    } else {
      showToast(data?.error || 'Failed to apply abuse action.');
    }
  };

  if (!controlKey) {
    return (
      <ControlRoomGate
        title="SurakshaNet Control Room"
        onAuthenticated={(key) => setControlKey(key)}
      />
    );
  }

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#060913] text-slate-100">
      {/* Control Room Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 bg-[#0A1020] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
            title="Home"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-base font-bold tracking-tight text-white sm:text-lg">
                सुरक्षानेट नियंत्रण कक्ष · SURAKSHANET CONTROL ROOM
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                  streamHealthy
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : socketConnected
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    : 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    streamHealthy
                      ? 'bg-emerald-400 animate-pulse'
                      : socketConnected
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                  }`}
                />
                {streamHealthy
                  ? `HEALTHY · ${streamAgeSec}s`
                  : socketConnected
                  ? `DELAYED · ${streamAgeSec}s`
                  : 'DISCONNECTED'}
              </span>
              {demoState.demoMode && (
                <span className="rounded-full border border-amber-500/50 bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                  DEMO_MODE ON
                </span>
              )}
              {duressCount > 0 && (
                <span className="animate-pulse rounded-full border border-rose-400 bg-rose-600 px-2.5 py-0.5 font-mono text-[10px] font-bold text-white">
                  DURESS CRITICAL ({duressCount})
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400">
              आपातकालीन निगरानी एवं पुलिस डिस्पैच केंद्र · Real-Time Emergency Dispatch
            </div>
          </div>
        </div>

        {/* Counters + Demo Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-blue-500/30 bg-blue-950/35 px-3 py-1.5">
            <Shield className="h-4 w-4 text-blue-400" />
            <div>
              <div className="text-[10px] text-slate-400">ड्यूटी पर पुलिस / On Duty</div>
              <div className="font-mono text-sm font-bold text-blue-300">{officers.length}</div>
            </div>
          </div>

          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 ${
              activeIncidents.length > 0
                ? 'border-rose-500/60 bg-rose-950/50'
                : 'border-slate-800 bg-slate-900/80'
            }`}
          >
            <AlertOctagon
              className={`h-4 w-4 ${
                activeIncidents.length > 0 ? 'animate-pulse text-rose-400' : 'text-slate-400'
              }`}
            />
            <div>
              <div className="text-[10px] text-slate-400">सक्रिय SOS / Active SOS</div>
              <div
                className={`font-mono text-sm font-bold ${
                  activeIncidents.length > 0 ? 'text-rose-300' : 'text-slate-200'
                }`}
              >
                {activeIncidents.length}
              </div>
            </div>
          </div>

          <div className="hidden items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/80 px-3 py-1.5 sm:flex">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            <div>
              <div className="text-[10px] text-slate-400">सुलझे / Resolved</div>
              <div className="font-mono text-sm font-bold text-emerald-300">
                {resolvedIncidents.length}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleSimulation}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
              demoState.simEnabled
                ? 'border-amber-400 bg-amber-500 text-slate-950'
                : 'border-amber-500/40 bg-slate-900 text-amber-200 hover:bg-amber-500/20'
            }`}
          >
            {demoState.simEnabled ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {demoState.simEnabled ? 'Stop Sim' : 'Simulate police'}
          </button>

          <button
            type="button"
            onClick={triggerFakeSos}
            className="flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white shadow-lg shadow-rose-950/40 hover:bg-rose-500"
          >
            <Zap className="h-3.5 w-3.5" />
            Fake SOS
          </button>

          <button
            type="button"
            onClick={() => setShowDemoDrawer((v) => !v)}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
              showDemoDrawer
                ? 'border-sky-400/70 bg-sky-500/15 text-sky-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
            More
          </button>

          <button
            type="button"
            onClick={() => {
              clearControlRoomKey();
              setControlKey('');
            }}
            className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-semibold text-slate-300 hover:text-white"
            title="Lock Control Room"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {actionToast && (
        <div className="border-b border-sky-500/40 bg-sky-950/60 px-4 py-1.5 text-center text-xs font-medium text-sky-200">
          {actionToast}
        </div>
      )}

      {/* Collapsible Demo Drawer */}
      {showDemoDrawer && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-950/25 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleSimulation}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-bold transition ${
                demoState.simEnabled
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-amber-500/40 bg-slate-900 text-amber-200 hover:bg-amber-500/20'
              }`}
            >
              {demoState.simEnabled ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {demoState.simEnabled ? 'Stop Simulated Patrols' : 'Simulate Police Movement'}
            </button>

            <button
              type="button"
              onClick={triggerFakeSos}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 font-bold text-white hover:bg-rose-500"
            >
              <Zap className="h-3.5 w-3.5" />
              Trigger Fake SOS
            </button>

            <button
              type="button"
              onClick={() => setDragEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-bold ${
                dragEnabled
                  ? 'border-purple-400 bg-purple-600/30 text-purple-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300'
              }`}
            >
              <Move className="h-3.5 w-3.5" />
              {dragEnabled ? 'Dragging Markers ON' : 'Enable Marker Drag'}
            </button>
          </div>

          <Link
            to="/demo"
            className="font-mono text-xs font-semibold text-amber-300 underline-offset-4 hover:underline"
          >
            Open Full /demo Console -&gt;
          </Link>
        </div>
      )}

      {/* Main Split Grid: Big Tactical Map + Live Incident & Unit Sidebar */}
      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
        {/* Map Column */}
        <div className="relative min-h-[320px] lg:col-span-8">
          <SurakshaMap
            center={mapCenter}
            zoom={14}
            darkTheme
            officers={officers}
            incidents={visibleMapIncidents}
            draggableOfficers={dragEnabled}
            onDragOfficer={handleDragOfficer}
            focusTarget={focusTarget}
            followSelf={false}
            onSelectIncident={(inc) => setSelectedIncidentId(inc.id)}
            className="h-full w-full"
          />

          {/* Map Legend Overlay */}
          <div className="pointer-events-none absolute left-3 top-3 z-[420] flex flex-wrap items-center gap-2">
            <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-700/80 bg-[#0A1020]/90 px-3 py-1.5 text-[11px] backdrop-blur">
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
                गश्त / Patrol
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                प्रतिक्रिया / Responding
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
                सक्रिय SOS / Active
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowResolvedOnMap((v) => !v)}
              className="pointer-events-auto rounded-xl border border-slate-700/80 bg-[#0A1020]/90 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 backdrop-blur hover:text-white"
            >
              {showResolvedOnMap ? 'Hide Resolved Pins' : 'Show Resolved Pins'}
            </button>
          </div>
        </div>

        {/* Right Telemetry Panel: Live Incidents, Evidence, Abuse Watch & Connected Devices */}
        <aside className="flex flex-col overflow-hidden border-t border-slate-800 bg-[#090E1B] lg:col-span-4 lg:border-l lg:border-t-0">
          {/* Tabs: Incident Feed vs Abuse Watch */}
          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setRightTab('incidents')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                  rightTab === 'incidents'
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Activity className="h-3.5 w-3.5 text-rose-400" />
                Incidents ({incidents.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('abuse')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                  rightTab === 'abuse'
                    ? 'bg-amber-500/20 text-amber-200'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                Abuse Watch ({flaggedAbuseCount})
              </button>
            </div>
            <span className="font-mono text-[10px] text-slate-400">
              {activeIncidents.length} active
            </span>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
            {rightTab === 'abuse' ? (
              abuseRecords.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
                  No flagged users or suspicious SOS/cancel patterns detected yet.
                </div>
              ) : (
                abuseRecords.map((rec) => {
                  const scoreTone =
                    rec.riskScore >= 70
                      ? 'bg-rose-500/20 text-rose-300 border-rose-500/50'
                      : rec.riskScore >= 40
                      ? 'bg-amber-500/20 text-amber-200 border-amber-500/50'
                      : 'bg-slate-800 text-slate-300 border-slate-700';

                  return (
                    <div
                      key={`${rec.type}:${rec.id}`}
                      className={`rounded-xl border p-3 text-xs ${
                        rec.blocked
                          ? 'border-rose-500/60 bg-rose-950/30'
                          : rec.flagged
                          ? 'border-amber-500/50 bg-amber-950/20'
                          : 'border-slate-800 bg-slate-900/75'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-sky-300">
                              {rec.type}
                            </span>
                            <span className="font-mono text-xs font-bold text-white">{rec.id}</span>
                          </div>
                          {rec.name && <div className="mt-0.5 text-slate-300">{rec.name}</div>}
                        </div>

                        <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${scoreTone}`}>
                          RISK {rec.riskScore}/100
                        </span>
                      </div>

                      <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                        {rec.blocked && (
                          <span className="rounded bg-rose-600 px-1.5 py-0.5 font-bold text-white">
                            BLOCKED
                          </span>
                        )}
                        {rec.throttledUntil && rec.throttledUntil > nowMs && (
                          <span className="rounded bg-amber-500/25 px-1.5 py-0.5 font-bold text-amber-200">
                            THROTTLED
                          </span>
                        )}
                        {rec.callbackRequired && (
                          <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-bold text-sky-200">
                            CALLBACK VERIFY
                          </span>
                        )}
                        {rec.multiAccountDevice && (
                          <span className="rounded bg-purple-500/20 px-1.5 py-0.5 font-bold text-purple-200">
                            MULTI-ACCOUNT DEVICE
                          </span>
                        )}
                      </div>

                      <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-lg bg-slate-950/80 p-2 font-mono text-[10px] text-slate-300">
                        <div>Total SOS: {rec.totalSos}</div>
                        <div>Cancel Req: {rec.cancelRequestedCount}</div>
                        <div>&lt;60s Cancel: {rec.cancelWithin60sCount}</div>
                        <div>Repeat SOS: {rec.repeatedAfterCancelCount}</div>
                      </div>

                      {rec.associatedIds?.length > 0 && (
                        <div className="mt-1.5 truncate font-mono text-[10px] text-slate-400">
                          Linked: {rec.associatedIds.join(', ')}
                        </div>
                      )}

                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAbuseAction(rec, 'throttle')}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-950/40 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-900/50"
                        >
                          <Timer className="h-3 w-3" />
                          Throttle 15m
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAbuseAction(rec, 'require_callback')}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-950/40 px-2 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-900/50"
                        >
                          <PhoneCall className="h-3 w-3" />
                          Callback Req
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAbuseAction(rec, rec.blocked ? 'unblock' : 'block')}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold ${
                            rec.blocked
                              ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200 hover:bg-emerald-900/50'
                              : 'border-rose-500/50 bg-rose-950/60 text-rose-200 hover:bg-rose-900/60'
                          }`}
                        >
                          <Ban className="h-3 w-3" />
                          {rec.blocked ? 'Unblock' : 'Block'}
                        </button>
                      </div>

                      {rec.auditLog?.length > 0 && (
                        <div className="mt-2 space-y-0.5 border-l border-slate-700 pl-2 text-[10px] text-slate-400">
                          {rec.auditLog.slice(-3).map((entry, idx) => (
                            <div key={idx}>
                              <span className="mr-1 font-mono text-slate-500">
                                {formatTime(entry.at)}
                              </span>
                              {entry.message}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )
            ) : incidents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-400">
                कोई SOS घटना नहीं · No SOS alerts triggered yet.
                <div className="mt-1 text-[11px] text-slate-500">
                  Citizens holding SOS (or Demo Fake SOS) will appear here instantly with pulsing
                  rings and live timelines.
                </div>
              </div>
            ) : (
              incidents.map((inc) => {
                const isNew = inc.status === 'NEW';
                const isAccepted = inc.status === 'ACCEPTED';
                const isCancelVerify = inc.status === 'CANCEL_REQUESTED_VERIFY';
                const isDuress = Boolean(inc.duress);
                const isSelected = selectedIncidentId === inc.id;
                const badgeStyle =
                  isDuress && inc.status !== 'RESOLVED'
                    ? 'bg-rose-600 text-white border-rose-400 animate-pulse'
                    : isCancelVerify
                    ? 'bg-amber-500/25 text-amber-200 border-amber-400/60'
                    : isNew
                    ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    : isAccepted
                    ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                    : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
                const statusHindi =
                  isDuress && inc.status !== 'RESOLVED'
                    ? 'DURESS · CRITICAL'
                    : isCancelVerify
                    ? 'सत्यापन लंबित · CANCEL REQ'
                    : isNew
                    ? 'नया SOS · NEW'
                    : isAccepted
                    ? 'स्वीकृत · ACCEPTED'
                    : 'सुलझा · RESOLVED';

                return (
                  <div
                    key={inc.id}
                    onClick={() => {
                      setSelectedIncidentId(inc.id);
                      setFocusTarget({ lat: inc.lat, lng: inc.lng, zoom: 15, key: Date.now() });
                    }}
                    className={`cursor-pointer rounded-xl border p-3.5 transition ${
                      isDuress && inc.status !== 'RESOLVED'
                        ? 'border-rose-500 bg-rose-950/35 shadow-lg shadow-rose-950/40'
                        : isCancelVerify
                        ? 'border-amber-500/70 bg-amber-950/25'
                        : isSelected
                        ? 'border-sky-500/70 bg-slate-900'
                        : isNew
                        ? 'border-rose-500/50 bg-rose-950/20 hover:border-rose-400'
                        : 'border-slate-800 bg-slate-900/75 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-slate-300">
                            {inc.id}
                          </span>
                          {inc.isSimulated && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-amber-300">
                              DEMO
                            </span>
                          )}
                          {inc.callbackRequired && (
                            <span className="rounded bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-sky-200">
                              CALLBACK REQ
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-sm font-bold text-white">
                          {inc.citizenName}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <Phone className="h-3 w-3" />
                            {inc.citizenPhone}
                          </span>
                          {inc.deviceId && (
                            <span className="text-[10px] text-slate-500">{inc.deviceId}</span>
                          )}
                          {inc.riskScoreAtCreation > 0 && (
                            <span className="rounded bg-slate-800 px-1 text-[10px] text-amber-300">
                              Risk {inc.riskScoreAtCreation}
                            </span>
                          )}
                        </div>
                      </div>

                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold ${badgeStyle}`}
                      >
                        {statusHindi}
                      </span>
                    </div>

                    {isDuress && inc.status !== 'RESOLVED' && (
                      <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-rose-400/70 bg-rose-950/70 px-2.5 py-2 text-xs text-rose-100">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                        <div>
                          <strong>DURESS PIN TRIGGERED:</strong> Silent capture &amp; tracking active.
                          Citizen sees fake cancelled screen.
                        </div>
                      </div>
                    )}

                    {isCancelVerify && !isDuress && (
                      <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-500/60 bg-amber-950/50 px-2.5 py-2 text-xs text-amber-100">
                        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                        <div>
                          <strong>Cancel requested - verify before standing down.</strong> Assigned
                          officer remains en route until closed.
                        </div>
                      </div>
                    )}

                    {inc.acceptedBy && inc.status !== 'RESOLVED' && (
                      <div className="mt-2.5 rounded-lg border border-emerald-500/30 bg-emerald-950/35 px-2.5 py-2 text-xs text-emerald-200">
                        <span className="font-semibold">{inc.acceptedBy.name}</span> (
                        {inc.acceptedBy.policeId}) ·{' '}
                        <span className="font-mono font-bold">{inc.acceptedBy.distanceText}</span> ·
                        ETA <span className="font-mono font-bold">{inc.acceptedBy.etaMinutes}m</span>
                      </div>
                    )}

                    {/* Evidence Clips (Audio + Optional Photo) */}
                    {inc.evidence?.length > 0 && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2.5 space-y-2 rounded-lg border border-slate-700/80 bg-slate-950/80 p-2.5"
                      >
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Captured Evidence ({inc.evidence.length})
                        </div>
                        {inc.evidence.map((ev) => (
                          <div key={ev.id} className="rounded-md border border-slate-800 bg-slate-900/90 p-2 text-[11px]">
                            <div className="flex items-center justify-between gap-2 text-slate-300">
                              <span className="inline-flex items-center gap-1 font-semibold">
                                {ev.type === 'photo' ? (
                                  <Camera className="h-3 w-3 text-sky-400" />
                                ) : (
                                  <Volume2 className="h-3 w-3 text-rose-400" />
                                )}
                                {ev.type === 'photo' ? 'Photo' : 'Audio 10s'}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500">
                                {formatTime(ev.capturedAt || ev.uploadedAt)} · {ev.status}
                              </span>
                            </div>
                            {ev.type === 'audio' && ev.dataUrl && (
                              <audio controls preload="none" src={ev.dataUrl} className="mt-1.5 h-8 w-full" />
                            )}
                            {ev.type === 'photo' && ev.dataUrl && (
                              <img
                                src={ev.dataUrl}
                                alt="Citizen SOS evidence"
                                className="mt-1.5 max-h-36 w-full rounded border border-slate-700 object-cover"
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Audit Trail Timeline */}
                    <div className="mt-3 space-y-1.5 border-l-2 border-slate-700 pl-3">
                      {inc.timeline?.map((ev, idx) => (
                        <div key={idx} className="text-[11px] leading-snug">
                          <span className="mr-1.5 font-mono text-[10px] text-slate-500">
                            {formatTime(ev.at)}
                          </span>
                          <span className="text-slate-300">{ev.message}</span>
                        </div>
                      ))}
                    </div>

                    {inc.status === 'RESOLVED' && inc.closingReason && (
                      <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-950/25 px-2.5 py-1.5 text-[11px] text-emerald-200">
                        <div>
                          <strong>Closed:</strong> {inc.closingReason} (by {inc.closedBy})
                        </div>
                        {inc.closingNote && (
                          <div className="text-emerald-300/80">Note: {inc.closingNote}</div>
                        )}
                      </div>
                    )}

                    <div className="mt-2.5 flex items-center justify-between gap-2 pt-1">
                      <span className="inline-flex items-center gap-1 text-[10px] text-sky-400">
                        <Crosshair className="h-3 w-3" />
                        Focus Map
                      </span>
                      {inc.status !== 'RESOLVED' && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setClosingIncident(inc);
                          }}
                          className="rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-2.5 py-1 text-[10px] font-bold text-emerald-200 hover:bg-emerald-900/60"
                        >
                          Close / समाप्त करें
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Connected Devices (Police Apps) List */}
          <div className="border-t border-slate-800 bg-[#070B16] px-4 py-2.5">
            <div className="mb-2 flex items-center justify-between text-[11px] font-semibold text-slate-300">
              <span className="flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-blue-400" />
                जुड़े उपकरण / Connected Devices
              </span>
              <span className="font-mono text-blue-300">{officers.length} online</span>
            </div>
            <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
              {officers.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-800 py-2 text-center text-[11px] text-slate-500">
                  No police devices connected
                </div>
              ) : (
                officers.map((o) => {
                  const seenSec = o.lastUpdate
                    ? Math.max(0, Math.round((nowMs - o.lastUpdate) / 1000))
                    : null;
                  const bat = typeof o.batteryLevel === 'number' ? o.batteryLevel : null;
                  return (
                    <button
                      key={o.policeId}
                      type="button"
                      onClick={() =>
                        setFocusTarget({ lat: o.lat, lng: o.lng, zoom: 16, key: Date.now() })
                      }
                      className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[11px] transition ${
                        o.dutyStatus === 'RESPONDING'
                          ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-100'
                          : 'border-slate-800 bg-slate-900/90 text-slate-200 hover:border-blue-500/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-bold text-blue-300">{o.policeId}</span>
                          {o.isSimulated && (
                            <span className="rounded bg-amber-500/20 px-1 font-mono text-[9px] font-bold text-amber-300">
                              SIM
                            </span>
                          )}
                          <span className="truncate text-xs font-medium text-white">{o.name}</span>
                        </div>
                        {o.deviceModel && (
                          <div className="truncate font-mono text-[10px] text-slate-500">
                            {o.deviceModel}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2 font-mono text-[10px]">
                        {bat !== null && (
                          <span
                            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 ${
                              bat <= 20
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                            }`}
                          >
                            <Battery className="h-3 w-3" />
                            {bat}%
                          </span>
                        )}
                        <span className="text-sky-300">
                          {o.accuracy != null ? `±${o.accuracy}m` : 'GPS'}
                        </span>
                        <span
                          className={`inline-flex items-center gap-0.5 ${
                            seenSec !== null && seenSec > 8 ? 'text-amber-300' : 'text-slate-400'
                          }`}
                        >
                          <Clock className="h-2.5 w-2.5" />
                          {seenSec !== null ? `${seenSec}s` : '—'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>
      </div>

      <CloseIncidentModal
        incident={closingIncident}
        onClose={() => setClosingIncident(null)}
        onConfirm={handleConfirmClose}
        submitting={closingSubmitting}
      />

      <Footer compact />
    </div>
  );
}
