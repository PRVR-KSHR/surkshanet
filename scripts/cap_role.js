import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { generateAndroidAssetsForRole } from './generate_android_assets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function runCap(args) {
  const capCli = path.join(ROOT_DIR, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor');
  const result = spawnSync(process.execPath, [capCli, ...args], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function writeNetworkSecurityConfig(resDir) {
  const xmlDir = path.join(resDir, 'xml');
  fs.mkdirSync(xmlDir, { recursive: true });
  const content = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;
  fs.writeFileSync(path.join(xmlDir, 'network_security_config.xml'), content, 'utf8');
}

function patchAndroidManifest(manifestPath, role) {
  if (!fs.existsSync(manifestPath)) return;
  let xml = fs.readFileSync(manifestPath, 'utf8');

  // Ensure cleartext & networkSecurityConfig on <application>
  if (!xml.includes('android:usesCleartextTraffic=')) {
    xml = xml.replace('<application', '<application\n        android:usesCleartextTraffic="true"');
  }
  if (!xml.includes('android:networkSecurityConfig=')) {
    xml = xml.replace(
      '<application',
      '<application\n        android:networkSecurityConfig="@xml/network_security_config"'
    );
  }

  // On Police app, allow SOS fullScreenIntent to wake/display over lock screen
  if (role === 'police') {
    if (!xml.includes('android:showWhenLocked=')) {
      xml = xml.replace('<activity', '<activity\n            android:showWhenLocked="true"');
    }
    if (!xml.includes('android:turnScreenOn=')) {
      xml = xml.replace('<activity', '<activity\n            android:turnScreenOn="true"');
    }
  }

  const basePermissions = [
    'android.permission.INTERNET',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_LOCATION',
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.WAKE_LOCK',
    'android.permission.VIBRATE',
  ];

  const policeOnlyPermissions = [
    'android.permission.ACCESS_BACKGROUND_LOCATION',
    'android.permission.USE_FULL_SCREEN_INTENT',
    'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS',
  ];

  const permissions =
    role === 'police' ? [...basePermissions, ...policeOnlyPermissions] : basePermissions;

  const missingLines = permissions
    .filter((perm) => !xml.includes(`android:name="${perm}"`))
    .map((perm) => `    <uses-permission android:name="${perm}" />`);

  if (missingLines.length > 0) {
    xml = xml.replace('</manifest>', `${missingLines.join('\n')}\n</manifest>`);
  }

  fs.writeFileSync(manifestPath, xml, 'utf8');
}

function patchStringsXml(stringsPath, role) {
  if (!fs.existsSync(stringsPath)) return;
  let xml = fs.readFileSync(stringsPath, 'utf8');

  const entries = [
    {
      name: 'capacitor_background_geolocation_notification_channel_name',
      value: role === 'police' ? 'SurakshaNet Live Duty' : 'SurakshaNet Active SOS',
    },
    {
      name: 'capacitor_background_geolocation_notification_icon',
      value: 'drawable/ic_stat_suraksha',
    },
    {
      name: 'capacitor_background_geolocation_notification_color',
      value: role === 'police' ? '#2563EB' : '#E11D48',
    },
  ];

  const toAdd = entries
    .filter((e) => !xml.includes(`name="${e.name}"`))
    .map((e) => `    <string name="${e.name}">${e.value}</string>`);

  if (toAdd.length > 0) {
    xml = xml.replace('</resources>', `${toAdd.join('\n')}\n</resources>`);
    fs.writeFileSync(stringsPath, xml, 'utf8');
  }
}

export function syncCapacitorRole(role) {
  if (role !== 'citizen' && role !== 'police') {
    throw new Error('Role must be "citizen" or "police"');
  }

  const srcConfig = path.join(ROOT_DIR, `capacitor.${role}.config.json`);
  const activeConfig = path.join(ROOT_DIR, 'capacitor.config.json');
  const androidDir = path.join(ROOT_DIR, `android-${role}`);
  const webDir = path.join(ROOT_DIR, `dist-${role}`);

  if (!fs.existsSync(srcConfig)) {
    throw new Error(`Missing ${srcConfig}`);
  }
  if (!fs.existsSync(webDir)) {
    throw new Error(`Missing ${webDir}/. Run "npm run build:${role}" first.`);
  }

  fs.copyFileSync(srcConfig, activeConfig);

  if (!fs.existsSync(androidDir)) {
    console.log(`[cap:${role}] Creating native Android project at android-${role}/...`);
    runCap(['add', 'android']);
  } else {
    console.log(`[cap:${role}] Syncing web bundle & plugins into android-${role}/...`);
    runCap(['sync', 'android']);
  }

  const mainDir = path.join(androidDir, 'app', 'src', 'main');
  const resDir = path.join(mainDir, 'res');

  writeNetworkSecurityConfig(resDir);
  patchAndroidManifest(path.join(mainDir, 'AndroidManifest.xml'), role);
  patchStringsXml(path.join(resDir, 'values', 'strings.xml'), role);
  generateAndroidAssetsForRole(role);

  if (role === 'police') {
    const javaDir = path.join(mainDir, 'java', 'com', 'surakshanet', 'police');
    const templateDir = path.join(ROOT_DIR, 'scripts', 'native-police');
    if (fs.existsSync(templateDir)) {
      fs.mkdirSync(javaDir, { recursive: true });
      for (const file of ['MainActivity.java', 'SurakshaDevicePlugin.java']) {
        const src = path.join(templateDir, file);
        if (fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(javaDir, file));
        }
      }
    }
  }

  console.log(`[cap:${role}] Android project synced and configured.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const role = (process.argv[2] || '').trim().toLowerCase();
  if (role !== 'citizen' && role !== 'police') {
    console.error('Usage: node scripts/cap_role.js <citizen|police> [sync]');
    process.exit(1);
  }
  syncCapacitorRole(role);
}
