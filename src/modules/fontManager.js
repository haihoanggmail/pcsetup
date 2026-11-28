import JSZip from 'jszip';
import { FontRepo, normalizeGitHubRawUrl } from '../config/fontRepo.js';

const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const formatBytes = (bytes = 0) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
};

export const ESSENTIAL_VIETNAMESE_FONTS = [
  {
    id: 'be-vietnam-pro-font',
    name: 'Be Vietnam Pro – Font Việt hóa chuẩn',
    shortName: 'Be Vietnam Pro',
    role: 'Việt hóa chuẩn',
    essential: true,
    category: 'fonts',
    type: 'font',
    description: 'Font được thiết kế riêng cho tiếng Việt, cân đối dấu thanh cực đẹp.',
    downloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/bevietnampro/BeVietnamPro-Regular.ttf',
    defaultSelected: false,
    enabled: true,
    tags: ['font', 'vietnamese', 'design'],
    publisher: 'Google Fonts',
    license: 'SIL Open Font License 1.1'
  },
  {
    id: 'roboto-font',
    name: 'Roboto – Font phổ biến tiếng Việt',
    shortName: 'Roboto',
    role: 'Giao diện & Web',
    essential: true,
    category: 'fonts',
    type: 'font',
    description: 'Font hiện đại của Google, hiển thị rõ nét tiếng Việt cho văn phòng và thiết kế.',
    downloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/roboto/Roboto%5Bwdth%2Cwght%5D.ttf',
    defaultSelected: false,
    enabled: true,
    tags: ['font', 'vietnamese', 'sans-serif'],
    publisher: 'Google Fonts',
    license: 'SIL Open Font License 1.1'
  },
  {
    id: 'open-sans-font',
    name: 'Open Sans – Font văn phòng tiếng Việt',
    shortName: 'Open Sans',
    role: 'Văn phòng & Slide',
    essential: true,
    category: 'fonts',
    type: 'font',
    description: 'Font chữ dễ đọc cho báo cáo, slide thuyết trình và tài liệu tiếng Việt.',
    downloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/opensans/OpenSans%5Bwdth%2Cwght%5D.ttf',
    defaultSelected: false,
    enabled: true,
    tags: ['font', 'vietnamese', 'office'],
    publisher: 'Google Fonts',
    license: 'SIL Open Font License 1.1'
  },
  {
    id: 'noto-sans-font',
    name: 'Noto Sans – Font hỗ trợ tiếng Việt',
    shortName: 'Noto Sans (VN)',
    role: 'Unicode toàn diện',
    essential: true,
    category: 'fonts',
    type: 'font',
    description: 'Font mã nguồn mở chuẩn Unicode không lỗi dấu tiếng Việt trên mọi ứng dụng Windows.',
    downloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/notosans/NotoSans%5Bwdth%2Cwght%5D.ttf',
    defaultSelected: false,
    enabled: true,
    tags: ['font', 'vietnamese', 'ofl'],
    publisher: 'Google Fonts',
    license: 'SIL Open Font License 1.1'
  },
  {
    id: 'noto-serif-font',
    name: 'Noto Serif – Font có chân tiếng Việt',
    shortName: 'Noto Serif',
    role: 'Văn bản có chân',
    essential: true,
    category: 'fonts',
    type: 'font',
    description: 'Font có chân chuẩn văn bản, thay thế tốt Times New Roman; hỗ trợ đầy đủ dấu tiếng Việt.',
    downloadUrl: 'https://raw.githubusercontent.com/google/fonts/main/ofl/notoserif/NotoSerif%5Bwdth%2Cwght%5D.ttf',
    defaultSelected: false,
    enabled: true,
    tags: ['font', 'vietnamese', 'serif', 'office'],
    publisher: 'Google Fonts',
    license: 'SIL Open Font License 1.1'
  }
];

const ESSENTIAL_IDS = new Set(ESSENTIAL_VIETNAMESE_FONTS.map((f) => f.id));
const STORAGE_ENABLED_KEY = 'hch-install-fonts';
const STORAGE_PRESET_KEY = 'hch-install-fonts-preset';
const STORAGE_CUSTOM_FONTS_KEY = 'hch-custom-fonts';
const ALLOWED_FONT_EXTS = new Set(['.ttf', '.otf', '.ttc']);

