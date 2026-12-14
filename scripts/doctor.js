import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function probeJavaVersion(javaExe) {
  try {
    const res = spawnSync(javaExe, ['-version'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    const out = `${res.stderr || ''}\n${res.stdout || ''}`.trim();
    const match = out.match(/version\s+"([^"]+)"/i);
    const verStr = match ? match[1] : '';
    const major = verStr.startsWith('1.')
      ? Number(verStr.split('.')[1])
      : Number(verStr.split('.')[0]);
    return { ok: Boolean(verStr), version: verStr, major, raw: out };
  } catch {
    return { ok: false, version: '', major: 0, raw: '' };
  }
}

export function findJdk17() {
  const candidates = [];
  if (process.env.JAVA_HOME) {
    candidates.push(process.env.JAVA_HOME);
  }
  const searchBases = [
    'C:\\Program Files\\Java',
    'C:\\Program Files\\Eclipse Adoptium',
    'C:\\Program Files\\Microsoft',
    'C:\\Program Files\\Amazon Corretto',
    'C:\\Program Files\\Zulu',
  ];
  for (const base of searchBases) {
    if (fs.existsSync(base)) {
      for (const entry of fs.readdirSync(base)) {
        candidates.push(path.join(base, entry));
      }
    }
  }
  candidates.push('C:\\Program Files\\Android\\Android Studio\\jbr');

  const foundOther = [];
  for (const dir of candidates) {
    const javaExe = path.join(dir, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
    if (!fs.existsSync(javaExe)) continue;
    const info = probeJavaVersion(javaExe);
    if (info.major === 17) {
      return { ok: true, home: dir, version: info.version, foundOther };
    }
    if (info.ok) {
      foundOther.push({ home: dir, version: info.version, major: info.major });
    }
  }

  return { ok: false, home: null, version: null, foundOther };
}

export function findAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : null,
    'C:\\Android\\Sdk',
  ].filter(Boolean);

  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const platformTools = path.join(dir, 'platform-tools');
    const platforms = path.join(dir, 'platforms');
    const buildTools = path.join(dir, 'build-tools');
    const adbPath = path.join(platformTools, process.platform === 'win32' ? 'adb.exe' : 'adb');

    const installedPlatforms = fs.existsSync(platforms) ? fs.readdirSync(platforms) : [];
    const installedBuildTools = fs.existsSync(buildTools) ? fs.readdirSync(buildTools) : [];

    return {
      ok: fs.existsSync(adbPath) && installedPlatforms.length > 0,
      sdkDir: dir,
      hasAdb: fs.existsSync(adbPath),
      adbPath: fs.existsSync(adbPath) ? adbPath : null,
      platforms: installedPlatforms,
      buildTools: installedBuildTools,
    };
  }

  return {
    ok: false,
    sdkDir: null,
    hasAdb: false,
    adbPath: null,
    platforms: [],
    buildTools: [],
  };
}

export function findAdbExecutable(sdkInfo) {
  if (sdkInfo?.adbPath && fs.existsSync(sdkInfo.adbPath)) {
    return sdkInfo.adbPath;
  }
  const whereRes = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', ['adb'], {
    encoding: 'utf8',
    timeout: 4000,
  });
  if (whereRes.status === 0 && whereRes.stdout) {
    return whereRes.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

export function listAdbDevices(adbExe) {
  if (!adbExe) return { ok: false, devices: [] };
  const res = spawnSync(adbExe, ['devices', '-l'], {
    encoding: 'utf8',
    timeout: 6000,
  });
  if (res.status !== 0) return { ok: false, devices: [] };
  const lines = res.stdout.split(/\r?\n/).slice(1);
  const devices = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const serial = parts[0];
    const state = parts[1] || 'unknown';
    const modelMatch = trimmed.match(/model:([^\s]+)/);
    devices.push({
      serial,
      state,
      model: modelMatch ? modelMatch[1] : '',
    });
  }
  return { ok: true, devices };
}

