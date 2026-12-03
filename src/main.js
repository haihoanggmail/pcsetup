import './style.css';
import { showToast } from './components/toast.js';
import { createProgressPanel } from './components/progressBar.js';
import { InstallHistoryStore, createAnalyticsDashboard } from './components/analyticsDashboard.js';
import { FontManager, isValidCatalogFontUrl } from './modules/fontManager.js';
import { FontRepo } from './config/fontRepo.js';
import { createFaqSection } from './components/faqSection.js';
import { exportTxtReport, exportHtmlReport } from './components/reportExporter.js';

import {
  loadRepositoryAndRunnerConfig,
  getRunnerCandidateUrls,
  getRescuePackageLinks,
  withBaseUrl,
  DEFAULT_REPOSITORIES,
  DEFAULT_RUNNER_CONFIG
} from './modules/repositoryManager.js';

const CATALOG_URL = withBaseUrl('catalog/apps.json');
const RUNNER_URL = withBaseUrl('runner/Install-HachihiApps.ps1');
const LIVE_BRIDGE_URL = 'http://127.0.0.1:47832/status.json';
const LIVE_CONTROL_URL = 'http://127.0.0.1:47832/control';
const FONT_MASTER_ID = 'basic-fonts-toggle';
const LAST_QUEUE_STORAGE_KEY = 'hch-last-queue-v1';
const ACTIVE_LIVE_SESSION_KEY = 'hch-active-live-session-v1';
const $ = (s) => document.querySelector(s);
const escapeHtml = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state = {
  catalog: null,
  fontRepo: null,
  repositories: DEFAULT_REPOSITORIES,
  runnerConfig: DEFAULT_RUNNER_CONFIG,
  runnerScript: null,
  runnerSource: null,
  selected: new Set(),
  category: 'all',
  search: '',
  fontPreset: FontManager.getStoredPreset(),
  viewMode: localStorage.getItem('hch-catalog-view') === 'grid' ? 'grid' : 'list',
  logs: JSON.parse(localStorage.getItem('hch-logs') || '[]')
};

const queueState = {
  mode: 'idle',
  isActive: false,
  controlState: 'idle',
  stopReason: '',
  apps: [],
  currentName: '',
  sessionId: null,
  bridgeToken: null,
  activeWorkersCount: 0,
  maxWorkers: 3,
  bridgeReconnecting: false,
  preflight: null,
  hasStoredReport: false
};

function hasOutcomeApps(apps = []) {
  return Array.isArray(apps) && apps.some((a) => {
    const st = String(a?.status || 'pending').toLowerCase();
    return st !== 'pending' && st !== 'queued';
  });
}

function saveQueueOutcomeSnapshot(snapshot = queueState) {
  if (!snapshot || !Array.isArray(snapshot.apps) || !snapshot.apps.length) return;
  if (!hasOutcomeApps(snapshot.apps) && !['live', 'waiting', 'summary'].includes(snapshot.mode)) return;
  try {
    const payload = {
      mode: snapshot.mode || 'live',
      controlState: snapshot.controlState || 'idle',
      stopReason: snapshot.stopReason || '',
      sessionId: snapshot.sessionId || null,
      updatedAt: new Date().toISOString(),
      apps: snapshot.apps.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        packageId: a.packageId || '',
        sub: a.sub || (a.type === 'font' ? 'Font' : a.packageId || ''),
        source: a.source || '',
        status: String(a.status || 'pending').toLowerCase(),
        message: a.message || ''
      }))
    };
    localStorage.setItem(LAST_QUEUE_STORAGE_KEY, JSON.stringify(payload));
  } catch {}
}

function loadQueueOutcomeSnapshot() {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_QUEUE_STORAGE_KEY) || 'null');
    if (!raw || !Array.isArray(raw.apps) || !raw.apps.length) return null;
    return raw;
  } catch {
    return null;
  }
}

function clearQueueOutcomeSnapshot() {
  try {
    localStorage.removeItem(LAST_QUEUE_STORAGE_KEY);
  } catch {}
}

function saveActiveLiveSession({ sessionId, bridgeToken, mode = 'waiting', apps = [] } = {}) {
  if (!bridgeToken) return;
  try {
    localStorage.setItem(
      ACTIVE_LIVE_SESSION_KEY,
      JSON.stringify({
        sessionId: sessionId || null,
        bridgeToken,
        mode,
        apps,
        updatedAt: Date.now()
      })
    );
  } catch {}
}

