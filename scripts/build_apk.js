import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { syncCapacitorRole } from './cap_role.js';
import { findAndroidSdk, findJdk17 } from './doctor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const role = (process.argv[2] || '').trim().toLowerCase();
if (role !== 'citizen' && role !== 'police') {
  console.error('Usage: node scripts/build_apk.js <citizen|police>');
  process.exit(1);
}

// 1. Build role-locked web bundle
const buildScript = path.join(ROOT_DIR, 'scripts', 'build_role.js');
const buildRes = spawnSync(process.execPath, [buildScript, role], {
  cwd: ROOT_DIR,
  stdio: 'inherit',
});
if (buildRes.status !== 0) {
  process.exit(buildRes.status ?? 1);
}

// 2. Sync Capacitor Android project + assets + manifests
syncCapacitorRole(role);

// 3. Check JDK 17 + Android SDK before running Gradle
const jdk = findJdk17();
const sdk = findAndroidSdk();
const blockers = [];

if (!jdk.ok) {
  blockers.push(
    `JDK 17 is missing (detected: ${
      jdk.foundOther.length > 0
        ? jdk.foundOther.map((j) => `${j.version} at ${j.home}`).join(', ')
        : 'none'
    }). Install JDK 17: winget install EclipseAdoptium.Temurin.17.JDK`
  );
}
if (!sdk.ok) {
  blockers.push(
    'Android SDK is missing or incomplete. Install Android Studio + Android 14 (API 34) SDK & Platform-Tools, then set ANDROID_HOME=%LOCALAPPDATA%\\Android\\Sdk.'
  );
}

if (blockers.length > 0) {
  console.error('\n[apk:' + role + '] Cannot compile APK because required Android build tools are missing:');
  for (const b of blockers) {
    console.error(`  - ${b}`);
  }
  console.error('Run "npm run doctor" for full diagnostic & setup steps.');
  process.exit(1);
}

const androidDir = path.join(ROOT_DIR, `android-${role}`);
const localPropsPath = path.join(androidDir, 'local.properties');
const escapedSdk = sdk.sdkDir.replace(/\\/g, '\\\\');
fs.writeFileSync(localPropsPath, `sdk.dir=${escapedSdk}\n`, 'utf8');

const gradlew = path.join(
  androidDir,
  process.platform === 'win32' ? 'gradlew.bat' : 'gradlew'
);

console.log(`[apk:${role}] Running Gradle assembleDebug with JAVA_HOME=${jdk.home}...`);
const gradleRes = spawnSync(gradlew, ['assembleDebug', '--no-daemon'], {
  cwd: androidDir,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: {
    ...process.env,
    JAVA_HOME: jdk.home,
    ANDROID_HOME: sdk.sdkDir,
    ANDROID_SDK_ROOT: sdk.sdkDir,
  },
});

if (gradleRes.status !== 0) {
  console.error(`[apk:${role}] Gradle assembleDebug failed with exit code ${gradleRes.status}.`);
  process.exit(gradleRes.status ?? 1);
}

const builtApk = path.join(
  androidDir,
  'app',
  'build',
  'outputs',
  'apk',
  'debug',
  'app-debug.apk'
);
if (!fs.existsSync(builtApk)) {
  console.error(`[apk:${role}] Expected APK not found at ${builtApk}`);
  process.exit(1);
}

const outDir = path.join(ROOT_DIR, 'apk');
fs.mkdirSync(outDir, { recursive: true });
const outApk = path.join(outDir, `${role}-debug.apk`);
fs.copyFileSync(builtApk, outApk);
console.log(`[apk:${role}] SUCCESS -> ${outApk}`);
