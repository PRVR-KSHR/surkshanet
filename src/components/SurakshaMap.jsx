import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { Crosshair } from 'lucide-react';
import { formatDistance, haversineMeters } from '../lib/geo';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOfficerIcon(officer, { isHighlighted, draggable, distanceText }) {
  const isResponding = officer.dutyStatus === 'RESPONDING' || isHighlighted;
  const bg = isResponding ? '#059669' : '#1D4ED8';
  const ring = isResponding ? 'rgba(16, 185, 129, 0.45)' : 'rgba(59, 130, 246, 0.4)';
  const simBadge = officer.isSimulated
    ? '<span style="background:#f59e0b;color:#0f172a;font-size:9px;font-weight:800;padding:1px 4px;border-radius:4px;margin-left:4px;">SIM</span>'
    : '';
  const lockBadge = officer.isManualOverride
    ? '<span style="background:#a855f7;color:#fff;font-size:9px;font-weight:700;padding:1px 4px;border-radius:4px;margin-left:3px;">PIN</span>'
    : '';
  const distLine = distanceText
    ? `<div style="font-size:10px;color:#93c5fd;font-weight:600;margin-top:1px;">${escapeHtml(distanceText)}</div>`
    : '';

  return L.divIcon({
    className: 'sn-div-icon',
    iconSize: [140, 56],
    iconAnchor: [70, 26],
    popupAnchor: [0, -24],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;pointer-events:auto;cursor:${
        draggable ? 'grab' : 'pointer'
      };">
        <div style="width:34px;height:34px;border-radius:9999px;background:${bg};border:2.5px solid #ffffff;box-shadow:0 0 0 5px ${ring},0 6px 14px rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:12px;font-family:'JetBrains Mono',monospace;">
          P
        </div>
        <div style="margin-top:3px;background:rgba(10,15,28,0.9);color:#f8fafc;border:1px solid rgba(148,163,184,0.35);border-radius:6px;padding:2px 6px;font-size:10px;line-height:1.2;white-space:nowrap;box-shadow:0 3px 8px rgba(0,0,0,0.4);text-align:center;">
          <span style="font-family:'JetBrains Mono',monospace;font-weight:700;">${escapeHtml(
            officer.policeId
          )}</span>${simBadge}${lockBadge}
          ${distLine}
        </div>
      </div>
    `,
  });
}

function buildSelfIcon(selfRole) {
  if (selfRole === 'police') {
    return L.divIcon({
      className: 'sn-div-icon',
      iconSize: [36, 36],
      iconAnchor: [18, 18],
      html: `
        <div style="width:36px;height:36px;border-radius:9999px;background:#2563EB;border:3px solid #fff;box-shadow:0 0 0 6px rgba(37,99,235,0.35),0 6px 16px rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:11px;font-family:'JetBrains Mono',monospace;">
          YOU
        </div>
      `,
    });
  }

  return L.divIcon({
    className: 'sn-div-icon',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    html: `
      <div class="sn-citizen-pulse">
        <div class="sn-citizen-ring"></div>
        <div style="width:16px;height:16px;border-radius:9999px;background:#0ea5e9;border:3px solid #ffffff;box-shadow:0 2px 10px rgba(14,165,233,0.7);position:relative;z-index:2;"></div>
      </div>
    `,
  });
}

function buildIncidentIcon(incident) {
  const isNew = incident.status === 'NEW';
  const isCancelVerify = incident.status === 'CANCEL_REQUESTED_VERIFY' || incident.cancelRequested;
  const isDuress = Boolean(incident.duress);
  const isResolved = incident.status === 'RESOLVED';

  if (isResolved) {
    return L.divIcon({
      className: 'sn-div-icon',
      iconSize: [28, 28],
      iconAnchor: [14, 14],
      html: `
        <div style="width:24px;height:24px;border-radius:9999px;background:#065f46;border:2px solid #6ee7b7;color:#ecfdf5;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;box-shadow:0 2px 8px rgba(0,0,0,0.4);">
          ✓
        </div>
      `,
    });
  }

  const coreBg = isDuress ? '#be123c' : isNew ? '#e11d48' : '#d97706';
  const ringClass = isDuress || isNew ? 'sn-sos-ring' : 'sn-sos-ring sn-sos-ring-accepted';
  const tagText = isDuress
    ? 'DURESS · CRITICAL'
    : isCancelVerify
    ? 'VERIFY CANCEL'
    : incident.status;
  const labelBg = isDuress
    ? 'rgba(159,18,57,0.96)'
    : isCancelVerify
    ? 'rgba(146,64,14,0.94)'
    : 'rgba(127,29,29,0.92)';

  return L.divIcon({
    className: 'sn-div-icon',
    iconSize: [160, 62],
    iconAnchor: [80, 20],
    popupAnchor: [0, -18],
    html: `
      <div style="display:flex;flex-direction:column;align-items:center;">
        <div class="sn-sos-beacon">
          <div class="${ringClass}"></div>
          <div class="${ringClass} sn-sos-ring-delay"></div>
          <div style="width:26px;height:26px;border-radius:9999px;background:${coreBg};border:2.5px solid #fff;color:#fff;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:900;font-family:'JetBrains Mono',monospace;position:relative;z-index:3;box-shadow:0 4px 12px rgba(0,0,0,0.5);">
            ${isDuress ? '!' : 'SOS'}
          </div>
        </div>
        <div style="margin-top:2px;background:${labelBg};color:#fff;border:1px solid rgba(254,202,202,0.45);border-radius:6px;padding:2px 6px;font-size:10px;font-weight:700;white-space:nowrap;box-shadow:0 3px 8px rgba(0,0,0,0.45);">
          ${escapeHtml(incident.citizenName)} · ${escapeHtml(tagText)}
        </div>
      </div>
    `,
  });
}

export function SurakshaMap({
  center = { lat: 25.5941, lng: 85.1376 },
  zoom = 15,
  darkTheme = false,
  selfPosition = null,
  selfRole = 'citizen',
  officers = [],
  incidents = [],
  citizenDistanceFrom = null,
  highlightedOfficerId = null,
  draggableOfficers = false,
  onDragOfficer,
  onSelectOfficer,
  onSelectIncident,
  onMapClick,
  focusTarget = null,
  fitPairKey = null,
  followSelf = true,
  showControls = true,
  interactive = true,
  className = 'h-full w-full',
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const selfMarkerRef = useRef(null);
  const selfCircleRef = useRef(null);
  const officerMarkersRef = useRef(new Map()); // policeId -> { marker, animFrame, isDragging, lastSignature }
  const incidentMarkersRef = useRef(new Map()); // incidentId -> marker
  const routeLinesRef = useRef(new Map()); // incidentId -> polyline
  const hasCenteredOnSelfRef = useRef(false);
  const lastFittedPairKeyRef = useRef(null);
  const [userPannedAway, setUserPannedAway] = useState(false);

  const callbacksRef = useRef({
    onDragOfficer,
    onSelectOfficer,
    onSelectIncident,
    onMapClick,
    citizenDistanceFrom,
  });
  callbacksRef.current = {
    onDragOfficer,
    onSelectOfficer,
    onSelectIncident,
    onMapClick,
    citizenDistanceFrom,
  };

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: false,
      attributionControl: true,
      dragging: interactive,
      touchZoom: interactive,
      scrollWheelZoom: interactive,
      doubleClickZoom: interactive,
      boxZoom: interactive,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);

    if (showControls && interactive) {
      L.control.zoom({ position: 'bottomright' }).addTo(map);
    }

    map.on('dragstart', () => {
      setUserPannedAway(true);
    });

    map.on('click', (e) => {
      if (callbacksRef.current.onMapClick) {
        callbacksRef.current.onMapClick(e.latlng.lat, e.latlng.lng);
      }
    });

    mapRef.current = map;

    // Ensure proper tile sizing after flex/grid layout settles
    const resizeTimer = setTimeout(() => map.invalidateSize(), 150);

    return () => {
      clearTimeout(resizeTimer);
      for (const entry of officerMarkersRef.current.values()) {
        if (entry.animFrame) cancelAnimationFrame(entry.animFrame);
      }
      officerMarkersRef.current.clear();
      incidentMarkersRef.current.clear();
      routeLinesRef.current.clear();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Re-center when focusTarget explicitly changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget || !Number.isFinite(focusTarget.lat) || !Number.isFinite(focusTarget.lng)) {
      return;
    }
    map.setView([focusTarget.lat, focusTarget.lng], focusTarget.zoom || map.getZoom(), {
      animate: true,
    });
  }, [focusTarget?.lat, focusTarget?.lng, focusTarget?.zoom, focusTarget?.key]);

  // Render self GPS position & accuracy circle
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!selfPosition || !Number.isFinite(selfPosition.lat) || !Number.isFinite(selfPosition.lng)) {
      if (selfMarkerRef.current) {
        selfMarkerRef.current.remove();
        selfMarkerRef.current = null;
      }
      if (selfCircleRef.current) {
        selfCircleRef.current.remove();
        selfCircleRef.current = null;
      }
      return;
    }

    const latLng = [selfPosition.lat, selfPosition.lng];
    if (!selfMarkerRef.current) {
      selfMarkerRef.current = L.marker(latLng, {
        icon: buildSelfIcon(selfRole),
        zIndexOffset: 900,
      }).addTo(map);
    } else {
      selfMarkerRef.current.setLatLng(latLng);
    }

    const accuracy = Number.isFinite(selfPosition.accuracy) ? Math.min(selfPosition.accuracy, 500) : 25;
    if (!selfCircleRef.current) {
      selfCircleRef.current = L.circle(latLng, {
        radius: accuracy,
        color: selfRole === 'police' ? '#3b82f6' : '#0ea5e9',
        fillColor: selfRole === 'police' ? '#3b82f6' : '#0ea5e9',
        fillOpacity: 0.12,
        weight: 1,
      }).addTo(map);
    } else {
      selfCircleRef.current.setLatLng(latLng);
      selfCircleRef.current.setRadius(accuracy);
    }

    if (followSelf && !hasCenteredOnSelfRef.current) {
      hasCenteredOnSelfRef.current = true;
      map.setView(latLng, zoom, { animate: true });
    }
  }, [selfPosition?.lat, selfPosition?.lng, selfPosition?.accuracy, selfRole, followSelf, zoom]);

  // Smoothly update on-duty police markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set();

    for (const officer of officers) {
      if (!Number.isFinite(officer.lat) || !Number.isFinite(officer.lng)) continue;
      activeIds.add(officer.policeId);

      const distMeters = citizenDistanceFrom
        ? haversineMeters(citizenDistanceFrom.lat, citizenDistanceFrom.lng, officer.lat, officer.lng)
        : null;
      const distText = distMeters !== null ? formatDistance(distMeters) : null;
      const isHighlighted = highlightedOfficerId === officer.policeId;
      const sig = `${officer.dutyStatus}|${officer.isSimulated}|${officer.isManualOverride}|${isHighlighted}|${draggableOfficers}|${distText}`;

      let entry = officerMarkersRef.current.get(officer.policeId);

      const popupHtml = `
        <div style="min-width:165px;font-family:'IBM Plex Sans',sans-serif;">
          <div style="font-weight:700;font-size:13px;color:#0f172a;">${escapeHtml(officer.name)}</div>
          <div style="font-family:'JetBrains Mono',monospace;font-size:11px;color:#1d4ed8;font-weight:700;">
            ${escapeHtml(officer.policeId)}${officer.isSimulated ? ' · SIMULATED' : ''}
          </div>
          ${
            distText
              ? `<div style="margin-top:4px;font-size:12px;color:#334155;">Distance: <strong>${escapeHtml(
                  distText
                )}</strong></div>`
              : ''
          }
          <div style="margin-top:2px;font-size:11px;color:#64748b;">Status: ${escapeHtml(
            officer.dutyStatus || 'PATROL'
          )}</div>
        </div>
      `;

      if (!entry) {
        const marker = L.marker([officer.lat, officer.lng], {
          icon: buildOfficerIcon(officer, {
            isHighlighted,
            draggable: draggableOfficers,
            distanceText: distText,
          }),
          draggable: draggableOfficers,
          zIndexOffset: isHighlighted ? 450 : 300,
        }).addTo(map);

        marker.bindPopup(popupHtml);

        marker.on('click', () => {
          if (callbacksRef.current.onSelectOfficer) {
            callbacksRef.current.onSelectOfficer(officer);
          }
        });

        marker.on('dragstart', () => {
          const current = officerMarkersRef.current.get(officer.policeId);
          if (current) {
            current.isDragging = true;
            if (current.animFrame) {
              cancelAnimationFrame(current.animFrame);
              current.animFrame = null;
            }
          }
        });

        marker.on('dragend', () => {
          const current = officerMarkersRef.current.get(officer.policeId);
          if (current) current.isDragging = false;
          const pos = marker.getLatLng();
          if (callbacksRef.current.onDragOfficer) {
            callbacksRef.current.onDragOfficer(officer.policeId, pos.lat, pos.lng);
          }
        });

        entry = { marker, animFrame: null, isDragging: false, lastSignature: sig };
        officerMarkersRef.current.set(officer.policeId, entry);
      } else {
        // Update draggable state dynamically
        if (entry.marker.dragging) {
          if (draggableOfficers && !entry.marker.dragging.enabled()) {
            entry.marker.dragging.enable();
          } else if (!draggableOfficers && entry.marker.dragging.enabled()) {
            entry.marker.dragging.disable();
          }
        }

        if (entry.lastSignature !== sig) {
          entry.marker.setIcon(
            buildOfficerIcon(officer, {
              isHighlighted,
              draggable: draggableOfficers,
              distanceText: distText,
            })
          );
          entry.lastSignature = sig;
        }
        entry.marker.setPopupContent(popupHtml);

        // Smoothly interpolate position unless user is actively dragging this marker
        if (!entry.isDragging) {
          const start = entry.marker.getLatLng();
          const endLat = officer.lat;
          const endLng = officer.lng;
          const delta = Math.abs(start.lat - endLat) + Math.abs(start.lng - endLng);

          if (delta > 0.05 || delta < 1e-7) {
            // Jump immediately on huge jump or no movement
            if (entry.animFrame) cancelAnimationFrame(entry.animFrame);
            entry.marker.setLatLng([endLat, endLng]);
          } else {
            if (entry.animFrame) cancelAnimationFrame(entry.animFrame);
            const startTime = performance.now();
            const duration = 820;

            const step = (now) => {
              const t = Math.min(1, (now - startTime) / duration);
              const eased = t * (2 - t); // ease-out quad
              const lat = start.lat + (endLat - start.lat) * eased;
              const lng = start.lng + (endLng - start.lng) * eased;
              entry.marker.setLatLng([lat, lng]);
              if (t < 1) {
                entry.animFrame = requestAnimationFrame(step);
              } else {
                entry.animFrame = null;
              }
            };
            entry.animFrame = requestAnimationFrame(step);
          }
        }
      }
    }

    // Remove officers who went offline / off duty
    for (const [policeId, entry] of officerMarkersRef.current.entries()) {
      if (!activeIds.has(policeId)) {
        if (entry.animFrame) cancelAnimationFrame(entry.animFrame);
        entry.marker.remove();
        officerMarkersRef.current.delete(policeId);
      }
    }
  }, [officers, citizenDistanceFrom?.lat, citizenDistanceFrom?.lng, highlightedOfficerId, draggableOfficers]);

  // Render incident markers & active dispatch vector polylines
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const activeIds = new Set();

    for (const inc of incidents) {
      if (!Number.isFinite(inc.lat) || !Number.isFinite(inc.lng)) continue;
      activeIds.add(inc.id);

      const popupHtml = `
        <div style="min-width:170px;font-family:'IBM Plex Sans',sans-serif;">
          <div style="font-weight:800;font-size:12px;color:#be123c;font-family:'JetBrains Mono',monospace;">
            ${escapeHtml(inc.id)} · ${escapeHtml(inc.status)}
          </div>
          <div style="font-weight:700;font-size:13px;color:#0f172a;margin-top:2px;">
            ${escapeHtml(inc.citizenName)}
          </div>
          <div style="font-size:12px;color:#334155;">Phone: ${escapeHtml(inc.citizenPhone)}</div>
          ${
            inc.acceptedBy
              ? `<div style="margin-top:4px;font-size:11px;color:#047857;font-weight:600;">
                  Responder: ${escapeHtml(inc.acceptedBy.name)} (${escapeHtml(
                  inc.acceptedBy.distanceText
                )}, ETA ${escapeHtml(inc.acceptedBy.etaMinutes)} min)
                </div>`
              : ''
          }
        </div>
      `;

      let marker = incidentMarkersRef.current.get(inc.id);
      if (!marker) {
        marker = L.marker([inc.lat, inc.lng], {
          icon: buildIncidentIcon(inc),
          zIndexOffset: inc.status === 'RESOLVED' ? 150 : 600,
        }).addTo(map);
        marker.bindPopup(popupHtml);
        marker.on('click', () => {
          if (callbacksRef.current.onSelectIncident) {
            callbacksRef.current.onSelectIncident(inc);
          }
        });
        incidentMarkersRef.current.set(inc.id, marker);
      } else {
        marker.setLatLng([inc.lat, inc.lng]);
        marker.setIcon(buildIncidentIcon(inc));
        marker.setPopupContent(popupHtml);
      }

      // Draw dashed response line between assigned officer and SOS location (stays active during CANCEL_REQUESTED_VERIFY)
      const existingLine = routeLinesRef.current.get(inc.id);
      if (
        (inc.status === 'ACCEPTED' || inc.status === 'CANCEL_REQUESTED_VERIFY') &&
        inc.acceptedBy?.policeId
      ) {
        const officer = officers.find((o) => o.policeId === inc.acceptedBy.policeId);
        const oLat =
          officer?.lat ??
          (selfRole === 'police' ? selfPosition?.lat : null) ??
          inc.acceptedBy.officerLat;
        const oLng =
          officer?.lng ??
          (selfRole === 'police' ? selfPosition?.lng : null) ??
          inc.acceptedBy.officerLng;
        if (Number.isFinite(oLat) && Number.isFinite(oLng)) {
          const pts = [
            [oLat, oLng],
            [inc.lat, inc.lng],
          ];
          if (!existingLine) {
            const line = L.polyline(pts, {
              color: '#10b981',
              weight: 3.5,
              dashArray: '8 8',
              opacity: 0.9,
            }).addTo(map);
            routeLinesRef.current.set(inc.id, line);
          } else {
            existingLine.setLatLngs(pts);
          }
        }
      } else if (existingLine) {
        existingLine.remove();
        routeLinesRef.current.delete(inc.id);
      }
    }

    for (const [id, marker] of incidentMarkersRef.current.entries()) {
      if (!activeIds.has(id)) {
        marker.remove();
        incidentMarkersRef.current.delete(id);
      }
    }

    for (const [id, line] of routeLinesRef.current.entries()) {
      if (!activeIds.has(id)) {
        line.remove();
        routeLinesRef.current.delete(id);
      }
    }

    // Auto-frame both self and active SOS incident when a dispatch starts
    if (
      fitPairKey &&
      lastFittedPairKeyRef.current !== fitPairKey &&
      selfPosition &&
      Number.isFinite(selfPosition.lat) &&
      Number.isFinite(selfPosition.lng) &&
      incidents.length > 0
    ) {
      const target = incidents[0];
      if (Number.isFinite(target.lat) && Number.isFinite(target.lng)) {
        lastFittedPairKeyRef.current = fitPairKey;
        const bounds = L.latLngBounds([
          [selfPosition.lat, selfPosition.lng],
          [target.lat, target.lng],
        ]);
        map.fitBounds(bounds, { paddingTopLeft: [48, 60], paddingBottomRight: [48, 190], maxZoom: 16 });
      }
    }
  }, [incidents, officers, selfPosition?.lat, selfPosition?.lng, selfRole, fitPairKey]);

  const handleRecenter = () => {
    const map = mapRef.current;
    if (!map) return;
    if (
      selfPosition &&
      Number.isFinite(selfPosition.lat) &&
      Number.isFinite(selfPosition.lng) &&
      incidents.length > 0 &&
      Number.isFinite(incidents[0]?.lat)
    ) {
      const bounds = L.latLngBounds([
        [selfPosition.lat, selfPosition.lng],
        [incidents[0].lat, incidents[0].lng],
      ]);
      map.fitBounds(bounds, { paddingTopLeft: [48, 60], paddingBottomRight: [48, 190], maxZoom: 16 });
      setUserPannedAway(false);
    } else if (selfPosition && Number.isFinite(selfPosition.lat) && Number.isFinite(selfPosition.lng)) {
      map.setView([selfPosition.lat, selfPosition.lng], zoom, { animate: true });
      setUserPannedAway(false);
    } else if (officers.length > 0) {
      const bounds = L.latLngBounds(officers.map((o) => [o.lat, o.lng]));
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 });
      setUserPannedAway(false);
    } else {
      map.setView([center.lat, center.lng], zoom, { animate: true });
    }
  };

  return (
    <div className={`relative overflow-hidden ${darkTheme ? 'sn-map-dark' : ''} ${className}`}>
      <div ref={containerRef} className="h-full w-full" />
      {showControls && interactive && (selfPosition || userPannedAway) && (
        <button
          type="button"
          onClick={handleRecenter}
          title="Re-center map"
          aria-label="Re-center map"
          className="absolute bottom-24 right-3 z-[400] flex h-11 w-11 items-center justify-center rounded-full border border-slate-700/80 bg-slate-900/90 text-slate-100 shadow-lg backdrop-blur transition hover:bg-slate-800 active:scale-95"
        >
          <Crosshair className="h-5 w-5 text-sky-400" />
        </button>
      )}
    </div>
  );
}
