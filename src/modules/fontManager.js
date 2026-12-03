import { FontRepo } from '../config/fontRepo.js';
import { getViteBaseUrl, withBaseUrl } from './repositoryManager.js';

const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STORAGE_ENABLED_KEY = 'hch-install-fonts';

const isHttpsUrl = (u) => typeof u === 'string' && /^https:\/\//i.test(u.trim());
const isRelativeSitePath = (u) => {
  if (typeof u !== 'string') return false;
  const trimmed = u.trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('//')) return false;
  return trimmed.startsWith('/') || /^(?:main\/)?(?:public\/)?fonts\//i.test(trimmed);
};

export function normalizePublicAssetPath(url = '') {
  const trimmed = String(url || '').trim();
  if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith('//')) return trimmed;
  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/^\/(?:main\/)?public(?=\/)/i, '') || '/';
}

export function resolveFontDownloadUrl(url, fallbackUrl = '') {
  const trimmed = String(url || '').trim();
  if (!trimmed) {
    return fallbackUrl ? resolveFontDownloadUrl(fallbackUrl) : '';
  }
  if (isHttpsUrl(trimmed)) return trimmed;
  if (isRelativeSitePath(trimmed)) {
    const normalizedPath = normalizePublicAssetPath(trimmed);
    const subPath = withBaseUrl(normalizedPath, getViteBaseUrl());
    if (typeof window !== 'undefined' && window.location?.origin) {
      try {
        return new URL(subPath, window.location.origin).href;
      } catch {}
    }
    return normalizedPath;
  }
  return fallbackUrl ? resolveFontDownloadUrl(fallbackUrl) : trimmed;
}

export function isValidCatalogFontUrl(url) {
  const trimmed = String(url || '').trim();
  if (!trimmed) return false;
  if (isHttpsUrl(trimmed)) return true;
  if (isRelativeSitePath(trimmed)) return true;
  if (typeof window !== 'undefined' && window.location?.origin) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.origin === window.location.origin) {
        return true;
      }
    } catch {}
  }
  return false;
}