function loadActiveLiveSession() {
  try {
    const raw = JSON.parse(localStorage.getItem(ACTIVE_LIVE_SESSION_KEY) || 'null');
    if (!raw || !raw.bridgeToken) return null;
    if (Date.now() - Number(raw.updatedAt || 0) > 12 * 60 * 60 * 1000) {
      localStorage.removeItem(ACTIVE_LIVE_SESSION_KEY);
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

function clearActiveLiveSession() {
  try {
    localStorage.removeItem(ACTIVE_LIVE_SESSION_KEY);
  } catch {}
}

function hasStoredReportData() {
  if (loadQueueOutcomeSnapshot()?.apps?.length) return true;
  return Boolean(InstallHistoryStore.getLatestOutcomeSession()?.apps?.length);
}

let livePollTimer = null;
let liveMissCount = 0;
let lastNotifiedStatuses = new Map();
let completedNotified = false;

const savedTheme = (() => {
  try {
    return localStorage.getItem('hch-theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
})();
function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  document.documentElement.style.colorScheme = next;
  try {
    localStorage.setItem('hch-theme', next);
  } catch {}
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = next === 'light' ? '#f4f8ff' : '#0b1220';
  const btn = $('#themeToggle');
  if (btn) {
    const isLight = next === 'light';
    btn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
    btn.setAttribute(
      'aria-label',
      isLight ? 'Đang ở chế độ sáng (HACHIHI Xanh - Trắng). Nhấn để chuyển sang chế độ tối' : 'Đang ở chế độ tối. Nhấn để chuyển sang chế độ sáng'
    );
    btn.innerHTML = isLight
      ? '<span class="theme-dot" aria-hidden="true">☀️</span><span>Chế độ sáng</span>'
      : '<span class="theme-dot" aria-hidden="true">🌙</span><span>Chế độ tối</span>';
  }
}

const appOptions = {
  updateWingetFirst: localStorage.getItem('hch-opt-winget-update') === '1',
  createDesktopShortcut: localStorage.getItem('hch-opt-shortcut') === '1',
  showPackageId: localStorage.getItem('hch-opt-show-pkg-id') === '1'
};

const ROLE_PRESETS = [
  {
    id: 'office',
    label: '💼 Văn phòng cơ bản',
    description: 'Chrome, Zalo, UniKey, LibreOffice, 7-Zip, Everything + Font ABC & VNI',
    ids: ['google-chrome', 'zalo', 'unikey', 'libreoffice', '7zip', 'everything', 'basic-fonts-toggle', 'abc-tcvn3-pack', 'vni-fonts-pack']
  },
  {
    id: 'study',
    label: '🎓 Học tập / Họp online',
    description: 'Chrome, Zalo, Zoom, Telegram, UniKey, 7-Zip, VLC + Font ABC & VNI',
    ids: ['google-chrome', 'zalo', 'zoom', 'telegram', 'unikey', '7zip', 'vlc', 'basic-fonts-toggle', 'abc-tcvn3-pack', 'vni-fonts-pack']
  },
  {
    id: 'dev',
    label: '💻 Đồ họa / Lập trình',
    description: 'Chrome, Telegram, UniKey, 7-Zip, PowerToys, Everything, VS Code, Git, Node.js + Font thiết kế',
    ids: ['google-chrome', 'telegram', 'unikey', '7zip', 'powertoys', 'everything', 'vscode', 'git', 'nodejs-lts', 'basic-fonts-toggle', 'design-basic-fonts-pack']
  }
];

$('#app').innerHTML = `
  <header class="topbar">
    <a class="brand" href="#">
      <span class="brand-mark">H</span>
      <span class="brand-text">
        <span class="brand-title">HACHIHI <b>PC SETUP</b></span>
        <span class="brand-sub">Windows deployment toolkit</span>
      </span>
    </a>
    <label class="top-search" aria-label="Tìm nhanh app, font hoặc danh mục">
      <span class="search-icon" aria-hidden="true">⌕</span>
      <input id="searchInput" placeholder="Tìm nhanh app, font hoặc danh mục (VD: Chrome, Font chữ, Tiếng Việt – Văn phòng)..." autocomplete="off" aria-keyshortcuts="Control+K Meta+K" title="Tìm nhanh (Ctrl+K hoặc Ctrl+F)" />
      <kbd class="search-kbd-hint" id="topSearchKbdHint" aria-hidden="true">Ctrl+K</kbd>
      <span class="search-count" id="searchResultCount" hidden>0</span>
      <button type="button" class="search-clear" id="searchClearBtn" title="Xóa từ khóa (Esc)" hidden>✕</button>
    </label>
    <nav class="top-nav-links" aria-label="Mục trên trang">
      <a class="top-nav-link" href="#catalogSection">Phần mềm</a>
      <a class="top-nav-link" href="#progressHost">Tiến trình</a>
      <a class="top-nav-link" href="#faqHost">Hỏi đáp</a>
    </nav>
    <div class="top-actions" aria-label="Công cụ nhanh">
      <button type="button" class="btn btn-ghost theme-toggle-btn" id="themeToggle" aria-pressed="false" title="Chuyển chế độ Tối / Sáng"><span class="theme-dot" aria-hidden="true">🌙</span><span>Chế độ tối</span></button>
      <button type="button" class="btn btn-ghost" id="logsBtn">Nhật ký</button>
      <button type="button" class="btn btn-soft" id="supportBtn">Giới thiệu &amp; Phản hồi</button>
    </div>
  </header>
  <main class="shell">
    <section class="hero" aria-label="Giới thiệu">
      <div class="hero-copy">
        <div class="hero-eyebrow">THE SIMPLE WAY TO SET UP YOUR PC</div>
        <h1>Cài máy mới.<br /><span>Nhẹ nhàng thảnh thơi.</span></h1>
        <p class="hero-desc">Chọn những ứng dụng -  tải 1 file - nhấn đúp để cài.</p>
        <div class="hero-checks">
          <span><b>✓</b> Windows 10 / 11</span>
       
         
        </div>
      </div>
      <div class="hero-visual" aria-hidden="true">
        <div class="hero-scene-wrap">
          <svg class="hero-scene-svg" viewBox="0 0 660 144" fill="none" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <linearGradient id="hchFlowBlue" x1="185" y1="72" x2="444" y2="72" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.25"/>
                <stop offset="50%" stop-color="#38bdf8" stop-opacity="0.85"/>
                <stop offset="100%" stop-color="#10b981" stop-opacity="0.95"/>
              </linearGradient>
              <linearGradient id="hchHubGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stop-color="#3b82f6"/>
                <stop offset="100%" stop-color="#1d4ed8"/>
              </linearGradient>
              <radialGradient id="hchSceneGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#3b82f6" stop-opacity="0.24"/>
                <stop offset="100%" stop-color="#3b82f6" stop-opacity="0"/>
              </radialGradient>
            </defs>

            <!-- Soft ambient aura -->
            <ellipse class="hv-glow" cx="316" cy="72" rx="135" ry="54" fill="url(#hchSceneGlow)"/>
            <ellipse class="hv-glow" cx="545" cy="72" rx="115" ry="64" fill="url(#hchSceneGlow)"/>

            <!-- Flowing connection paths from app/font tiles -> download hub -> laptop -->
            <path class="hv-path" d="M62 42 C135 42, 210 62, 292 66" stroke="url(#hchFlowBlue)" stroke-width="1.6" stroke-linecap="round"/>
            <path class="hv-path" d="M122 33 C185 33, 225 58, 292 64" stroke="url(#hchFlowBlue)" stroke-width="1.6" stroke-linecap="round"/>
            <path class="hv-path" d="M182 44 C228 44, 250 60, 292 68" stroke="url(#hchFlowBlue)" stroke-width="1.6" stroke-linecap="round"/>
            <path class="hv-path" d="M88 96 C155 96, 215 82, 292 78" stroke="url(#hchFlowBlue)" stroke-width="1.6" stroke-linecap="round"/>
            <path class="hv-path" d="M148 92 C202 92, 236 82, 292 76" stroke="url(#hchFlowBlue)" stroke-width="1.6" stroke-linecap="round"/>
            <path class="hv-path" d="M208 98 C244 98, 260 84, 292 80" stroke="url(#hchFlowBlue)" stroke-width="1.6" stroke-linecap="round"/>

            <!-- Hub to Laptop conduit -->
            <path class="hv-conduit" d="M342 72 H442" stroke="url(#hchFlowBlue)" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="5 5"/>
            <path class="hv-arrow" d="M378 66 L385 72 L378 78" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path class="hv-arrow" d="M392 66 L399 72 L392 78" stroke="#2dd4bf" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            <path class="hv-arrow" d="M406 66 L413 72 L406 78" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>

            <!-- Tile 1: Browser Globe -->
            <g transform="translate(18 20)">
              <rect class="hv-tile" width="42" height="42" rx="11" fill="#132138" stroke="#273e63" stroke-width="1.4"/>
              <circle cx="21" cy="21" r="9.5" stroke="#38bdf8" stroke-width="1.7"/>
              <ellipse cx="21" cy="21" rx="4.2" ry="9.5" stroke="#38bdf8" stroke-width="1.4"/>
              <line x1="12" y1="21" x2="30" y2="21" stroke="#38bdf8" stroke-width="1.4"/>
            </g>

            <!-- Tile 2: Messaging Bubble -->
            <g transform="translate(78 12)">
              <rect class="hv-tile" width="42" height="42" rx="11" fill="#132138" stroke="#273e63" stroke-width="1.4"/>
              <path d="M12 18.5C12 14.9 15.6 12 21 12C26.4 12 30 14.9 30 18.5C30 22.1 26.4 25 21 25C19.6 25 18.3 24.8 17.1 24.4L13 28V23.2C12.3 21.8 12 20.2 12 18.5Z" stroke="#60a5fa" stroke-width="1.7" stroke-linejoin="round"/>
              <circle cx="17.5" cy="18.5" r="1.2" fill="#60a5fa"/>
              <circle cx="21" cy="18.5" r="1.2" fill="#60a5fa"/>
              <circle cx="24.5" cy="18.5" r="1.2" fill="#60a5fa"/>
            </g>

            <!-- Tile 3: Typography / Font Pen Nib -->
            <g transform="translate(138 22)">
              <rect class="hv-tile" width="42" height="42" rx="11" fill="#132138" stroke="#273e63" stroke-width="1.4"/>
              <path d="M21 11L28 24L24.5 29H17.5L14 24L21 11Z" stroke="#34d399" stroke-width="1.7" stroke-linejoin="round"/>
              <line x1="21" y1="11" x2="21" y2="20" stroke="#34d399" stroke-width="1.5"/>
              <circle cx="21" cy="21" r="1.7" fill="#34d399"/>
              <line x1="15" y1="32" x2="27" y2="32" stroke="#34d399" stroke-width="1.7" stroke-linecap="round"/>
            </g>

            <!-- Tile 4: Archive / Package Cube -->
            <g transform="translate(44 76)">
              <rect class="hv-tile" width="42" height="42" rx="11" fill="#132138" stroke="#273e63" stroke-width="1.4"/>
              <path d="M21 11.5L29.5 16.3V25.7L21 30.5L12.5 25.7V16.3L21 11.5Z" stroke="#fbbf24" stroke-width="1.7" stroke-linejoin="round"/>
              <path d="M12.5 16.3L21 21L29.5 16.3" stroke="#fbbf24" stroke-width="1.5" stroke-linejoin="round"/>
              <line x1="21" y1="21" x2="21" y2="30.5" stroke="#fbbf24" stroke-width="1.5"/>
            </g>

            <!-- Tile 5: Code / Dev Brackets -->
            <g transform="translate(104 72)">
              <rect class="hv-tile" width="42" height="42" rx="11" fill="#132138" stroke="#273e63" stroke-width="1.4"/>
              <path d="M16.5 16.5L12 21L16.5 25.5" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M25.5 16.5L30 21L25.5 25.5" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
              <line x1="22.8" y1="15" x2="19.2" y2="27" stroke="#60a5fa" stroke-width="1.6" stroke-linecap="round"/>
            </g>

            <!-- Tile 6: Media / Play -->
            <g transform="translate(164 78)">
              <rect class="hv-tile" width="42" height="42" rx="11" fill="#132138" stroke="#273e63" stroke-width="1.4"/>
              <circle cx="21" cy="21" r="9.5" stroke="#818cf8" stroke-width="1.6"/>
              <path d="M18.8 16.8L25.8 21L18.8 25.2V16.8Z" fill="#818cf8"/>
            </g>

            <!-- Center Setup Package Hub (Compact Download Icon) -->
            <g transform="translate(292 48)">
              <rect class="hv-hub-ring" x="-5" y="-5" width="58" height="58" rx="17" fill="none" stroke="#3b82f6" stroke-opacity="0.28" stroke-width="1.2"/>
              <rect class="hv-hub" width="48" height="48" rx="13" fill="url(#hchHubGrad)" stroke="#60a5fa" stroke-width="1.4"/>
              <path d="M24 13.5V28" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>
              <path d="M18.2 22.8L24 28.6L29.8 22.8" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M15 33.5H33" stroke="#93c5fd" stroke-width="2" stroke-linecap="round"/>
            </g>

            <!-- Right Anchor: Larger Sleek Modern Laptop with HACHIHI "H" Logo -->
            <g transform="translate(442 6)">
              <rect class="laptop-frame" x="16" y="4" width="174" height="110" rx="12" fill="#172336" stroke="#334c70" stroke-width="2"/>
              <rect class="laptop-screen" x="26" y="14" width="154" height="90" rx="6" fill="#0d1728"/>
              <circle class="laptop-cam" cx="103" cy="9" r="1.7" fill="#47638a"/>

              <!-- Left app tiles -->
              <rect class="laptop-tile" x="36" y="26" width="34" height="17" rx="4.5" fill="#233754"/>
              <rect class="laptop-tile" x="36" y="50" width="34" height="17" rx="4.5" fill="#233754"/>
              <rect class="laptop-tile-teal" x="36" y="74" width="34" height="17" rx="4.5" fill="#1b4d3e"/>

              <!-- Center HACHIHI "H" brand logo on laptop screen -->
              <rect class="laptop-h-badge" x="81" y="37" width="44" height="44" rx="11" fill="url(#hchHubGrad)" stroke="#60a5fa" stroke-opacity="0.6" stroke-width="1.3"/>
              <path d="M92.5 47.5H97.8V56.2H108.2V47.5H113.5V70.5H108.2V60.8H97.8V70.5H92.5V47.5Z" fill="#ffffff"/>

              <!-- Right app tiles -->
              <rect class="laptop-tile-teal" x="136" y="26" width="34" height="17" rx="4.5" fill="#1b4d3e"/>
              <rect class="laptop-tile" x="136" y="50" width="34" height="17" rx="4.5" fill="#233754"/>
              <rect class="laptop-tile-teal" x="136" y="74" width="34" height="17" rx="4.5" fill="#1b4d3e"/>

              <path class="laptop-base" d="M2 118H204L192 127H14L2 118Z" fill="#94a3b8" fill-opacity="0.38"/>
              <rect class="laptop-notch" x="82" y="118" width="42" height="3.2" rx="1.6" fill="#64748b" fill-opacity="0.55"/>
              <!-- Emerald Ready Check -->
              <circle class="hv-badge-ring" cx="188" cy="108" r="15" fill="#10b981" stroke="#0b1220" stroke-width="2.8"/>
              <path d="M181.5 108.2L185.8 112.5L194.8 103.5" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
            </g>
          </svg>
        </div>
      </div>
    </section>

    <section class="catalog-section" id="catalogSection" aria-label="Chọn phần mềm">
      <div class="catalog-topbar">
        <div class="catalog-heading">
          <h2>Chọn phần mềm</h2>
          <div class="catalog-sub" id="catalogMeta">Đang tải danh mục…</div>
        </div>
        <div class="catalog-topbar-actions">
          <div class="role-presets-list" role="group" aria-label="Chọn nhanh theo nhu cầu">
            ${ROLE_PRESETS.map(
              (p) =>
                `<button type="button" class="preset-btn" data-preset="${escapeHtml(p.id)}" title="${escapeHtml(p.description)}">${escapeHtml(p.label)}</button>`
            ).join('')}
          </div>
          <label class="inline-search" aria-label="Tìm nhanh phần mềm theo tên hoặc danh mục">
            <span class="search-icon" aria-hidden="true">⌕</span>
            <input id="inlineSearchInput" type="search" placeholder="Tìm theo tên phần mềm (VD: Chrome, UniKey, VLC)..." autocomplete="off" aria-keyshortcuts="Control+F Meta+F /" title="Tìm phần mềm (Ctrl+F hoặc /)" />
            <kbd class="search-kbd-hint" id="inlineSearchKbdHint" aria-hidden="true">Ctrl+F</kbd>
            <span class="search-count" id="inlineSearchCount" hidden>0</span>
            <button type="button" class="search-clear" id="inlineSearchClearBtn" title="Xóa từ khóa (Esc)" hidden>✕</button>
          </label>
        </div>
      </div>

      <div class="top-category-bar" id="topCategoryBar" role="tablist" aria-label="Lọc nhanh theo danh mục"></div>

      <div class="workspace-grid">
        <aside class="sidebar" aria-label="Danh mục phần mềm">
          <div class="sidebar-title">DANH MỤC</div>
          <nav id="categoryNav" class="category-list" role="tablist" aria-label="Lọc theo danh mục"></nav>
        </aside>

        <div class="catalog-main">
          <div class="catalog-toolbar">
            <div class="catalog-toolbar-left">
              <strong id="resultCount">0 mục</strong>
              <span class="toolbar-hint">Nhấn vào thẻ hoặc dòng để chọn</span>
            </div>
            <div class="catalog-toolbar-right">
              <div class="catalog-checks" role="group" aria-label="Chọn nhanh trong mục hiện tại">
                <label class="cat-check-pill is-select-all" title="Chọn hoặc bỏ chọn tất cả mục đang hiển thị">
                  <input type="checkbox" id="catSelectAllCheck" />
                  <span>Chọn tất cả</span>
                </label>
                <label class="cat-check-pill is-recommend" title="Tự động chọn các mục khuyên dùng trong danh sách này">
                  <input type="checkbox" id="catRecommendCheck" />
                  <span>★ Khuyên dùng</span>
                </label>
              </div>
              <div class="view-switcher" role="group" aria-label="Chế độ hiển thị">
                <button type="button" class="view-btn" data-view-mode="grid" title="Xem dạng lưới">⊞ Lưới</button>
                <button type="button" class="view-btn" data-view-mode="list" title="Xem dạng bảng danh sách">▤ Bảng</button>
              </div>
            </div>
          </div>

          <section class="catalog-area" aria-label="Danh sách phần mềm và font">
            <div id="appGrid" class="app-grid"><div class="loading">Đang tải danh sách phần mềm…</div></div>
          </section>
        </div>
      </div>
    </section>

    <section class="selection-bar" aria-label="Thanh hành động cài đặt">
      <div class="selection-info">
        <div class="selection-count"><b id="selectedCount">0</b><span>mục</span></div>
        <div class="selection-copy">
          <div class="selection-title-row">
            <strong id="selectedNames">Đã chọn 0 mục</strong>
            <button type="button" class="btn-inline-review" id="quickReviewBtn" disabled>Xem / Bỏ chọn</button>
          </div>
          <small id="selectionSubNote">Chọn ứng dụng cần cài rồi nhấn Tải bộ cài (.cmd).</small>
          <div class="smartscreen-tip">💡 Khi chạy file <b>.cmd</b>, nếu Windows hiện cảnh báo bảo mật hãy bấm <b>More info</b> → <b>Run anyway</b>.</div>
        </div>
      </div>
      <div class="selection-actions">
        <button type="button" class="btn btn-ghost" id="clearBtn" disabled>Bỏ chọn</button>
        <div class="adv-opts-wrap">
          <button type="button" class="btn btn-soft btn-gear" id="advancedOptsBtn" title="Tùy chọn nâng cao" aria-haspopup="true" aria-expanded="false">⚙</button>
          <div class="adv-opts-popover" id="advancedOptsPopover" hidden>
            <div class="adv-opts-title">Tùy chọn nâng cao</div>
            <label class="adv-opt-item">
              <input type="checkbox" id="optShowPackageId" ${appOptions.showPackageId ? 'checked' : ''} />
              <span>
                <b>Hiện mã gói kỹ thuật (WinGet ID)</b>
                <small>Hiển thị cột/nhãn mã gói như <code>Google.Chrome</code></small>
              </span>
            </label>
            <label class="adv-opt-item">
              <input type="checkbox" id="optWingetUpdate" ${appOptions.updateWingetFirst ? 'checked' : ''} />
              <span>
                <b>Tự động cập nhật WinGet trước</b>
                <small>Chạy <code>winget source update</code> trước khi cài app</small>
              </span>
            </label>
            <label class="adv-opt-item">
              <input type="checkbox" id="optDesktopShortcut" ${appOptions.createDesktopShortcut ? 'checked' : ''} />
              <span>
                <b>Tạo shortcut Log trên Desktop</b>
                <small>Tạo lối tắt thư mục nhật ký sau khi cài xong</small>
              </span>
            </label>
            <div class="adv-v2-meta">Chế độ: An toàn · Tối đa 3 luồng · Cache &amp; Dự phòng: Bật</div>
          </div>
        </div>
        <div class="selection-size is-empty" id="selectionSizeSummary" title="Ước tính tổng dung lượng tải xuống của các mục đã chọn">
          <span>Tổng tải</span>
          <strong id="selectedTotalSize">0 MB</strong>
        </div>
        <button type="button" class="btn btn-primary btn-download-cta" id="downloadBtn" aria-keyshortcuts="Control+Enter Meta+Enter" title="Tải mục đã chọn (.cmd) (Ctrl+Enter)" disabled>Tải mục đã chọn (.cmd) <kbd class="btn-kbd-hint" aria-hidden="true">Ctrl+↵</kbd> <span aria-hidden="true">↓</span></button>
      </div>
    </section>

    <div id="progressHost"></div>
    <div id="dashboardHost"></div>
    <div id="faqHost"></div>

    <section class="howto" aria-label="Quy trình 3 bước">
      <div><span class="step-no">01</span><b>Chọn ứng dụng</b><small>Click trực tiếp vào từng thẻ</small></div>
      <span class="step-arrow" aria-hidden="true">→</span>
      <div><span class="step-no">02</span><b>Tải 1 file .cmd</b><small>Kiểm tra lại danh sách trước khi tải</small></div>
      <span class="step-arrow" aria-hidden="true">→</span>
      <div><span class="step-no">03</span><b>Nhấn đúp để chạy</b><small>Cài tự động trên Windows</small></div>
    </section>

    <footer>
      <span>© HACHIHI PC Setup · Phòng Kỹ thuật Hachihi.vn</span>
      <span class="footer-support">Hotline: <a href="tel:0933842126"><strong>0933 842 126</strong></a> · Cá nhân (Hải Hoàng): <a href="tel:0918001944">09-1800-1944</a> · <a href="https://forms.gle/y24kUoNJgWuSEVXT7" target="_blank" rel="noopener noreferrer">Góp ý &amp; Phản hồi</a></span>
    </footer>
  </main>

  <dialog id="supportDialog" class="modal">
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <div class="eyebrow">GIỚI THIỆU · HỖ TRỢ &amp; PHẢN HỒI</div>
          <h2>Phòng Kỹ thuật Hachihi.vn</h2>
        </div>
        <button type="button" class="icon-btn" id="closeSupportDialog">✕</button>
      </div>
      <p class="muted">Bộ công cụ dựng máy nhanh cho kỹ thuật viên và người dùng Windows 10 / 11 — đóng gói phần mềm WinGet và Font tiếng Việt thành một tệp <b>.cmd</b> duy nhất.</p>
      <div class="support-grid">
        <div class="support-card is-company">
          <span>Hotline Phòng Kỹ thuật</span>
          <strong><a href="tel:0933842126">0933 842 126</a></strong>
          <small>Tư vấn cài đặt, cấu hình phần mềm và xử lý sự cố từ xa</small>
        </div>
        <div class="support-card is-personal">
          <span>Hỗ trợ kỹ thuật trực tiếp — Hải Hoàng</span>
          <strong><a href="tel:0918001944">09-1800-1944</a></strong>
          <small>Hỗ trợ kỹ thuật viên dựng máy và gói phần mềm doanh nghiệp</small>
        </div>
      </div>
      <div class="feedback-box">
        <div class="feedback-copy">
          <strong>Góp ý &amp; Phản hồi</strong>
          <small>Báo lỗi, đề xuất thêm phần mềm hoặc góp ý cải thiện công cụ qua Google Form.</small>
        </div>
        <a class="btn btn-primary feedback-btn" href="https://forms.gle/y24kUoNJgWuSEVXT7" target="_blank" rel="noopener noreferrer">Góp ý &amp; Phản hồi ↗</a>
      </div>
      <div class="notice">Mẹo thao tác nhanh: Dùng phím <b>Ctrl + K</b> để nhảy nhanh vào ô tìm kiếm, bấm các nút cấu hình sẵn (Văn phòng cơ bản, Học tập / Họp online, Đồ họa / Lập trình) khi dựng máy mới và nhấn <b>Xem / Bỏ chọn</b> ở thanh đáy để rà lại danh sách trước khi tải.</div>
      <div class="notice" id="supportRescueLinks" hidden></div>
      <div class="modal-foot">
        <span class="muted">HACHIHI PC Setup · Windows deployment toolkit</span>
        <button type="button" class="btn btn-soft" id="closeSupportDialog2">Đóng</button>
      </div>
    </div>
  </dialog>

  <dialog id="logsDialog" class="modal"><div class="modal-card"><div class="modal-head"><div><div class="eyebrow">LOCAL ACTIVITY</div><h2>Nhật ký gần đây</h2></div><button class="icon-btn" id="closeLogs">✕</button></div><p class="muted">Nhật ký trên website chỉ ghi thao tác tải bộ cài. Kết quả cài đặt chi tiết nằm trong thư mục logs cạnh file cài đặt trên máy tính.</p><div id="logsList" class="logs-list"></div><div class="modal-foot"><button class="btn btn-soft" id="clearLogsBtn">Xóa nhật ký web</button><button class="btn btn-primary" id="closeLogs2">Đóng</button></div></div></dialog>
  <dialog id="errorDetailsDialog" class="modal"><div class="modal-card"><div class="modal-head"><div><div class="eyebrow">CHI TIẾT SỰ CỐ CÀI ĐẶT</div><h2>Các mục cần kiểm tra lại</h2></div><button type="button" class="icon-btn" id="closeErrorDetailsDialog">✕</button></div><p class="muted">Danh sách các ứng dụng gặp lỗi, bị chặn phụ thuộc hoặc quá thời gian trong phiên gần nhất.</p><div id="errorDetailsList" class="error-details-list"></div><div class="modal-foot"><button type="button" class="btn btn-soft" id="errorDetailsRetryBtn">↻ Cài lại các mục lỗi (.cmd)</button><button type="button" class="btn btn-primary" id="closeErrorDetailsDialog2">Đóng</button></div></div></dialog>
  <dialog id="reviewConfirmDialog" class="modal">
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <div class="eyebrow">XÁC NHẬN DANH SÁCH CÀI ĐẶT</div>
          <h2>Danh sách đã chọn — Xem &amp; Bỏ chọn</h2>
        </div>
        <button class="icon-btn" id="closeReviewDialog">✕</button>
      </div>
      <p class="muted">Kiểm tra hoặc bỏ/thêm lại các ứng dụng và font chữ bên dưới trước khi tạo file <b>appssetup_*.cmd</b>.</p>
      <div class="review-stats" id="reviewSummaryStats"></div>
      <div class="review-sections" id="reviewSectionsBody"></div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" id="reviewBackBtn">← Quay lại chọn thêm</button>
        <div class="review-foot-right">
          <button type="button" class="btn btn-soft" id="reviewRestoreBtn" hidden>Khôi phục danh sách ban đầu</button>
          <button type="button" class="btn btn-primary" id="reviewConfirmBtn">Tạo &amp; Tải bộ cài (.cmd) →</button>
        </div>
      </div>
    </div>
  </dialog>
  <dialog id="downloadDialog" class="modal"><div class="modal-card"><div class="modal-head"><div><div class="eyebrow">1-CLICK INSTALLER READY</div><h2 id="downloadTitle">Đã tải bộ cài .cmd</h2></div><button class="icon-btn" id="closeDownload">✕</button></div><div class="oneclick-box"><div class="download-file oneclick-main"><span class="file-icon cmd">CMD</span><div><b id="downloadFileName">appssetup_*.cmd</b><small id="downloadCountLabel">Gồm 0 ứng dụng · Chỉ cần mở là chạy ngay</small></div><button class="btn btn-primary" id="cmdRedownloadBtn">Tải lại (.cmd)</button></div><div class="dialog-font-row"><div class="dialog-font-info"><b>Font chữ tiếng Việt</b><small id="dialogFontSummary">Chưa kèm font tiếng Việt</small></div><label class="font-switch" for="dialogFontSwitch"><input type="checkbox" id="dialogFontSwitch" role="switch" /><span class="font-switch-track" aria-hidden="true"><span></span></span><span class="font-switch-label" id="dialogFontSwitchLabel">Cài Font</span></label></div><div class="oneclick-steps"><div><span>1</span><p>Mở thư mục <b>Downloads</b> (Tải xuống) trên Windows.</p></div><div><span>2</span><p><b>Nhấn đúp</b> vào file <b id="downloadStepFileName">appssetup_*.cmd</b> để bắt đầu cài đặt tự động.</p></div><div><span>3</span><p>Giữ tab này mở nếu muốn xem thanh tiến trình và thông báo trạng thái cài đặt theo thời gian thực.</p></div></div></div><div class="notice warning">Nếu Windows SmartScreen hiện thông báo <i>"Windows protected your PC"</i>, hãy nhấn <b>More info</b> → <b>Run anyway</b>. Khi cài phần mềm, Windows sẽ hỏi quyền Administrator (UAC) 1 lần để tự động cài đặt hàng loạt.</div><details class="advanced-box"><summary>Tùy chọn nâng cao (tải riêng PowerShell .ps1, selection.json &amp; gói cứu hộ)</summary><div class="download-steps"><div class="download-file"><span class="file-icon">PS</span><div><b>Install-HachihiApps.ps1</b><small>PowerShell Runner riêng</small></div><a class="btn btn-soft" id="runnerDirectLink" href="${RUNNER_URL}" download>Tải Runner</a></div><div class="download-file"><span class="file-icon json">{ }</span><div><b>selection.json</b><small id="jsonCountLabel">Danh sách ứng dụng đã chọn</small></div><button class="btn btn-soft" id="selectionDownload">Tải JSON</button></div><div class="download-file" id="downloadRescueRow" hidden><span class="file-icon">ZIP</span><div><b>Gói cứu hộ (Rescue Package)</b><small id="downloadRescueDesc">Dùng khi cần chạy offline hoặc web dự phòng</small></div><div id="downloadRescueLinks" class="rescue-link-group"></div></div></div><div class="command"><code>powershell -ExecutionPolicy Bypass -File .\Install-HachihiApps.ps1</code><button class="copy-btn" id="copyCommand">Sao chép</button></div></details><p class="muted small download-error" id="downloadError" style="display:none"></p><p class="muted small">Không chạy script từ nguồn không rõ. Bạn có thể mở file .cmd bằng Notepad để xem toàn bộ mã trước khi chạy.</p></div></dialog>
`;

function setBasicFontsEnabled(enabled, { syncDefaultPacks = true } = {}) {
  if (!state.catalog) return 0;
  FontManager.setStoredEnabled(enabled);
  if (enabled) {
    state.selected.add(FONT_MASTER_ID);
    const hasAnyFont = FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont;
    if (syncDefaultPacks && !hasAnyFont) {
      return FontManager.applyInstallFontsToggle(state.selected, state.catalog, true, 'default', state.fontRepo);
    }
    return FontManager.getStatus(state.selected, state.catalog, state.fontRepo).selectedCount;
  }
  state.selected.delete(FONT_MASTER_ID);
  FontManager.applyInstallFontsToggle(state.selected, state.catalog, false, 'default', state.fontRepo);
  return 0;
}

const progressPanel = createProgressPanel($('#progressHost'), {
  onPause: () => sendRunnerControl('pause'),
  onResume: () => sendRunnerControl('resume'),
  onStop: () => stopActiveQueue(),
  onStopApp: (appId) => sendRunnerControl('stop_app', { appId }),
  onRetryFailed: () => retryQueueSubset('failed'),
  onResumePending: () => retryQueueSubset('pending'),
  onOpenLogs: () => sendRunnerControl('open_logs'),
  onShowErrors: () => openErrorDetailsModal(),
  onExportTxt: () => exportQueueReport('txt'),
  onExportHtml: () => exportQueueReport('html')
});

const analyticsDashboard = createAnalyticsDashboard($('#dashboardHost'), {
  onClearHistory: () => {
    clearQueueOutcomeSnapshot();
    renderProgressPanel();
    showToast({ type: 'info', title: 'Đã xóa thống kê cục bộ', duration: 2500 });
  },
  onExportCsv: ({ filename, rowsCount, sessionsCount }) => {
    showToast({
      type: 'success',
      title: `Đã xuất ${filename}`,
      message: `${sessionsCount} phiên · ${rowsCount} dòng lịch sử cài đặt.`,
      duration: 3400
    });
  },
  onSelectTopApps: (ids) => {
    if (!state.catalog) return;
    const validIds = new Set(state.catalog.apps.filter((a) => a.enabled).map((a) => a.id));
    let added = 0;
    let addedFont = false;
    for (const id of ids) {
      if (validIds.has(id)) {
        state.selected.add(id);
        added++;
        if (state.catalog.apps.find((a) => a.id === id)?.type === 'font') addedFont = true;
      }
    }
    if (addedFont) {
      state.selected.add(FONT_MASTER_ID);
      FontManager.setStoredEnabled(true);
    }
    renderCategories();
    renderApps();
    renderSelection();
    showToast({ type: 'success', title: `Đã chọn ${added} ứng dụng hay dùng nhất`, duration: 2800 });
  }
});

createFaqSection($('#faqHost'), {
  onOpenSupport: () => $('#supportDialog')?.showModal()
});

function saveLog(action, detail) {
  state.logs.unshift({ time: new Date().toLocaleString('vi-VN'), action, detail });
  state.logs = state.logs.slice(0, 30);
  try {
    localStorage.setItem('hch-logs', JSON.stringify(state.logs));
  } catch {}
}
function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function notifyAppOutcome(app) {
  if (app.status === 'success') {
    showToast({
      type: 'success',
      title: `Cài xong: ${app.name}`,
      message: app.message || 'Ứng dụng đã được cài đặt thành công.'
    });
  } else if (app.status === 'success_with_warning') {
    showToast({
      type: 'warning',
      title: `Đã cài (có lưu ý): ${app.name}`,
      message: app.message || 'Đã cài xong nhưng có lưu ý cần kiểm tra thêm.',
      duration: 5000
    });
  } else if (app.status === 'reboot_required') {
    showToast({
      type: 'warning',
      title: `Cần khởi động lại: ${app.name}`,
      message: app.message || 'Đã cài xong, cần khởi động lại Windows để hoàn tất.',
      duration: 5500
    });
  } else if (app.status === 'failed' || app.status === 'blocked' || app.status === 'timed_out') {
    showToast({
      type: 'error',
      title: app.status === 'blocked' ? `Bị chặn: ${app.name}` : app.status === 'timed_out' ? `Quá thời gian: ${app.name}` : `Cài thất bại: ${app.name}`,
      message: app.message || 'Không thể hoàn tất cài đặt ứng dụng này.',
      duration: 6500
    });
  } else if (app.status === 'skipped' || app.status === 'already_installed') {
    showToast({
      type: 'info',
      title: `Đã có sẵn: ${app.name}`,
      message: app.message || 'Ứng dụng đã có sẵn trên máy.',
      duration: 3200
    });
  }
}

function notifyQueueFinished(apps, prefix = 'Hoàn tất hàng đợi cài đặt') {
  const success = apps.filter((a) => ['success', 'success_with_warning', 'reboot_required'].includes(a.status)).length;
  const skipped = apps.filter((a) => a.status === 'skipped' || a.status === 'already_installed').length;
  const cancelled = apps.filter((a) => a.status === 'cancelled').length;
  const failed = apps.filter((a) => ['failed', 'blocked', 'timed_out', 'network_error', 'manual_required'].includes(a.status)).length;
  const parts = [`${success} thành công`, `${skipped} đã có sẵn`];
  if (cancelled > 0) parts.push(`${cancelled} đã hủy`);
  parts.push(`${failed} lỗi`);
  showToast({
    type: failed > 0 || cancelled > 0 ? 'warning' : 'success',
    title: prefix,
    message: parts.join(' · '),
    duration: 5500
  });
}

function renderProgressPanel() {
  queueState.hasStoredReport = hasStoredReportData();
  progressPanel.render(queueState);
}

function getAppDisplaySub(app) {
  if (!app) return '';
  if (app.type === 'font') return 'Font';
  if (app.type === 'windows_feature' || app.install_method === 'windows_feature') {
    return app.featureName || 'Windows Feature';
  }
  if (app.type === 'multi_source_download' || app.install_method === 'multi_source_download') {
    return app.version ? `ZIP v${app.version}` : 'ZIP (GitHub/Drive)';
  }
  return app.packageId || 'WinGet';
}

function syncIdleQueueWithSelection() {
  if (!state.catalog || queueState.isActive) return;
  if (queueState.mode !== 'idle' && queueState.mode !== 'waiting') return;
  const apps = state.catalog.apps
    .filter((a) => state.selected.has(a.id) && a.type !== 'font-group')
    .map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      packageId: a.packageId || '',
      sub: getAppDisplaySub(a),
      status: 'pending',
      message: 'Đang chờ'
    }));
  queueState.apps = apps;
  queueState.currentName = '';
  renderProgressPanel();
}

function stopLivePolling() {
  if (livePollTimer) {
    clearInterval(livePollTimer);
    livePollTimer = null;
  }
}

async function sendRunnerControl(action, extra = {}) {
  if (!queueState.bridgeToken) {
    showToast({
      type: 'warning',
      title: 'Chưa có phiên Runner đang chạy',
      message: 'Hãy mở file appssetup_*.cmd trên Windows để kết nối điều khiển hai chiều.'
    });
    return false;
  }

  try {
    if (action === 'pause') {
      queueState.controlState = 'pausing';
      renderProgressPanel();
    } else if (action === 'stop') {
      queueState.controlState = 'stopping';
      queueState.stopReason = 'Người dùng bấm Dừng trên trình duyệt';
      renderProgressPanel();
    }

    const res = await fetch(LIVE_CONTROL_URL, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'X-Hachihi-Token': queueState.bridgeToken
      },
      body: JSON.stringify({ action, ...extra })
    });

    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    if (action === 'pause') {
      showToast({
        type: 'info',
        title: 'Đã gửi lệnh Tạm dừng tới Runner',
        message: 'Các luồng đang chạy sẽ hoàn tất an toàn trước khi hàng đợi dừng nhận app mới.',
        duration: 3800
      });
    } else if (action === 'resume') {
      showToast({
        type: 'success',
        title: 'Đã gửi lệnh Tiếp tục',
        message: 'Runner Windows đang tiếp tục cài đặt các ứng dụng còn lại.',
        duration: 3000
      });
    } else if (action === 'stop_app') {
      showToast({
        type: 'warning',
        title: 'Đã yêu cầu dừng riêng 1 luồng',
        message: 'Các luồng đang chạy khác vẫn tiếp tục độc lập.',
        duration: 3200
      });
    } else if (action === 'open_logs') {
      showToast({
        type: 'info',
        title: 'Đã yêu cầu mở thư mục Log trên Windows',
        message: 'Kiểm tra cửa sổ File Explorer vừa mở trên máy tính của bạn.',
        duration: 3200
      });
    }

    await pollLiveRunnerOnce(false);
    return true;
  } catch (err) {
    if (action === 'stop') {
      stopLivePolling();
      clearActiveLiveSession();
      queueState.isActive = false;
      queueState.bridgeReconnecting = false;
      queueState.controlState = 'disconnected';
      queueState.apps = queueState.apps.map((a) =>
        ['running', 'downloading', 'verifying', 'extracting', 'installing', 'retry_waiting', 'pending', 'queued', 'waiting_dependency', 'waiting_lock'].includes(a.status)
          ? { ...a, status: 'cancelled', message: 'Không liên lạc được Runner CMD — đã đánh dấu dừng trên web' }
          : a
      );
      saveQueueOutcomeSnapshot(queueState);
      renderProgressPanel();
      showToast({
        type: 'warning',
        title: 'Không kết nối được Runner CMD',
        message: 'Có thể cửa sổ Runner đã đóng trước đó; đã dừng theo dõi trên trình duyệt.',
        duration: 4500
      });
      return false;
    }

    showToast({
      type: 'error',
      title: 'Không gửi được lệnh tới Runner',
      message: err?.message || 'Runner không phản hồi trên cổng 47832.',
      duration: 4200
    });
    return false;
  }
}

