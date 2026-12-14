import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const role = (process.argv[2] || '').trim().toLowerCase();
if (role !== 'citizen' && role !== 'police') {
  console.error('Usage: node scripts/build_role.js <citizen|police>');
  process.exit(1);
}

const outDir = `dist-${role}`;
console.log(`[build:${role}] Building web bundle with VITE_APP_ROLE=${role} -> ${outDir}/`);

const viteBin = path.join(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
const result = spawnSync(process.execPath, [viteBin, 'build'], {
  cwd: ROOT_DIR,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_APP_ROLE: role,
    VITE_OUT_DIR: outDir,
  },
});

process.exit(result.status ?? 1);
