import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(__dirname, '..');

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export function syncRunner(rootDir = defaultRoot) {
  const srcPath = path.join(rootDir, 'runner', 'Install-HachihiApps.ps1');
  const destPath = path.join(rootDir, 'public', 'runner', 'Install-HachihiApps.ps1');

  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing source runner script: ${srcPath}`);
  }

  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);

  const srcHash = sha256File(srcPath);
  const destHash = sha256File(destPath);
  if (srcHash !== destHash) {
    throw new Error(`Runner sync verification failed: SHA-256 mismatch (${srcHash} != ${destHash})`);
  }

  return { srcPath, destPath, sha256: srcHash, bytes: fs.statSync(destPath).size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const res = syncRunner();
    console.log(`[sync-runner] OK -> public/runner/Install-HachihiApps.ps1 (${res.bytes} bytes, sha256: ${res.sha256.slice(0, 12)}...)`);
  } catch (err) {
    console.error(`[sync-runner] ERROR: ${err.message}`);
    process.exit(1);
  }
}