async function stopActiveQueue() {
  if (queueState.mode === 'live' && queueState.isActive) {
    await sendRunnerControl('stop');
    return;
  }

  stopLivePolling();
  clearActiveLiveSession();
  queueState.isActive = false;
  queueState.controlState = 'idle';
  queueState.stopReason = '';
  if (queueState.mode === 'waiting') {
    queueState.mode = 'idle';
  }
  syncIdleQueueWithSelection();
  showToast({ type: 'info', title: 'Đã hủy chờ phiên .cmd', message: 'Đã dừng chờ kết nối từ bộ cài vừa tải.' });
}

function finalizeDisconnectedLiveSession() {
  stopLivePolling();
  clearActiveLiveSession();
  queueState.isActive = false;
  queueState.bridgeReconnecting = false;
  queueState.controlState = 'disconnected';
  queueState.currentName = '';
  queueState.apps = queueState.apps.map((a) =>
    ['running', 'downloading', 'verifying', 'extracting', 'installing', 'retry_waiting', 'pending', 'queued', 'waiting_dependency', 'waiting_lock'].includes(a.status)
      ? { ...a, status: 'cancelled', message: 'Cửa sổ Runner CMD đã đóng trước khi hoàn tất' }
      : a
  );
  saveQueueOutcomeSnapshot(queueState);
  renderProgressPanel();
  showToast({
    type: 'warning',
    title: 'Runner CMD đã đóng',
    message: 'Cửa sổ PowerShell Runner không còn chạy; các mục đã cài xong vẫn được giữ nguyên.',
    duration: 5000
  });
}

