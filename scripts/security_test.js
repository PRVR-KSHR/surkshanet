import { spawn } from 'child_process';
import { io } from 'socket.io-client';

const EXTERNAL_URL = process.env.SURAKSHANET_URL;
const TEST_PORT = 3096;
const CONTROL_KEY = process.env.CONTROL_ROOM_KEY || 'CTRL-112';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(baseUrl, timeoutMs = 12000) {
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

const FORBIDDEN_CITIZEN_KEYS = new Set([
  'notifiedOfficers',
  'notifiedCount',
  'acceptedBy',
  'officerLat',
  'officerLng',
  'distanceMeters',
  'distanceText',
  'etaMinutes',
  'policeId',
  'duress',
  'priority',
  'evidence',
  'riskScoreAtCreation',
  'officers',
  'cancelPin',
  'duressPin',
  'cancelPinHash',
  'duressPinHash',
  'salt',
]);

function scanCitizenPayloadForLeaks(value, path = 'root', findings = []) {
  if (value === null || value === undefined) return findings;

  if (typeof value === 'string') {
    if (/BR-POL-\d+/i.test(value) || /SIM-POL-\d+/i.test(value)) {
      findings.push(`${path}: leaked officer ID string "${value}"`);
    }
    if (/duress/i.test(value) || /\bCRITICAL\b/i.test(value)) {
      findings.push(`${path}: leaked covert duress/priority string "${value}"`);
    }
    if (/\b\d+\s*m\b/i.test(value) && !/10 min|20 min/i.test(value)) {
      findings.push(`${path}: leaked meter distance string "${value}"`);
    }
    return findings;
  }

  if (Array.isArray(value)) {
    value.forEach((item, idx) => scanCitizenPayloadForLeaks(item, `${path}[${idx}]`, findings));
    return findings;
  }

  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_CITIZEN_KEYS.has(k)) {
        findings.push(`${path}.${k}: forbidden key exposed to citizen`);
      }
      scanCitizenPayloadForLeaks(v, `${path}.${k}`, findings);
    }
  }
  return findings;
}

function attachCitizenLeakMonitor(socket, label, violations) {
  socket.onAny((eventName, ...args) => {
    if (eventName === 'police:positions') {
      violations.push(`[${label}] received forbidden "police:positions" event`);
      return;
    }
    args.forEach((arg, idx) => {
      const found = scanCitizenPayloadForLeaks(arg, `${label}:${eventName}[${idx}]`);
      violations.push(...found);
    });
  });
}

async function loginCitizen(baseUrl, { name, phone, deviceId }) {
  const res = await fetch(`${baseUrl}/api/login/citizen`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, phone, deviceId }),
  });
  const data = await res.json();
  return { status: res.status, ok: res.ok, data };
}