export function runDoctorReport() {
  let allGood = true;
  console.log('=== SurakshaNet Android Environment Doctor ===\n');

  // 1. Node.js
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor >= 18) {
    console.log(`[PASS] Node.js v${process.versions.node}`);
  } else {
    allGood = false;
    console.log(`[FAIL] Node.js v${process.versions.node} (need >= 18)`);
  }

  // 2. JDK 17
  const jdk = findJdk17();
  if (jdk.ok) {
    console.log(`[PASS] JDK 17 found: ${jdk.home} (version ${jdk.version})`);
    if (!process.env.JAVA_HOME || process.env.JAVA_HOME !== jdk.home) {
      console.log(`       Note: build scripts will set JAVA_HOME=${jdk.home} automatically.`);
    }
  } else {
    allGood = false;
    console.log('[FAIL] JDK 17 not found (Capacitor 6 / Gradle 8.2 requires JDK 17).');
    if (jdk.foundOther.length > 0) {
      console.log(
        `       Detected non-17 JDK(s): ${jdk.foundOther
          .map((j) => `${j.version} at ${j.home}`)
          .join(', ')}`
      );
    }
    console.log('       FIX (Windows PowerShell):');
    console.log('         winget install EclipseAdoptium.Temurin.17.JDK');
    console.log('         Then set JAVA_HOME to C:\\Program Files\\Eclipse Adoptium\\jdk-17...');
  }

  // 3. Android Studio & Android SDK
  const androidStudioExists = fs.existsSync('C:\\Program Files\\Android\\Android Studio');
  if (androidStudioExists) {
    console.log('[PASS] Android Studio installed at C:\\Program Files\\Android\\Android Studio');
  } else {
    console.log('[WARN] Android Studio not found at C:\\Program Files\\Android\\Android Studio');
  }

  const sdk = findAndroidSdk();
  if (sdk.ok) {
    console.log(`[PASS] Android SDK found: ${sdk.sdkDir}`);
    console.log(`       Platforms: ${sdk.platforms.join(', ')}`);
    console.log(`       Build-tools: ${sdk.buildTools.join(', ') || 'none'}`);
  } else {
    allGood = false;
    if (sdk.sdkDir) {
      console.log(`[FAIL] Android SDK folder exists (${sdk.sdkDir}) but is incomplete.`);
      console.log(
        `       adb=${sdk.hasAdb}, platforms=[${sdk.platforms.join(', ')}], build-tools=[${sdk.buildTools.join(', ')}]`
      );
    } else {
      console.log('[FAIL] Android SDK not found (ANDROID_HOME / %LOCALAPPDATA%\\Android\\Sdk missing).');
    }
    console.log('       FIX (Windows):');
    console.log('         1. Install Android Studio: https://developer.android.com/studio');
    console.log('            (or: winget install Google.AndroidStudio)');
    console.log('         2. Open Android Studio -> More Actions -> SDK Manager:');
    console.log('            Install Android 14 (API 34) SDK Platform + Android SDK Build-Tools + Platform-Tools.');
    console.log('         3. Set ANDROID_HOME=%LOCALAPPDATA%\\Android\\Sdk and accept licences:');
    console.log('            "%LOCALAPPDATA%\\Android\\Sdk\\cmdline-tools\\latest\\bin\\sdkmanager.bat" --licenses');
  }

  // 4. adb & connected devices
  const adbExe = findAdbExecutable(sdk);
  if (adbExe) {
    console.log(`[PASS] adb found: ${adbExe}`);
    const devRes = listAdbDevices(adbExe);
    if (devRes.devices.length === 0) {
      console.log('[INFO] No Android phones currently connected over USB/ADB.');
      console.log('       Enable Developer Options -> USB Debugging on each phone and plug in USB.');
    } else {
      console.log(`[INFO] Connected ADB devices (${devRes.devices.length}):`);
      for (const d of devRes.devices) {
        const hint =
          d.state === 'unauthorized'
            ? ' -> Tap "Allow USB debugging" on the phone screen!'
            : d.state === 'offline'
            ? ' -> Replug USB cable or run: adb kill-server && adb start-server'
            : ' -> Ready';
        console.log(`       - ${d.serial} (${d.state}${d.model ? `, ${d.model}` : ''})${hint}`);
      }
    }
  } else {
    allGood = false;
    console.log('[FAIL] adb not found on PATH or in Android SDK platform-tools.');
    console.log('       FIX: Install Android SDK Platform-Tools and add %LOCALAPPDATA%\\Android\\Sdk\\platform-tools to PATH.');
  }

  console.log(`\nDoctor status: ${allGood ? 'READY TO BUILD APKS' : 'MISSING REQUIRED ANDROID TOOLS'}`);
  return { allGood, jdk, sdk, adbExe };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const result = runDoctorReport();
  process.exit(result.allGood ? 0 : 1);
}