async function pollLiveRunnerOnce(manualCheck = false) {
  if (!queueState.bridgeToken) {
    if (manualCheck) {
      showToast({
        type: 'warning',
        title: 'Chưa có phiên Runner',
        message: 'Hãy tải và mở file appssetup_*.cmd từ phiên này để xác thực kết nối Runner.',
        duration: 4500
      });
    }
    return;
  }
  try {
    const res = await fetch(`${LIVE_BRIDGE_URL}?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'X-Hachihi-Token': queueState.bridgeToken }
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error(`AUTH_${res.status}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    if (!payload || !Array.isArray(payload.apps)) return;

    liveMissCount = 0;
    queueState.bridgeReconnecting = false;
    const rawStatus = String(payload.status || payload.controlState || 'running').toLowerCase();
    const isTerminal = ['completed', 'failed', 'stopped'].includes(rawStatus);

    queueState.mode = 'live';
    queueState.isActive = !isTerminal;
    queueState.controlState = rawStatus;
    queueState.stopReason = payload.stopReason || '';
    queueState.currentName = payload.currentName || '';
    queueState.activeWorkersCount = Number(payload.activeWorkersCount) || 0;
    queueState.maxWorkers = Number(payload.maxWorkers) || state.runnerConfig?.scheduler?.max_workers || 3;
    if (payload.preflight) queueState.preflight = payload.preflight;
    if (payload.sessionId) queueState.sessionId = payload.sessionId;
    queueState.apps = payload.apps.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      packageId: a.packageId || '',
      sub: a.sub || getAppDisplaySub(a),
      status: String(a.status || 'pending').toLowerCase(),
      message: a.message || '',
      source: a.source || '',
      bytesDownloaded: Number(a.bytesDownloaded) || 0,
      totalBytes: Number(a.totalBytes) || 0,
      retryCount: Number(a.retryCount) || 0
    }));

    saveQueueOutcomeSnapshot(queueState);
    if (!isTerminal) {
      saveActiveLiveSession({
        sessionId: queueState.sessionId,
        bridgeToken: queueState.bridgeToken,
        mode: 'live',
        apps: queueState.apps
      });
    }

    for (const app of queueState.apps) {
      const prev = lastNotifiedStatuses.get(app.id);
      if (
        prev !== app.status &&
        ['success', 'success_with_warning', 'reboot_required', 'skipped', 'already_installed', 'failed', 'blocked', 'timed_out'].includes(app.status)
      ) {
        lastNotifiedStatuses.set(app.id, app.status);
        notifyAppOutcome(app);
      }
    }

    renderProgressPanel();

    if (isTerminal) {
      stopLivePolling();
      clearActiveLiveSession();
      queueState.isActive = false;
      queueState.bridgeReconnecting = false;
      saveQueueOutcomeSnapshot(queueState);
      if (!completedNotified) {
        completedNotified = true;
        InstallHistoryStore.recordSession({
          sessionId: payload.sessionId || queueState.sessionId || `live-${Date.now()}`,
          source: 'live',
          apps: queueState.apps
        });
        analyticsDashboard.render();
        notifyQueueFinished(
          queueState.apps,
          rawStatus === 'stopped' ? 'Runner Windows đã dừng an toàn' : 'Runner Windows đã hoàn tất'
        );
      }
      renderProgressPanel();
    }
  } catch (err) {
    if (queueState.mode === 'live' && queueState.isActive) {
      liveMissCount++;
      if (liveMissCount < 6) {
        queueState.bridgeReconnecting = true;
        renderProgressPanel();
      } else {
        finalizeDisconnectedLiveSession();
        return;
      }
    }
    if (manualCheck) {
      const authError = err && typeof err.message === 'string' && err.message.startsWith('AUTH_');
      showToast({
        type: 'warning',
        title: authError ? 'Phiên Runner không khớp token' : 'Chưa kết nối được Runner Windows',
        message: authError
          ? 'Hãy mở đúng file appssetup_*.cmd vừa tải ở phiên trình duyệt này.'
          : 'Hãy đảm bảo file appssetup_*.cmd đang chạy trên Windows (cổng 47832).',
        duration: 5000
      });
    }
  }
}

function startLivePolling(manual = false) {
  stopLivePolling();
  liveMissCount = 0;
  if (manual) {
    lastNotifiedStatuses = new Map();
    completedNotified = false;
  }
  pollLiveRunnerOnce(manual);
  livePollTimer = setInterval(() => pollLiveRunnerOnce(false), 900);
}

function resolveReportSource() {
  const modeMap = {
    idle: 'Chờ cài đặt',
    waiting: 'Chờ mở bộ cài .cmd',
    cmd: 'Đã đóng gói (.cmd)',
    live: 'Đồng bộ trực tiếp Windows',
    demo: 'Chạy thử mô phỏng',
    summary: 'Nạp từ file nhật ký JSON'
  };

  if (queueState.apps.length && (hasOutcomeApps(queueState.apps) || ['live', 'demo', 'summary'].includes(queueState.mode))) {
    return {
      apps: queueState.apps,
      sessionId: queueState.sessionId || 'local-session',
      modeLabel: modeMap[queueState.mode] || queueState.mode || 'Sẵn sàng'
    };
  }

  const savedSnapshot = loadQueueOutcomeSnapshot();
  if (savedSnapshot?.apps?.length && (hasOutcomeApps(savedSnapshot.apps) || !queueState.apps.length)) {
    return {
      apps: savedSnapshot.apps,
      sessionId: savedSnapshot.sessionId || 'local-session',
      modeLabel: `${modeMap[savedSnapshot.mode] || savedSnapshot.mode || 'Đã lưu cục bộ'} (lưu cục bộ)`
    };
  }

  const storedSession = InstallHistoryStore.getLatestOutcomeSession();
  if (storedSession?.apps?.length && (hasOutcomeApps(storedSession.apps) || !queueState.apps.length)) {
    const catalogById = new Map((state.catalog?.apps || []).map((a) => [a.id, a]));
    return {
      apps: storedSession.apps.map((a) => {
        const catItem = catalogById.get(a.id);
        const type = a.type || catItem?.type || 'winget';
        const packageId = a.packageId || catItem?.packageId || '';
        return {
          id: a.id,
          name: a.name,
          type,
          packageId,
          sub: a.sub || (type === 'font' ? 'Font' : packageId || ''),
          status: a.status || 'pending',
          message: a.message || ''
        };
      }),
      sessionId: storedSession.sessionId || 'local-history',
      modeLabel: `${modeMap[storedSession.source] || storedSession.source || 'Lịch sử cục bộ'} (lưu cục bộ)`
    };
  }

  return {
    apps: queueState.apps || [],
    sessionId: queueState.sessionId || 'local-session',
    modeLabel: modeMap[queueState.mode] || queueState.mode || 'Sẵn sàng'
  };
}

function exportQueueReport(format = 'txt') {
  const reportData = resolveReportSource();
  if (!reportData.apps.length) {
    showToast({
      type: 'warning',
      title: 'Chưa có dữ liệu báo cáo',
      message: 'Hãy chọn phần mềm, chạy thử hoặc nạp nhật ký trước khi xuất báo cáo.'
    });
    return;
  }

  try {
    const isHtml = format === 'html';
    const { filename, counts } = isHtml ? exportHtmlReport(reportData) : exportTxtReport(reportData);
    saveLog(isHtml ? 'Xuất báo cáo HTML' : 'Xuất báo cáo TXT', `${filename} (${counts.total} mục)`);
    showToast({
      type: 'success',
      title: `Đã xuất ${filename}`,
      message: `Báo cáo ${isHtml ? 'HTML' : 'TXT'} gồm ${counts.total} mục đã được tải xuống.`,
      duration: 3200
    });
  } catch (err) {
    showToast({
      type: 'error',
      title: 'Không xuất được báo cáo',
      message: err?.message || 'Trình duyệt đã chặn thao tác tạo tệp tải xuống.'
    });
  }
}

function openErrorDetailsModal() {
  const issueStatuses = new Set(['failed', 'network_error', 'cancelled', 'blocked', 'timed_out', 'manual_required']);
  const issueApps = (queueState.apps || []).filter((a) => issueStatuses.has(a.status));
  const listEl = $('#errorDetailsList');
  if (!listEl) return;
  listEl.innerHTML = issueApps.length
    ? issueApps
        .map(
          (app) => `
          <div class="error-detail-row">
            <div class="error-detail-head">
              <b>${escapeHtml(app.name)}</b>
              <span class="queue-status-pill is-${escapeHtml(app.status)}">${escapeHtml(app.status)}</span>
            </div>
            <p>${escapeHtml(app.message || 'Không hoàn tất cài đặt.')}</p>
            ${app.packageId ? `<small>Mã gói: <code>${escapeHtml(app.packageId)}</code></small>` : ''}
          </div>
        `
        )
        .join('')
    : '<div class="empty">Không có mục lỗi nào trong hàng đợi hiện tại.</div>';
  const retryBtn = $('#errorDetailsRetryBtn');
  if (retryBtn) retryBtn.hidden = issueApps.length === 0;
  $('#errorDetailsDialog')?.showModal();
}

async function retryQueueSubset(mode = 'failed') {
  if (!state.catalog || !queueState.apps.length) return;
  const issueStatuses = new Set(['failed', 'network_error', 'cancelled', 'blocked', 'timed_out', 'manual_required']);
  const targetItems = queueState.apps.filter((a) =>
    mode === 'failed' ? issueStatuses.has(a.status) : a.status === 'pending' || issueStatuses.has(a.status)
  );
  if (!targetItems.length) {
    showToast({ type: 'info', title: 'Không có mục cần cài lại', duration: 2600 });
    return;
  }
  const catalogById = new Map(state.catalog.apps.filter((a) => a.enabled && a.type !== 'font-group').map((a) => [a.id, a]));
  const matchedIds = targetItems.map((t) => t.id).filter((id) => catalogById.has(id));
  if (!matchedIds.length) {
    showToast({ type: 'warning', title: 'Không khớp danh mục hiện tại', message: 'Các mục này không còn trong danh mục khả dụng.', duration: 3500 });
    return;
  }
  state.selected = new Set(matchedIds);
  const hasFont = matchedIds.some((id) => catalogById.get(id)?.type === 'font');
  if (hasFont) {
    state.selected.add(FONT_MASTER_ID);
    FontManager.setStoredEnabled(true);
  } else {
    FontManager.setStoredEnabled(false);
  }
  renderCategories();
  renderApps();
  renderSelection();
  await triggerOneClickDownload();
  $('#downloadDialog')?.showModal();
}