async function runSecurityTests() {
  let childProc = null;
  let baseUrl = EXTERNAL_URL || `http://localhost:${TEST_PORT}`;

  if (!EXTERNAL_URL) {
    console.log(`[security] Starting isolated hardened server (DEMO_MODE=false) on ${baseUrl}...`);
    childProc = spawn(process.execPath, ['server/index.js'], {
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        DEMO_MODE: 'false',
        CONTROL_ROOM_KEY: CONTROL_KEY,
        SURAKSHANET_NO_PERSIST: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForServer(baseUrl);
  } else {
    console.log(`[security] Testing against ${baseUrl}`);
  }

  const results = [];
  const socketsToClose = [];
  const leakViolations = [];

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
    // 1. Default DEMO_MODE must be false & Control Room HTTP routes require auth
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const health = await healthRes.json();
    check('Default server runs with DEMO_MODE=false', healthRes.ok && health.demoMode === false);

    const unauthIncidents = await fetch(`${baseUrl}/api/incidents`);
    const unauthAbuse = await fetch(`${baseUrl}/api/abuse/watch`);
    check(
      'Unauthenticated /api/incidents & /api/abuse/watch return 401',
      unauthIncidents.status === 401 && unauthAbuse.status === 401
    );

    // 2. PIN-free citizen onboarding validation (10-digit mobile + name)
    const badPhoneRes = await loginCitizen(baseUrl, {
      name: 'Invalid Phone',
      phone: '12345',
      deviceId: 'DEV-SEC-01',
    });
    check('Reject invalid citizen phone (<10 digits)', badPhoneRes.status === 400 && !badPhoneRes.ok);

    const cit1Login = await loginCitizen(baseUrl, {
      name: 'Priya Sharma',
      phone: '9876501111',
      deviceId: 'DEV-SEC-01',
    });
    const loginLeaks = scanCitizenPayloadForLeaks(cit1Login.data, 'loginCitizen');
    check(
      'Citizen login works directly with name + 10-digit phone without PINs',
      cit1Login.ok &&
        Boolean(cit1Login.data?.session?.citizenToken) &&
        loginLeaks.length === 0,
      loginLeaks.join('; ')
    );

    // 3. Connect Police, Dashboard, and Citizen sockets (including nearby Citizen B & distant Citizen C)
    const citBLogin = await loginCitizen(baseUrl, {
      name: 'Nearby Citizen B',
      phone: '9876502222',
      deviceId: 'DEV-CIT-B',
    });
    const citCLogin = await loginCitizen(baseUrl, {
      name: 'Far Citizen C',
      phone: '9876506666',
      deviceId: 'DEV-CIT-C',
    });

    const [p1, p2, dash, cit1, citB, citC] = await Promise.all([
      connectSocket(baseUrl),
      connectSocket(baseUrl),
      connectSocket(baseUrl),
      connectSocket(baseUrl),
      connectSocket(baseUrl),
      connectSocket(baseUrl),
    ]);
    socketsToClose.push(p1, p2, dash, cit1, citB, citC);

    attachCitizenLeakMonitor(cit1, 'cit1', leakViolations);
    attachCitizenLeakMonitor(citB, 'citB', leakViolations);
    attachCitizenLeakMonitor(citC, 'citC', leakViolations);

    const badDashAck = await emitWithAck(dash, 'dashboard:join', { key: 'WRONG-KEY' });
    check('Reject dashboard:join with wrong Control Room key', badDashAck?.ok === false);

    const goodDashAck = await emitWithAck(dash, 'dashboard:join', { key: CONTROL_KEY });
    check('Accept dashboard:join with valid Control Room key', goodDashAck?.ok === true);

    await Promise.all([
      emitWithAck(cit1, 'citizen:register', {
        phone: '9876501111',
        citizenToken: cit1Login.data.session.citizenToken,
      }),
      emitWithAck(citB, 'citizen:register', {
        phone: '9876502222',
        citizenToken: citBLogin.data.session.citizenToken,
      }),
      emitWithAck(citC, 'citizen:register', {
        phone: '9876506666',
        citizenToken: citCLogin.data.session.citizenToken,
      }),
    ]);

    // Citizen B is ~350m from Citizen 1; Citizen C is ~20 km away (outside alert radius)
    await Promise.all([
      emitWithAck(cit1, 'citizen:position', {
        phone: '9876501111',
        citizenToken: cit1Login.data.session.citizenToken,
        lat: 25.594,
        lng: 85.138,
      }),
      emitWithAck(citB, 'citizen:position', {
        phone: '9876502222',
        citizenToken: citBLogin.data.session.citizenToken,
        lat: 25.597,
        lng: 85.138,
      }),
      emitWithAck(citC, 'citizen:position', {
        phone: '9876506666',
        citizenToken: citCLogin.data.session.citizenToken,
        lat: 25.78,
        lng: 85.138,
      }),
    ]);

    // Bring BR-POL-101 & BR-POL-102 on duty within 5km of 25.5941, 85.1376
    const dashPosPromise = waitForEvent(
      dash,
      'police:positions',
      (d) =>
        Array.isArray(d?.officers) &&
        ['BR-POL-101', 'BR-POL-102'].every((id) => d.officers.some((o) => o.policeId === id))
    );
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
        lat: 25.605,
        lng: 85.1376,
        accuracy: 12,
      }),
    ]);

    const dashPos = await dashPosPromise;
    await delay(1200);
    check(
      'Dashboard receives police:positions while Citizen receives zero position broadcasts',
      dashPos.officers.length >= 2 &&
        !leakViolations.some((v) => v.includes('police:positions'))
    );

    // 4. Citizen triggers SOS -> verify sanitized SENT, Nearby Citizen Alert, Evidence, DISPATCHED + coarse ETA
    let cit1SelfNearbyAlert = false;
    let citCFarAlert = false;
    cit1.on('citizen:nearby-sos', () => {
      cit1SelfNearbyAlert = true;
    });
    citC.on('citizen:nearby-sos', () => {
      citCFarAlert = true;
    });
    const citBNearbyPromise = waitForEvent(citB, 'citizen:nearby-sos');
    const p1AlertPromise = waitForEvent(p1, 'sos:alert', (a) => a?.incident?.citizenPhone === '9876501111');
    const sosAck1 = await emitWithAck(cit1, 'citizen:sos', {
      citizenName: 'Priya Sharma',
      citizenPhone: '9876501111',
      citizenToken: cit1Login.data.session.citizenToken,
      deviceId: 'DEV-SEC-01',
      lat: 25.5941,
      lng: 85.1376,
      accuracy: 8,
    });
    leakViolations.push(...scanCitizenPayloadForLeaks(sosAck1, 'citizen:sos-ack'));

    const [p1Alert, citBNearbyAlert] = await Promise.all([p1AlertPromise, citBNearbyPromise]);
    const inc1Id = p1Alert.incident.id;
    await delay(250);

    check(
      'Citizen SOS ack is sanitized (SENT status only, zero notifiedOfficers/distances)',
      sosAck1?.ok === true &&
        sosAck1.incident?.status === 'SENT' &&
        sosAck1.incident?.notifiedCount === undefined &&
        sosAck1.incident?.notifiedOfficers === undefined
    );

    const nearbySerialized = JSON.stringify(citBNearbyAlert || {});
    check(
      'Nearby citizen receives community SOS alert without sender phone/coords or police leaks while far & self citizens do not',
      citBNearbyAlert?.incidentId === inc1Id &&
        citBNearbyAlert?.status === 'ACTIVE' &&
        Boolean(citBNearbyAlert?.approxZoneText) &&
        !nearbySerialized.includes('9876501111') &&
        !nearbySerialized.includes('BR-POL') &&
        !cit1SelfNearbyAlert &&
        !citCFarAlert
    );

    // Attach sample audio evidence & verify dashboard receives it while citizen does not
    const evRes = await fetch(`${baseUrl}/api/incidents/${inc1Id}/evidence`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'audio',
        mimeType: 'audio/webm',
        dataUrl: 'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibQ==',
        durationSec: 10,
        status: 'captured',
        capturedAt: Date.now(),
        deviceId: 'DEV-SEC-01',
      }),
    });
    const evJson = await evRes.json();
    const dashAllInc = await fetch(`${baseUrl}/api/incidents`, {
      headers: { 'x-control-key': CONTROL_KEY },
    }).then((r) => r.json());
    const storedInc1 = dashAllInc.incidents.find((i) => i.id === inc1Id);
    check(
      'Evidence attachment stored on server with timestamp & deviceId and visible to Control Room',
      evRes.ok && evJson.ok && storedInc1?.evidence?.length === 1 && storedInc1.evidence[0].deviceId === 'DEV-SEC-01'
    );

    // Police accepts SOS -> Citizen sees DISPATCHED + coarse ETA range, Nearby citizen sees DISPATCHED update
    const citDispatchPromise = waitForEvent(
      cit1,
      'incident:update',
      (inc) => inc?.id === inc1Id && inc.status === 'DISPATCHED'
    );
    const citBDispatchPromise = waitForEvent(
      citB,
      'citizen:nearby-sos-update',
      (u) => u?.incidentId === inc1Id && u.status === 'DISPATCHED'
    );
    await emitWithAck(p1, 'police:accept', { incidentId: inc1Id, policeId: 'BR-POL-101' });
    const [citDispatched, citBDispatched] = await Promise.all([
      citDispatchPromise,
      citBDispatchPromise,
    ]);

    check(
      'Citizen & nearby community receive DISPATCHED updates with zero officer ID/position/distance',
      citDispatched.status === 'DISPATCHED' &&
        /within \d+ min|en route/i.test(citDispatched.coarseEtaRange || '') &&
        citDispatched.acceptedBy === undefined &&
        citBDispatched.status === 'DISPATCHED'
    );

    // Police moves closer -> ensure citizen socket does not receive exact distance/position updates
    await emitWithAck(p1, 'police:position', {
      policeId: 'BR-POL-101',
      name: 'Insp Vikram Singh',
      lat: 25.5952,
      lng: 85.1376,
      accuracy: 6,
    });
    await delay(250);

    // 5. Authorization & Closing validation
    const citResolveAttempt = await emitWithAck(cit1, 'incident:resolve', {
      incidentId: inc1Id,
      resolvedBy: 'Priya Sharma',
      closingReason: 'Verified Safe - Identity Confirmed',
      closingNote: 'Trying to close from citizen socket',
    });
    check(
      'Citizen socket CANNOT close incident via incident:resolve',
      citResolveAttempt?.ok === false && /Unauthorized/i.test(citResolveAttempt?.error || '')
    );

    const missingNoteAttempt = await emitWithAck(p1, 'incident:resolve', {
      incidentId: inc1Id,
      resolvedBy: 'BR-POL-101',
      closingReason: 'Verified Safe - Identity Confirmed',
      closingNote: '',
    });
    check(
      'Police CANNOT close incident without mandatory closingNote',
      missingNoteAttempt?.ok === false
    );

    // 6. PIN-free cancel verification semantics (cancel request keeps incident open for Police verification)
    const otherCitCancelAttempt = await emitWithAck(citB, 'citizen:cancel-request', {
      incidentId: inc1Id,
      deviceId: 'DEV-CIT-B',
    });
    check(
      'Another citizen socket CANNOT cancel someone else SOS',
      otherCitCancelAttempt?.ok === false
    );

    const dashCancelPromise = waitForEvent(
      dash,
      'incident:update',
      (inc) => inc?.id === inc1Id && inc.status === 'CANCEL_REQUESTED_VERIFY'
    );
    const cancelAck = await emitWithAck(cit1, 'citizen:cancel-request', {
      incidentId: inc1Id,
      citizenToken: cit1Login.data.session.citizenToken,
      deviceId: 'DEV-SEC-01',
    });
    leakViolations.push(...scanCitizenPayloadForLeaks(cancelAck, 'citizen:cancel-ack'));
    const dashCancelled = await dashCancelPromise;

    check(
      'Cancel request without PIN keeps incident open (CANCEL_REQUESTED_VERIFY) on Police/Dashboard and shows VERIFICATION_PENDING to citizen',
      cancelAck?.ok === true &&
        cancelAck.incident?.status === 'VERIFICATION_PENDING' &&
        dashCancelled.status === 'CANCEL_REQUESTED_VERIFY' &&
        dashCancelled.cancelRequested === true &&
        dashCancelled.acceptedBy?.policeId === 'BR-POL-101'
    );

    const citResolvedPromise = waitForEvent(
      cit1,
      'incident:update',
      (inc) => inc?.id === inc1Id && inc.status === 'RESOLVED'
    );
    const citBResolvedPromise = waitForEvent(
      citB,
      'citizen:nearby-sos-update',
      (u) => u?.incidentId === inc1Id && u.status === 'RESOLVED'
    );
    const policeResolveAck = await emitWithAck(p1, 'incident:resolve', {
      incidentId: inc1Id,
      resolvedBy: 'BR-POL-101',
      closingReason: 'Verified Safe - Identity Confirmed',
      closingNote: 'Verified citizen in person on patrol check.',
    });
    const [citResolved, citBResolved] = await Promise.all([
      citResolvedPromise,
      citBResolvedPromise,
    ]);
    check(
      'Authorized officer closes CANCEL_REQUESTED_VERIFY incident with reason & note and notifies nearby citizen resolution',
      policeResolveAck?.ok === true &&
        policeResolveAck.incident.status === 'RESOLVED' &&
        policeResolveAck.incident.closingReason === 'Verified Safe - Identity Confirmed' &&
        citResolved.status === 'RESOLVED' &&
        citBResolved.status === 'RESOLVED'
    );

    // 7. Abuse Scoring, Multi-Account Device Sharing, Control Actions & Limits
    const abusePhone = '9876503333';
    const abuseDevice = 'DEV-ABUSE-01';
    const abuseLogin = await loginCitizen(baseUrl, {
      name: 'Repeat Abuser',
      phone: abusePhone,
      deviceId: abuseDevice,
    });
    const citAbuse = await connectSocket(baseUrl);
    socketsToClose.push(citAbuse);
    attachCitizenLeakMonitor(citAbuse, 'citAbuse', leakViolations);
    await emitWithAck(citAbuse, 'citizen:register', {
      phone: abusePhone,
      citizenToken: abuseLogin.data.session.citizenToken,
    });

    // Trigger 2 rapid SOS + <60s cancel cycles
    for (let i = 1; i <= 2; i += 1) {
      const p1LoopAlert = waitForEvent(
        p1,
        'sos:alert',
        (a) => a?.incident?.citizenPhone === abusePhone
      );
      await emitWithAck(citAbuse, 'citizen:sos', {
        citizenName: 'Repeat Abuser',
        citizenPhone: abusePhone,
        citizenToken: abuseLogin.data.session.citizenToken,
        deviceId: abuseDevice,
        lat: 25.5941,
        lng: 85.1376,
      });
      const alertData = await p1LoopAlert;
      await emitWithAck(citAbuse, 'citizen:cancel-request', {
        incidentId: alertData.incident.id,
        citizenToken: abuseLogin.data.session.citizenToken,
        deviceId: abuseDevice,
      });
      await emitWithAck(p1, 'incident:resolve', {
        incidentId: alertData.incident.id,
        resolvedBy: 'BR-POL-101',
        closingReason: 'False / Misleading Alarm',
        closingNote: `Repeated cancel test #${i}`,
      });
    }

    const watchRes = await fetch(`${baseUrl}/api/abuse/watch`, {
      headers: { 'x-control-key': CONTROL_KEY },
    });
    const watchData = await watchRes.json();
    const abuseCitRec = watchData.records.find(
      (r) => r.type === 'citizen' && r.id === abusePhone
    );
    check(
      'Abuse scoring flags repeat SOS + quick cancel user (callbackRequired & high riskScore)',
      Boolean(abuseCitRec) &&
        abuseCitRec.flagged === true &&
        abuseCitRec.callbackRequired === true &&
        abuseCitRec.cancelWithin60sCount >= 2 &&
        abuseCitRec.riskScore >= 70,
      abuseCitRec ? `score=${abuseCitRec.riskScore}, cancels60s=${abuseCitRec.cancelWithin60sCount}` : 'missing'
    );

    // Auto-throttle or Control Room block check
    const blockRes = await fetch(`${baseUrl}/api/abuse/action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-control-key': CONTROL_KEY,
      },
      body: JSON.stringify({
        targetType: 'citizen',
        targetId: abusePhone,
        action: 'block',
        operator: 'Control Room',
      }),
    });
    const blockedSosAck = await emitWithAck(citAbuse, 'citizen:sos', {
      citizenName: 'Repeat Abuser',
      citizenPhone: abusePhone,
      citizenToken: abuseLogin.data.session.citizenToken,
      deviceId: abuseDevice,
      lat: 25.5941,
      lng: 85.1376,
    });
    check(
      'Control Room block prevents blocked citizen from sending SOS',
      blockRes.ok && blockedSosAck?.ok === false && blockedSosAck?.code === 'BLOCKED'
    );

    // Multi-account device sharing & device-level rate limit
    const sharedDevice = 'DEV-SHARED-99';
    const uA = await loginCitizen(baseUrl, {
      name: 'Account Alpha',
      phone: '9876505551',
      deviceId: sharedDevice,
    });
    const uB = await loginCitizen(baseUrl, {
      name: 'Account Beta',
      phone: '9876505552',
      deviceId: sharedDevice,
    });
    const sockShared = await connectSocket(baseUrl);
    socketsToClose.push(sockShared);
    attachCitizenLeakMonitor(sockShared, 'sockShared', leakViolations);

    const s1 = await emitWithAck(sockShared, 'citizen:sos', {
      citizenName: 'Account Alpha',
      citizenPhone: '9876505551',
      citizenToken: uA.data.session.citizenToken,
      deviceId: sharedDevice,
      lat: 25.5941,
      lng: 85.1376,
    });
    const s2 = await emitWithAck(sockShared, 'citizen:sos', {
      citizenName: 'Account Alpha',
      citizenPhone: '9876505551',
      citizenToken: uA.data.session.citizenToken,
      deviceId: sharedDevice,
      lat: 25.5941,
      lng: 85.1376,
    });
    const s3 = await emitWithAck(sockShared, 'citizen:sos', {
      citizenName: 'Account Beta',
      citizenPhone: '9876505552',
      citizenToken: uB.data.session.citizenToken,
      deviceId: sharedDevice,
      lat: 25.5941,
      lng: 85.1376,
    });
    const s4BlockedByDeviceLimit = await emitWithAck(sockShared, 'citizen:sos', {
      citizenName: 'Account Beta',
      citizenPhone: '9876505552',
      citizenToken: uB.data.session.citizenToken,
      deviceId: sharedDevice,
      lat: 25.5941,
      lng: 85.1376,
    });

    const watchAfterShared = await fetch(`${baseUrl}/api/abuse/watch`, {
      headers: { 'x-control-key': CONTROL_KEY },
    }).then((r) => r.json());
    const sharedDevRec = watchAfterShared.records.find(
      (r) => r.type === 'device' && r.id === sharedDevice
    );
    check(
      'Multi-account device sharing flags device & enforces device-level SOS rate limit across accounts',
      s1?.ok &&
        s2?.ok &&
        s3?.ok &&
        s4BlockedByDeviceLimit?.ok === false &&
        sharedDevRec?.multiAccountDevice === true &&
        sharedDevRec?.associatedIds?.length === 2
    );

    // 9. Zero leak violations across entire test run
    check(
      'Zero sensitive police/distance/duress fields leaked on any citizen socket',
      leakViolations.length === 0,
      leakViolations.slice(0, 5).join(' | ')
    );
  } finally {
    socketsToClose.forEach((s) => s.close());
    if (childProc) {
      childProc.kill();
    }
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nSecurity Summary: ${results.length - failed.length}/${results.length} checks passed.`);
  if (failed.length > 0) {
    console.error('OVERALL SECURITY TEST: FAIL');
    process.exit(1);
  }
  console.log('OVERALL SECURITY TEST: PASS');
  process.exit(0);
}

runSecurityTests().catch((err) => {
  console.error('Security test crashed:', err);
  console.error('OVERALL SECURITY TEST: FAIL');
  process.exit(1);
});
