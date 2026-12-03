const DEFAULT_REPOSITORIES = {
  schema_version: 2,
  release_version: '2.1.0',
  repositories: {
    website: {
      enabled: true,
      priority: 10,
      base_url: 'HACHIHI_WEBSITE_URL',
      fallback_urls: []
    },
    github: {
      enabled: true,
      priority: 20,
      base_url: 'https://github.com/HACHIHI/pc-setup-packages/releases/download',
      release_tag: 'stable',
      runner_url: 'https://raw.githubusercontent.com/HACHIHI/pc-setup-packages/main/runner/Install-HachihiApps.ps1',
      pages_url: 'https://hachihi.github.io/pc-setup/',
      rescue_zip_name: 'HACHIHI-PC-Setup-Rescue.zip',
      assets: {
        '/assets/Unikey.zip': 'Unikey.zip',
        '/fonts/abc-tcvn3.zip': 'abc-tcvn3.zip',
        '/fonts/vni-fonts.zip': 'vni-fonts.zip'
      }
    },
    google_drive: {
      enabled: true,
      priority: 30,
      rescue_zip_id: 'DRIVE_FILE_ID_RESCUE',
      files: {
        '/assets/Unikey.zip': 'DRIVE_FILE_ID_UNIKEY',
        '/fonts/abc-tcvn3.zip': 'DRIVE_FILE_ID_ABC',
        '/fonts/vni-fonts.zip': 'DRIVE_FILE_ID_VNI'
      }
    }
  }
};

export const DEFAULT_RUNNER_CONFIG = {
  schema_version: 1,
  release_version: '2.1.0',
  catalog_schema: 2,
  runner_min_version: '2.1.0',
  scheduler: {
    max_workers: 3,
    max_downloads: 3,
    max_msi_installs: 1,
    max_font_installs: 1,
    safe_mode: true
  },
  timeouts: {
    preflight_seconds: 60,
    connect_seconds: 30,
    download_idle_seconds: 60,
    download_total_seconds: 900,
    install_seconds: 1200,
    runtime_install_seconds: 1800,
    windows_feature_seconds: 2700,
    verification_seconds: 120
  },
  retry: {
    source_max_attempts: 2,
    msi_1618_delays_seconds: [5, 15, 30, 60, 60],
    max_total_retry_wait_seconds: 240
  },
  cache: {
    enabled: true,
    max_size_gb: 10,
    retention_days: 30,
    external_cache_path: ''
  }
};

export function getViteBaseUrl() {
  try {
    const base = import.meta?.env?.BASE_URL;
    return base ? String(base) : '/';
  } catch {
    return '/';
  }
}

export function withBaseUrl(relativePath = '', baseUrl = getViteBaseUrl()) {
  const cleanRel = String(relativePath || '').replace(/^\/+/, '');
  const cleanBase = String(baseUrl || '/');
  if (!cleanRel) return cleanBase;
  return cleanBase.endsWith('/') ? `${cleanBase}${cleanRel}` : `${cleanBase}/${cleanRel}`;
}

export function isPlaceholderValue(value) {
  const s = String(value || '').trim();
  if (!s) return true;
  if (/^(HACHIHI_WEBSITE_URL|DRIVE_FILE_ID_[A-Z0-9_]+|YOUR_[A-Z0-9_]+|REPLACE_ME|TODO|CHANGEME)$/i.test(s)) {
    return true;
  }
  return s.includes('example.hachihi.vn');
}

