import { spawn, spawnSync } from 'child_process';
import dns from 'dns/promises';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const DIST_INDEX = path.join(ROOT_DIR, 'dist', 'index.html');
const LINKS_FILE = path.join(ROOT_DIR, 'LIVE_LINKS.txt');
const PORT = Number(process.env.PORT) || 3000;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getLanIps() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push({ name, address: net.address });
      }
    }
  }
  return ips;
}

async function probeLocalServer() {
  try {
    const res = await fetch(`http://localhost:${PORT}/api/health`);
    if (!res.ok) return { running: false, data: null };
    const data = await res.json();
    return { running: true, data };
  } catch {
    return { running: false, data: null };
  }
}

async function isServerRunning() {
  const { running } = await probeLocalServer();
  return running;
}

async function waitForTunnelReachable(publicUrl, timeoutMs = 20000) {
  const host = new URL(publicUrl).hostname;
  const start = Date.now();
  let flushedDns = false;
  let attempt = 0;

  while (Date.now() - start < timeoutMs) {
    attempt += 1;
    try {
      await dns.lookup(host);
      const res = await fetch(`${publicUrl}/api/health`);
      if (res.ok) {
        return { ready: true, dnsOk: true };
      }
    } catch {
      if (!flushedDns && process.platform === 'win32' && attempt >= 2) {
        flushedDns = true;
        spawnSync('ipconfig', ['/flushdns'], { stdio: 'ignore' });
      }
    }
    await delay(1500);
  }

  let dnsOk = false;
  try {
    await dns.lookup(host);
    dnsOk = true;
  } catch {
    dnsOk = false;
  }
  return { ready: false, dnsOk };
}

async function waitForServer(timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await isServerRunning()) return true;
    await delay(300);
  }
  return false;
}

