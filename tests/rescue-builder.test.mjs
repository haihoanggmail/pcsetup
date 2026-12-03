import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';
import { buildRescuePackage } from '../scripts/build-rescue-package.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('buildRescuePackage outputs valid Rescue ZIP with Start.cmd, synced Runner, presets, and offline packages', async () => {
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'hch-rescue-test-'));
  try {
    const result = await buildRescuePackage({ rootDir: repoRoot, outDir: tmpOut });
    assert.ok(fs.existsSync(result.outZipPath));
    assert.ok(fs.existsSync(result.checksumPath));

    const zip = await JSZip.loadAsync(fs.readFileSync(result.outZipPath));
    const requiredEntries = [
      'Start.cmd',
      'Install-HachihiApps.ps1',
      'selection.json',
      'repositories.json',
      'runner-config.json',
      'catalog/apps.json',
      'catalog/font-repo.json',
      'presets/basic.json',
      'presets/office.json',
      'presets/technical.json',
      'presets/offline-essentials.json',
      'packages/Unikey.zip',
      'packages/abc-tcvn3.zip',
      'packages/vni-fonts.zip',
      'README.txt'
    ];
    for (const entry of requiredEntries) {
      assert.ok(zip.file(entry), `Missing entry in Rescue ZIP: ${entry}`);
    }

    const startCmd = await zip.file('Start.cmd').async('string');
    assert.ok(startCmd.includes('-SelectionPath'), 'Start.cmd should pass the actual Runner parameter');
    assert.ok(!startCmd.includes('-SelectionFile')); 
    assert.ok(startCmd.includes('-Resume'), 'Start.cmd should support -Resume');

    const offlinePreset = JSON.parse(await zip.file('presets/offline-essentials.json').async('string'));
    assert.ok(offlinePreset.apps.some((a) => a.id === 'unikey'));
    assert.ok(offlinePreset.apps.some((a) => a.id === 'abc-tcvn3-pack'));
    assert.ok(offlinePreset.apps.some((a) => a.id === 'vni-fonts-pack'));
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});