function normalizeSearchText(v = '') {
  return String(v)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function isAppRecommended(app) {
  return Boolean(app && (app.recommended || app.defaultSelected));
}

function getVisibleApps() {
  if (!state.catalog) return [];
  let apps;
  if (state.category === 'fonts') {
    apps = state.catalog.apps.filter((a) => a.enabled && a.type === 'font');
  } else if (state.category === 'all') {
    apps = state.catalog.apps.filter((a) => a.enabled && a.type !== 'font');
  } else {
    apps = state.catalog.apps.filter(
      (a) => a.enabled && a.type !== 'font' && a.type !== 'font-group' && a.category === state.category
    );
  }
  if (state.search && state.search.trim()) {
    const rawQ = state.search.trim().toLowerCase();
    const normQ = normalizeSearchText(rawQ);
    const fontPacks = FontManager.getFontPacks(state.catalog, state.fontRepo);
    const titleScore = (a) => {
      const nameRaw = String(a.name || '').toLowerCase();
      const nameNorm = normalizeSearchText(nameRaw);
      if (nameRaw.startsWith(rawQ) || nameNorm.startsWith(normQ)) return 3;
      if (nameRaw.includes(rawQ) || nameNorm.includes(normQ)) return 2;
      return 1;
    };
    apps = apps
      .filter((a) => {
        const cat = state.catalog.categories.find((c) => c.id === a.category);
        const extraFonts =
          a.id === FONT_MASTER_ID
            ? fontPacks.flatMap((p) => [p.name, p.shortName, p.subtitle, p.description, ...(p.tags || [])])
            : [];
        const haystack = [
          a.name,
          a.description,
          a.packageId,
          a.category,
          a.type,
          cat?.name,
          cat?.description,
          ...(a.tags || []),
          ...extraFonts
        ]
          .filter(Boolean)
          .join(' ');
        return haystack.toLowerCase().includes(rawQ) || normalizeSearchText(haystack).includes(normQ);
      })
      .sort((a, b) => titleScore(b) - titleScore(a));
  }
  return apps;
}

function updateCategoryCheckControls(visibleApps = getVisibleApps()) {
  const selectAllEl = $('#catSelectAllCheck');
  const recommendEl = $('#catRecommendCheck');
  if (!selectAllEl || !recommendEl) return;

  const total = visibleApps.length;
  const selectedInView = visibleApps.filter((a) => state.selected.has(a.id)).length;
  const recApps = visibleApps.filter(isAppRecommended);
  const recSelected = recApps.filter((a) => state.selected.has(a.id)).length;

  selectAllEl.disabled = total === 0;
  recommendEl.disabled = recApps.length === 0;

  selectAllEl.checked = total > 0 && selectedInView === total;
  selectAllEl.indeterminate = selectedInView > 0 && selectedInView < total;

  recommendEl.checked = recApps.length > 0 && recSelected === recApps.length;
  recommendEl.indeterminate = recSelected > 0 && recSelected < recApps.length;
}

const SHORT_CATEGORY_NAMES = {
  browser: 'Trình duyệt',
  communication: 'Liên lạc - Họp',
  vietnamese: 'Văn phòng - Tiếng Việt',
  cloud: 'Đám mây - Chia sẻ',
  utilities: 'Tiện ích',
  media: 'Đa phương tiện',
  runtime: 'Runtime (.NET/VC++)',
  developer: 'Lập trình',
  fonts: 'Font chữ'
};

function getAppLicenseInfo(app) {
  const raw = String(app?.license || 'Free').trim().toLowerCase();
  if (raw === 'open source' || raw === 'opensource' || raw === 'oss') {
    return { label: 'Open Source', kind: 'open-source' };
  }
  if (raw === 'freemium') {
    return { label: 'Freemium', kind: 'freemium' };
  }
  return { label: 'Free', kind: 'free' };
}

function getAppSizeMb(app) {
  if (!app) return 0;
  if (app.type === 'font-group' && state.catalog) {
    const packs = FontManager.getFontPacks(state.catalog, state.fontRepo);
    const chosenPacks = packs.filter((p) => state.selected.has(p.id));
    const activePacks = chosenPacks.length ? chosenPacks : packs.filter((p) => p.defaultSelected);
    return activePacks.reduce((sum, p) => sum + (Number(p.sizeMb) || 0), 0);
  }
  const n = Number(app.sizeMb);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function formatFileSizeMb(mb) {
  const val = Number(mb) || 0;
  if (val <= 0) return '0 MB';
  if (val < 10) return `${val.toFixed(1).replace(/\.0$/, '')} MB`;
  if (val < 1024) return `${Math.round(val)} MB`;
  return `${(val / 1024).toFixed(2).replace(/\.?0+$/, '')} GB`;
}

function getAppSourceInfo(app) {
  if (app.sourceType === 'fallback' || app.type === 'manual') {
    return { label: 'Dự phòng', detail: 'Hỗ trợ cài thủ công', kind: 'fallback' };
  }
  if (app.type === 'winget') {
    return { label: 'Winget', detail: 'Tự động hoàn toàn', kind: 'winget' };
  }
  if (app.type === 'multi_source_download' || app.install_method === 'multi_source_download') {
    return { label: 'ZIP đa nguồn', detail: 'GitHub / Google Drive', kind: 'direct' };
  }
  if (app.type === 'windows_feature' || app.install_method === 'windows_feature') {
    return { label: 'Windows Feature', detail: 'Bật tự động qua DISM', kind: 'direct' };
  }
  if (app.type === 'font') {
    const isZip = /\.zip($|\?)/i.test(app.downloadUrl || '');
    return {
      label: isZip ? 'Tải trực tiếp (ZIP)' : 'Tải trực tiếp',
      detail: 'Cài font tự động',
      kind: 'direct'
    };
  }
  return { label: 'Tải trực tiếp', detail: 'Tự động', kind: 'direct' };
}

function renderCategories() {
  const installableAll = state.catalog.apps.filter((a) => a.enabled && a.type !== 'font-group');
  const cats = [
    { id: 'all', name: 'Tất cả mục', shortName: 'Tất cả', icon: '⊞' },
    ...state.catalog.categories.map((c) => ({
      ...c,
      shortName: SHORT_CATEGORY_NAMES[c.id] || c.name
    }))
  ];
  const getCatApps = (c) =>
    c.id === 'all'
      ? installableAll
      : c.id === 'fonts'
        ? installableAll.filter((a) => a.type === 'font')
        : installableAll.filter((a) => a.type !== 'font' && a.category === c.id);

  $('#categoryNav').innerHTML = cats
    .map((c) => {
      const catApps = getCatApps(c);
      const selectedCount = catApps.filter((a) => state.selected.has(a.id)).length;
      const active = state.category === c.id;
      return `
        <button type="button" role="tab" aria-selected="${active}" class="cat-item ${active ? 'active' : ''}" data-category="${escapeHtml(c.id)}">
          <span class="cat-item-icon" aria-hidden="true">${escapeHtml(c.icon || '▣')}</span>
          <span class="cat-item-name">${escapeHtml(c.name)}</span>
          <span class="cat-item-count">${selectedCount}/${catApps.length}</span>
        </button>
      `;
    })
    .join('');

  const topBarEl = $('#topCategoryBar');
  if (topBarEl) {
    topBarEl.innerHTML = cats
      .map((c) => {
        const catApps = getCatApps(c);
        const active = state.category === c.id;
        return `
          <button type="button" role="tab" aria-selected="${active}" class="top-cat-btn ${active ? 'active' : ''}" data-category="${escapeHtml(c.id)}">
            <span class="top-cat-label">${escapeHtml(c.shortName)}</span>
            <span class="top-cat-count">${catApps.length}</span>
          </button>
        `;
      })
      .join('');
  }

  document.querySelectorAll('#categoryNav [data-category], #topCategoryBar [data-category]').forEach((b) =>
    b.addEventListener('click', () => {
      state.category = b.dataset.category;
      renderCategories();
      renderApps();
    })
  );
}

function updateViewButtons() {
  document.querySelectorAll('[data-view-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.viewMode === state.viewMode);
  });
}

function updatePresetButtons() {
  const currentSelectedIds = new Set([...state.selected]);
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    const preset = ROLE_PRESETS.find((p) => p.id === btn.dataset.preset);
    if (!preset || !state.catalog) {
      btn.classList.remove('active');
      return;
    }
    const validIds = preset.ids.filter((id) => state.catalog.apps.some((a) => a.id === id && a.enabled));
    const exactMatch =
      validIds.length > 0 &&
      currentSelectedIds.size === validIds.length &&
      validIds.every((id) => currentSelectedIds.has(id));
    btn.classList.toggle('active', exactMatch);
  });
}

function renderApps() {
  const apps = getVisibleApps();
  const fontPacks = FontManager.getFontPacks(state.catalog, state.fontRepo);
  const hasMasterRow = apps.some((a) => a.id === FONT_MASTER_ID);
  const softwareInView = apps.filter((a) => a.type !== 'font' && a.type !== 'font-group').length;
  const fontsInView = apps.filter((a) => a.type === 'font').length;
  if (state.category === 'fonts') {
    $('#resultCount').textContent = `${fontsInView} bộ font`;
  } else if (hasMasterRow) {
    $('#resultCount').textContent = `${softwareInView} phần mềm · ${fontPacks.length} bộ font`;
  } else {
    $('#resultCount').textContent = `${apps.length} phần mềm`;
  }
  const hasQuery = Boolean(state.search && state.search.trim());
  const searchCountEl = $('#searchResultCount');
  const searchClearEl = $('#searchClearBtn');
  const topSearchKbdEl = $('#topSearchKbdHint');
  if (searchCountEl && searchClearEl) {
    searchCountEl.hidden = !hasQuery;
    searchClearEl.hidden = !hasQuery;
    if (topSearchKbdEl) topSearchKbdEl.hidden = hasQuery;
    if (hasQuery) searchCountEl.textContent = `${apps.length}`;
  }
  const inlineCountEl = $('#inlineSearchCount');
  const inlineClearEl = $('#inlineSearchClearBtn');
  const inlineSearchKbdEl = $('#inlineSearchKbdHint');
  if (inlineCountEl && inlineClearEl) {
    inlineCountEl.hidden = !hasQuery;
    inlineClearEl.hidden = !hasQuery;
    if (inlineSearchKbdEl) inlineSearchKbdEl.hidden = hasQuery;
    if (hasQuery) inlineCountEl.textContent = `${apps.length}`;
  }
  updateCategoryCheckControls(apps);
  updateViewButtons();
  updatePresetButtons();

  const gridEl = $('#appGrid');
  gridEl.className = `app-grid ${state.viewMode === 'list' ? 'is-table' : ''}`;

  if (!apps.length) {
    gridEl.innerHTML = `
      <div class="empty">
        <div>Không tìm thấy ứng dụng phù hợp với từ khóa hoặc bộ lọc hiện tại.</div>
        <button type="button" class="btn btn-soft empty-reset-btn" id="resetFiltersBtn">Xem tất cả phần mềm</button>
      </div>
    `;
    $('#resetFiltersBtn')?.addEventListener('click', () => {
      state.category = 'all';
      renderCategories();
      setSearchQuery('');
    });
    return;
  }

  const showPkgId = Boolean(appOptions.showPackageId);
  const renderFontChildChips = () =>
    fontPacks
      .map((pack) => {
        const packChecked = state.selected.has(pack.id);
        return `
          <label class="font-child-chip ${packChecked ? 'is-checked' : ''}" title="${escapeHtml(pack.subtitle || pack.description || '')}">
            <input type="checkbox" data-font-child="${escapeHtml(pack.id)}" ${packChecked ? 'checked' : ''} />
            <span class="font-child-box" aria-hidden="true">✓</span>
            <span class="font-child-name">${escapeHtml(pack.shortName || pack.name)}</span>
          </label>
        `;
      })
      .join('');

  if (state.viewMode === 'list') {
    const allChecked = apps.every((a) => state.selected.has(a.id));
    const subrowColspan = showPkgId ? 7 : 6;
    gridEl.innerHTML = `
      <div class="excel-table-wrap">
        <table class="excel-table">
          <thead>
            <tr>
              <th class="col-check"><input type="checkbox" id="excelHeaderCheck" title="Chọn hết / Bỏ hết" aria-label="Chọn tất cả phần mềm đang hiển thị" ${allChecked ? 'checked' : ''} /></th>
              <th class="col-idx">#</th>
              <th class="col-name">Tên ứng dụng / Font</th>
              <th class="col-license">Giấy phép</th>
              <th class="col-size">Dung lượng</th>
              <th class="col-cat">Danh mục</th>
              ${showPkgId ? '<th class="col-id">Mã gói / Loại</th>' : ''}
              <th class="col-rec">Gợi ý</th>
              <th class="col-desc">Mô tả</th>
            </tr>
          </thead>
          <tbody>
            ${apps
              .map((a, idx) => {
                const cat = state.catalog.categories.find((c) => c.id === a.category);
                const chosen = state.selected.has(a.id);
                const rec = isAppRecommended(a);
                const license = getAppLicenseInfo(a);
                const sizeMb = getAppSizeMb(a);
                const sizeText = sizeMb > 0 ? `~${formatFileSizeMb(sizeMb)}` : '—';
                const pkgOrType = a.type === 'font-group' ? 'Nhóm Font' : getAppDisplaySub(a);
                const rowHoverTitle = a.type === 'winget' && a.packageId ? `${a.name} (${a.packageId})` : a.name;
                const rowHtml = `
                  <tr class="excel-row ${chosen ? 'chosen' : ''}" data-card="${escapeHtml(a.id)}">
                    <td class="col-check"><input type="checkbox" data-app="${escapeHtml(a.id)}" aria-label="Chọn ${escapeHtml(a.name)}" ${chosen ? 'checked' : ''} /></td>
                    <td class="col-idx">${idx + 1}</td>
                    <td class="col-name" title="${escapeHtml(rowHoverTitle)}"><span class="excel-app-icon" aria-hidden="true">${escapeHtml(cat?.icon || '▣')}</span><b>${escapeHtml(a.name)}</b></td>
                    <td class="col-license"><span class="license-status is-${license.kind}">${escapeHtml(license.label)}</span></td>
                    <td class="col-size">${escapeHtml(sizeText)}</td>
                    <td class="col-cat">${escapeHtml(SHORT_CATEGORY_NAMES[a.category] || cat?.name || 'Khác')}</td>
                    ${showPkgId ? `<td class="col-id"><code>${escapeHtml(pkgOrType)}</code></td>` : ''}
                    <td class="col-rec">${rec ? '<span class="rec-badge">★ Khuyên dùng</span>' : '<span class="muted-dash">—</span>'}</td>
                    <td class="col-desc" title="${escapeHtml(a.description || '')}">${escapeHtml(a.description || '')}</td>
                  </tr>
                `;
                if (a.id === FONT_MASTER_ID && chosen) {
                  return `${rowHtml}
                    <tr class="excel-subrow" data-font-subrow="true">
                      <td class="col-check"></td>
                      <td class="col-idx subrow-branch" aria-hidden="true">↳</td>
                      <td colspan="${subrowColspan}" class="col-subrow-cell">
                        <div class="font-children-inline" role="group" aria-label="Tùy chọn bộ font cơ bản">
                          <span class="font-children-label">Gói font:</span>
                          <div class="font-children-list">${renderFontChildChips()}</div>
                        </div>
                      </td>
                    </tr>
                  `;
                }
                return rowHtml;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    const headerCheck = $('#excelHeaderCheck');
    if (headerCheck) {
      const selectedCount = apps.filter((a) => state.selected.has(a.id)).length;
      headerCheck.indeterminate = selectedCount > 0 && selectedCount < apps.length;
      headerCheck.addEventListener('change', () => {
        const hadMaster = state.selected.has(FONT_MASTER_ID);
        let pickedFont = false;
        for (const a of apps) {
          if (headerCheck.checked) {
            state.selected.add(a.id);
            if (a.type === 'font') pickedFont = true;
          } else {
            state.selected.delete(a.id);
          }
        }
        if (apps.some((a) => a.id === FONT_MASTER_ID)) {
          if (headerCheck.checked && !hadMaster) setBasicFontsEnabled(true, { syncDefaultPacks: true });
          else if (!headerCheck.checked && hadMaster) setBasicFontsEnabled(false);
        } else if (pickedFont) {
          state.selected.add(FONT_MASTER_ID);
          FontManager.setStoredEnabled(true);
        }
        renderCategories();
        renderApps();
        renderSelection();
      });
    }
  } else {
    gridEl.innerHTML = apps
      .map((a) => {
        const cat = state.catalog.categories.find((c) => c.id === a.category);
        const chosen = state.selected.has(a.id);
        const rec = isAppRecommended(a);
        const license = getAppLicenseInfo(a);
        const sizeMb = getAppSizeMb(a);
        const sizeSegment = sizeMb > 0 ? ` · ~${formatFileSizeMb(sizeMb)}` : '';
        const pkgOrType = a.type === 'font-group' ? 'Nhóm Font' : getAppDisplaySub(a);
        const catShort = SHORT_CATEGORY_NAMES[a.category] || cat?.name || 'Khác';
        const cardTitle = a.type === 'winget' && a.packageId ? `${a.name} (${a.packageId})` : a.name;
        const childBlock =
          a.id === FONT_MASTER_ID && chosen
            ? `<div class="card-font-children" role="group" aria-label="Tùy chọn bộ font cơ bản">
                <span class="card-font-branch" aria-hidden="true">↳</span>
                <div class="font-children-list">${renderFontChildChips()}</div>
              </div>`
            : '';
        return `
          <article class="app-card ${chosen ? 'chosen' : ''}" data-card="${escapeHtml(a.id)}">
            <div class="app-card-head">
              <label class="app-select" title="Chọn ${escapeHtml(a.name)}">
                <input type="checkbox" data-app="${escapeHtml(a.id)}" aria-label="Chọn ${escapeHtml(a.name)}" ${chosen ? 'checked' : ''} />
                <span class="checkmark" aria-hidden="true">✓</span>
              </label>
              <div class="app-name" title="${escapeHtml(cardTitle)}"><span class="card-app-icon" aria-hidden="true">${escapeHtml(cat?.icon || '▣')}</span>${escapeHtml(a.name)}</div>
              <span class="license-status is-${license.kind}" title="Giấy phép: ${escapeHtml(license.label)}">${escapeHtml(license.label)}</span>
              <span class="card-picked-mark ${chosen ? 'is-on' : ''}" aria-hidden="true">${chosen ? '✓' : ''}</span>
            </div>
            <div class="app-desc" title="${escapeHtml(a.description || '')}">${escapeHtml(a.description || 'Cài đặt tự động trên Windows')}</div>
            ${childBlock}
            <div class="app-card-foot">
              <div class="app-source-wrap">
                ${showPkgId ? `<code class="card-pkg-code">${escapeHtml(pkgOrType)}</code>` : ''}
                <span class="app-cat-text">${escapeHtml(catShort)}${escapeHtml(sizeSegment)}${rec ? ' · ★ Khuyên dùng' : ''}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join('');
  }

  const syncFontMasterFromPacks = () => {
    const hasAnyFont = FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont;
    if (hasAnyFont) {
      state.selected.add(FONT_MASTER_ID);
      FontManager.setStoredEnabled(true);
    } else {
      state.selected.delete(FONT_MASTER_ID);
      FontManager.setStoredEnabled(false);
    }
  };

  gridEl.querySelectorAll('[data-font-child]').forEach((cb) =>
    cb.addEventListener('change', (e) => {
      e.stopPropagation();
      const fontId = cb.dataset.fontChild;
      if (cb.checked) state.selected.add(fontId);
      else state.selected.delete(fontId);
      syncFontMasterFromPacks();
      renderCategories();
      renderApps();
      renderSelection();
    })
  );

  gridEl.querySelectorAll('[data-app]').forEach((el) =>
    el.addEventListener('change', (e) => {
      e.stopPropagation();
      const id = el.dataset.app;
      if (id === FONT_MASTER_ID) {
        setBasicFontsEnabled(el.checked, { syncDefaultPacks: true });
      } else {
        el.checked ? state.selected.add(id) : state.selected.delete(id);
        if (state.catalog.apps.find((a) => a.id === id)?.type === 'font') {
          syncFontMasterFromPacks();
        }
      }
      renderCategories();
      renderApps();
      renderSelection();
    })
  );
  gridEl.querySelectorAll('[data-card]').forEach((card) =>
    card.addEventListener('click', (e) => {
      if (
        e.target.closest('.app-select') ||
        e.target.closest('input[data-app]') ||
        e.target.closest('.card-font-children') ||
        e.target.closest('[data-font-child]')
      )
        return;
      const id = card.dataset.card;
      const nextChecked = !state.selected.has(id);
      if (id === FONT_MASTER_ID) {
        setBasicFontsEnabled(nextChecked, { syncDefaultPacks: true });
      } else {
        nextChecked ? state.selected.add(id) : state.selected.delete(id);
        if (state.catalog.apps.find((a) => a.id === id)?.type === 'font') {
          syncFontMasterFromPacks();
        }
      }
      renderCategories();
      renderApps();
      renderSelection();
    })
  );
}

