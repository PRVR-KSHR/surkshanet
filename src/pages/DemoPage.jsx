import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  LocateFixed,
  LogOut,
  Monitor,
  Move,
  Play,
  RefreshCw,
  Shield,
  Square,
  Unlock,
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

export function DemoPage() {
  const [controlKey, setControlKey] = useState(() => getControlRoomKey());
  const [officers, setOfficers] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [demoState, setDemoState] = useState({
    demoMode: false,
    simEnabled: false,
    center: { lat: 25.5941, lng: 85.1376 },
    lockedOverrideIds: [],
  });
  const [clickMode, setClickMode] = useState('none'); // 'none' | 'center' | 'fake-sos'
  const [focusTarget, setFocusTarget] = useState(null);
  const [closingIncident, setClosingIncident] = useState(null);
  const [closingSubmitting, setClosingSubmitting] = useState(false);
  const [toast, setToast] = useState('');

  const flashToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  useEffect(() => {
    if (!controlKey) return undefined;
    const socket = getSocket();

    const joinControlRoom = () => {
      socket.emit('dashboard:join', { key: controlKey }, (ack) => {
        if (!ack?.ok) {
          clearControlRoomKey();
          setControlKey('');
        }
      });
    };

    const onConnect = () => joinControlRoom();
    const onPositions = (payload) => {
      if (Array.isArray(payload?.officers)) setOfficers(payload.officers);
    };
    const onSnapshot = (payload) => {
      if (Array.isArray(payload?.incidents)) setIncidents(payload.incidents);
    };
    const onIncidentUpdate = (updated) => {
      if (!updated) return;
      setIncidents((prev) => {
        const idx = prev.findIndex((i) => i.id === updated.id);
        if (idx === -1) return [updated, ...prev];
        const next = [...prev];
        next[idx] = updated;
        return next;
      });
    };
    const onDemoState = (st) => {
      if (st) setDemoState((prev) => ({ ...prev, ...st }));
    };

    if (socket.connected) joinControlRoom();

    socket.on('connect', onConnect);
    socket.on('police:positions', onPositions);
    socket.on('incidents:snapshot', onSnapshot);
    socket.on('incident:update', onIncidentUpdate);
    socket.on('demo:state', onDemoState);

    return () => {
      socket.off('connect', onConnect);
      socket.off('police:positions', onPositions);
      socket.off('incidents:snapshot', onSnapshot);
      socket.off('incident:update', onIncidentUpdate);
      socket.off('demo:state', onDemoState);
    };
  }, [controlKey]);

  const controlHeaders = {
    'Content-Type': 'application/json',
    'x-control-key': controlKey,
  };

  const handleUnauthorized = () => {
    clearControlRoomKey();
    setControlKey('');
  };

  const toggleSimulation = async () => {
    const nextEnabled = !demoState.simEnabled;
    const res = await apiFetch('/api/demo/simulate', {
      method: 'POST',
      headers: controlHeaders,
      body: JSON.stringify({ enabled: nextEnabled, center: demoState.center }),
    });
    if (res.status === 401) return handleUnauthorized();
    const data = await res.json();
    if (data?.ok) {
      flashToast(
        nextEnabled ? 'Started 3 simulated patrol officers (SIM-POL-01..03).' : 'Stopped simulation.'
      );
    }
  };

  const triggerFakeSos = async (coords = null) => {
    const res = await apiFetch('/api/demo/fake-sos', {
      method: 'POST',
      headers: controlHeaders,
      body: JSON.stringify(coords ? { lat: coords.lat, lng: coords.lng } : {}),
    });
    if (res.status === 401) return handleUnauthorized();
    const data = await res.json();
    if (data?.ok && data.incident) {
      flashToast(
        `Fake SOS ${data.incident.id} sent (${data.incident.notifiedOfficers.length} officer(s) alerted).`
      );
      setFocusTarget({
        lat: data.incident.lat,
        lng: data.incident.lng,
        zoom: 15,
        key: Date.now(),
      });
    }
  };

  const centerAroundMe = () => {
    if (!('geolocation' in navigator)) {
      flashToast('Browser geolocation unavailable; click map to set center instead.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const res = await apiFetch('/api/demo/center', {
          method: 'POST',
          headers: controlHeaders,
          body: JSON.stringify({ lat, lng }),
        });
        if (res.status === 401) return handleUnauthorized();
        setFocusTarget({ lat, lng, zoom: 15, key: Date.now() });
        flashToast('Centered simulated patrols around your current GPS location.');
      },
      () => {
        flashToast('GPS blocked or timed out. Use "Pick Center on Map" instead.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleDragOfficer = (policeId, lat, lng) => {
    getSocket().emit('demo:override-position', { policeId, lat, lng, lock: true }, (res) => {
      if (res?.ok) {
        flashToast(`Moved ${policeId} to ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
      }
    });
  };

  const clearOverrides = async () => {
    const res = await apiFetch('/api/demo/clear-overrides', {
      method: 'POST',
      headers: { 'x-control-key': controlKey },
    });
    if (res.status === 401) return handleUnauthorized();
    flashToast('Released manual GPS overrides — real phones resumed live GPS.');
  };

  const handleMapClick = async (lat, lng) => {
    if (clickMode === 'center') {
      const res = await apiFetch('/api/demo/center', {
        method: 'POST',
        headers: controlHeaders,
        body: JSON.stringify({ lat, lng }),
      });
      if (res.status === 401) return handleUnauthorized();
      setClickMode('none');
      flashToast('Updated demo patrol center.');
    } else if (clickMode === 'fake-sos') {
      setClickMode('none');
      await triggerFakeSos({ lat, lng });
    }
  };

  const handleConfirmClose = ({ incidentId, closingReason, closingNote }) => {
    setClosingSubmitting(true);
    getSocket().emit(
      'incident:resolve',
      {
        incidentId,
        resolvedBy: 'Demo Panel',
        closingReason,
        closingNote,
      },
      (ack) => {
        setClosingSubmitting(false);
        if (ack?.ok) {
          setClosingIncident(null);
          flashToast(`Closed ${incidentId}.`);
        } else {
          flashToast(ack?.error || 'Failed to close incident.');
        }
      }
    );
  };

  if (!controlKey) {
    return (
      <ControlRoomGate
        title="Demo Console Access"
        onAuthenticated={(key) => setControlKey(key)}
      />
    );
  }

  const activeIncidents = incidents.filter((i) => i.status !== 'RESOLVED');

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#080C15] text-slate-100">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="font-display text-base font-bold text-white sm:text-lg">
              Demo Simulator &amp; Indoor GPS Override
            </h1>
            <p className="text-[11px] text-slate-400">
              Drag any blue/green police marker to override indoor GPS · Clearly marked SIM
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-sky-300 hover:text-white"
          >
            <Monitor className="h-4 w-4" />
            Control Room
          </Link>
          <button
            type="button"
            onClick={handleUnauthorized}
            className="inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:text-white"
            title="Lock Demo Console"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-950/90 px-4 py-2.5 text-xs">
        <button
          type="button"
          onClick={toggleSimulation}
          className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-bold transition ${
            demoState.simEnabled
              ? 'bg-amber-500 text-slate-950 shadow-lg shadow-amber-950/40'
              : 'border border-amber-500/50 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
          }`}
        >
          {demoState.simEnabled ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {demoState.simEnabled ? 'Stop Simulate Police Movement' : 'Simulate Police Movement'}
        </button>

        <button
          type="button"
          onClick={() => triggerFakeSos(null)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 font-bold text-white shadow-lg shadow-rose-950/40 hover:bg-rose-500"
        >
          <Zap className="h-4 w-4" />
          Fake SOS
        </button>

        <button
          type="button"
          onClick={centerAroundMe}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 font-semibold text-slate-200 hover:border-sky-500/60"
        >
          <LocateFixed className="h-4 w-4 text-sky-400" />
          Center Around Me
        </button>

        <button
          type="button"
          onClick={() => setClickMode((m) => (m === 'fake-sos' ? 'none' : 'fake-sos'))}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-semibold ${
            clickMode === 'fake-sos'
              ? 'border-rose-400 bg-rose-500/25 text-rose-200'
              : 'border-slate-700 bg-slate-900 text-slate-300'
          }`}
        >
          {clickMode === 'fake-sos' ? 'Click Map to Drop Fake SOS...' : 'Drop Fake SOS on Map'}
        </button>

        <button
          type="button"
          onClick={() => setClickMode((m) => (m === 'center' ? 'none' : 'center'))}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 font-semibold ${
            clickMode === 'center'
              ? 'border-sky-400 bg-sky-500/25 text-sky-200'
              : 'border-slate-700 bg-slate-900 text-slate-300'
          }`}
        >
          {clickMode === 'center' ? 'Click Map for New Center...' : 'Pick Center on Map'}
        </button>

        {demoState.lockedOverrideIds?.length > 0 && (
          <button
            type="button"
            onClick={clearOverrides}
            className="inline-flex items-center gap-1.5 rounded-xl border border-purple-500/50 bg-purple-950/50 px-3 py-2 font-semibold text-purple-200 hover:bg-purple-900/50"
          >
            <Unlock className="h-4 w-4" />
            Release GPS Pins ({demoState.lockedOverrideIds.length})
          </button>
        )}
      </div>

      {toast && (
        <div className="border-b border-emerald-500/30 bg-emerald-950/60 px-4 py-1.5 text-center text-xs font-medium text-emerald-200">
          {toast}
        </div>
      )}

      <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-12">
        <div className="relative min-h-[340px] lg:col-span-8">
          <SurakshaMap
            center={demoState.center}
            zoom={15}
            darkTheme
            officers={officers}
            incidents={activeIncidents}
            draggableOfficers
            onDragOfficer={handleDragOfficer}
            onMapClick={handleMapClick}
            focusTarget={focusTarget}
            followSelf={false}
            className="h-full w-full"
          />

          <div className="pointer-events-none absolute left-3 top-3 z-[420] flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/90 px-3 py-1.5 text-[11px] text-slate-200 backdrop-blur">
            <Move className="h-3.5 w-3.5 text-purple-400" />
            <span>
              {clickMode !== 'none'
                ? `Tap anywhere on the map to ${
                    clickMode === 'fake-sos' ? 'place Fake SOS' : 'set patrol center'
                  }`
                : 'Drag any Police marker to override its GPS location'}
            </span>
          </div>
        </div>

        <aside className="flex flex-col gap-4 overflow-y-auto border-t border-slate-800 bg-slate-900/60 p-4 lg:col-span-4 lg:border-l lg:border-t-0">
          <div>
            <h2 className="flex items-center gap-2 font-display text-sm font-bold text-white">
              <Shield className="h-4 w-4 text-blue-400" />
              On-Duty Units ({officers.length})
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Simulated units carry a yellow SIM badge. Dragged real units carry PIN.
            </p>
            <div className="mt-2.5 space-y-2">
              {officers.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                  No officers online. Click &quot;Simulate Police Movement&quot; or log in on a phone at
                  /police.
                </div>
              ) : (
                officers.map((o) => (
                  <div
                    key={o.policeId}
                    onClick={() =>
                      setFocusTarget({ lat: o.lat, lng: o.lng, zoom: 16, key: Date.now() })
                    }
                    className="cursor-pointer rounded-xl border border-slate-800 bg-slate-950/80 p-3 hover:border-blue-500/50"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-blue-400">
                        {o.policeId}
                      </span>
                      <div className="flex items-center gap-1">
                        {o.isSimulated && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                            SIMULATED
                          </span>
                        )}
                        {o.isManualOverride && (
                          <span className="rounded bg-purple-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-purple-300">
                            PINNED
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-0.5 text-xs font-semibold text-white">{o.name}</div>
                    <div className="mt-1 font-mono text-[10px] text-slate-400">
                      {o.lat.toFixed(5)}, {o.lng.toFixed(5)} · {o.dutyStatus}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="border-t border-slate-800 pt-3">
            <h2 className="flex items-center gap-2 font-display text-sm font-bold text-white">
              <RefreshCw className="h-4 w-4 text-rose-400" />
              Active Incidents ({activeIncidents.length})
            </h2>
            <div className="mt-2.5 space-y-2">
              {activeIncidents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                  No active SOS incidents.
                </div>
              ) : (
                activeIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-rose-300">{inc.id}</span>
                      <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-200">
                        {inc.status}
                      </span>
                    </div>
                    <div className="mt-1 font-semibold text-white">{inc.citizenName}</div>
                    {inc.status === 'NEW' && officers.some((o) => o.isSimulated) && (
                      <button
                        type="button"
                        onClick={() => {
                          const sim =
                            inc.notifiedOfficers.find((o) => o.isSimulated) ||
                            officers.find((o) => o.isSimulated);
                          if (!sim) return;
                          getSocket().emit('police:accept', {
                            incidentId: inc.id,
                            policeId: sim.policeId,
                          });
                        }}
                        className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg bg-emerald-600/25 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-600/40"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Accept with Sim Officer
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setClosingIncident(inc)}
                      className="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-900 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-slate-800"
                    >
                      Close Incident
                    </button>
                  </div>
                ))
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