const unpackedCache = new Map();

async function computeSha256Hex(buffer) {
  if (typeof crypto === 'undefined' || !crypto.subtle) return '';
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function registerBrowserFontFace(fontName, dataBytes) {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return false;
  try {
    const cleanFamily = String(fontName || 'HachihiFont')
      .replace(/\.(ttf|otf|ttc)$/i, '')
      .replace(/['"]/g, '');
    const face = new FontFace(cleanFamily, dataBytes);
    await face.load();
    document.fonts.add(face);
    return true;
  } catch {
    return false;
  }
}

export const FontManager = {
  ESSENTIAL_VIETNAMESE_FONTS,

  getStoredEnabled() {
    const raw = localStorage.getItem(STORAGE_ENABLED_KEY);
    return raw === null ? true : raw === 'true';
  },

  setStoredEnabled(enabled) {
    localStorage.setItem(STORAGE_ENABLED_KEY, enabled ? 'true' : 'false');
  },

  getStoredPreset() {
    const raw = localStorage.getItem(STORAGE_PRESET_KEY);
    return raw === 'all' ? 'all' : 'essential';
  },

  setStoredPreset(preset) {
    localStorage.setItem(STORAGE_PRESET_KEY, preset === 'all' ? 'all' : 'essential');
  },

  normalizeGitHubFontUrl(rawUrl) {
    return normalizeGitHubRawUrl(rawUrl);
  },

  getUnpackedState(collectionId) {
    return unpackedCache.get(collectionId) || { status: 'idle', fonts: [] };
  },

  async unpackFontZipBuffer(arrayBuffer, { registerBrowserPreview = false, maxPreviewFonts = 8 } = {}) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const entries = Object.values(zip.files);
    const fonts = [];
    let totalUnpackedBytes = 0;

    for (const entry of entries) {
      if (entry.dir) continue;
      const entryPath = String(entry.name || '');
      if (entryPath.startsWith('__MACOSX/')) continue;
      const leaf = entryPath.split('/').pop() || '';
      if (!leaf || leaf.startsWith('._')) continue;

      const dotIdx = leaf.lastIndexOf('.');
      const ext = dotIdx >= 0 ? leaf.slice(dotIdx).toLowerCase() : '';
      if (!ALLOWED_FONT_EXTS.has(ext)) continue;

      const data = await entry.async('uint8array');
      totalUnpackedBytes += data.byteLength;

      let previewLoaded = false;
      if (registerBrowserPreview && fonts.length < maxPreviewFonts && ext !== '.ttc') {
        previewLoaded = await registerBrowserFontFace(leaf, data);
      }

      fonts.push({
        fileName: leaf,
        entryPath,
        ext,
        sizeBytes: data.byteLength,
        previewLoaded,
        data
      });
    }

    if (fonts.length === 0) {
      throw new Error('Không tìm thấy file .ttf, .otf hoặc .ttc nào trong gói .zip.');
    }

    return { fonts, totalUnpackedBytes };
  },

  async fetchAndUnpackFontArchive(collectionOrUrl, { signal, onProgress, registerBrowserPreview = true } = {}) {
    const isObj = collectionOrUrl && typeof collectionOrUrl === 'object';
    const id = isObj ? collectionOrUrl.id : `archive-${Date.now()}`;
    const name = isObj ? collectionOrUrl.name : 'Gói font GitHub';
    const expectedSha256 = isObj && collectionOrUrl.sha256 ? String(collectionOrUrl.sha256).toLowerCase() : '';
    const rawInputUrl = isObj ? collectionOrUrl.rawUrl || collectionOrUrl.downloadUrl : collectionOrUrl;

    const rawUrl = normalizeGitHubRawUrl(rawInputUrl);
    const setStage = (patch) => {
      const next = { ...(unpackedCache.get(id) || { fonts: [] }), id, name, rawUrl, ...patch };
      unpackedCache.set(id, next);
      onProgress?.(next);
      return next;
    };

    setStage({ status: 'loading', stage: 'Đang tải file .zip từ GitHub…', error: '' });

    try {
      const res = await fetch(rawUrl, { mode: 'cors', cache: 'no-store', signal });
      if (!res.ok) {
        if (res.status === 404) {
          throw new Error(`Chưa tìm thấy file trên GitHub (HTTP 404) tại ${rawUrl}. Hãy upload file .zip hoặc đổi sang link GitHub Raw khác.`);
        }
        throw new Error(`Tải từ GitHub thất bại (HTTP ${res.status}).`);
      }

      const buffer = await res.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) {
        throw new Error('File .zip tải về bị rỗng.');
      }

      const sha256 = await computeSha256Hex(buffer);
      if (expectedSha256 && sha256 && sha256 !== expectedSha256) {
        throw new Error(`SHA-256 không khớp (mong đợi ${expectedSha256}, nhận được ${sha256}).`);
      }

      setStage({ status: 'loading', stage: `Đã tải ${formatBytes(buffer.byteLength)}, đang giải nén…` });

      const { fonts, totalUnpackedBytes } = await this.unpackFontZipBuffer(buffer, { registerBrowserPreview });

      return setStage({
        status: 'ready',
        stage: `Đã giải nén ${fonts.length} file font (${formatBytes(totalUnpackedBytes)})`,
        archiveBytes: buffer.byteLength,
        totalUnpackedBytes,
        sha256,
        fetchedAt: new Date().toISOString(),
        fonts,
        error: ''
      });
    } catch (err) {
      const message = err?.message || 'Không thể tải hoặc giải nén gói font từ GitHub.';
      setStage({ status: 'error', stage: '', error: message });
      throw err;
    }
  },

  async fetchAllRepoCollections(fontRepo, options = {}) {
    const collections = (fontRepo?.collections || []).filter((c) => c.enabled !== false);
    const results = await Promise.allSettled(
      collections.map((col) => this.fetchAndUnpackFontArchive(col, options))
    );
    return collections.map((col, idx) => ({
      collection: col,
      result: results[idx]
    }));
  },

  getCustomFonts() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_CUSTOM_FONTS_KEY) || '[]');
      return Array.isArray(raw) ? raw.filter((f) => f && f.id && f.downloadUrl) : [];
    } catch {
      return [];
    }
  },

  saveCustomFont({ id, name, packType = 'custom', downloadUrl, sha256 = '' }) {
    const normalizedUrl = this.normalizeGitHubFontUrl(downloadUrl);
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Vui lòng nhập tên bộ font.');

    const slugBase = cleanName
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');

    const fontId = id || `custom-${packType}-${slugBase || Date.now()}`;
    const roleLabel = packType === 'abc' ? 'ABC / TCVN3' : packType === 'vni' ? 'VNI' : 'GitHub ZIP';
    const entry = {
      id: fontId,
      name: cleanName,
      shortName: cleanName.split('–')[0].trim(),
      role: roleLabel,
      customPack: true,
      packType,
      category: 'fonts',
      type: 'font',
      description: `Bộ font ${roleLabel} từ GitHub; tự động giải nén toàn bộ .ttf/.otf và đăng ký vào Windows.`,
      downloadUrl: normalizedUrl,
      ...(sha256 ? { sha256: String(sha256).trim() } : {}),
      defaultSelected: false,
      enabled: true,
      tags: ['font', 'vietnamese', packType, 'github'],
      publisher: 'GitHub Custom Pack'
    };

    const existing = this.getCustomFonts().filter((f) => f.id !== fontId);
    existing.push(entry);
    localStorage.setItem(STORAGE_CUSTOM_FONTS_KEY, JSON.stringify(existing));
    return entry;
  },

  removeCustomFont(id) {
    const next = this.getCustomFonts().filter((f) => f.id !== id);
    localStorage.setItem(STORAGE_CUSTOM_FONTS_KEY, JSON.stringify(next));
    return next;
  },

  ensureCatalogHasEssentialFonts(catalog, fontRepo = null) {
    if (!catalog || !Array.isArray(catalog.apps)) return catalog;
    if (!Array.isArray(catalog.categories)) catalog.categories = [];

    if (!catalog.categories.some((c) => c.id === 'fonts')) {
      catalog.categories.push({
        id: 'fonts',
        name: 'Font chữ',
        icon: '🔤',
        description: 'Cài font tiếng Việt TTF/OTF hoặc gói ZIP font từ GitHub'
      });
    }

    const existingIds = new Set(catalog.apps.map((a) => a.id));
    for (const font of ESSENTIAL_VIETNAMESE_FONTS) {
      if (!existingIds.has(font.id)) {
        const { shortName: _s, role: _r, essential: _e, ...catalogItem } = font;
        catalog.apps.push(catalogItem);
        existingIds.add(font.id);
      }
    }

    const repoCollections = (fontRepo?.collections || FontRepo.DEFAULT_CONFIG.collections).filter(
      (c) => c.enabled !== false
    );
    for (const col of repoCollections) {
      const catalogEntry = {
        id: col.id,
        name: col.name,
        category: 'fonts',
        type: 'font',
        description: col.description,
        downloadUrl: col.rawUrl,
        ...(col.sha256 ? { sha256: col.sha256 } : {}),
        defaultSelected: Boolean(col.defaultSelected),
        enabled: true,
        tags: col.tags || ['font', 'vietnamese', 'github'],
        publisher: 'FontRepo (GitHub)'
      };
      const idx = catalog.apps.findIndex((a) => a.id === col.id);
      if (idx >= 0) {
        catalog.apps[idx] = catalogEntry;
      } else {
        catalog.apps.push(catalogEntry);
        existingIds.add(col.id);
      }
    }

    for (const customFont of this.getCustomFonts()) {
      const idx = catalog.apps.findIndex((a) => a.id === customFont.id);
      const { shortName: _s, role: _r, customPack: _c, packType: _p, ...catalogItem } = customFont;
      if (idx >= 0) {
        catalog.apps[idx] = catalogItem;
      } else {
        catalog.apps.push(catalogItem);
      }
    }
    return catalog;
  },

  getEssentialFonts(catalog) {
    const catalogApps = Array.isArray(catalog?.apps) ? catalog.apps : [];
    return ESSENTIAL_VIETNAMESE_FONTS.map((def) => {
      const fromCatalog = catalogApps.find((a) => a.id === def.id);
      return fromCatalog
        ? { ...def, ...fromCatalog, shortName: def.shortName, role: def.role, essential: true }
        : def;
    }).filter((f) => f.enabled !== false);
  },

  getRepoCollections(fontRepo, catalog) {
    const list = (fontRepo?.collections || FontRepo.DEFAULT_CONFIG.collections).filter((c) => c.enabled !== false);
    return list.map((col) => {
      const fromCatalog = catalog?.apps?.find((a) => a.id === col.id);
      return {
        ...col,
        rawUrl: fromCatalog?.downloadUrl || col.rawUrl,
        unpacked: this.getUnpackedState(col.id)
      };
    });
  },

  getAllVietnameseFonts(catalog, fontRepo = null) {
    const essential = this.getEssentialFonts(catalog);
    const essentialMap = new Map(essential.map((f) => [f.id, f]));
    const repoMap = new Map(
      (fontRepo?.collections || FontRepo.DEFAULT_CONFIG.collections).map((c) => [c.id, c])
    );
    const customMap = new Map(this.getCustomFonts().map((f) => [f.id, f]));
    const catalogFonts = (catalog?.apps || []).filter((a) => a.enabled !== false && a.type === 'font');

    const extra = catalogFonts
      .filter((a) => !essentialMap.has(a.id))
      .map((a) => {
        const repoDef = repoMap.get(a.id);
        if (repoDef) {
          return {
            ...a,
            shortName: repoDef.shortName || repoDef.code || a.name,
            role: repoDef.encoding || repoDef.code || 'GitHub ZIP',
            isRepoPack: true,
            essential: false
          };
        }
        const customDef = customMap.get(a.id);
        if (customDef) return { ...a, ...customDef };
        const tags = a.tags || [];
        let role = 'Bổ sung';
        if (tags.includes('abc') || tags.includes('tcvn3')) role = 'ABC / TCVN3';
        else if (tags.includes('vni')) role = 'VNI';
        else if (tags.includes('code')) role = 'Lập trình';
        else if (tags.includes('design')) role = 'Thiết kế';
        return {
          ...a,
          shortName: String(a.name || a.id).split('–')[0].trim(),
          role,
          essential: false
        };
      });

    return [...essential, ...extra];
  },

  getTargetFontIds(catalog, preset = 'essential', fontRepo = null) {
    const all = this.getAllVietnameseFonts(catalog, fontRepo);
    if (preset === 'all') {
      return all.map((f) => f.id);
    }
    return this.getEssentialFonts(catalog).map((f) => f.id);
  },

  applyInstallFontsToggle(selectedSet, catalog, enabled, preset = 'essential', fontRepo = null) {
    if (!selectedSet) return 0;
    const allFonts = this.getAllVietnameseFonts(catalog, fontRepo);
    const targetIds = new Set(this.getTargetFontIds(catalog, preset, fontRepo));

    if (enabled) {
      for (const f of allFonts) {
        if (targetIds.has(f.id)) {
          selectedSet.add(f.id);
        } else if (preset === 'essential' && !ESSENTIAL_IDS.has(f.id) && !f.customPack && !f.isRepoPack) {
          selectedSet.delete(f.id);
        }
      }
      return targetIds.size;
    }

    for (const f of allFonts) {
      selectedSet.delete(f.id);
    }
    return 0;
  },

  getStatus(selectedSet, catalog, fontRepo = null) {
    const allFonts = this.getAllVietnameseFonts(catalog, fontRepo);
    const essentialFonts = this.getEssentialFonts(catalog);
    const selectedFonts = allFonts.filter((f) => selectedSet?.has(f.id));
    const essentialSelected = essentialFonts.filter((f) => selectedSet?.has(f.id));

    return {
      totalFonts: allFonts.length,
      selectedCount: selectedFonts.length,
      selectedFonts,
      essentialTotal: essentialFonts.length,
      essentialSelectedCount: essentialSelected.length,
      allEssentialSelected: essentialFonts.length > 0 && essentialSelected.length === essentialFonts.length,
      allFontsSelected: allFonts.length > 0 && selectedFonts.length === allFonts.length,
      hasAnyFont: selectedFonts.length > 0
    };
  },

  getSelectionSummaryText(selectedSet, catalog, fontRepo = null) {
    const st = this.getStatus(selectedSet, catalog, fontRepo);
    if (!st.hasAnyFont) return 'Chưa bật cài font tiếng Việt';
    return `${st.selectedCount} font/gói font (${st.selectedFonts.map((f) => f.shortName).join(', ')})`;
  }
};