function updateCatalogMeta() {
  if (!state.catalog) return;
  const appCount = state.catalog.apps.filter((a) => a.enabled && a.type !== 'font' && a.type !== 'font-group').length;
  const fontCount = state.catalog.apps.filter((a) => a.enabled && a.type === 'font').length;
  const ver = state.catalog.catalogVersion || '1.0.0';
  $('#catalogMeta').textContent = `${appCount} phần mềm · ${fontCount} bộ font · Phiên bản ${ver}`;
}

function renderSelection() {
  const fontPanelVisible = state.selected.has(FONT_MASTER_ID);
  const apps = state.catalog.apps.filter((a) => state.selected.has(a.id) && a.type !== 'font-group');
  const fontCount = apps.filter((a) => a.type === 'font').length;
  const appCount = apps.length - fontCount;
  $('#selectedCount').textContent = apps.length;

  let titleText = 'Đã chọn 0 mục';
  if (appCount > 0 && fontCount > 0) {
    titleText = `Đã chọn ${apps.length} mục (${appCount} app, ${fontCount} font)`;
  } else if (fontCount > 0) {
    titleText = `Đã chọn ${apps.length} mục (${fontCount} font)`;
  } else if (appCount > 0) {
    titleText = `Đã chọn ${apps.length} mục (${appCount} app)`;
  }
  $('#selectedNames').textContent = titleText;

  const totalSizeMb = apps.reduce((sum, a) => sum + getAppSizeMb(a), 0);
  const formattedTotalSize = apps.length ? `~${formatFileSizeMb(totalSizeMb)}` : '0 MB';
  const sizeSummaryEl = $('#selectionSizeSummary');
  const sizeValueEl = $('#selectedTotalSize');
  if (sizeSummaryEl && sizeValueEl) {
    sizeValueEl.textContent = formattedTotalSize;
    sizeSummaryEl.classList.toggle('is-empty', !apps.length);
  }

  const subNote = $('#selectionSubNote');
  if (subNote) {
    const activeOpts = [];
    if (appOptions.updateWingetFirst) activeOpts.push('Cập nhật WinGet');
    if (appOptions.createDesktopShortcut) activeOpts.push('Tạo shortcut Log');
    const optSuffix = activeOpts.length ? ` · Tùy chọn: ${activeOpts.join(', ')}` : '';
    subNote.textContent = apps.length
      ? `Sẵn sàng đóng gói vào appssetup_*.cmd · Ước tính tải ${formattedTotalSize}${optSuffix}`
      : 'Chọn ứng dụng cần cài rồi nhấn Tải mục đã chọn (.cmd).';
  }
  const downloadBtnEl = $('#downloadBtn');
  if (downloadBtnEl) {
    downloadBtnEl.disabled = !apps.length || isDownloadActionRunning;
    downloadBtnEl.innerHTML = apps.length
      ? `Tải ${apps.length} mục đã chọn (.cmd) <kbd class="btn-kbd-hint" aria-hidden="true">Ctrl+↵</kbd> <span aria-hidden="true">↓</span>`
      : 'Tải mục đã chọn (.cmd) <kbd class="btn-kbd-hint" aria-hidden="true">Ctrl+↵</kbd> <span aria-hidden="true">↓</span>';
  }
  $('#clearBtn').disabled = state.selected.size === 0;
  $('#quickReviewBtn').disabled = !apps.length;

  const fontStatus = FontManager.getStatus(state.selected, state.catalog, state.fontRepo);
  const dialogFontSummary = $('#dialogFontSummary');
  const dialogFontSwitch = $('#dialogFontSwitch');
  const dialogFontLabel = $('#dialogFontSwitchLabel');
  if (dialogFontSummary) dialogFontSummary.textContent = FontManager.getSelectionSummaryText(state.selected, state.catalog, state.fontRepo);
  if (dialogFontSwitch) dialogFontSwitch.checked = fontPanelVisible;
  if (dialogFontLabel) dialogFontLabel.textContent = fontPanelVisible ? `Đang bật (${fontStatus.selectedCount})` : 'Đang tắt';

  updateCategoryCheckControls();
  updatePresetButtons();
  syncIdleQueueWithSelection();
}

function createBridgeToken() {
  if (typeof crypto?.getRandomValues === 'function') {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

function getSelection({ reuseBridgeToken = false } = {}){
  const sessionId = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `hch-${Date.now()}`;
  const bridgeToken = reuseBridgeToken && queueState.bridgeToken ? queueState.bridgeToken : createBridgeToken();
  queueState.bridgeToken = bridgeToken;
  const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  const mergedRepos = state.repositories?.repositories || state.catalog?.repositories || DEFAULT_REPOSITORIES.repositories;
  return {
    schemaVersion: 1,
    catalogSchema: state.catalog?.catalog_schema || 2,
    releaseVersion: state.catalog?.release_version || state.repositories?.release_version || '2.1.0',
    sessionId,
    bridgeToken,
    origin,
    asset_base_url: new URL(withBaseUrl(''), window.location.href).href,
    generatedAt: new Date().toISOString(),
    source: 'HACHIHI PC Setup',
    repositories: mergedRepos,
    runnerConfig: state.runnerConfig || DEFAULT_RUNNER_CONFIG,
    options: {
      updateWingetFirst: appOptions.updateWingetFirst,
      createDesktopShortcut: appOptions.createDesktopShortcut
    },
    apps: state.catalog.apps
      .filter((a) => state.selected.has(a.id) && a.type !== 'font-group')
      .map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        install_method: a.install_method || (a.type === 'winget' ? 'winget' : a.type),
        ...(a.packageId ? { packageId: a.packageId } : {}),
        ...(a.featureName ? { featureName: a.featureName } : {}),
        ...(a.downloadUrl ? { downloadUrl: a.downloadUrl } : {}),
        ...(a.type === 'font' && Array.isArray(a.downloadUrls)
          ? { downloadUrls: a.downloadUrls }
          : Array.isArray(a.downloadUrls)
            ? { downloadUrls: a.downloadUrls }
            : {}),
        ...(a.sha256 ? { sha256: a.sha256 } : {}),
        ...(a.artifact ? { artifact: a.artifact } : {}),
        ...(a.fallback ? { fallback: a.fallback } : {}),
        ...(a.architectures ? { architectures: a.architectures } : {}),
        ...(a.silentArgs ? { silentArgs: a.silentArgs } : {}),
        description: a.description,
        ...(a.version ? { version: a.version } : {}),
        ...(a.file_name ? { file_name: a.file_name } : {}),
        ...(a.file_type ? { file_type: a.file_type } : {}),
        ...(Array.isArray(a.expected_files) ? { expected_files: a.expected_files } : {}),
        ...(Array.isArray(a.sources) ? { sources: a.sources } : {}),
        ...(a.install_path ? { install_path: a.install_path } : {}),
        ...(a.executable ? { executable: a.executable } : {}),
        ...(typeof a.create_desktop_shortcut === 'boolean' ? { create_desktop_shortcut: a.create_desktop_shortcut } : {}),
        ...(a.shortcut_name ? { shortcut_name: a.shortcut_name } : {}),
        ...(typeof a.launch_after_install === 'boolean' ? { launch_after_install: a.launch_after_install } : {}),
        ...(typeof a.auto_update === 'boolean' ? { auto_update: a.auto_update } : {}),
        ...(a.parallelPolicy ? { parallelPolicy: a.parallelPolicy } : {}),
        ...(Array.isArray(a.dependsOn) && a.dependsOn.length ? { dependsOn: a.dependsOn } : {}),
        ...(a.resourceGroup ? { resourceGroup: a.resourceGroup } : {}),
        ...(typeof a.requiresAdmin === 'boolean' ? { requiresAdmin: a.requiresAdmin } : {}),
        ...(typeof a.requiresReboot === 'boolean' ? { requiresReboot: a.requiresReboot } : {})
      }))
  };
}

function downloadBlob(name, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      a.remove();
    } catch {}
    URL.revokeObjectURL(url);
  }, 15000);
}

function downloadText(name, text, mime) {
  downloadBlob(name, text, mime);
}

async function ensureRunnerScript() {
  if (state.runnerScript) return state.runnerScript;
  const candidates = getRunnerCandidateUrls(state.repositories);
  const errors = [];
  for (const candidate of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(`${candidate.url}${candidate.url.includes('?') ? '&' : '?'}t=${Date.now()}`, {
        cache: 'no-store', signal: controller.signal
      });
      if (!res.ok) {
        errors.push(`${candidate.source}: HTTP ${res.status}`);
        continue;
      }
      const txt = await res.text();
      if (!txt || txt.length < 200 || !txt.includes('param(') || !txt.includes('HACHIHI')) {
        errors.push(`${candidate.source}: nội dung Runner không hợp lệ`);
        continue;
      }
      state.runnerScript = txt;
      state.runnerSource = candidate.source;
      return txt;
    } catch (err) {
      errors.push(`${candidate.source}: ${err?.message || 'network error'}`);
    } finally { clearTimeout(timer); }
  }
  const rescue = getRescuePackageLinks(state.repositories);
  const rescueHint = rescue.githubUrl
    ? ` Bạn có thể tải Gói cứu hộ (Rescue ZIP) tại GitHub Releases.`
    : '';
  throw new Error(`Không tải được Runner từ mọi nguồn (${errors.join('; ')}).${rescueHint}`);
}

function buildOneClickCmdText(runnerPs1, selection) {
  const selectionB64 = toBase64Utf8(JSON.stringify(selection));
  const injectedPs1 = runnerPs1.replace(
    '# __HACHIHI_EMBEDDED_SELECTION__',
    `$EmbeddedSelectionBase64 = '${selectionB64}'`
  );
  const cmdHeader = [
    '@echo off',
    'color 0F',
    'chcp 65001 >nul',
    'title Hachihi.vn - PC Setup',
    'setlocal',
    'set "HCH_SELF=%~f0"',
    'where powershell.exe >nul 2>&1',
    'if errorlevel 1 (',
    '  echo Khong tim thay PowerShell tren Windows nay.',
    '  pause',
    '  exit /b 1',
    ')',
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $raw = [IO.File]::ReadAllText($env:HCH_SELF, (New-Object System.Text.UTF8Encoding($false))); $marker = \'###HACHIHI_\' + \'RUNNER_PS1###\'; $idx = $raw.IndexOf($marker); if ($idx -lt 0) { throw \'Khong doc duoc noi dung Runner.\' }; $ps = $raw.Substring($idx + $marker.Length).TrimStart([char]13, [char]10); $tmp = Join-Path $env:TEMP (\'HCH-Run-\' + [Guid]::NewGuid().ToString(\'N\')); New-Item -ItemType Directory -Path $tmp -Force | Out-Null; try { $psFile = Join-Path $tmp \'Install-HachihiApps.ps1\'; [IO.File]::WriteAllText($psFile, $ps, (New-Object System.Text.UTF8Encoding($true))); & $psFile -LogRoot ([IO.Path]::GetDirectoryName($env:HCH_SELF)); exit $LASTEXITCODE } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue } } catch { Write-Host $_.Exception.Message -ForegroundColor Red; Read-Host \'Nhan Enter de dong\'; exit 1 }"',
    'exit /b %errorlevel%',
    '###HACHIHI_RUNNER_PS1###'
  ].join('\r\n');
  const normalizedPs1 = injectedPs1.replace(/\r?\n/g, '\r\n');
  return `${cmdHeader}\r\n${normalizedPs1}`;
}