export const FontManager = {
  getStoredEnabled() {
    try {
      const raw = localStorage.getItem(STORAGE_ENABLED_KEY);
      return raw === null ? true : raw === 'true';
    } catch {
      return true;
    }
  },

  setStoredEnabled(enabled) {
    try {
      localStorage.setItem(STORAGE_ENABLED_KEY, enabled ? 'true' : 'false');
    } catch {}
  },

  getStoredPreset() {
    return 'default';
  },

  setStoredPreset() {},

  ensureCatalogHasEssentialFonts(catalog, fontRepo = null) {
    if (!catalog || !Array.isArray(catalog.apps)) return catalog;
    if (!Array.isArray(catalog.categories)) catalog.categories = [];

    if (!catalog.categories.some((c) => c.id === 'fonts')) {
      catalog.categories.push({
        id: 'fonts',
        name: 'Font chữ',
        icon: '🔤',
        description: 'Bộ font ABC, VNI, thiết kế và thư pháp'
      });
    }

    const defaultMap = new Map(
      FontRepo.DEFAULT_CONFIG.collections.map((c) => [c.id, c])
    );
    const repoCollections = (fontRepo?.collections || FontRepo.DEFAULT_CONFIG.collections).filter(
      (c) => c.enabled !== false
    );

    for (const col of repoCollections) {
      const idx = catalog.apps.findIndex((a) => a.id === col.id);
      const existing = idx >= 0 ? catalog.apps[idx] : null;
      const defaultCol = defaultMap.get(col.id);

      const fallbackRawUrl = existing?.downloadUrl || defaultCol?.rawUrl || '';
      const resolvedDownloadUrl = resolveFontDownloadUrl(col.rawUrl, fallbackRawUrl);

      const candidateUrls = Array.isArray(col.downloadUrls) && col.downloadUrls.length ? col.downloadUrls : null;
      const fallbackUrls =
        (Array.isArray(existing?.downloadUrls) && existing.downloadUrls.length ? existing.downloadUrls : null) ||
        (Array.isArray(defaultCol?.downloadUrls) && defaultCol.downloadUrls.length ? defaultCol.downloadUrls : null);
      const resolvedDownloadUrls = candidateUrls
        ? candidateUrls
            .map((u, i) => resolveFontDownloadUrl(u, fallbackUrls?.[i] || resolvedDownloadUrl))
            .filter(isValidCatalogFontUrl)
        : null;

      const catalogEntry = {
        id: col.id,
        name: col.name,
        category: 'fonts',
        type: 'font',
        install_method: existing?.install_method || 'font',
        ...(col.version || existing?.version ? { version: col.version || existing.version } : {}),
        license: col.license || existing?.license || (col.id?.includes('design') || col.id?.includes('calligraphy') ? 'Open Source' : 'Free'),
        ...(Number.isFinite(Number(col.sizeMb ?? existing?.sizeMb))
          ? { sizeMb: Number(col.sizeMb ?? existing?.sizeMb) }
          : {}),
        description: col.description || col.encoding || '',
        downloadUrl: isRelativeSitePath(col.rawUrl || fallbackRawUrl) ? normalizePublicAssetPath(col.rawUrl || fallbackRawUrl) : resolvedDownloadUrl,
        ...(resolvedDownloadUrls?.length
          ? { downloadUrls: resolvedDownloadUrls }
          : fallbackUrls?.length
            ? { downloadUrls: fallbackUrls.map((u) => resolveFontDownloadUrl(u)).filter(isValidCatalogFontUrl) }
            : {}),
        ...(Array.isArray(col.sources) && col.sources.length
          ? { sources: col.sources }
          : Array.isArray(existing?.sources) && existing.sources.length
            ? { sources: existing.sources }
            : {}),
        ...(col.sha256 ? { sha256: col.sha256 } : {}),
        defaultSelected: Boolean(col.defaultSelected),
        recommended: Boolean(col.recommended ?? col.defaultSelected),
        enabled: true,
        parallelPolicy: existing?.parallelPolicy || 'auto',
        dependsOn: Array.isArray(existing?.dependsOn) ? existing.dependsOn : [],
        resourceGroup: existing?.resourceGroup || 'font-install',
        requiresAdmin: false,
        requiresReboot: false,
        tags: col.tags || ['font', 'vietnamese'],
        publisher: col.code || 'Font'
      };
      if (idx >= 0) {
        catalog.apps[idx] = { ...catalog.apps[idx], ...catalogEntry };
      } else {
        catalog.apps.push(catalogEntry);
      }
    }

    return catalog;
  },

  getFontPacks(catalog, fontRepo = null) {
    const collections = (fontRepo?.collections || FontRepo.DEFAULT_CONFIG.collections).filter(
      (c) => c.enabled !== false
    );
    const colMap = new Map(collections.map((c) => [c.id, c]));
    const catalogFonts = (catalog?.apps || []).filter((a) => a.enabled !== false && a.type === 'font');

    if (collections.length > 0) {
      return collections.map((col) => {
        const catItem = catalogFonts.find((a) => a.id === col.id);
        return {
          ...col,
          ...(catItem || {}),
          shortName: col.shortName || col.name,
          subtitle: col.encoding || catItem?.description || col.description || ''
        };
      });
    }

    return catalogFonts.map((f) => ({
      ...f,
      shortName: f.name,
      subtitle: f.description || ''
    }));
  },

  applyInstallFontsToggle(selectedSet, catalog, enabled, _preset = 'default', fontRepo = null) {
    if (!selectedSet) return 0;
    const packs = this.getFontPacks(catalog, fontRepo);

    if (enabled) {
      const defaultPacks = packs.filter((p) => p.defaultSelected);
      for (const p of defaultPacks) {
        selectedSet.add(p.id);
      }
      return defaultPacks.length;
    }

    for (const p of packs) {
      selectedSet.delete(p.id);
    }
    return 0;
  },

  getStatus(selectedSet, catalog, fontRepo = null) {
    const packs = this.getFontPacks(catalog, fontRepo);
    const selectedFonts = packs.filter((p) => selectedSet?.has(p.id));
    return {
      totalFonts: packs.length,
      selectedCount: selectedFonts.length,
      selectedFonts,
      hasAnyFont: selectedFonts.length > 0
    };
  },

  getSelectionSummaryText(selectedSet, catalog, fontRepo = null) {
    const st = this.getStatus(selectedSet, catalog, fontRepo);
    if (!st.hasAnyFont) return 'Chưa chọn bộ font nào';
    return `${st.selectedCount} bộ font (${st.selectedFonts.map((f) => f.shortName || f.name).join(', ')})`;
  }
};