export function resolveWebsiteAssetUrl(assetPath, repoConfig = DEFAULT_REPOSITORIES, currentOrigin = '') {
  const rel = String(assetPath || '').trim();
  if (!rel || rel.includes('..')) return null;
  const site = repoConfig?.repositories?.website;
  if (site && site.enabled === false) return null;

  let baseUrl = String(site?.base_url || '').trim();
  if (isPlaceholderValue(baseUrl) && currentOrigin) {
    baseUrl = currentOrigin;
  }
  if (!baseUrl || isPlaceholderValue(baseUrl)) return null;
  if (!/^https?:\/\//i.test(baseUrl)) return null;

  const trimmedBase = baseUrl.replace(/\/+$/, '');
  const normPath = rel.startsWith('/') ? rel : `/${rel}`;
  return `${trimmedBase}${normPath}`;
}

export function resolveGitHubAssetUrl(assetPath, repoConfig = DEFAULT_REPOSITORIES, tagOverride = '') {
  const rel = String(assetPath || '').trim();
  if (!rel || rel.includes('..')) return null;
  const gh = repoConfig?.repositories?.github;
  if (!gh || gh.enabled === false || !gh.base_url || isPlaceholderValue(gh.base_url)) return null;

  const normPath = rel.startsWith('/') ? rel : `/${rel}`;
  const assetName = gh.assets?.[normPath] || gh.assets?.[rel];
  if (!assetName || String(assetName).includes('..') || String(assetName).includes('/')) {
    return null;
  }
  const tag = String(tagOverride || gh.release_tag || 'stable').trim();
  const base = String(gh.base_url).replace(/\/+$/, '');
  return `${base}/${encodeURIComponent(tag)}/${encodeURIComponent(assetName)}`;
}

export function resolveGoogleDriveViewUrl(fileId) {
  const id = String(fileId || '').trim();
  if (!id || isPlaceholderValue(id)) return null;
  if (!/^[A-Za-z0-9_-]{10,120}$/.test(id)) return null;
  return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
}

export function getRunnerCandidateUrls(repoConfig = DEFAULT_REPOSITORIES, baseUrl = getViteBaseUrl()) {
  const urls = [];
  const localRunner = withBaseUrl('runner/Install-HachihiApps.ps1', baseUrl);
  if (localRunner) urls.push({ source: 'website', url: localRunner });

  const websiteCfg = repoConfig?.repositories?.website;
  if (websiteCfg?.enabled !== false && Array.isArray(websiteCfg?.fallback_urls)) {
    for (const fb of websiteCfg.fallback_urls) {
      if (typeof fb === 'string' && /^https:\/\//i.test(fb.trim()) && !isPlaceholderValue(fb)) {
        urls.push({ source: 'website_fallback', url: `${fb.trim().replace(/\/+$/, '')}/runner/Install-HachihiApps.ps1` });
      }
    }
  }

  const ghRunner = repoConfig?.repositories?.github?.runner_url;
  if (repoConfig?.repositories?.github?.enabled !== false && typeof ghRunner === 'string' && /^https:\/\//i.test(ghRunner.trim()) && !isPlaceholderValue(ghRunner)) {
    urls.push({ source: 'github', url: ghRunner.trim() });
  }
  return urls;
}

export function getRescuePackageLinks(repoConfig = DEFAULT_REPOSITORIES) {
  const gh = repoConfig?.repositories?.github;
  const gd = repoConfig?.repositories?.google_drive;
  const githubBase = gh?.base_url && !isPlaceholderValue(gh.base_url) ? String(gh.base_url).replace(/\/+$/, '') : '';
  const tag = String(gh?.release_tag || 'stable').trim();
  const zipName = String(gh?.rescue_zip_name || 'HACHIHI-PC-Setup-Rescue.zip').trim();

  return {
    githubUrl: gh?.enabled !== false && githubBase && zipName ? `${githubBase}/${encodeURIComponent(tag)}/${encodeURIComponent(zipName)}` : null,
    driveUrl: gd?.enabled !== false ? resolveGoogleDriveViewUrl(gd?.rescue_zip_id) : null,
    pagesUrl: gh?.enabled !== false && gh?.pages_url && /^https:\/\//i.test(gh.pages_url) && !isPlaceholderValue(gh.pages_url) ? gh.pages_url : null
  };
}

export async function loadRepositoryAndRunnerConfig(baseUrl = getViteBaseUrl()) {
  const [repoRes, cfgRes] = await Promise.all([
    fetch(`${withBaseUrl('catalog/repositories.json', baseUrl)}?t=${Date.now()}`, { cache: 'no-store' }).catch(() => null),
    fetch(`${withBaseUrl('catalog/runner-config.json', baseUrl)}?t=${Date.now()}`, { cache: 'no-store' }).catch(() => null)
  ]);

  let repositories = DEFAULT_REPOSITORIES;
  let runnerConfig = DEFAULT_RUNNER_CONFIG;

  if (repoRes?.ok) {
    try {
      const json = await repoRes.json();
      if (json?.repositories) repositories = json;
    } catch {}
  }

  if (cfgRes?.ok) {
    try {
      const json = await cfgRes.json();
      if (json?.scheduler) runnerConfig = json;
    } catch {}
  }

  return { repositories, runnerConfig };
}

export { DEFAULT_REPOSITORIES };
