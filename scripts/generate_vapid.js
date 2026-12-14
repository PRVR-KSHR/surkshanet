import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import webPush from 'web-push';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const EXAMPLE_PATH = path.join(ROOT_DIR, '.env.example');

const keys = webPush.generateVAPIDKeys();

let baseContent = '';
if (fs.existsSync(ENV_PATH)) {
  baseContent = fs.readFileSync(ENV_PATH, 'utf8');
} else if (fs.existsSync(EXAMPLE_PATH)) {
  baseContent = fs.readFileSync(EXAMPLE_PATH, 'utf8');
} else {
  baseContent = [
    'PORT=3000',
    'RADIUS_KM=5',
    'POLICE_SPEED_KMH=25',
    'OFFICER_TIMEOUT_MS=15000',
    'VAPID_SUBJECT=mailto:demo@surakshanet.local',
    '',
  ].join('\n');
}

function setEnvVar(content, key, value) {
  const regex = new RegExp(`^${key}=.*$`, 'm');
  if (regex.test(content)) {
    return content.replace(regex, `${key}=${value}`);
  }
  const suffix = content.endsWith('\n') || content === '' ? '' : '\n';
  return `${content}${suffix}${key}=${value}\n`;
}

let updated = setEnvVar(baseContent, 'VAPID_PUBLIC_KEY', keys.publicKey);
updated = setEnvVar(updated, 'VAPID_PRIVATE_KEY', keys.privateKey);
if (!/^VAPID_SUBJECT=/m.test(updated)) {
  updated = setEnvVar(updated, 'VAPID_SUBJECT', 'mailto:demo@surakshanet.local');
}

fs.writeFileSync(ENV_PATH, updated, 'utf8');

console.log('Generated new VAPID keys and saved them to .env');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
