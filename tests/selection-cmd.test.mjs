import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('Runner embeds selection injection marker and CLI V2 parameters cleanly', () => {
  const runnerSrc = fs.readFileSync(path.join(repoRoot, 'runner', 'Install-HachihiApps.ps1'), 'utf8');
  const publicRunner = fs.readFileSync(path.join(repoRoot, 'public', 'runner', 'Install-HachihiApps.ps1'), 'utf8');

  assert.equal(runnerSrc, publicRunner, 'public/runner/Install-HachihiApps.ps1 must match runner/Install-HachihiApps.ps1 (run npm run sync:runner)');
  assert.ok(runnerSrc.includes('# __HACHIHI_EMBEDDED_SELECTION__'), 'Runner must retain embedded selection placeholder');
  assert.ok(runnerSrc.includes('$EmbeddedSelectionBase64'), 'Runner must support Base64 embedded selection');
  for (const paramName of [
    '-OriginalUserLocalAppData',
    '-OriginalUserDesktop',
    '-OriginalUserName',
    '-Resume',
    '-ResumeSessionId',
    '-RescueMode',
    '-ExternalCachePath'
  ]) {
    assert.ok(runnerSrc.includes(paramName.slice(1)), `Runner missing parameter ${paramName}`);
  }
});

test('UTF-8 Base64 roundtrip preserves Vietnamese app names for CMD embedding', () => {
  const sample = {
    schemaVersion: 1,
    catalogSchema: 2,
    apps: [{ id: 'unikey', name: 'Bộ gõ tiếng Việt UniKey', description: 'Tiếng Việt – Văn phòng' }]
  };
  const b64 = Buffer.from(JSON.stringify(sample), 'utf8').toString('base64');
  const decoded = JSON.parse(Buffer.from(b64, 'base64').toString('utf8'));
  assert.deepEqual(decoded, sample);
});