function trackEvent(event, extra = {}) {
  try {
    if (import.meta?.env?.VITE_DISABLE_ANALYTICS === '1') return;
    const host = typeof window !== 'undefined' && window.location ? window.location.hostname.toLowerCase() : '';
    if (host.endsWith('.github.io')) return;
    const screenSize = typeof window !== 'undefined' && window.screen ? `${window.screen.width}x${window.screen.height}` : '';
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const body = {
      event,
      userAgent: navigator.userAgent || '',
      language: navigator.language || '',
      screen: screenSize,
      timezone,
      referrer: document.referrer || '',
      ...extra
    };
    fetch(withBaseUrl('api/log'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true
    }).catch(() => {});
  } catch {
    // Skip silently if blocked
  }
}

let lastDownloadSerial = 0;

function getExcelDateTimeSerialInt(date = new Date()) {
  const localAsUtcMs = Date.UTC(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds()
  );
  const excelEpochUtcMs = Date.UTC(1899, 11, 30, 0, 0, 0);
  let serial = Math.floor((localAsUtcMs - excelEpochUtcMs) / 1000);
  if (serial <= lastDownloadSerial) {
    serial = lastDownloadSerial + 1;
  }
  lastDownloadSerial = serial;
  return serial;
}

async function triggerOneClickDownload() {
  const errEl = $('#downloadError');
  errEl.style.display = 'none';
  const data = getSelection();
  const cmdFileName = `appssetup_${getExcelDateTimeSerialInt()}.cmd`;
  $('#downloadCountLabel').textContent = `Gồm ${data.apps.length} ứng dụng · Chỉ cần nhấn đúp là chạy`;
  $('#jsonCountLabel').textContent = `Danh sách ${data.apps.length} ứng dụng đã chọn`;
  try {
    const runner = await ensureRunnerScript();
    const cmdText = buildOneClickCmdText(runner, data);
    downloadBlob(cmdFileName, cmdText, 'application/octet-stream');
    $('#downloadTitle').textContent = `Đã tải ${cmdFileName}`;
    if ($('#downloadFileName')) $('#downloadFileName').textContent = cmdFileName;
    if ($('#downloadStepFileName')) $('#downloadStepFileName').textContent = cmdFileName;
    saveLog('Tải bộ cài 1-click', `${cmdFileName} (${data.apps.length} ứng dụng)`);
    trackEvent('download', {
      file: cmdFileName,
      appsCount: data.apps.length,
      apps: data.apps.map((a) => a.name)
    });

    lastNotifiedStatuses = new Map();
    completedNotified = false;
    queueState.mode = 'waiting';
    queueState.isActive = false;
    queueState.controlState = 'waiting';
    queueState.stopReason = '';
    queueState.sessionId = data.sessionId;
    queueState.apps = data.apps.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      packageId: a.packageId || '',
      sub: getAppDisplaySub(a),
      status: 'pending',
      message: 'Đang chờ mở file .cmd trên Windows'
    }));
    saveActiveLiveSession({
      sessionId: data.sessionId,
      bridgeToken: data.bridgeToken,
      mode: 'waiting',
      apps: queueState.apps
    });
    InstallHistoryStore.recordSession({
      sessionId: data.sessionId,
      timestamp: data.generatedAt,
      source: 'cmd',
      apps: data.apps.map((a) => ({ ...a, status: 'queued' }))
    });
    analyticsDashboard.render();
    renderProgressPanel();
    startLivePolling(false);

    showToast({
      type: 'success',
      title: `Đã tải ${cmdFileName}`,
      message: `Gồm ${data.apps.length} ứng dụng. Mở file để bắt đầu cài và theo dõi tiến độ.`
    });
  } catch (e) {
    $('#downloadTitle').textContent = 'Không tạo được file .cmd';
    errEl.textContent = `Lỗi: ${e.message}. Bạn có thể dùng mục Tùy chọn nâng cao bên dưới.`;
    errEl.style.display = 'block';
    showToast({ type: 'error', title: 'Không tạo được bộ cài', message: e.message });
  }
}

function renderRescueLinks() {
  const rescue = getRescuePackageLinks(state.repositories);
  const dlRow = $('#downloadRescueRow');
  const dlLinks = $('#downloadRescueLinks');
  const linkBtns = [];
  if (rescue.githubUrl) {
    linkBtns.push(`<a class="btn btn-soft" href="${escapeHtml(rescue.githubUrl)}" target="_blank" rel="noopener noreferrer">GitHub Rescue ZIP ↗</a>`);
  }
  if (rescue.driveUrl) {
    linkBtns.push(`<a class="btn btn-soft" href="${escapeHtml(rescue.driveUrl)}" target="_blank" rel="noopener noreferrer">Google Drive ZIP ↗</a>`);
  }
  if (dlRow && dlLinks) {
    if (linkBtns.length) {
      dlRow.hidden = false;
      dlLinks.innerHTML = linkBtns.join('');
    } else {
      dlRow.hidden = true;
    }
  }
  const supportRescue = $('#supportRescueLinks');
  if (supportRescue) {
    const items = [];
    if (rescue.pagesUrl) items.push(`<a href="${escapeHtml(rescue.pagesUrl)}" target="_blank" rel="noopener noreferrer">Web dự phòng (GitHub Pages)</a>`);
    if (rescue.githubUrl) items.push(`<a href="${escapeHtml(rescue.githubUrl)}" target="_blank" rel="noopener noreferrer">Gói cứu hộ offline (GitHub Releases)</a>`);
    if (rescue.driveUrl) items.push(`<a href="${escapeHtml(rescue.driveUrl)}" target="_blank" rel="noopener noreferrer">Gói cứu hộ (Google Drive)</a>`);
    if (items.length) {
      supportRescue.hidden = false;
      supportRescue.innerHTML = `<b>Kênh dự phòng khi bảo trì:</b> ${items.join(' · ')}`;
    } else {
      supportRescue.hidden = true;
    }
  }
}

function validateCatalog(c){
  const validSchema = Boolean(c && (c.schemaVersion === 1 || c.catalog_schema === 2));
  if(!validSchema||!Array.isArray(c.categories)||!Array.isArray(c.apps))throw new Error('Cấu trúc catalog không hợp lệ.');
  const ids=new Set();
  for(const a of c.apps){
    if(!a.id||!a.name||!a.category||!['winget','font','font-group','multi_source_download','windows_feature'].includes(a.type))throw new Error(`Ứng dụng thiếu trường bắt buộc hoặc type không hợp lệ: ${a.id||'(không có ID)'}`);
    if(ids.has(a.id))throw new Error(`Trùng ID ứng dụng: ${a.id}`);
    ids.add(a.id);
    if(a.type==='winget'&&!a.packageId)throw new Error(`${a.name}: thiếu packageId.`);
    if(a.type==='windows_feature'&&!a.featureName)throw new Error(`${a.name}: thiếu featureName.`);
    if(a.type==='multi_source_download'){
      if(!Array.isArray(a.sources)||a.sources.length<2)throw new Error(`${a.name}: thiếu danh sách 2 nguồn tải (sources).`);
      if(a.sources.some((s)=>!s||!s.type||(!s.path&&!s.url)))throw new Error(`${a.name}: nguồn tải thiếu type hoặc path.`);
      if(!a.install_path||!a.executable)throw new Error(`${a.name}: thiếu install_path hoặc executable.`);
    }
    if(a.type==='font'&&a.enabled){
      const urls = Array.isArray(a.downloadUrls) && a.downloadUrls.length ? a.downloadUrls : [a.downloadUrl].filter(Boolean);
      if(!urls.length) throw new Error(`${a.name}: font đang bật nhưng chưa có downloadUrl.`);
      if(urls.some(u=>!isValidCatalogFontUrl(u))) throw new Error(`${a.name}: downloadUrl phải dùng HTTPS hoặc đường dẫn nội bộ (bắt đầu bằng /).`);
    }
  }
  return true;
}

async function init(){
  try{
    const [res, fontRepo, repoCfg] = await Promise.all([
      fetch(`${CATALOG_URL}?t=${Date.now()}`,{cache:'no-store'}),
      FontRepo.load(),
      loadRepositoryAndRunnerConfig()
    ]);
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    state.fontRepo = fontRepo;
    state.repositories = repoCfg?.repositories || DEFAULT_REPOSITORIES;
    state.runnerConfig = repoCfg?.runnerConfig || DEFAULT_RUNNER_CONFIG;
    queueState.maxWorkers = state.runnerConfig?.scheduler?.max_workers || 3;
    state.catalog=await res.json();
    FontManager.ensureCatalogHasEssentialFonts(state.catalog, state.fontRepo);
    validateCatalog(state.catalog);
    renderRescueLinks();
    const defaultPreset = ROLE_PRESETS.find((p) => p.id === 'office');
    const enabledById = new Map(state.catalog.apps.filter((a) => a.enabled).map((a) => [a.id, a]));
    const initialIds = (defaultPreset?.ids || []).filter((id) => enabledById.has(id));
    state.selected = initialIds.length
      ? new Set(initialIds)
      : new Set(state.catalog.apps.filter((a) => a.enabled && a.defaultSelected).map((a) => a.id));
    FontManager.setStoredEnabled(
      [...state.selected].some((id) => enabledById.get(id)?.type === 'font')
    );
    updateCatalogMeta();
    renderCategories();
    renderApps();
    renderSelection();
    const activeLive = loadActiveLiveSession();
    const savedQueue = loadQueueOutcomeSnapshot();
    if (activeLive?.bridgeToken) {
      queueState.sessionId = activeLive.sessionId || savedQueue?.sessionId || null;
      queueState.bridgeToken = activeLive.bridgeToken;
      queueState.mode = activeLive.mode === 'live' ? 'live' : 'waiting';
      queueState.isActive = activeLive.mode === 'live';
      queueState.controlState = savedQueue?.controlState || (activeLive.mode === 'live' ? 'running' : 'waiting');
      queueState.stopReason = savedQueue?.stopReason || '';
      queueState.apps = (activeLive.apps?.length ? activeLive.apps : savedQueue?.apps) || queueState.apps;
      renderProgressPanel();
      startLivePolling(false);
    } else if (savedQueue?.apps?.length && hasOutcomeApps(savedQueue.apps)) {
      queueState.mode = savedQueue.mode || 'live';
      queueState.isActive = false;
      queueState.controlState = savedQueue.controlState || 'idle';
      queueState.stopReason = savedQueue.stopReason || '';
      queueState.sessionId = savedQueue.sessionId || null;
      queueState.currentName = '';
      queueState.apps = savedQueue.apps;
      renderProgressPanel();
    }
    ensureRunnerScript().catch(()=>{});
    trackEvent('visit');
  }catch(e){
    $('#catalogMeta').textContent='Không tải được danh mục';
    $('#appGrid').innerHTML=`<div class="empty">Lỗi tải catalog: ${escapeHtml(e.message)}</div>`;
    showToast({ type: 'error', title: 'Lỗi tải danh mục', message: e.message });
  }
}

let reviewSnapshotIds = [];

function renderReviewConfirmModal() {
  if (!state.catalog) return;
  const allById = new Map(state.catalog.apps.map((a) => [a.id, a]));
  const reviewIds = new Set([...reviewSnapshotIds, ...state.selected]);
  const reviewItems = state.catalog.apps.filter((a) => a.enabled && reviewIds.has(a.id));
  const softwareItems = reviewItems.filter((a) => a.type !== 'font' && a.type !== 'font-group');
  const fontItems = reviewItems.filter((a) => a.type === 'font');

  const selectedAppsCount = softwareItems.filter((a) => state.selected.has(a.id)).length;
  const selectedFontsCount = fontItems.filter((a) => state.selected.has(a.id)).length;
  const totalSelected = selectedAppsCount + selectedFontsCount;
  const totalSelectedMb = [...softwareItems, ...fontItems]
    .filter((a) => state.selected.has(a.id))
    .reduce((sum, a) => sum + getAppSizeMb(a), 0);

  $('#reviewSummaryStats').innerHTML = `
    <span class="review-stat-pill">💻 <b>${selectedAppsCount}</b> phần mềm Windows</span>
    <span class="review-stat-pill">🔤 <b>${selectedFontsCount}</b> font / gói font tiếng Việt</span>
    <span class="review-stat-pill">📦 Ước tính <b>~${escapeHtml(formatFileSizeMb(totalSelectedMb))}</b></span>
    <span class="review-stat-pill is-total">✓ Tổng cộng <b>${totalSelected}</b> mục sẽ cài</span>
  `;

  const renderGroup = (title, emptyMsg, items, badgeFallback) => {
    const rows = items.length
      ? items
          .map((item) => {
            const checked = state.selected.has(item.id);
            const cat = state.catalog.categories.find((c) => c.id === item.category);
            const meta = item.type === 'font' ? item.publisher || 'Font tiếng Việt' : getAppDisplaySub(item) || badgeFallback;
            const subLine = appOptions.showPackageId
              ? `${escapeHtml(cat?.name || '')} · <code>${escapeHtml(meta)}</code>`
              : escapeHtml(cat?.name || (item.type === 'font' ? 'Font chữ' : 'Phần mềm Windows'));
            return `
              <label class="review-item ${checked ? 'is-checked' : 'is-unchecked'}">
                <input type="checkbox" data-review-toggle="${escapeHtml(item.id)}" ${checked ? 'checked' : ''} />
                <span class="review-item-icon">${cat?.icon || (item.type === 'font' ? '🔤' : '▣')}</span>
                <span class="review-item-main">
                  <b>${escapeHtml(item.name)}</b>
                  <small>${subLine}</small>
                </span>
                <span class="review-item-status">${checked ? 'Sẽ cài' : 'Đã bỏ'}</span>
              </label>
            `;
          })
          .join('')
      : `<div class="review-empty">${escapeHtml(emptyMsg)}</div>`;

    return `
      <div class="review-group">
        <div class="review-group-head">
          <strong>${title}</strong>
          <span>${items.filter((i) => state.selected.has(i.id)).length}/${items.length} mục</span>
        </div>
        <div class="review-list">${rows}</div>
      </div>
    `;
  };

  $('#reviewSectionsBody').innerHTML = `
    ${renderGroup('Phần mềm Windows', 'Chưa chọn phần mềm nào.', softwareItems, 'WinGet')}
    ${renderGroup('Font chữ tiếng Việt', 'Chưa chọn bộ font nào.', fontItems, 'Font')}
  `;

  $('#reviewSectionsBody').querySelectorAll('[data-review-toggle]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.reviewToggle;
      if (cb.checked) {
        state.selected.add(id);
        if (state.catalog.apps.find((a) => a.id === id)?.type === 'font') {
          state.selected.add(FONT_MASTER_ID);
          FontManager.setStoredEnabled(true);
        }
      } else {
        state.selected.delete(id);
      }
      renderCategories();
      renderApps();
      renderSelection();
      renderReviewConfirmModal();
    });
  });

  const changedFromSnapshot =
    reviewSnapshotIds.some((id) => !state.selected.has(id)) ||
    [...state.selected].filter((id) => id !== FONT_MASTER_ID).some((id) => !reviewSnapshotIds.includes(id));
  const restoreBtn = $('#reviewRestoreBtn');
  if (restoreBtn) restoreBtn.hidden = !changedFromSnapshot;

  const confirmBtn = $('#reviewConfirmBtn');
  if (confirmBtn) {
    confirmBtn.disabled = totalSelected === 0;
    confirmBtn.textContent =
      totalSelected > 0 ? `Xác nhận & Tạo bộ cài (${totalSelected} mục) →` : 'Chọn ít nhất 1 mục để cài';
  }
  void allById;
}