export function createFontStepPanel(
  container,
  {
    onToggleFonts,
    onChangePreset,
    onToggleSingleFont,
    onOpenFontsCategory,
    onAddCustomFontPack,
    onRemoveCustomFontPack,
    onFetchRepoCollection,
    onFetchAllRepo,
    onUpdateRepoUrl,
    onResetRepoUrls
  } = {}
) {
  if (!container) return { render: () => {} };

  const editingRepoIds = new Set();

  container.innerHTML = `
    <section class="font-step-panel" id="fontStepPanel" aria-label="Cài đặt Font chữ tiếng Việt">
      <div class="font-step-top">
        <div class="font-step-title-group">
          <span class="font-step-badge">BƯỚC FONT TIẾNG VIỆT</span>
          <div>
            <h3>Cài đặt bộ Font tiếng Việt chuẩn Windows</h3>
            <p id="fontStepDesc">Đảm bảo hiển thị đúng dấu tiếng Việt (Unicode, ABC/TCVN3, VNI) trên Word, Excel, PowerPoint, trình duyệt và ứng dụng Windows mà không cần khởi động lại.</p>
          </div>
        </div>
        <div class="font-step-controls">
          <div class="font-preset-group" role="group" aria-label="Gói font tiếng Việt">
            <button type="button" class="font-preset-btn active" data-font-preset="essential" id="fontPresetEssential">Bộ thiết yếu (5)</button>
            <button type="button" class="font-preset-btn" data-font-preset="all" id="fontPresetAll">Tất cả</button>
          </div>
          <label class="font-switch" for="installFontsToggle">
            <input type="checkbox" id="installFontsToggle" role="switch" checked />
            <span class="font-switch-track" aria-hidden="true"><span></span></span>
            <span class="font-switch-label" id="installFontsToggleLabel">Bật cài Font</span>
          </label>
        </div>
      </div>

      <div class="font-chip-row" id="fontChipRow"></div>

      <div class="font-repo-section" id="fontRepoSection">
        <div class="font-repo-head">
          <div>
            <strong>Kho Font di sản từ GitHub (FontRepo · ABC &amp; VNI)</strong>
            <small>Tải trực tiếp gói <code>.zip</code> từ raw GitHub và giải nén các file <code>.ttf / .otf / .ttc</code> ngay trên trình duyệt hoặc qua Runner Windows.</small>
          </div>
          <div class="font-repo-head-actions">
            <button type="button" class="btn btn-soft" id="fetchAllRepoBtn">↓ Tải &amp; giải nén ABC + VNI</button>
            <button type="button" class="btn-link" id="resetRepoUrlsBtn" title="Khôi phục URL GitHub mặc định">Mặc định</button>
          </div>
        </div>
        <div class="font-repo-grid" id="fontRepoGrid"></div>
      </div>

      <div class="font-custom-pack-bar">
        <div class="font-custom-pack-head">
          <span>Thêm gói Font GitHub riêng ngoài danh sách trên (.zip hoặc .ttf)</span>
          <button type="button" class="btn-link" id="toggleCustomFontFormBtn">+ Gắn link GitHub khác</button>
        </div>
        <form class="font-custom-form" id="customFontForm" hidden>
          <select id="customFontPackType" aria-label="Loại bảng mã font">
            <option value="abc">Bộ Font ABC (.VnTime / TCVN3)</option>
            <option value="vni">Bộ Font VNI (VNI-Times...)</option>
            <option value="custom">Gói Font khác (.zip / .ttf)</option>
          </select>
          <input type="text" id="customFontName" placeholder="Tên hiển thị (VD: Bộ Font ABC Bổ Sung)" required />
          <input type="url" id="customFontUrl" placeholder="https://raw.githubusercontent.com/.../fonts/pack.zip" required />
          <div class="font-custom-form-actions">
            <button type="submit" class="btn btn-primary">Lưu &amp; Chọn</button>
            <button type="button" class="btn btn-ghost" id="cancelCustomFontBtn">Đóng</button>
          </div>
        </form>
      </div>

      <div class="font-step-foot">
        <span class="font-preview-sample" title="Mẫu ký tự tiếng Việt chuẩn Unicode">
          Mẫu dấu: <b>Tiếng Việt chuẩn nét · ă â đ ê ô ơ ư · Á À Ả Ã Ạ</b>
        </span>
        <div class="font-foot-actions">
          <span class="font-status-pill" id="fontStatusPill">0 font được chọn</span>
          <button type="button" class="btn-link" id="browseFontsBtn">Mở mục Font chữ →</button>
        </div>
      </div>
    </section>
  `;

  const refs = {
    panel: container.querySelector('#fontStepPanel'),
    toggle: container.querySelector('#installFontsToggle'),
    toggleLabel: container.querySelector('#installFontsToggleLabel'),
    presetEssential: container.querySelector('#fontPresetEssential'),
    presetAll: container.querySelector('#fontPresetAll'),
    chipRow: container.querySelector('#fontChipRow'),
    repoGrid: container.querySelector('#fontRepoGrid'),
    fetchAllRepoBtn: container.querySelector('#fetchAllRepoBtn'),
    resetRepoUrlsBtn: container.querySelector('#resetRepoUrlsBtn'),
    statusPill: container.querySelector('#fontStatusPill'),
    browseBtn: container.querySelector('#browseFontsBtn'),
    toggleCustomBtn: container.querySelector('#toggleCustomFontFormBtn'),
    customForm: container.querySelector('#customFontForm'),
    packType: container.querySelector('#customFontPackType'),
    packName: container.querySelector('#customFontName'),
    packUrl: container.querySelector('#customFontUrl'),
    cancelCustomBtn: container.querySelector('#cancelCustomFontBtn')
  };

  const PRESET_NAMES = {
    abc: 'Bộ Font ABC Bổ Sung',
    vni: 'Bộ Font VNI Bổ Sung',
    custom: 'Gói Font GitHub'
  };

  refs.toggle.addEventListener('change', () => onToggleFonts?.(refs.toggle.checked));
  refs.presetEssential.addEventListener('click', () => onChangePreset?.('essential'));
  refs.presetAll.addEventListener('click', () => onChangePreset?.('all'));
  refs.browseBtn.addEventListener('click', () => onOpenFontsCategory?.());
  refs.fetchAllRepoBtn.addEventListener('click', () => onFetchAllRepo?.());
  refs.resetRepoUrlsBtn.addEventListener('click', () => {
    editingRepoIds.clear();
    onResetRepoUrls?.();
  });

  refs.toggleCustomBtn.addEventListener('click', () => {
    refs.customForm.hidden = !refs.customForm.hidden;
    if (!refs.customForm.hidden && !refs.packName.value.trim()) {
      refs.packName.value = PRESET_NAMES[refs.packType.value] || '';
      refs.packUrl.focus();
    }
  });

  refs.packType.addEventListener('change', () => {
    const val = refs.packName.value.trim();
    if (!val || Object.values(PRESET_NAMES).includes(val)) {
      refs.packName.value = PRESET_NAMES[refs.packType.value] || '';
    }
  });

  refs.cancelCustomBtn.addEventListener('click', () => {
    refs.customForm.hidden = true;
  });

  refs.customForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const ok = onAddCustomFontPack?.({
      packType: refs.packType.value,
      name: refs.packName.value,
      downloadUrl: refs.packUrl.value
    });
    if (ok) {
      refs.packName.value = '';
      refs.packUrl.value = '';
      refs.customForm.hidden = true;
    }
  });

  function render({ catalog, fontRepo, selectedSet, preset = 'essential' }) {
    if (!catalog) return;
    const allFonts = FontManager.getAllVietnameseFonts(catalog, fontRepo);
    const essentialFonts = FontManager.getEssentialFonts(catalog);
    const status = FontManager.getStatus(selectedSet, catalog, fontRepo);
    const repoCollections = FontManager.getRepoCollections(fontRepo, catalog);

    const isOn = status.hasAnyFont;
    refs.toggle.checked = isOn;
    refs.toggleLabel.textContent = isOn ? `Đang bật (${status.selectedCount})` : 'Đang tắt';
    refs.panel.classList.toggle('is-enabled', isOn);

    refs.presetEssential.textContent = `Bộ thiết yếu (${essentialFonts.length})`;
    refs.presetAll.textContent = `Tất cả (${allFonts.length})`;
    refs.presetEssential.classList.toggle('active', preset === 'essential');
    refs.presetAll.classList.toggle('active', preset === 'all');

    refs.statusPill.textContent = isOn
      ? `✓ Đã kèm ${status.selectedCount}/${allFonts.length} font/gói font`
      : 'Chưa kèm font tiếng Việt';
    refs.statusPill.classList.toggle('is-active', isOn);

    refs.chipRow.innerHTML = allFonts
      .map((font) => {
        const active = selectedSet.has(font.id);
        return `
          <div class="font-chip-wrap">
            <button
              type="button"
              class="font-chip ${active ? 'is-selected' : ''} ${font.essential ? 'is-essential' : ''} ${font.customPack || font.isRepoPack ? 'is-custom-pack' : ''}"
              data-font-id="${escapeHtml(font.id)}"
              aria-pressed="${active ? 'true' : 'false'}"
              title="${escapeHtml(font.description || font.name)}"
            >
              <span class="font-chip-check">${active ? '✓' : '+'}</span>
              <span class="font-chip-name">${escapeHtml(font.shortName)}</span>
              <small class="font-chip-role">${escapeHtml(font.role)}</small>
            </button>
            ${
              font.customPack
                ? `<button type="button" class="font-chip-remove" data-remove-font="${escapeHtml(font.id)}" title="Xóa gói font này">✕</button>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    refs.chipRow.querySelectorAll('[data-font-id]').forEach((btn) => {
      btn.addEventListener('click', () => onToggleSingleFont?.(btn.dataset.fontId));
    });
    refs.chipRow.querySelectorAll('[data-remove-font]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onRemoveCustomFontPack?.(btn.dataset.removeFont);
      });
    });

    const anyLoading = repoCollections.some((c) => c.unpacked.status === 'loading');
    refs.fetchAllRepoBtn.disabled = anyLoading || repoCollections.length === 0;
    refs.fetchAllRepoBtn.textContent = anyLoading ? 'Đang tải & giải nén…' : '↓ Tải & giải nén ABC + VNI';

    refs.repoGrid.innerHTML = repoCollections
      .map((col) => {
        const selected = selectedSet.has(col.id);
        const st = col.unpacked;
        const isEditing = editingRepoIds.has(col.id);
        const samples = (col.sampleFonts || []).join(', ');
        let statusHtml = `<span class="repo-state is-idle">Sẵn sàng giải nén từ GitHub</span>`;

        if (st.status === 'loading') {
          statusHtml = `<span class="repo-state is-loading">◌ ${escapeHtml(st.stage || 'Đang tải…')}</span>`;
        } else if (st.status === 'ready') {
          const previewList = st.fonts.slice(0, 6).map((f) => f.fileName).join(', ');
          const more = st.fonts.length > 6 ? ` (+${st.fonts.length - 6} file khác)` : '';
          statusHtml = `
            <div class="repo-state is-ready">
              <b>✓ ${escapeHtml(st.stage)}</b>
              <small>${escapeHtml(previewList + more)}</small>
            </div>
          `;
        } else if (st.status === 'error') {
          statusHtml = `<span class="repo-state is-error">✕ ${escapeHtml(st.error)}</span>`;
        }

        return `
          <div class="font-repo-card ${selected ? 'is-selected' : ''}">
            <div class="font-repo-card-top">
              <label class="font-repo-check">
                <input type="checkbox" data-repo-select="${escapeHtml(col.id)}" ${selected ? 'checked' : ''} />
                <span>
                  <b>${escapeHtml(col.name)}</b>
                  <small>${escapeHtml(col.encoding)}${samples ? ` · VD: ${escapeHtml(samples)}` : ''}</small>
                </span>
              </label>
              <span class="repo-code-badge">${escapeHtml(col.code)}</span>
            </div>
            <div class="font-repo-url-row">
              <code title="${escapeHtml(col.rawUrl)}">${escapeHtml(col.rawUrl)}</code>
              <button type="button" class="btn-link" data-repo-edit="${escapeHtml(col.id)}">${isEditing ? 'Đóng' : 'Đổi link'}</button>
            </div>
            ${
              isEditing
                ? `<form class="repo-edit-form" data-repo-form="${escapeHtml(col.id)}">
                    <input type="url" value="${escapeHtml(col.rawUrl)}" placeholder="https://raw.githubusercontent.com/.../pack.zip" required />
                    <button type="submit" class="btn btn-primary">Lưu URL</button>
                  </form>`
                : ''
            }
            <div class="font-repo-card-foot">
              <div class="font-repo-status">${statusHtml}</div>
              <button type="button" class="btn btn-soft" data-repo-fetch="${escapeHtml(col.id)}" ${st.status === 'loading' ? 'disabled' : ''}>
                ${st.status === 'ready' ? '↻ Giải nén lại' : '↓ Tải & giải nén (.zip)'}
              </button>
            </div>
          </div>
        `;
      })
      .join('');

    refs.repoGrid.querySelectorAll('[data-repo-select]').forEach((cb) => {
      cb.addEventListener('change', () => onToggleSingleFont?.(cb.dataset.repoSelect));
    });
    refs.repoGrid.querySelectorAll('[data-repo-fetch]').forEach((btn) => {
      btn.addEventListener('click', () => onFetchRepoCollection?.(btn.dataset.repoFetch));
    });
    refs.repoGrid.querySelectorAll('[data-repo-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.repoEdit;
        if (editingRepoIds.has(id)) editingRepoIds.delete(id);
        else editingRepoIds.add(id);
        render({ catalog, fontRepo, selectedSet, preset });
      });
    });
    refs.repoGrid.querySelectorAll('[data-repo-form]').forEach((form) => {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = form.dataset.repoForm;
        const input = form.querySelector('input');
        const ok = onUpdateRepoUrl?.(id, input?.value || '');
        if (ok) editingRepoIds.delete(id);
      });
    });
  }

  return { render };
}

export default FontManager;