export function createFontStepPanel(container, { onToggleFonts, onToggleSingleFont } = {}) {
  if (!container) return { render: () => {} };

  container.innerHTML = `
    <section class="font-step-panel" id="fontStepPanel" aria-label="Cài đặt Font chữ tiếng Việt">
      <div class="font-step-top">
        <div class="font-step-title-group">
          <h3>Font chữ tiếng Việt</h3>
          <span class="font-count-meta" id="fontStatusMeta">0/4 bộ đã chọn</span>
        </div>
        <label class="font-switch" for="installFontsToggle">
          <input type="checkbox" id="installFontsToggle" role="switch" checked />
          <span class="font-switch-track" aria-hidden="true"><span></span></span>
          <span class="font-switch-label" id="installFontsToggleLabel">Bật cài Font</span>
        </label>
      </div>
      <div class="font-pack-grid" id="fontPackGrid"></div>
    </section>
  `;

  const refs = {
    panel: container.querySelector('#fontStepPanel'),
    toggle: container.querySelector('#installFontsToggle'),
    toggleLabel: container.querySelector('#installFontsToggleLabel'),
    statusMeta: container.querySelector('#fontStatusMeta'),
    packGrid: container.querySelector('#fontPackGrid')
  };

  refs.toggle.addEventListener('change', () => onToggleFonts?.(refs.toggle.checked));

  function render({ catalog, fontRepo, selectedSet, visible = true } = {}) {
    if (!catalog) return;
    container.hidden = !visible;
    refs.panel.hidden = !visible;

    const packs = FontManager.getFontPacks(catalog, fontRepo);
    const status = FontManager.getStatus(selectedSet, catalog, fontRepo);
    const isOn = Boolean(visible && status.hasAnyFont);

    refs.toggle.checked = Boolean(visible);
    refs.toggleLabel.textContent = visible ? `Đang bật (${status.selectedCount})` : 'Đang tắt';
    refs.panel.classList.toggle('is-enabled', isOn);
    refs.statusMeta.textContent = `${status.selectedCount}/${packs.length} bộ đã chọn`;

    if (!visible) return;

    refs.packGrid.innerHTML = packs
      .map((pack) => {
        const checked = Boolean(selectedSet?.has(pack.id));
        return `
          <label class="font-pack-card ${checked ? 'is-selected' : ''}">
            <input type="checkbox" data-font-id="${escapeHtml(pack.id)}" ${checked ? 'checked' : ''} />
            <span class="font-pack-box" aria-hidden="true">✓</span>
            <span class="font-pack-info">
              <b>${escapeHtml(pack.shortName || pack.name)}</b>
              <small>${escapeHtml(pack.subtitle || '')}</small>
            </span>
          </label>
        `;
      })
      .join('');

    refs.packGrid.querySelectorAll('[data-font-id]').forEach((cb) => {
      cb.addEventListener('change', () => onToggleSingleFont?.(cb.dataset.fontId));
    });
  }

  return { render };
}

export default FontManager;