function openReviewConfirmModal() {
  if (!state.catalog || !state.catalog.apps.some((a) => state.selected.has(a.id) && a.type !== 'font-group')) return;
  reviewSnapshotIds = [...state.selected].filter((id) => id !== FONT_MASTER_ID);
  renderReviewConfirmModal();
  $('#reviewConfirmDialog').showModal();
}

function setSearchQuery(value, sourceInput = null) {
  state.search = value || '';
  const topEl = $('#searchInput');
  const inlineEl = $('#inlineSearchInput');
  if (topEl && sourceInput !== topEl) topEl.value = state.search;
  if (inlineEl && sourceInput !== inlineEl) inlineEl.value = state.search;
  renderApps();
}

applyTheme(savedTheme);
updateViewButtons();
analyticsDashboard.render();
document.querySelectorAll('[data-view-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.viewMode;
    if (!['grid', 'list'].includes(mode)) return;
    state.viewMode = mode;
    localStorage.setItem('hch-catalog-view', mode);
    renderApps();
  });
});
document.querySelectorAll('[data-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!state.catalog) return;
    const preset = ROLE_PRESETS.find((p) => p.id === btn.dataset.preset);
    if (!preset) return;
    const enabledById = new Map(state.catalog.apps.filter((a) => a.enabled).map((a) => [a.id, a]));
    const nextSelected = new Set();
    let hasFont = false;
    for (const id of preset.ids) {
      const item = enabledById.get(id);
      if (!item) continue;
      nextSelected.add(id);
      if (item.type === 'font') hasFont = true;
    }
    if (hasFont) {
      nextSelected.add(FONT_MASTER_ID);
      FontManager.setStoredEnabled(true);
    } else {
      FontManager.setStoredEnabled(false);
    }
    state.selected = nextSelected;
    renderCategories();
    renderApps();
    renderSelection();
    const actualItems = [...nextSelected].filter((id) => enabledById.get(id)?.type !== 'font-group');
    const fontCnt = actualItems.filter((id) => enabledById.get(id)?.type === 'font').length;
    const appCnt = actualItems.length - fontCnt;
    showToast({
      type: 'success',
      title: `Đã chọn: ${preset.label}`,
      message: `${actualItems.length} mục (${appCnt} app, ${fontCnt} font).`,
      duration: 2800
    });
  });
});
$('#themeToggle').addEventListener('click',()=>{applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');});
$('#supportBtn').addEventListener('click', () => $('#supportDialog').showModal());
$('#closeSupportDialog').addEventListener('click', () => $('#supportDialog').close());
$('#closeSupportDialog2').addEventListener('click', () => $('#supportDialog').close());
$('#searchInput').addEventListener('input', (e) => setSearchQuery(e.target.value, e.target));
$('#inlineSearchInput')?.addEventListener('input', (e) => setSearchQuery(e.target.value, e.target));
$('#searchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setSearchQuery('');
    e.target.blur();
  }
});
$('#inlineSearchInput')?.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    setSearchQuery('');
    e.target.blur();
  }
});
$('#searchClearBtn').addEventListener('click', () => {
  setSearchQuery('');
  $('#searchInput')?.focus();
});
$('#inlineSearchClearBtn')?.addEventListener('click', () => {
  setSearchQuery('');
  $('#inlineSearchInput')?.focus();
});
let isDownloadActionRunning = false;

function focusSearchField(preferred = 'inline') {
  const inlineEl = $('#inlineSearchInput');
  const topEl = $('#searchInput');
  const isVisible = (el) => Boolean(el && (el.offsetWidth > 0 || el.offsetHeight > 0));
  const target =
    preferred === 'top'
      ? isVisible(topEl)
        ? topEl
        : inlineEl
      : isVisible(inlineEl)
        ? inlineEl
        : topEl;
  if (!target) return;
  const rect = target.getBoundingClientRect();
  if (rect.top < 64 || rect.bottom > window.innerHeight) {
    const prefersReduced =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'center' });
  }
  target.focus({ preventScroll: true });
  target.select();
}

async function handleDownloadSelectedAction() {
  if (isDownloadActionRunning) return;
  if (!state.catalog || !getSelection().apps.length) {
    showToast({
      type: 'warning',
      title: 'Chưa chọn phần mềm nào',
      message: 'Hãy tích chọn ít nhất 1 ứng dụng hoặc bộ font trước khi tải (Ctrl+Enter).'
    });
    return;
  }
  isDownloadActionRunning = true;
  const downloadBtnEl = $('#downloadBtn');
  if (downloadBtnEl) downloadBtnEl.disabled = true;
  try {
    await triggerOneClickDownload();
    const dialog = $('#downloadDialog');
    if (dialog && !dialog.open) dialog.showModal();
  } finally {
    isDownloadActionRunning = false;
    renderSelection();
  }
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing) return;
  const openDialog = document.querySelector('dialog[open]');
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
  const key = (e.key || '').toLowerCase();

  if (mod && !e.shiftKey && key === 'f') {
    if (openDialog) return;
    e.preventDefault();
    focusSearchField('inline');
    return;
  }

  if (mod && !e.shiftKey && key === 'k') {
    if (openDialog) return;
    e.preventDefault();
    focusSearchField('top');
    return;
  }

  if (mod && e.key === 'Enter') {
    if (openDialog) {
      if (openDialog.id === 'reviewConfirmDialog') {
        e.preventDefault();
        $('#reviewConfirmBtn')?.click();
      }
      return;
    }
    e.preventDefault();
    handleDownloadSelectedAction();
    return;
  }

  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/') {
    if (openDialog) return;
    if (e.target && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    focusSearchField('inline');
    return;
  }

  if (e.key === 'Escape') {
    const pop = $('#advancedOptsPopover');
    if (pop && !pop.hidden) {
      pop.hidden = true;
      $('#advancedOptsBtn')?.setAttribute('aria-expanded', 'false');
    }
  }
});
const clearAllSelections = () => {
  state.selected.clear();
  FontManager.setStoredEnabled(false);
  renderCategories();
  renderApps();
  renderSelection();
};
$('#clearBtn').addEventListener('click', clearAllSelections);
$('#quickReviewBtn').addEventListener('click', () => openReviewConfirmModal());

$('#advancedOptsBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const pop = $('#advancedOptsPopover');
  const next = pop.hidden;
  pop.hidden = !next;
  $('#advancedOptsBtn').setAttribute('aria-expanded', String(next));
});
document.addEventListener('click', (e) => {
  const wrap = e.target.closest('.adv-opts-wrap');
  const pop = $('#advancedOptsPopover');
  if (!wrap && pop && !pop.hidden) {
    pop.hidden = true;
    $('#advancedOptsBtn')?.setAttribute('aria-expanded', 'false');
  }
});
$('#optShowPackageId')?.addEventListener('change', (e) => {
  appOptions.showPackageId = e.target.checked;
  localStorage.setItem('hch-opt-show-pkg-id', e.target.checked ? '1' : '0');
  renderApps();
  renderSelection();
});
$('#optWingetUpdate').addEventListener('change', (e) => {
  appOptions.updateWingetFirst = e.target.checked;
  localStorage.setItem('hch-opt-winget-update', e.target.checked ? '1' : '0');
  renderSelection();
});
$('#optDesktopShortcut').addEventListener('change', (e) => {
  appOptions.createDesktopShortcut = e.target.checked;
  localStorage.setItem('hch-opt-shortcut', e.target.checked ? '1' : '0');
  renderSelection();
});

$('#catSelectAllCheck').addEventListener('change', (e) => {
  if (!state.catalog) return;
  const visible = getVisibleApps();
  const hadMaster = state.selected.has(FONT_MASTER_ID);
  let pickedFont = false;
  for (const a of visible) {
    if (e.target.checked) {
      state.selected.add(a.id);
      if (a.type === 'font') pickedFont = true;
    } else {
      state.selected.delete(a.id);
    }
  }
  if (visible.some((a) => a.id === FONT_MASTER_ID)) {
    if (e.target.checked && !hadMaster) setBasicFontsEnabled(true, { syncDefaultPacks: true });
    else if (!e.target.checked && hadMaster) setBasicFontsEnabled(false);
  } else if (pickedFont) {
    state.selected.add(FONT_MASTER_ID);
    FontManager.setStoredEnabled(true);
  }
  renderCategories();
  renderApps();
  renderSelection();
});

$('#catRecommendCheck').addEventListener('change', (e) => {
  if (!state.catalog) return;
  const visible = getVisibleApps();
  const recApps = visible.filter(isAppRecommended);
  const hadMaster = state.selected.has(FONT_MASTER_ID);
  let pickedFont = false;
  for (const a of recApps) {
    if (e.target.checked) {
      state.selected.add(a.id);
      if (a.type === 'font') pickedFont = true;
    } else {
      state.selected.delete(a.id);
    }
  }
  if (recApps.some((a) => a.id === FONT_MASTER_ID)) {
    if (e.target.checked && !hadMaster) setBasicFontsEnabled(true, { syncDefaultPacks: true });
    else if (!e.target.checked && hadMaster) setBasicFontsEnabled(false);
  } else if (pickedFont) {
    state.selected.add(FONT_MASTER_ID);
    FontManager.setStoredEnabled(true);
  }
  renderCategories();
  renderApps();
  renderSelection();
  showToast({
    type: e.target.checked ? 'success' : 'info',
    title: e.target.checked ? 'Đã chọn nhóm khuyên dùng' : 'Đã bỏ nhóm khuyên dùng',
    message: `${recApps.length} mục gợi ý trong danh sách hiện tại.`,
    duration: 2800
  });
});

$('#downloadBtn').addEventListener('click', handleDownloadSelectedAction);
$('#closeReviewDialog').addEventListener('click', () => $('#reviewConfirmDialog').close());
$('#reviewBackBtn').addEventListener('click', () => $('#reviewConfirmDialog').close());
$('#reviewRestoreBtn').addEventListener('click', () => {
  const keepMaster = state.selected.has(FONT_MASTER_ID);
  state.selected = new Set(reviewSnapshotIds);
  const hasAnyFont = FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont;
  if (keepMaster || hasAnyFont) {
    state.selected.add(FONT_MASTER_ID);
    FontManager.setStoredEnabled(true);
  } else {
    FontManager.setStoredEnabled(false);
  }
  renderCategories();
  renderApps();
  renderSelection();
  renderReviewConfirmModal();
});
$('#reviewConfirmBtn').addEventListener('click', async () => {
  if (!getSelection().apps.length) return;
  $('#reviewConfirmDialog').close();
  await triggerOneClickDownload();
  $('#downloadDialog').showModal();
});
$('#cmdRedownloadBtn').addEventListener('click',async()=>{await triggerOneClickDownload();});
$('#dialogFontSwitch').addEventListener('change',(e)=>{
  if(!state.catalog)return;
  const enabled=e.target.checked;
  setBasicFontsEnabled(enabled, { syncDefaultPacks: true });
  renderCategories();
  renderApps();
  renderSelection();
  const totalCount=getSelection().apps.length;
  $('#downloadCountLabel').textContent=`Gồm ${totalCount} ứng dụng · Nhấn "Tải lại (.cmd)" để áp dụng thay đổi`;
  $('#jsonCountLabel').textContent=`Danh sách ${totalCount} ứng dụng đã chọn`;
  showToast({type:'info',title:enabled?'Đã thêm bộ font tiếng Việt':'Đã bỏ bộ font tiếng Việt',message:'Nhấn "Tải lại (.cmd)" để xuất file cài đặt mới.',duration:3500});
});
$('#closeDownload').addEventListener('click',()=>$('#downloadDialog').close());
$('#runnerDirectLink')?.addEventListener('click',()=>{trackEvent('download',{file:'Install-HachihiApps.ps1',appsCount:0,apps:[]});});
$('#closeErrorDetailsDialog')?.addEventListener('click',()=>$('#errorDetailsDialog')?.close());
$('#closeErrorDetailsDialog2')?.addEventListener('click',()=>$('#errorDetailsDialog')?.close());
$('#errorDetailsRetryBtn')?.addEventListener('click',async()=>{$('#errorDetailsDialog')?.close();await retryQueueSubset('failed');});
$('#selectionDownload').addEventListener('click',()=>{const data=getSelection({reuseBridgeToken:true});saveActiveLiveSession({sessionId:data.sessionId,bridgeToken:data.bridgeToken,mode:'waiting',apps:data.apps.map(a=>({id:a.id,name:a.name,type:a.type,packageId:a.packageId||'',sub:getAppDisplaySub(a),status:'pending',message:'Đang chờ chạy PowerShell Runner'}))});startLivePolling(false);downloadText('selection.json',JSON.stringify(data,null,2),'application/json');saveLog('Tải selection.json',`${data.apps.length} ứng dụng`);trackEvent('download',{file:'selection.json',appsCount:data.apps.length,apps:data.apps.map(a=>a.name)});showToast({type:'success',title:'Đã tải selection.json',message:`Gồm ${data.apps.length} ứng dụng.`});});
$('#copyCommand').addEventListener('click',async()=>{await navigator.clipboard.writeText('powershell -ExecutionPolicy Bypass -File .\\Install-HachihiApps.ps1');$('#copyCommand').textContent='Đã sao chép';showToast({type:'info',title:'Đã sao chép lệnh PowerShell',duration:2500});});
$('#logsBtn').addEventListener('click',()=>{renderLogs();$('#logsDialog').showModal();});
function renderLogs(){ $('#logsList').innerHTML=state.logs.length?state.logs.map(l=>`<div class="log-row"><b>${escapeHtml(l.action)}</b><span>${escapeHtml(l.detail)}</span><small>${escapeHtml(l.time)}</small></div>`).join(''):'<div class="empty">Chưa có nhật ký trên website.</div>'; }
$('#closeLogs').addEventListener('click',()=>$('#logsDialog').close());$('#closeLogs2').addEventListener('click',()=>$('#logsDialog').close());
$('#clearLogsBtn').addEventListener('click',()=>{state.logs=[];localStorage.setItem('hch-logs','[]');renderLogs();showToast({type:'info',title:'Đã xóa nhật ký web',duration:2500});});
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href^="#"]');
  if (!link) return;
  const href = link.getAttribute('href');
  if (!href) return;
  const prefersReduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const behavior = prefersReduced ? 'auto' : 'smooth';
  if (href === '#') {
    e.preventDefault();
    window.scrollTo({ top: 0, behavior });
    return;
  }
  const target = document.querySelector(href);
  if (!target) return;
  e.preventDefault();
  target.scrollIntoView({ behavior, block: 'start' });
  if (typeof history?.replaceState === 'function') {
    history.replaceState(null, '', href);
  }
});
init();
