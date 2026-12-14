import { spawn } from 'child_process';
import { io } from 'socket.io-client';

const EXTERNAL_URL = process.env.SURAKSHANET_URL;
const ISOLATED = process.env.SURAKSHANET_ISOLATED === '1';
const TEST_PORT = 3099;
const CONTROL_KEY = process.env.CONTROL_ROOM_KEY || 'CTRL-112';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(baseUrl, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return true;
    } catch {
      // retry
    }
    await delay(250);
  }
  throw new Error(`Server at ${baseUrl} did not respond within ${timeoutMs}ms`);
}

function connectSocket(baseUrl) {
  return new Promise((resolve, reject) => {
    const socket = io(baseUrl, {
      transports: ['websocket', 'polling'],
      forceNew: true,
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Socket connection timed out'));
    }, 6000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function emitWithAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack timeout for ${event}`)), 6000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for event "${event}"`));
    }, timeoutMs);

    function handler(data) {
      if (predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    }

    socket.on(event, handler);
  });
}

async function runTests() {
  let childProc = null;
  let baseUrl = EXTERNAL_URL || 'http://localhost:3000';
  let startedLocalServer = false;

  // Check if an external or existing updated server is running; otherwise spawn an isolated test server
  let isAlreadyUp = false;
  let staleLocalServer = false;
  if (!ISOLATED) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const probe = await res.json();
        if (EXTERNAL_URL || typeof probe?.demoMode === 'boolean') {
          isAlreadyUp = true;
        } else {
          staleLocalServer = true;
        }
      }
    } catch {
      isAlreadyUp = false;
    }
  }

  if (!isAlreadyUp && !EXTERNAL_URL) {
    baseUrl = `http://localhost:${TEST_PORT}`;
    if (staleLocalServer) {
      console.warn(
        '[smoke] WARNING: Port 3000 is running an older server build (missing demoMode). Testing workspace code on isolated server instead; restart port 3000 when ready.'
      );
    }
    console.log(`[smoke] Starting isolated test server on ${baseUrl}...`);
    childProc = spawn(process.execPath, ['server/index.js'], {
      env: { ...process.env, PORT: String(TEST_PORT), SURAKSHANET_NO_PERSIST: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    startedLocalServer = true;
    await waitForServer(baseUrl);
  } else {
    console.log(`[smoke] Testing against running server at ${baseUrl}`);
  }

  const results = [];
  const socketsToClose = [];

  function check(name, condition, detail = '') {
    if (condition) {
      results.push({ name, pass: true });
      console.log(`PASS: ${name}${detail ? ` (${detail})` : ''}`);
    } else {
      results.push({ name, pass: false, detail });
      console.error(`FAIL: ${name}${detail ? ` (${detail})` : ''}`);
    }
  }

  try {
    // 1. Health & Login endpoints
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const health = await healthRes.json();
    check('Health endpoint returns ok', healthRes.ok && health.ok === true);

    const badPoliceRes = await fetch(`${baseUrl}/api/login/police`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ policeId: 'BR-POL-999', name: 'Fake Cop' }),
    });
    check('Reject unauthorized Police ID', badPoliceRes.status === 401);

    const goodPoliceRes = await fetch(`${baseUrl}/api/login/police`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ policeId: 'BR-POL-101', name: 'Insp Vikram Singh' }),
    });
    check('Authorize seeded Police ID BR-POL-101', goodPoliceRes.ok);

    const citizenLoginRes = await fetch(`${baseUrl}/api/login/citizen`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Citizen',
        phone: '9876501234',
        deviceId: 'DEV-SMOKE-01',
      }),
    });
    const citizenLoginData = await citizenLoginRes.json();
    const citizenToken = citizenLoginData?.session?.citizenToken;
    check('Citizen login with 10-digit phone', citizenLoginRes.ok && Boolean(citizenToken));

    // 2. Connect 3 Police + 1 Citizen + Control Room Dashboard over Socket.IO
    const [p1, p2, p3, citizen, dash] = await Promise.all([
      connectSocket(baseUrl),
      connectSocket(baseUrl),
      connectSocket(baseUrl),
      connectSocket(baseUrl),
      connectSocket(baseUrl),
    ]);
    socketsToClose.push(p1, p2, p3, citizen, dash);

    await emitWithAck(dash, 'dashboard:join', { key: CONTROL_KEY });
    await emitWithAck(citizen, 'citizen:register', {
      phone: '9876501234',
      citizenToken,
    });

    // Citizen coordinates (Patna center)
    const citLat = 25.5941;
    const citLng = 85.1376;

    // Watch 1s position broadcast on Dashboard (and on Citizen only when DEMO_MODE=true)
    const broadcastSocket = health.demoMode ? citizen : dash;
    const posBroadcastPromise = waitForEvent(
      broadcastSocket,
      'police:positions',
      (d) =>
        Array.isArray(d?.officers) &&
        ['BR-POL-101', 'BR-POL-102', 'BR-POL-103'].every((id) =>
          d.officers.some((o) => o.policeId === id)
        )
    );

    // P1 ~400m away, P2 ~1.6km away, P3 ~12km away (outside default 5km radius)
    await Promise.all([
      emitWithAck(p1, 'police:position', {
        policeId: 'BR-POL-101',
        name: 'Insp Vikram Singh',
        lat: 25.5977,
        lng: 85.1376,
        accuracy: 10,
      }),
      emitWithAck(p2, 'police:position', {
        policeId: 'BR-POL-102',
        name: 'SI Priya Kumari',
        lat: 25.6085,
        lng: 85.1376,
        accuracy: 12,
      }),
      emitWithAck(p3, 'police:position', {
        policeId: 'BR-POL-103',
        name: 'ASI Rajesh Paswan',
        lat: 25.705,
        lng: 85.1376,
        accuracy: 15,
      }),
    ]);

    const posBroadcast = await posBroadcastPromise;
    check(
      `1s position broadcast delivers all 3 on-duty police (${health.demoMode ? 'DEMO citizen+dash' : 'Control Room privileged'})`,
      posBroadcast.officers.length >= 3,
      `count=${posBroadcast.officers.length}`
    );

    // 3. Citizen triggers SOS — verify radius filtering, distance sorting, and targeted alerts
    let p3Alerted = false;
    p3.on('sos:alert', () => {
      p3Alerted = true;
    });

    const p1AlertPromise = waitForEvent(p1, 'sos:alert', (a) => a?.incident?.citizenPhone === '9876501234');
    const p2AlertPromise = waitForEvent(p2, 'sos:alert', (a) => a?.incident?.citizenPhone === '9876501234');

    const sosAck = await emitWithAck(citizen, 'citizen:sos', {
      citizenName: 'Smoke Citizen',
      citizenPhone: '9876501234',
      citizenToken,
      deviceId: 'DEV-SMOKE-01',
      lat: citLat,
      lng: citLng,
      accuracy: 8,
    });

    const [p1Alert, p2Alert] = await Promise.all([p1AlertPromise, p2AlertPromise]);
    const incident = p1Alert.incident;
    await delay(300);
    check(
      'SOS created with NEW status and 2 nearby officers within 5km (excluded >5km)',
      sosAck?.ok === true &&
        incident?.status === 'NEW' &&
        incident?.notifiedOfficers?.length === 2 &&
        incident.notifiedOfficers[0].policeId === 'BR-POL-101' &&
        incident.notifiedOfficers[1].policeId === 'BR-POL-102' &&
        p2Alert.incident.id === incident.id &&
        !p3Alerted,
      `notified=${incident?.notifiedOfficers?.map((o) => `${o.policeId}:${o.distanceMeters}m`).join(', ')}`
    );

    // 4. P2 declines, P1 accepts
    const declineAck = await emitWithAck(p2, 'police:decline', {
      incidentId: incident.id,
      policeId: 'BR-POL-102',
    });
    check(
      'Officer BR-POL-102 can decline SOS',
      declineAck?.ok === true && declineAck.incident.declinedBy.length === 1
    );

    const citizenAcceptUpdatePromise = waitForEvent(
      citizen,
      'incident:update',
      (inc) => inc?.id === incident.id && (health.demoMode ? inc.status === 'ACCEPTED' : inc.status === 'DISPATCHED')
    );
    const acceptAck = await emitWithAck(p1, 'police:accept', {
      incidentId: incident.id,
      policeId: 'BR-POL-101',
    });
    const citizenAccepted = await citizenAcceptUpdatePromise;

    check(
      'Officer BR-POL-101 accepts SOS and citizen receives safe status/ETA update',
      acceptAck?.ok === true &&
        acceptAck.incident.acceptedBy?.policeId === 'BR-POL-101' &&
        acceptAck.incident.acceptedBy?.etaMinutes >= 1 &&
        Boolean(citizenAccepted),
      `${acceptAck.incident.acceptedBy?.distanceText}, ETA ${acceptAck.incident.acceptedBy?.etaMinutes} min`
    );

    const initialDistance = acceptAck.incident.acceptedBy.distanceMeters;

    // 5. P1 moves closer -> live distance decreases on privileged Control Room update
    const closerUpdatePromise = waitForEvent(
      dash,
      'incident:update',
      (inc) =>
        inc?.id === incident.id &&
        inc.status === 'ACCEPTED' &&
        inc.acceptedBy?.distanceMeters < initialDistance
    );
    await emitWithAck(p1, 'police:position', {
      policeId: 'BR-POL-101',
      name: 'Insp Vikram Singh',
      lat: 25.5955,
      lng: 85.1376,
      accuracy: 8,
    });
    const closerUpdate = await closerUpdatePromise;
    check(
      'Moving officer updates live distance on Police/Control Room view',
      closerUpdate.acceptedBy.distanceMeters < initialDistance,
      `${initialDistance}m -> ${closerUpdate.acceptedBy.distanceMeters}m`
    );

    // 6. Resolve incident -> verify timeline NEW -> DECLINED -> ACCEPTED -> RESOLVED
    const dashResolvedPromise = waitForEvent(
      dash,
      'incident:update',
      (inc) => inc?.id === incident.id && inc.status === 'RESOLVED'
    );
    const resolveAck = await emitWithAck(p1, 'incident:resolve', {
      incidentId: incident.id,
      resolvedBy: 'BR-POL-101',
      closingReason: 'Police Assistance Provided',
      closingNote: 'Smoke test complete',
    });
    const resolvedInc = await dashResolvedPromise;
    const timelineTypes = resolvedInc.timeline.map((t) => t.type);
    check(
      'Incident resolves with complete timeline and mandatory closing audit',
      resolveAck?.ok === true &&
        timelineTypes.includes('NEW') &&
        timelineTypes.includes('DECLINED') &&
        timelineTypes.includes('ACCEPTED') &&
        timelineTypes.includes('RESOLVED'),
      timelineTypes.join(' -> ')
    );

    // 7. Rate limit check: 1st, 2nd, 3rd SOS allowed, 4th blocked (3 per 10 min)
    const ratePhone = `99911${Math.floor(10000 + Math.random() * 89999)}`;
    const rateDevice = `DEV-RATE-${Math.floor(1000 + Math.random() * 9000)}`;
    const rateAlertIds = [];
    dash.on('incident:update', (inc) => {
      if (inc?.citizenPhone === ratePhone && inc.status === 'NEW' && !rateAlertIds.includes(inc.id)) {
        rateAlertIds.push(inc.id);
      }
    });

    const r1 = await emitWithAck(citizen, 'citizen:sos', {
      citizenName: 'Rate Check',
      citizenPhone: ratePhone,
      deviceId: rateDevice,
      lat: citLat,
      lng: citLng,
    });
    const r2 = await emitWithAck(citizen, 'citizen:sos', {
      citizenName: 'Rate Check',
      citizenPhone: ratePhone,
      deviceId: rateDevice,
      lat: citLat,
      lng: citLng,
    });
    const r3 = await emitWithAck(citizen, 'citizen:sos', {
      citizenName: 'Rate Check',
      citizenPhone: ratePhone,
      deviceId: rateDevice,
      lat: citLat,
      lng: citLng,
    });
    const r4 = await emitWithAck(citizen, 'citizen:sos', {
      citizenName: 'Rate Check',
      citizenPhone: ratePhone,
      deviceId: rateDevice,
      lat: citLat,
      lng: citLng,
    });

    await delay(200);
    for (const id of rateAlertIds) {
      await emitWithAck(p1, 'incident:resolve', {
        incidentId: id,
        resolvedBy: 'Smoke Cleanup',
        closingReason: 'Other',
        closingNote: 'Smoke test cleanup',
      });
    }

    check(
      'SOS rate-limited to 3 per citizen per 10 minutes',
      r1?.ok && r2?.ok && r3?.ok && r4?.ok === false
    );

    // 8. Police stop duty cleanup
    await Promise.all([
      emitWithAck(p1, 'police:duty-stop', { policeId: 'BR-POL-101' }),
      emitWithAck(p2, 'police:duty-stop', { policeId: 'BR-POL-102' }),
      emitWithAck(p3, 'police:duty-stop', { policeId: 'BR-POL-103' }),
    ]);
    const cleanBroadcast = await waitForEvent(
      broadcastSocket,
      'police:positions',
      (d) =>
        Array.isArray(d?.officers) &&
        !d.officers.some((o) => ['BR-POL-101', 'BR-POL-102', 'BR-POL-103'].includes(o.policeId))
    );
    check('Stop duty removes officers from active patrol table', Boolean(cleanBroadcast));
  } finally {
    socketsToClose.forEach((s) => s.close());
    if (startedLocalServer && childProc) {
      childProc.kill();
    }
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length > 0) {
    console.error('OVERALL RESULT: FAIL');
    process.exit(1);
  }
  console.log('OVERALL RESULT: PASS');
  process.exit(0);
}

runTests().catch((err) => {
  console.error('Smoke test crashed:', err);
  console.error('OVERALL RESULT: FAIL');
  process.exit(1);
});
