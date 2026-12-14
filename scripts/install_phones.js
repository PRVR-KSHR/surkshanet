import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { findAdbExecutable, findAndroidSdk, listAdbDevices } from './doctor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const CITIZEN_APK = path.join(ROOT_DIR, 'apk', 'citizen-debug.apk');
const POLICE_APK = path.join(ROOT_DIR, 'apk', 'police-debug.apk');

function parseDeviceList(envVal) {
  if (!envVal) return [];
  return String(envVal)
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function printManualFallback(reason) {
  console.log(`\n[install:phones] ${reason}`);
  console.log('\n--- Manual Install Instructions ---');
  console.log('1. Build both APKs first (if not already built):');
  console.log('     npm run apk:citizen');
  console.log('     npm run apk:police');
  console.log('2. Copy these files onto your phones (via USB, Google Drive, or local share):');
  console.log(`     Citizen phone -> ${CITIZEN_APK}`);
  console.log(`     Police phones -> ${POLICE_APK}`);
  console.log('3. On each phone, open the APK in Files and allow "Install unknown apps".');
  console.log('4. Or install directly with adb once connected:');
  console.log('     adb devices');
  console.log('     set CITIZEN_DEVICE=<serial>');
  console.log('     set POLICE_DEVICES=<serial1>,<serial2>,<serial3>');
  console.log('     npm run install:phones');
}

function installApk(adbExe, serial, apkPath, label) {
  if (!fs.existsSync(apkPath)) {
    console.error(`[FAIL] ${label} APK missing at ${apkPath}. Run "npm run apk:${label.toLowerCase()}" first.`);
    return false;
  }
  console.log(`[install] Installing ${label} APK onto ${serial}...`);
  const res = spawnSync(adbExe, ['-s', serial, 'install', '-r', apkPath], {
    stdio: 'inherit',
  });
  if (res.status === 0) {
    console.log(`[PASS] ${label} installed on ${serial}`);
    return true;
  }
  console.error(`[FAIL] adb install failed for ${serial} (exit ${res.status})`);
  return false;
}

const sdk = findAndroidSdk();
const adbExe = findAdbExecutable(sdk);

if (!adbExe) {
  printManualFallback('adb executable not found.');
  process.exit(1);
}

const devResult = listAdbDevices(adbExe);
const readyDevices = devResult.devices.filter((d) => d.state === 'device');

if (readyDevices.length === 0) {
  if (devResult.devices.length > 0) {
    console.log('Detected USB devices not ready yet:');
    for (const d of devResult.devices) {
      console.log(`  - ${d.serial}: ${d.state}`);
    }
  }
  printManualFallback('No authorized ADB devices connected.');
  process.exit(1);
}

const policeSerials = parseDeviceList(process.env.POLICE_DEVICES);
const citizenSerials = parseDeviceList(process.env.CITIZEN_DEVICE);

if (policeSerials.length === 0 && citizenSerials.length === 0) {
  console.log('Connected ready ADB devices:');
  for (const d of readyDevices) {
    console.log(`  - ${d.serial}${d.model ? ` (${d.model})` : ''}`);
  }
  printManualFallback('Set POLICE_DEVICES and/or CITIZEN_DEVICE env vars to auto-install.');
  process.exit(0);
}

let allOk = true;
for (const serial of citizenSerials) {
  const match = readyDevices.find((d) => d.serial === serial);
  if (!match) {
    console.error(`[WARN] Citizen device "${serial}" not found among ready ADB devices.`);
    allOk = false;
    continue;
  }
  if (!installApk(adbExe, serial, CITIZEN_APK, 'Citizen')) allOk = false;
}

for (const serial of policeSerials) {
  const match = readyDevices.find((d) => d.serial === serial);
  if (!match) {
    console.error(`[WARN] Police device "${serial}" not found among ready ADB devices.`);
    allOk = false;
    continue;
  }
  if (!installApk(adbExe, serial, POLICE_APK, 'Police')) allOk = false;
}

process.exit(allOk ? 0 : 1);