function ensureVapidEnv() {
  const hasVapid =
    fs.existsSync(ENV_PATH) &&
    /^VAPID_PUBLIC_KEY=.+/m.test(fs.readFileSync(ENV_PATH, 'utf8'));
  if (!hasVapid) {
    console.log('[starter] Generating VAPID keys into .env...');
    const r = spawnSync(process.execPath, [path.join(ROOT_DIR, 'scripts', 'generate_vapid.js')], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}

function ensureWebBuild() {
  if (!fs.existsSync(DIST_INDEX)) {
    console.log('[starter] Building frontend bundle (dist/)...');
    const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
    const r = spawnSync(process.execPath, [viteBin, 'build'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }
}

function printShareBanner(publicUrl) {
  const lanIps = getLanIps();
  const lines = [
    '',
    '========================================================================',
    '  SURAKSHANET IS LIVE!',
    '========================================================================',
    '',
    '  OPEN THIS EXACT SAME LINK ON ALL 4 PHONES:',
    `    ${publicUrl}`,
    '',
    '    -> On 3 Police phones:  tap "I am Police" (or open /police)',
    '         Phone 1: BR-POL-101 (Inspector Vikram Singh)',
    '         Phone 2: BR-POL-102 (SI Priya Kumari)',
    '         Phone 3: BR-POL-103 (ASI Rajesh Paswan)',
    '    -> On 1 Citizen phone:  tap "I am a Citizen" (or open /citizen)',
    '',
    '  DIRECT SHORTCUT LINKS:',
    `    Police:   ${publicUrl}/police`,
    `    Citizen:  ${publicUrl}/citizen`,
    '',
    '  LAPTOP / PROJECTOR SCREEN:',
    `    Control Room:  http://localhost:${PORT}/dashboard`,
    `    Demo / Drag:   http://localhost:${PORT}/demo`,
  ];

  if (lanIps.length > 0) {
    lines.push('');
    lines.push('  LOCAL LAN IP (for APK / desktop only; browser phones need HTTPS above):');
    for (const ip of lanIps) {
      lines.push(`    http://${ip.address}:${PORT}  (${ip.name})`);
    }
  }

  lines.push('');
  lines.push(`  Links saved to: ${LINKS_FILE}`);
  lines.push('  Press Ctrl+C in this window to stop server and tunnel.');
  lines.push('========================================================================');
  lines.push('');

  const text = lines.join('\n');
  console.log(text);
  fs.writeFileSync(LINKS_FILE, text.trimStart(), 'utf8');
}

async function main() {
  ensureVapidEnv();
  ensureWebBuild();

  let serverProc = null;
  const existing = await probeLocalServer();

  if (existing.running) {
    if (typeof existing.data?.demoMode !== 'boolean') {
      console.error('');
      console.error('[starter] ERROR: An OLD SurakshaNet server build is still running on port 3000!');
      console.error('[starter] That old server lacks the hardened Citizen status / PIN / security updates.');
      console.error('[starter] Close the old terminal running node (press Ctrl+C there), then re-run starter.bat.');
      console.error('');
      process.exit(1);
    }
    console.log(`[starter] SurakshaNet server is already running on http://localhost:${PORT} (demoMode=${existing.data.demoMode}).`);
  } else {
    console.log(`[starter] Starting SurakshaNet server on http://localhost:${PORT}...`);
    serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server', 'index.js')], {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    serverProc.stdout.on('data', (chunk) => {
      process.stdout.write(`[server] ${chunk}`);
    });
    serverProc.stderr.on('data', (chunk) => {
      process.stderr.write(`[server] ${chunk}`);
    });

    const ok = await waitForServer(15000);
    if (!ok) {
      console.error(`[starter] Server failed to start on port ${PORT}.`);
      serverProc.kill();
      process.exit(1);
    }
  }

  console.log('[starter] Launching Cloudflare Tunnel for phone HTTPS link...');
  const protocol = process.env.CLOUDFLARED_PROTOCOL || 'quic';
  const tunnelProc = spawn(
    'cloudflared',
    ['tunnel', '--protocol', protocol, '--url', `http://localhost:${PORT}`],
    {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  let discoveredUrl = null;
  let edgeRegistered = false;
  let finalizing = false;
  let announced = false;
  let dashboardOpened = false;

  const finalizeBanner = async () => {
    if (finalizing || announced || !discoveredUrl) return;
    finalizing = true;
    const publicUrl = discoveredUrl;

    console.log(`[starter] Tunnel URL generated (${publicUrl}). Verifying edge registration & DNS...`);
    const probe = await waitForTunnelReachable(publicUrl, 18000);

    announced = true;
    fetch(`http://localhost:${PORT}/api/tunnel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: publicUrl }),
    }).catch(() => {});

    printShareBanner(publicUrl);

    if (!probe.dnsOk) {
      console.warn('');
      console.warn('[starter] WARNING: Your current Windows/Wi-Fi DNS did not resolve the new *.trycloudflare.com name yet (ERR_NAME_NOT_RESOLVED).');
      console.warn('[starter] Quick fixes:');
      console.warn('  1. Wait 15-20s and reload, OR set DNS to 1.1.1.1 (Cloudflare) in Windows/Chrome/Phone Settings.');
      console.warn('  2. Open the HTTPS link above on phones over 4G/5G mobile data (often resolves faster than router DNS).');
      console.warn('');
    } else if (!probe.ready) {
      console.warn('[starter] Tunnel DNS resolved, but edge HTTP warmup is still completing. Reload in 5s if needed.');
    } else {
      console.log(`[starter] Edge HTTPS health check PASSED (${publicUrl}/api/health).`);
    }

    if (!dashboardOpened) {
      dashboardOpened = true;
      openBrowser(`http://localhost:${PORT}/dashboard`);
    }
  };

  const handleTunnelOutput = (chunk) => {
    const str = chunk.toString();
    const match = str.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (match && !discoveredUrl) {
      discoveredUrl = match[0];
      // Wait up to 4s for "Registered tunnel connection" before probing HTTP/DNS
      setTimeout(() => {
        if (!finalizing) finalizeBanner();
      }, 4000);
    }
    if (/Registered tunnel connection/i.test(str)) {
      edgeRegistered = true;
      if (discoveredUrl && !finalizing) {
        finalizeBanner();
      }
    }
  };

  tunnelProc.stdout.on('data', handleTunnelOutput);
  tunnelProc.stderr.on('data', (chunk) => {
    handleTunnelOutput(chunk);
    const text = chunk.toString();
    if (/error|failed|ERR/i.test(text) && !/ICMP proxy/i.test(text)) {
      process.stderr.write(`[tunnel] ${text}`);
    }
  });

  tunnelProc.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[starter] cloudflared exited with code ${code}. Try setting CLOUDFLARED_PROTOCOL=http2 if UDP/QUIC is blocked.`);
    }
  });

  tunnelProc.on('error', (err) => {
    console.error(`[starter] Could not start cloudflared (${err.message}).`);
    console.error('Install Cloudflare Tunnel: winget install Cloudflare.cloudflared');
    const lan = getLanIps()[0];
    if (lan) {
      printShareBanner(`http://${lan.address}:${PORT}`);
    }
    if (!dashboardOpened) {
      dashboardOpened = true;
      openBrowser(`http://localhost:${PORT}/dashboard`);
    }
  });

  const shutdown = () => {
    console.log('\n[starter] Shutting down SurakshaNet...');
    if (tunnelProc && !tunnelProc.killed) tunnelProc.kill();
    if (serverProc && !serverProc.killed) serverProc.kill();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[starter] Unexpected error:', err);
  process.exit(1);
});
