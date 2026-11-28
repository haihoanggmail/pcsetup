const FONT_REPO_CONFIG_URL = '/catalog/font-repo.json';
const STORAGE_REPO_OVERRIDES_KEY = 'hch-font-repo-overrides';

export const DEFAULT_FONT_REPO = {
  schemaVersion: 1,
  updatedAt: '2026-11-28',
  rawBaseUrl: 'https://raw.githubusercontent.com/haihoanggmail/pcsetup/main/public/fonts',
  collections: [
    {
      id: 'abc-tcvn3-pack',
      code: 'ABC',
      name: 'Bộ Font ABC (TCVN3 – .VnTime, .VnArial…)',
      shortName: 'ABC / TCVN3',
      encoding: 'TCVN3 (ABC)',
      description: 'Bộ font bảng mã ABC / TCVN3 (.VnTime, .VnArial, .VnTimeH…) giải nén trực tiếp từ kho GitHub.',
      repoPath: 'public/fonts/abc-tcvn3.zip',
      rawUrl: 'https://raw.githubusercontent.com/haihoanggmail/pcsetup/main/public/fonts/abc-tcvn3.zip',
      sampleFonts: ['.VnTime', '.VnTimeH', '.VnArial', '.VnArialH', '.VnUniverse'],
      defaultSelected: false,
      enabled: true,
      tags: ['font', 'vietnamese', 'abc', 'tcvn3', 'github']
    },
    {
      id: 'vni-fonts-pack',
      code: 'VNI',
      name: 'Bộ Font VNI (VNI-Times, VNI-Helve…)',
      shortName: 'VNI Windows',
      encoding: 'VNI-Windows',
      description: 'Bộ font bảng mã VNI (VNI-Times, VNI-Helve, VNI-Aptima…) giải nén trực tiếp từ kho GitHub.',
      repoPath: 'public/fonts/vni-fonts.zip',
      rawUrl: 'https://raw.githubusercontent.com/haihoanggmail/pcsetup/main/public/fonts/vni-fonts.zip',
      sampleFonts: ['VNI-Times', 'VNI-Helve', 'VNI-Aptima', 'VNI-Aztek', 'VNI-Thufap'],
      defaultSelected: false,
      enabled: true,
      tags: ['font', 'vietnamese', 'vni', 'github']
    }
  ]
};

export function normalizeGitHubRawUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) throw new Error('Vui lòng nhập đường dẫn HTTPS tới file .zip trên GitHub.');
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL không đúng định dạng.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Chỉ chấp nhận đường dẫn HTTPS.');
  }
  if (parsed.hostname === 'github.com') {
    const blobMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
    if (blobMatch) {
      return `https://raw.githubusercontent.com/${blobMatch[1]}/${blobMatch[2]}/${blobMatch[3]}`;
    }
  }
  return parsed.href;
}

export const FontRepo = {
  CONFIG_URL: FONT_REPO_CONFIG_URL,
  DEFAULT_CONFIG: DEFAULT_FONT_REPO,

  getOverrides() {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORAGE_REPO_OVERRIDES_KEY) || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  },

  setCollectionUrl(collectionId, rawUrl) {
    const normalized = normalizeGitHubRawUrl(rawUrl);
    const overrides = this.getOverrides();
    overrides[collectionId] = { ...(overrides[collectionId] || {}), rawUrl: normalized };
    localStorage.setItem(STORAGE_REPO_OVERRIDES_KEY, JSON.stringify(overrides));
    return normalized;
  },

  resetOverrides() {
    localStorage.removeItem(STORAGE_REPO_OVERRIDES_KEY);
  },

  applyOverrides(config) {
    const base = config && Array.isArray(config.collections) ? config : DEFAULT_FONT_REPO;
    const overrides = this.getOverrides();
    return {
      ...base,
      collections: base.collections.map((item) => {
        const ov = overrides[item.id];
        const rawUrl = ov?.rawUrl ? ov.rawUrl : item.rawUrl;
        return {
          ...item,
          rawUrl,
          isOverridden: Boolean(ov?.rawUrl && ov.rawUrl !== item.rawUrl)
        };
      })
    };
  },

  async load() {
    try {
      const res = await fetch(`${FONT_REPO_CONFIG_URL}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json || !Array.isArray(json.collections)) throw new Error('Invalid font-repo.json');
      return this.applyOverrides(json);
    } catch {
      return this.applyOverrides(DEFAULT_FONT_REPO);
    }
  }
};

export default FontRepo;
