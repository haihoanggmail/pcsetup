import test from 'node:test';
import assert from 'node:assert/strict';
import {
  withBaseUrl,
  isPlaceholderValue,
  resolveWebsiteAssetUrl,
  resolveGitHubAssetUrl,
  resolveGoogleDriveViewUrl,
  getRunnerCandidateUrls,
  getRescuePackageLinks
} from '../src/modules/repositoryManager.js';

const mockRepoConfig = {
  repositories: {
    website: {
      enabled: true,
      base_url: 'HACHIHI_WEBSITE_URL',
      fallback_urls: ['https://backup.hachihi.vn']
    },
    github: {
      enabled: true,
      base_url: 'https://github.com/HACHIHI/pc-setup-packages/releases/download',
      release_tag: 'stable',
      runner_url: 'https://raw.githubusercontent.com/HACHIHI/pc-setup-packages/main/runner/Install-HachihiApps.ps1',
      pages_url: 'https://hachihi.github.io/pc-setup/',
      rescue_zip_name: 'HACHIHI-PC-Setup-Rescue.zip',
      assets: {
        '/assets/Unikey.zip': 'Unikey.zip',
        '/fonts/abc-tcvn3.zip': 'abc-tcvn3.zip'
      }
    },
    google_drive: {
      enabled: true,
      rescue_zip_id: 'DRIVE_FILE_ID_RESCUE',
      files: {
        '/assets/Unikey.zip': '1AbCdEfGhIjKlMnOpQrStUvWxYz'
      }
    }
  }
};

test('withBaseUrl resolves subpath deployments cleanly', () => {
  assert.equal(withBaseUrl('/catalog/apps.json', '/'), '/catalog/apps.json');
  assert.equal(withBaseUrl('/catalog/apps.json', '/pc-setup/'), '/pc-setup/catalog/apps.json');
  assert.equal(withBaseUrl('fonts/vni-fonts.zip', '/pc-setup'), '/pc-setup/fonts/vni-fonts.zip');
});

test('isPlaceholderValue detects placeholders vs real URLs and IDs', () => {
  assert.equal(isPlaceholderValue('HACHIHI_WEBSITE_URL'), true);
  assert.equal(isPlaceholderValue('DRIVE_FILE_ID_UNIKEY'), true);
  assert.equal(isPlaceholderValue('https://pcsetup.hachihi.vn'), false);
  assert.equal(isPlaceholderValue('1AbCdEfGhIjKlMnOpQrStUvWxYz'), false);
});

test('resolveWebsiteAssetUrl falls back to currentOrigin when base_url is placeholder', () => {
  assert.equal(resolveWebsiteAssetUrl('/assets/Unikey.zip', mockRepoConfig, 'https://pcsetup.hachihi.vn'), 'https://pcsetup.hachihi.vn/assets/Unikey.zip');
  assert.equal(resolveWebsiteAssetUrl('/assets/Unikey.zip', mockRepoConfig, ''), null);
  assert.equal(resolveWebsiteAssetUrl('/../secret.txt', mockRepoConfig, 'https://pcsetup.hachihi.vn'), null);
});

test('resolveGitHubAssetUrl and resolveGoogleDriveViewUrl construct valid fallback URLs', () => {
  assert.equal(
    resolveGitHubAssetUrl('/assets/Unikey.zip', mockRepoConfig),
    'https://github.com/HACHIHI/pc-setup-packages/releases/download/stable/Unikey.zip'
  );
  assert.equal(resolveGoogleDriveViewUrl('DRIVE_FILE_ID_UNIKEY'), null);
  assert.equal(
    resolveGoogleDriveViewUrl('1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    'https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
});

test('getRunnerCandidateUrls and getRescuePackageLinks respect fallback order and skip placeholders', () => {
  const candidates = getRunnerCandidateUrls(mockRepoConfig, '/pc-setup/');
  assert.deepEqual(candidates, [
    { source: 'website', url: '/pc-setup/runner/Install-HachihiApps.ps1' },
    { source: 'website_fallback', url: 'https://backup.hachihi.vn/runner/Install-HachihiApps.ps1' },
    { source: 'github', url: 'https://raw.githubusercontent.com/HACHIHI/pc-setup-packages/main/runner/Install-HachihiApps.ps1' }
  ]);

  const rescue = getRescuePackageLinks(mockRepoConfig);
  assert.equal(rescue.githubUrl, 'https://github.com/HACHIHI/pc-setup-packages/releases/download/stable/HACHIHI-PC-Setup-Rescue.zip');
  assert.equal(rescue.driveUrl, null);
  assert.equal(rescue.pagesUrl, 'https://hachihi.github.io/pc-setup/');
});
