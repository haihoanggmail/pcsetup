import { withBaseUrl } from '../modules/repositoryManager.js';

const FONT_REPO_CONFIG_URL = 'catalog/font-repo.json';

export const DEFAULT_FONT_REPO = {
  schemaVersion: 1,
  updatedAt: '2026-12-03',
  rawBaseUrl: '/fonts',
  collections: [
    {
      id: 'abc-tcvn3-pack',
      code: 'ABC',
      name: 'Bộ font ABC',
      shortName: 'Bộ font ABC',
      encoding: '.VnTime, .VnArial, TCVN3',
      description: 'Bộ font ABC / TCVN3 (.VnTime, .VnArial, .VnTimeH…).',
      version: '1.0.0',
      sizeMb: 2.3,
      repoPath: '/fonts/abc-tcvn3.zip',
      rawUrl: '/fonts/abc-tcvn3.zip',
      defaultSelected: true,
      recommended: true,
      enabled: true,
      tags: ['font', 'vietnamese', 'abc', 'tcvn3']
    },
    {
      id: 'vni-fonts-pack',
      code: 'VNI',
      name: 'Bộ font VNI',
      shortName: 'Bộ font VNI',
      encoding: 'VNI-Times, VNI-Helve, VNI-Windows',
      description: 'Bộ font VNI (VNI-Times, VNI-Helve, VNI-Aptima…).',
      version: '1.0.0',
      sizeMb: 8.6,
      repoPath: '/fonts/vni-fonts.zip',
      rawUrl: '/fonts/vni-fonts.zip',
      defaultSelected: true,
      recommended: true,
      enabled: true,
      tags: ['font', 'vietnamese', 'vni']
    },
    {
      id: 'design-basic-fonts-pack',
      code: 'DESIGN',
      name: 'Bộ font thiết kế cơ bản',
      shortName: 'Bộ font thiết kế cơ bản',
      encoding: 'Be Vietnam Pro, Montserrat, Roboto, Inter, Open Sans',
      description: 'Bộ font Unicode hiện đại cho thiết kế đồ họa, slide và văn phòng.',
      version: '1.0.0',
      sizeMb: 6.0,
      rawUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-Regular.ttf',
      downloadUrls: [
        'https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-Regular.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-Bold.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/montserrat/Montserrat%5Bwght%5D.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/roboto/Roboto%5Bwdth%2Cwght%5D.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/opensans/OpenSans%5Bwdth%2Cwght%5D.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/playfairdisplay/PlayfairDisplay%5Bwght%5D.ttf'
      ],
      defaultSelected: false,
      recommended: false,
      enabled: true,
      tags: ['font', 'vietnamese', 'design', 'unicode']
    },
    {
      id: 'calligraphy-fonts-pack',
      code: 'CALLIGRAPHY',
      name: 'Bộ font thư pháp',
      shortName: 'Bộ font thư pháp',
      encoding: 'Dancing Script, Charm, Pacifico, Mali (Việt hóa)',
      description: 'Bộ font chữ viết tay, thư pháp Việt hóa cho thiệp, banner và ấn phẩm.',
      version: '1.0.0',
      sizeMb: 2.2,
      rawUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/dancingscript/DancingScript%5Bwght%5D.ttf',
      downloadUrls: [
        'https://raw.githubusercontent.com/google/fonts/main/ofl/dancingscript/DancingScript%5Bwght%5D.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/charm/Charm-Regular.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/charm/Charm-Bold.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/pacifico/Pacifico-Regular.ttf',
        'https://raw.githubusercontent.com/google/fonts/main/ofl/mali/Mali-Regular.ttf'
      ],
      defaultSelected: false,
      recommended: false,
      enabled: true,
      tags: ['font', 'vietnamese', 'calligraphy', 'thuphap']
    }
  ]
};

export function normalizeGitHubRawUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) throw new Error('Vui lòng nhập đường dẫn HTTPS tới file font.');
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

  async load() {
    try {
      const res = await fetch(`${withBaseUrl(FONT_REPO_CONFIG_URL)}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json || !Array.isArray(json.collections)) throw new Error('Invalid font-repo.json');
      return json;
    } catch {
      return DEFAULT_FONT_REPO;
    }
  }
};

export default FontRepo;
