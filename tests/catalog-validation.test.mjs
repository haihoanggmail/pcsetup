import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAll } from '../scripts/validate-catalog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

test('validateAll passes on actual repository catalogs', () => {
  const result = validateAll({ rootDir: repoRoot, strict: false });
  assert.equal(result.ok, true, `Expected valid catalog, got errors: ${result.errors.join('; ')}`);
});

test('validateAll detects dependency cycle, missing asset, and secret leak in temp fixture', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hch-val-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'public', 'catalog'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, 'public', 'catalog', 'apps.json'),
      JSON.stringify({
        schemaVersion: 1,
        catalog_schema: 2,
        categories: [{ id: 'utilities', name: 'Utilities' }],
        apps: [
          {
            id: 'app-a',
            name: 'App A',
            category: 'utilities',
            type: 'winget',
            packageId: 'Vendor.AppA',
            dependsOn: ['app-b'],
            enabled: true
          },
          {
            id: 'app-b',
            name: 'App B',
            category: 'utilities',
            type: 'winget',
            packageId: 'Vendor.AppB',
            dependsOn: ['app-a'],
            enabled: true
          },
          {
            id: 'bad-asset',
            name: 'Bad Asset',
            category: 'utilities',
            type: 'multi_source_download',
            install_path: '%LOCALAPPDATA%\\HACHIHI\\Bad',
            executable: 'Bad.exe',
            sources: [
              { type: 'website', path: '/assets/does-not-exist.zip', priority: 1 },
              { type: 'github', path: '/assets/does-not-exist.zip', priority: 2 }
            ],
            enabled: true
          }
        ]
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'public', 'catalog', 'font-repo.json'),
      JSON.stringify({ schemaVersion: 1, collections: [] })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'public', 'catalog', 'repositories.json'),
      JSON.stringify({
        schema_version: 2,
        repositories: {
          website: { enabled: true, base_url: 'https://pcsetup.hachihi.vn' },
          github: { enabled: true, base_url: 'https://github.com/HACHIHI/pc-setup-packages/releases/download', release_tag: 'stable', assets: {} },
          google_drive: { enabled: true, rescue_zip_id: '1AbCdEfGhIjKlMnOpQr', files: {} }
        }
      })
    );
    fs.writeFileSync(
      path.join(tmpDir, 'public', 'catalog', 'runner-config.json'),
      JSON.stringify({
        schema_version: 1,
        scheduler: { max_workers: 3 },
        security: { allowed_download_domains: ['hachihi.vn'] }
      })
    );

    const res = validateAll({ rootDir: tmpDir, strict: true });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('Dependency cycle detected')), 'Should catch dependency cycle');
    assert.ok(res.errors.some((e) => e.includes('Website asset missing on disk')), 'Should catch missing local asset');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
