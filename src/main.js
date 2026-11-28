import './style.css';
import { showToast } from './components/toast.js';
import { createProgressPanel } from './components/progressBar.js';
import { InstallHistoryStore, createAnalyticsDashboard } from './components/analyticsDashboard.js';
import { FontManager, createFontStepPanel } from './modules/fontManager.js';
import { FontRepo } from './config/fontRepo.js';

const CATALOG_URL = '/catalog/apps.json';
const RUNNER_URL = '/runner/Install-HachihiApps.ps1';
const LIVE_BRIDGE_URL = 'http://127.0.0.1:47832/status.json';
const $ = (s) => document.querySelector(s);
const escapeHtml = (v='') => String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const state = {
  catalog: null,
  fontRepo: null,
  runnerScript: null,
  selected: new Set(),
  category: 'all',
  search: '',
  favorites: new Set(JSON.parse(localStorage.getItem('hch-favorites') || '[]')),
  onlyFavorites: false,
  fontPreset: FontManager.getStoredPreset(),
  viewMode: localStorage.getItem('hch-view-mode') || 'grid',
  logs: JSON.parse(localStorage.getItem('hch-logs') || '[]')
};

const queueState = {
  mode: 'idle',
  isActive: false,
  apps: [],
  currentName: '',
  sessionId: null
};

let demoRunToken = 0;
let livePollTimer = null;
let lastNotifiedStatuses = new Map();
let completedNotified = false;

const savedTheme = localStorage.getItem('hch-theme') || 'dark';
function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('hch-theme', next);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = next === 'light' ? '#f4f7fc' : '#0b1220';
  const btn = $('#themeToggle');
  if (btn) btn.textContent = next === 'dark' ? '🌙 Dark mode' : '☀️ Light mode';
}

$('#app').innerHTML = `
  <header class="topbar"><a class="brand" href="#"><span class="brand-mark">H</span><span>HACHIHI <b>PC SETUP</b><small>Windows deployment toolkit</small></span></a><label class="top-search" aria-label="Tìm nhanh phần mềm hoặc font theo tên hoặc danh mục"><span class="top-search-icon">⌕</span><input id="topSearchInput" placeholder="Tìm nhanh app, font hoặc danh mục (VD: Chrome, Font, Văn phòng)…" autocomplete="off" /><span class="top-search-badge" id="topSearchCount" hidden>0 kết quả</span><button type="button" class="top-search-clear" id="topSearchClear" title="Xóa tìm kiếm" hidden>✕</button></label><div class="top-actions"><span class="status"><i></i> Catalog online</span><button class="btn btn-ghost" id="themeToggle" title="Chuyển chế độ Tối / Sáng">🌙 Dark mode</button><button class="btn btn-ghost" id="logsBtn">Nhật ký</button><button class="btn btn-ghost" id="adminBtn">Quản trị</button></div></header>
  <main class="shell">
    <section class="hero"><div><div class="eyebrow">THE SIMPLE WAY TO SET UP YOUR PC</div><h1>Cài máy mới.<br><span>Nhẹ nhàng hơn bao giờ hết.</span></h1><p>Chọn những ứng dụng bạn cần, tải 1 file duy nhất và nhấn đúp để cài tự động trên Windows — không cần mở PowerShell.</p><div class="hero-pills"><span>✓ Windows 10 / 11</span><span>✓ Chỉ 1 file .cmd</span><span>✓ Không cần mở PowerShell</span></div></div><div class="hero-art"><div class="orbit orbit-one"></div><div class="orbit orbit-two"></div><div class="laptop"><div class="screen"><div class="screen-bar"></div><div class="screen-grid"><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="screen-check">✓</div></div><div class="base"></div></div><div class="floating-tag">PC READY <b>100%</b></div></div></section>
    <section class="toolbar"><div><h2>Chọn phần mềm</h2><p id="catalogMeta">Đang tải danh mục...</p></div><div class="toolbar-actions"><label class="search"><span>⌕</span><input id="searchInput" placeholder="Lọc theo tên hoặc danh mục..." autocomplete="off"></label><button class="btn btn-soft" id="favoritesToggle">♡ Yêu thích</button><button class="btn btn-soft" id="selectFavBtn" title="Chọn nhanh các app đã lưu yêu thích">♥ Chọn yêu thích</button><button class="btn btn-soft" id="selectAllBtn">Chọn mặc định</button></div></section>
    <div class="workspace"><aside class="sidebar"><div class="side-label">DANH MỤC</div><nav id="categoryNav"></nav><div class="side-tip"><b>💡 Mẹo nhỏ</b><p>Tích vào ô cạnh từng danh mục để chọn nhanh cả nhóm, hoặc dùng check Chọn hết / Bỏ hết / Recommend ở phía trên danh sách.</p></div></aside><section class="catalog-area"><div class="catalog-head"><div class="catalog-head-left"><span id="resultCount">0 ứng dụng</span><span class="safe-note" id="categorySubNote">Nhấn vào thẻ để chọn · Tạo 1 file cài đặt duy nhất</span></div><div class="catalog-head-right"><div class="catalog-checks" role="group" aria-label="Chọn nhanh theo danh mục"><label class="cat-check-pill" title="Chọn tất cả ứng dụng trong danh mục hiện tại"><input type="checkbox" id="catSelectAllCheck" /><span>Chọn hết</span></label><label class="cat-check-pill" title="Bỏ chọn tất cả ứng dụng trong danh mục hiện tại"><input type="checkbox" id="catDeselectAllCheck" /><span>Bỏ hết</span></label><label class="cat-check-pill is-recommend" title="Tự động chọn các ứng dụng khuyên dùng (Recommend) trong danh mục này"><input type="checkbox" id="catRecommendCheck" /><span>★ Recommend</span></label></div><div class="view-switcher" role="group" aria-label="Chế độ hiển thị"><button type="button" class="view-btn" data-view-mode="grid" title="Xem dạng lưới">⊞ Lưới</button><button type="button" class="view-btn" data-view-mode="compact" title="Xem dạng lưới gọn">☷ Lưới gọn</button><button type="button" class="view-btn" data-view-mode="list" title="Xem dạng bảng danh sách kiểu Excel">▤ Bảng (Excel)</button></div></div></div><div id="appGrid" class="app-grid"><div class="loading">Đang tải danh sách phần mềm…</div></div></section></div>
    <div id="fontStepHost"></div>
    <section class="selection-bar"><div class="selection-info"><div class="selection-count"><b id="selectedCount">0</b><span>đã chọn</span></div><div><strong id="selectedNames">Chưa chọn ứng dụng nào</strong><small id="selectionSubNote">Tải 1 file HACHIHI-Setup.cmd, nhấn đúp để cài tuần tự trên Windows.</small></div></div><div class="selection-actions"><button class="btn btn-ghost" id="clearBtn">Bỏ chọn</button><button class="btn btn-primary" id="downloadBtn">Tải bộ cài (.cmd) <span>↓</span></button></div></section>
    <div id="progressHost"></div>
    <div id="dashboardHost"></div>
    <section class="howto"><div><span class="step-no">01</span><b>Chọn ứng dụng</b><small>Nhấn vào thẻ phần mềm cần cài</small></div><span class="step-arrow">→</span><div><span class="step-no">02</span><b>Cài Font tiếng Việt</b><small>Bật bộ font chuẩn Windows</small></div><span class="step-arrow">→</span><div><span class="step-no">03</span><b>Tải 1 file .cmd</b><small>Nhấn Tải bộ cài để tải ngay</small></div><span class="step-arrow">→</span><div><span class="step-no">04</span><b>Nhấn đúp để chạy</b><small>Mở file vừa tải, không cần PowerShell</small></div></section>
    <footer><span>© HACHIHI PC Setup · V1.0</span><span>Chỉ cài phần mềm từ nguồn bạn tin cậy.</span></footer>
  </main>
  <dialog id="adminDialog" class="modal"><form method="dialog" class="modal-card" id="adminForm"><div class="modal-head"><div><div class="eyebrow">CATALOG MANAGEMENT</div><h2>Quản trị danh mục</h2></div><button class="icon-btn" value="cancel">✕</button></div><div class="notice">V1 sử dụng GitHub Contents API. Token chỉ lưu trong phiên trình duyệt hiện tại, không gửi về máy chủ. Hãy tạo Fine-grained PAT chỉ cấp quyền Contents: Read and write cho đúng repository.</div><div class="form-grid"><label>GitHub username / organization<input id="ghOwner" placeholder="hachihi" /></label><label>Repository<input id="ghRepo" placeholder="hachihi-pc-setup" /></label><label>Branch<input id="ghBranch" value="main" /></label><label>Fine-grained token<input id="ghToken" type="password" placeholder="github_pat_…" autocomplete="off" /></label></div><div class="admin-tools"><button type="button" class="btn btn-soft" id="loadCatalogBtn">Tải JSON hiện tại</button><button type="button" class="btn btn-soft" id="validateBtn">Kiểm tra JSON</button><button type="button" class="btn btn-soft" id="exportCatalogBtn">Xuất JSON</button></div><label class="editor-label">Nội dung catalog/apps.json<textarea id="catalogEditor" spellcheck="false"></textarea></label><div class="modal-foot"><span id="adminStatus" class="muted">Không lưu token trên server.</span><button type="button" class="btn btn-primary" id="publishBtn">Lưu lên GitHub</button></div></form></dialog>
  <dialog id="logsDialog" class="modal"><div class="modal-card"><div class="modal-head"><div><div class="eyebrow">LOCAL ACTIVITY</div><h2>Nhật ký gần đây</h2></div><button class="icon-btn" id="closeLogs">✕</button></div><p class="muted">Nhật ký trên website chỉ ghi thao tác tải bộ cài. Kết quả cài đặt chi tiết nằm trong thư mục logs cạnh file cài đặt trên máy tính.</p><div id="logsList" class="logs-list"></div><div class="modal-foot"><button class="btn btn-soft" id="clearLogsBtn">Xóa nhật ký web</button><button class="btn btn-primary" id="closeLogs2">Đóng</button></div></div></dialog>
  <dialog id="reviewConfirmDialog" class="modal">
    <div class="modal-card">
      <div class="modal-head">
        <div>
          <div class="eyebrow">PRE-INSTALLATION REVIEW</div>
          <h2>Xác nhận danh sách trước khi cài đặt</h2>
        </div>
        <button class="icon-btn" id="closeReviewDialog">✕</button>
      </div>
      <p class="muted">Kiểm tra hoặc bỏ/thêm lại các ứng dụng và font chữ bên dưới trước khi tạo file <b>HACHIHI-Setup.cmd</b>.</p>
      <div class="review-stats" id="reviewSummaryStats"></div>
      <div class="review-sections" id="reviewSectionsBody"></div>
      <div class="modal-foot">
        <button type="button" class="btn btn-ghost" id="reviewBackBtn">← Quay lại chỉnh sửa</button>
        <div class="review-foot-right">
          <button type="button" class="btn btn-soft" id="reviewRestoreBtn" hidden>Khôi phục danh sách ban đầu</button>
          <button type="button" class="btn btn-primary" id="reviewConfirmBtn">Xác nhận &amp; Tạo bộ cài (.cmd) →</button>
        </div>
      </div>
    </div>
  </dialog>
  <dialog id="downloadDialog" class="modal"><div class="modal-card"><div class="modal-head"><div><div class="eyebrow">1-CLICK INSTALLER READY</div><h2 id="downloadTitle">Đã tải bộ cài HACHIHI-Setup.cmd</h2></div><button class="icon-btn" id="closeDownload">✕</button></div><div class="oneclick-box"><div class="download-file oneclick-main"><span class="file-icon cmd">CMD</span><div><b>HACHIHI-Setup.cmd</b><small id="downloadCountLabel">Gồm 0 ứng dụng · Chỉ cần mở là chạy ngay</small></div><button class="btn btn-primary" id="cmdRedownloadBtn">Tải lại (.cmd)</button></div><div class="dialog-font-row"><div class="dialog-font-info"><b>Font chữ tiếng Việt</b><small id="dialogFontSummary">Chưa kèm font tiếng Việt</small></div><label class="font-switch" for="dialogFontSwitch"><input type="checkbox" id="dialogFontSwitch" role="switch" /><span class="font-switch-track" aria-hidden="true"><span></span></span><span class="font-switch-label" id="dialogFontSwitchLabel">Cài Font</span></label></div><div class="oneclick-steps"><div><span>1</span><p>Mở thư mục <b>Downloads</b> (Tải xuống) trên Windows.</p></div><div><span>2</span><p><b>Nhấn đúp</b> vào file <b>HACHIHI-Setup.cmd</b> để bắt đầu cài đặt tự động — <b>không cần mở PowerShell</b>.</p></div><div><span>3</span><p>Giữ tab này mở nếu muốn xem thanh tiến trình và thông báo trạng thái cài đặt theo thời gian thực.</p></div></div></div><div class="notice warning">Nếu Windows SmartScreen hiện thông báo <i>"Windows protected your PC"</i>, hãy nhấn <b>More info</b> → <b>Run anyway</b>. Một số trình cài phần mềm có thể hiện hộp thoại UAC để xác nhận cài đặt.</div><details class="advanced-box"><summary>Tùy chọn nâng cao (tải riêng PowerShell .ps1 &amp; selection.json)</summary><div class="download-steps"><div class="download-file"><span class="file-icon">PS</span><div><b>Install-HachihiApps.ps1</b><small>PowerShell Runner riêng</small></div><a class="btn btn-soft" href="${RUNNER_URL}" download>Tải Runner</a></div><div class="download-file"><span class="file-icon json">{ }</span><div><b>selection.json</b><small id="jsonCountLabel">Danh sách ứng dụng đã chọn</small></div><button class="btn btn-soft" id="selectionDownload">Tải JSON</button></div></div><div class="command"><code>powershell -ExecutionPolicy Bypass -File .\Install-HachihiApps.ps1</code><button class="copy-btn" id="copyCommand">Sao chép</button></div></details><p class="muted small" id="downloadError" style="color:#ff8f8f;display:none"></p><p class="muted small">Không chạy script từ nguồn không rõ. Bạn có thể mở file .cmd bằng Notepad để xem toàn bộ mã trước khi chạy.</p></div></dialog>
`;

const fontStepPanel = createFontStepPanel($('#fontStepHost'), {
  onToggleFonts: (enabled) => {
    if (!state.catalog) return;
    FontManager.setStoredEnabled(enabled);
    const count = FontManager.applyInstallFontsToggle(state.selected, state.catalog, enabled, state.fontPreset, state.fontRepo);
    renderCategories();
    renderApps();
    renderSelection();
    showToast({
      type: enabled ? 'success' : 'info',
      title: enabled ? 'Đã bật cài Font tiếng Việt' : 'Đã tắt cài Font tiếng Việt',
      message: enabled ? `Đã thêm ${count} font tiếng Việt vào danh sách cài đặt.` : 'Đã bỏ các font tiếng Việt khỏi hàng đợi.',
      duration: 3000
    });
  },
  onChangePreset: (preset) => {
    if (!state.catalog) return;
    state.fontPreset = preset;
    FontManager.setStoredPreset(preset);
    FontManager.setStoredEnabled(true);
    const count = FontManager.applyInstallFontsToggle(state.selected, state.catalog, true, preset, state.fontRepo);
    renderCategories();
    renderApps();
    renderSelection();
    showToast({
      type: 'success',
      title: preset === 'all' ? 'Đã chọn toàn bộ font & gói GitHub' : 'Đã chọn bộ font tiếng Việt thiết yếu',
      message: `${count} mục font sẵn sàng cài vào Windows.`,
      duration: 2800
    });
  },
  onToggleSingleFont: (fontId) => {
    if (!state.catalog) return;
    if (state.selected.has(fontId)) {
      state.selected.delete(fontId);
    } else {
      state.selected.add(fontId);
    }
    const status = FontManager.getStatus(state.selected, state.catalog, state.fontRepo);
    FontManager.setStoredEnabled(status.hasAnyFont);
    renderCategories();
    renderApps();
    renderSelection();
  },
  onOpenFontsCategory: () => {
    if (!state.catalog) return;
    state.category = 'fonts';
    state.onlyFavorites = false;
    $('#favoritesToggle').classList.remove('active');
    renderCategories();
    renderApps();
    document.querySelector('.workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  onAddCustomFontPack: ({ packType, name, downloadUrl }) => {
    if (!state.catalog) return false;
    try {
      const created = FontManager.saveCustomFont({ packType, name, downloadUrl });
      FontManager.ensureCatalogHasEssentialFonts(state.catalog, state.fontRepo);
      state.selected.add(created.id);
      FontManager.setStoredEnabled(true);
      updateCatalogMeta();
      renderCategories();
      renderApps();
      renderSelection();
      showToast({
        type: 'success',
        title: `Đã thêm ${created.shortName}`,
        message: 'Gói font từ GitHub đã được thêm và chọn sẵn trong danh sách cài.',
        duration: 4200
      });
      return true;
    } catch (e) {
      showToast({ type: 'error', title: 'Link font chưa hợp lệ', message: e.message });
      return false;
    }
  },
  onRemoveCustomFontPack: (fontId) => {
    if (!state.catalog) return;
    FontManager.removeCustomFont(fontId);
    state.selected.delete(fontId);
    state.catalog.apps = state.catalog.apps.filter((a) => a.id !== fontId);
    const status = FontManager.getStatus(state.selected, state.catalog, state.fontRepo);
    FontManager.setStoredEnabled(status.hasAnyFont);
    updateCatalogMeta();
    renderCategories();
    renderApps();
    renderSelection();
    showToast({ type: 'info', title: 'Đã xóa gói font tùy chỉnh', duration: 2500 });
  },
  onFetchRepoCollection: async (collectionId) => {
    if (!state.catalog || !state.fontRepo) return;
    const col = state.fontRepo.collections.find((c) => c.id === collectionId);
    if (!col) return;
    try {
      const unpacked = await FontManager.fetchAndUnpackFontArchive(col, {
        onProgress: () => fontStepPanel.render({ catalog: state.catalog, fontRepo: state.fontRepo, selectedSet: state.selected, preset: state.fontPreset })
      });
      state.selected.add(col.id);
      FontManager.setStoredEnabled(true);
      renderCategories();
      renderApps();
      renderSelection();
      showToast({
        type: 'success',
        title: `Giải nén xong ${col.shortName}`,
        message: `Tìm thấy ${unpacked.fonts.length} file font (.ttf/.otf) từ GitHub.`,
        duration: 4500
      });
    } catch (e) {
      fontStepPanel.render({ catalog: state.catalog, fontRepo: state.fontRepo, selectedSet: state.selected, preset: state.fontPreset });
      showToast({
        type: 'error',
        title: `Chưa tải được ${col.shortName}`,
        message: e.message,
        duration: 6000
      });
    }
  },
  onFetchAllRepo: async () => {
    if (!state.catalog || !state.fontRepo) return;
    const outcomes = await FontManager.fetchAllRepoCollections(state.fontRepo, {
      onProgress: () => fontStepPanel.render({ catalog: state.catalog, fontRepo: state.fontRepo, selectedSet: state.selected, preset: state.fontPreset })
    });
    let okCount = 0;
    for (const item of outcomes) {
      if (item.result.status === 'fulfilled') {
        okCount++;
        state.selected.add(item.collection.id);
      }
    }
    if (okCount > 0) FontManager.setStoredEnabled(true);
    renderCategories();
    renderApps();
    renderSelection();
    showToast({
      type: okCount === outcomes.length ? 'success' : 'warning',
      title: okCount > 0 ? `Đã giải nén ${okCount}/${outcomes.length} gói font GitHub` : 'Chưa tải được gói ABC / VNI từ GitHub',
      message: okCount > 0
        ? 'Các gói font đã được chọn sẵn trong danh sách cài đặt.'
        : 'Hãy upload file abc-tcvn3.zip / vni-fonts.zip lên GitHub hoặc nhấn "Đổi link" để trỏ tới file .zip hiện có.',
      duration: 5500
    });
  },
  onUpdateRepoUrl: (collectionId, rawUrl) => {
    if (!state.catalog || !state.fontRepo) return false;
    try {
      const normalized = FontRepo.setCollectionUrl(collectionId, rawUrl);
      state.fontRepo = FontRepo.applyOverrides(state.fontRepo);
      FontManager.ensureCatalogHasEssentialFonts(state.catalog, state.fontRepo);
      renderApps();
      renderSelection();
      showToast({ type: 'success', title: 'Đã cập nhật URL GitHub', message: normalized, duration: 3500 });
      return true;
    } catch (e) {
      showToast({ type: 'error', title: 'URL chưa hợp lệ', message: e.message });
      return false;
    }
  },
  onResetRepoUrls: async () => {
    FontRepo.resetOverrides();
    state.fontRepo = await FontRepo.load();
    FontManager.ensureCatalogHasEssentialFonts(state.catalog, state.fontRepo);
    renderApps();
    renderSelection();
    showToast({ type: 'info', title: 'Đã khôi phục cấu hình FontRepo mặc định', duration: 2800 });
  }
});

const progressPanel = createProgressPanel($('#progressHost'), {
  onRunDemo: ({ includeError }) => runDemoQueue(includeError),
  onStop: () => stopActiveQueue(),
  onRetryLive: () => startLivePolling(true),
  onLoadSummary: (file) => loadSummaryJsonFile(file)
});

const analyticsDashboard = createAnalyticsDashboard($('#dashboardHost'), {
  onClearHistory: () => {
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
    for (const id of ids) {
      if (validIds.has(id)) {
        state.selected.add(id);
        added++;
      }
    }
    FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
    renderCategories();
    renderApps();
    renderSelection();
    showToast({ type: 'success', title: `Đã chọn ${added} ứng dụng hay dùng nhất`, duration: 2800 });
  }
});

function saveLog(action, detail) {
  state.logs.unshift({ time: new Date().toLocaleString('vi-VN'), action, detail });
  state.logs = state.logs.slice(0, 30);
  localStorage.setItem('hch-logs', JSON.stringify(state.logs));
}
function persistFavorites() { localStorage.setItem('hch-favorites', JSON.stringify([...state.favorites])); }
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
  } else if (app.status === 'failed') {
    showToast({
      type: 'error',
      title: `Cài thất bại: ${app.name}`,
      message: app.message || 'Không thể hoàn tất cài đặt ứng dụng này.',
      duration: 6500
    });
  } else if (app.status === 'skipped') {
    showToast({
      type: 'info',
      title: `Bỏ qua: ${app.name}`,
      message: app.message || 'Ứng dụng đã có sẵn trên máy.',
      duration: 3200
    });
  }
}

function notifyQueueFinished(apps, prefix = 'Hoàn tất hàng đợi cài đặt') {
  const success = apps.filter((a) => a.status === 'success').length;
  const skipped = apps.filter((a) => a.status === 'skipped').length;
  const failed = apps.filter((a) => a.status === 'failed').length;
  showToast({
    type: failed > 0 ? 'warning' : 'success',
    title: prefix,
    message: `${success} thành công · ${skipped} bỏ qua · ${failed} lỗi`,
    duration: 5500
  });
}

function syncIdleQueueWithSelection() {
  if (!state.catalog || queueState.isActive) return;
  if (queueState.mode !== 'idle' && queueState.mode !== 'waiting') return;
  const apps = state.catalog.apps
    .filter((a) => state.selected.has(a.id))
    .map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      packageId: a.packageId,
      sub: a.type === 'font' ? 'Font' : a.packageId,
      status: 'pending',
      message: 'Đang chờ'
    }));
  queueState.apps = apps;
  queueState.currentName = '';
  progressPanel.render(queueState);
}

function stopLivePolling() {
  if (livePollTimer) {
    clearInterval(livePollTimer);
    livePollTimer = null;
  }
}

function stopActiveQueue() {
  demoRunToken++;
  stopLivePolling();
  queueState.isActive = false;
  if (queueState.mode === 'demo' || queueState.mode === 'live' || queueState.mode === 'waiting') {
    queueState.mode = 'idle';
  }
  syncIdleQueueWithSelection();
  showToast({ type: 'info', title: 'Đã dừng theo dõi', message: 'Tiến trình theo dõi trên website đã tạm dừng.' });
}

async function pollLiveRunnerOnce(manualCheck = false) {
  try {
    const res = await fetch(`${LIVE_BRIDGE_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    if (!payload || !Array.isArray(payload.apps)) return;

    queueState.mode = 'live';
    queueState.isActive = payload.status === 'running';
    queueState.currentName = payload.currentName || '';
    queueState.apps = payload.apps.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      packageId: a.packageId,
      sub: a.type === 'font' ? 'Font' : a.packageId,
      status: a.status || 'pending',
      message: a.message || ''
    }));

    for (const app of queueState.apps) {
      const prev = lastNotifiedStatuses.get(app.id);
      if (prev !== app.status && ['success', 'skipped', 'failed'].includes(app.status)) {
        lastNotifiedStatuses.set(app.id, app.status);
        notifyAppOutcome(app);
      }
    }

    progressPanel.render(queueState);

    if (payload.status === 'completed' || payload.status === 'failed') {
      stopLivePolling();
      queueState.isActive = false;
      progressPanel.render(queueState);
      if (!completedNotified) {
        completedNotified = true;
        InstallHistoryStore.recordSession({
          sessionId: payload.sessionId || queueState.sessionId || `live-${Date.now()}`,
          source: 'live',
          apps: queueState.apps
        });
        analyticsDashboard.render();
        notifyQueueFinished(queueState.apps, 'Runner Windows đã hoàn tất');
      }
    }
  } catch {
    if (manualCheck) {
      showToast({
        type: 'warning',
        title: 'Chưa kết nối được Runner Windows',
        message: 'Hãy đảm bảo file HACHIHI-Setup.cmd đang chạy trên Windows (cổng 47832).',
        duration: 5000
      });
    }
  }
}

function startLivePolling(manual = false) {
  stopLivePolling();
  demoRunToken++;
  if (manual) {
    lastNotifiedStatuses = new Map();
    completedNotified = false;
  }
  pollLiveRunnerOnce(manual);
  livePollTimer = setInterval(() => pollLiveRunnerOnce(false), 900);
}

async function runDemoQueue(includeError = false) {
  if (!state.catalog) return;
  const selectedApps = state.catalog.apps.filter((a) => state.selected.has(a.id));
  if (!selectedApps.length) {
    showToast({ type: 'warning', title: 'Chưa chọn phần mềm', message: 'Hãy chọn ít nhất 1 ứng dụng để chạy thử tiến trình.' });
    return;
  }

  stopLivePolling();
  const token = ++demoRunToken;
  queueState.mode = 'demo';
  queueState.isActive = true;
  queueState.currentName = '';
  queueState.apps = selectedApps.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type,
    packageId: a.packageId,
    sub: a.type === 'font' ? 'Font' : a.packageId,
    status: 'pending',
    message: 'Đang chờ'
  }));
  progressPanel.render(queueState);

  const errorIndex = includeError ? Math.min(queueState.apps.length - 1, Math.floor(queueState.apps.length / 2)) : -1;

  for (let i = 0; i < queueState.apps.length; i++) {
    if (token !== demoRunToken) return;
    const item = queueState.apps[i];
    item.status = 'running';
    item.message = item.type === 'font' ? 'Đang tải và cài font…' : 'Đang kiểm tra & cài WinGet…';
    queueState.currentName = item.name;
    progressPanel.render(queueState);

    await new Promise((r) => setTimeout(r, 750));
    if (token !== demoRunToken) return;

    if (i === errorIndex) {
      item.status = 'failed';
      item.message = 'WinGet trả về mã lỗi 1603 (mô phỏng lỗi cài đặt).';
    } else if (i % 4 === 2 && i !== errorIndex) {
      item.status = 'skipped';
      item.message = 'Đã có sẵn trên máy (bỏ qua)';
    } else {
      item.status = 'success';
      item.message = item.type === 'font' ? 'Đã cài font cho người dùng hiện tại' : 'Cài đặt thành công';
    }

    progressPanel.render(queueState);
    notifyAppOutcome(item);
  }

  if (token !== demoRunToken) return;
  queueState.isActive = false;
  queueState.currentName = '';
  progressPanel.render(queueState);
  InstallHistoryStore.recordSession({
    sessionId: `demo-${token}-${Date.now()}`,
    source: 'demo',
    apps: queueState.apps
  });
  analyticsDashboard.render();
  notifyQueueFinished(queueState.apps, 'Hoàn tất chạy thử tiến trình');
}

async function loadSummaryJsonFile(file) {
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!Array.isArray(data.results)) throw new Error('File không đúng định dạng *-summary.json của HACHIHI.');
    stopLivePolling();
    demoRunToken++;
    queueState.mode = 'summary';
    queueState.isActive = false;
    queueState.currentName = '';
    const catalogById = new Map((state.catalog?.apps || []).map((a) => [a.id, a]));
    queueState.apps = data.results.map((r) => {
      const catItem = catalogById.get(r.id);
      return {
        id: r.id || r.name,
        name: r.name || r.id,
        type: catItem?.type || 'winget',
        sub: 'Từ file nhật ký',
        status: String(r.status || 'failed').toLowerCase(),
        message: r.message || ''
      };
    });
    progressPanel.render(queueState);
    InstallHistoryStore.recordSession({
      sessionId: `summary-${data.startedAt || file.name}`,
      timestamp: data.finishedAt || undefined,
      source: 'summary',
      apps: queueState.apps
    });
    analyticsDashboard.render();
    notifyQueueFinished(queueState.apps, `Đã nạp nhật ký: ${file.name}`);
  } catch (e) {
    showToast({ type: 'error', title: 'Không đọc được file nhật ký', message: e.message });
  }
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
  let apps = state.catalog.apps.filter((a) => a.enabled);
  if (state.category !== 'all') apps = apps.filter((a) => a.category === state.category);
  if (state.onlyFavorites) apps = apps.filter((a) => state.favorites.has(a.id));
  if (state.search && state.search.trim()) {
    const rawQ = state.search.trim().toLowerCase();
    const normQ = normalizeSearchText(rawQ);
    apps = apps.filter((a) => {
      const cat = state.catalog.categories.find((c) => c.id === a.category);
      const haystack = [
        a.name,
        a.description,
        a.packageId,
        a.category,
        a.type,
        cat?.name,
        cat?.description,
        ...(a.tags || [])
      ]
        .filter(Boolean)
        .join(' ');
      return haystack.toLowerCase().includes(rawQ) || normalizeSearchText(haystack).includes(normQ);
    });
  }
  return apps;
}

function updateCategoryCheckControls(visibleApps = getVisibleApps()) {
  const selectAllEl = $('#catSelectAllCheck');
  const deselectAllEl = $('#catDeselectAllCheck');
  const recommendEl = $('#catRecommendCheck');
  if (!selectAllEl || !deselectAllEl || !recommendEl) return;

  const total = visibleApps.length;
  const selectedInView = visibleApps.filter((a) => state.selected.has(a.id)).length;
  const recApps = visibleApps.filter(isAppRecommended);
  const recSelected = recApps.filter((a) => state.selected.has(a.id)).length;

  selectAllEl.disabled = total === 0;
  deselectAllEl.disabled = total === 0;
  recommendEl.disabled = recApps.length === 0;

  selectAllEl.checked = total > 0 && selectedInView === total;
  selectAllEl.indeterminate = selectedInView > 0 && selectedInView < total;

  deselectAllEl.checked = total > 0 && selectedInView === 0;

  recommendEl.checked = recApps.length > 0 && recSelected === recApps.length;
  recommendEl.indeterminate = recSelected > 0 && recSelected < recApps.length;
}

function renderCategories() {
  const cats = [{ id: 'all', name: 'Tất cả phần mềm', icon: '▦' }, ...state.catalog.categories];
  $('#categoryNav').innerHTML = cats
    .map((c) => {
      const catApps =
        c.id === 'all'
          ? state.catalog.apps.filter((a) => a.enabled)
          : state.catalog.apps.filter((a) => a.enabled && a.category === c.id);
      const selectedCount = catApps.filter((a) => state.selected.has(a.id)).length;
      const allSelected = catApps.length > 0 && selectedCount === catApps.length;
      return `
        <div class="category-row ${state.category === c.id ? 'active' : ''}">
          <label class="category-check-wrap" title="Chọn hết / bỏ hết nhóm ${escapeHtml(c.name)}">
            <input type="checkbox" class="category-checkbox" data-cat-toggle="${escapeHtml(c.id)}" ${allSelected ? 'checked' : ''} />
          </label>
          <button type="button" class="category-link ${state.category === c.id ? 'active' : ''}" data-category="${escapeHtml(c.id)}">
            <span>${c.icon}</span>${escapeHtml(c.name)}
            <small>${selectedCount}/${catApps.length}</small>
          </button>
        </div>
      `;
    })
    .join('');

  $('#categoryNav').querySelectorAll('[data-cat-toggle]').forEach((cb) => {
    const id = cb.dataset.catToggle;
    const catApps =
      id === 'all'
        ? state.catalog.apps.filter((a) => a.enabled)
        : state.catalog.apps.filter((a) => a.enabled && a.category === id);
    const selectedCount = catApps.filter((a) => state.selected.has(a.id)).length;
    cb.indeterminate = selectedCount > 0 && selectedCount < catApps.length;

    cb.addEventListener('change', (e) => {
      e.stopPropagation();
      const checked = cb.checked;
      for (const a of catApps) {
        if (checked) state.selected.add(a.id);
        else state.selected.delete(a.id);
      }
      FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
      renderCategories();
      renderApps();
      renderSelection();
    });
  });

  $('#categoryNav').querySelectorAll('[data-category]').forEach((b) =>
    b.addEventListener('click', () => {
      state.category = b.dataset.category;
      state.onlyFavorites = false;
      $('#favoritesToggle').classList.remove('active');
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

function renderApps() {
  const apps = getVisibleApps();
  $('#resultCount').textContent = `${apps.length} ứng dụng`;
  const topCountEl = $('#topSearchCount');
  const topClearEl = $('#topSearchClear');
  if (topCountEl && topClearEl) {
    const hasQuery = Boolean(state.search && state.search.trim());
    topCountEl.hidden = !hasQuery;
    topClearEl.hidden = !hasQuery;
    if (hasQuery) topCountEl.textContent = `${apps.length} kết quả`;
  }
  updateCategoryCheckControls(apps);
  updateViewButtons();

  const gridEl = $('#appGrid');
  gridEl.className = `app-grid ${state.viewMode === 'compact' ? 'is-compact' : state.viewMode === 'list' ? 'is-table' : ''}`;

  if (!apps.length) {
    gridEl.innerHTML = '<div class="empty">Không tìm thấy ứng dụng phù hợp.</div>';
    return;
  }

  if (state.viewMode === 'list') {
    const allChecked = apps.every((a) => state.selected.has(a.id));
    gridEl.innerHTML = `
      <div class="excel-table-wrap">
        <table class="excel-table">
          <thead>
            <tr>
              <th class="col-check"><input type="checkbox" id="excelHeaderCheck" title="Chọn hết / Bỏ hết" ${allChecked ? 'checked' : ''} /></th>
              <th class="col-idx">#</th>
              <th class="col-name">Tên ứng dụng / Font</th>
              <th class="col-cat">Danh mục</th>
              <th class="col-id">Mã gói / Loại</th>
              <th class="col-rec">Gợi ý</th>
              <th class="col-desc">Mô tả</th>
              <th class="col-fav">♥</th>
            </tr>
          </thead>
          <tbody>
            ${apps
              .map((a, idx) => {
                const cat = state.catalog.categories.find((c) => c.id === a.category);
                const chosen = state.selected.has(a.id);
                const fav = state.favorites.has(a.id);
                const rec = isAppRecommended(a);
                const pkgOrType = a.type === 'font' ? 'FONT (.ttf/.zip)' : a.packageId || 'WINGET';
                return `
                  <tr class="excel-row ${chosen ? 'chosen' : ''}" data-card="${escapeHtml(a.id)}">
                    <td class="col-check"><input type="checkbox" data-app="${escapeHtml(a.id)}" ${chosen ? 'checked' : ''} /></td>
                    <td class="col-idx">${idx + 1}</td>
                    <td class="col-name">
                      <span class="excel-app-icon">${cat?.icon || '▣'}</span>
                      <b>${escapeHtml(a.name)}</b>
                    </td>
                    <td class="col-cat">${escapeHtml(cat?.name || 'Khác')}</td>
                    <td class="col-id"><code>${escapeHtml(pkgOrType)}</code></td>
                    <td class="col-rec">${rec ? '<span class="rec-badge">★ Recommend</span>' : '<span class="muted-dash">—</span>'}</td>
                    <td class="col-desc">${escapeHtml(a.description || '')}</td>
                    <td class="col-fav"><button type="button" class="favorite excel-fav ${fav ? 'is-fav' : ''}" data-fav="${escapeHtml(a.id)}" title="${fav ? 'Bỏ yêu thích' : 'Thêm yêu thích'}">${fav ? '♥' : '♡'}</button></td>
                  </tr>
                `;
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
        for (const a of apps) {
          if (headerCheck.checked) state.selected.add(a.id);
          else state.selected.delete(a.id);
        }
        FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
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
        const fav = state.favorites.has(a.id);
        const rec = isAppRecommended(a);
        return `<article class="app-card ${chosen ? 'chosen' : ''}" data-card="${escapeHtml(a.id)}"><label class="app-select"><input type="checkbox" data-app="${escapeHtml(a.id)}" ${chosen ? 'checked' : ''}><span class="checkmark">✓</span></label><button type="button" class="favorite ${fav ? 'is-fav' : ''}" data-fav="${escapeHtml(a.id)}" title="${fav ? 'Bỏ yêu thích' : 'Thêm yêu thích'}">${fav ? '♥' : '♡'}</button><div class="app-icon-row"><div class="app-icon ${escapeHtml(a.category)}">${cat?.icon || '▣'}</div>${rec ? '<span class="rec-badge">★ Recommend</span>' : ''}</div><div class="app-name">${escapeHtml(a.name)}</div><div class="app-desc">${escapeHtml(a.description || '')}</div><div class="app-meta"><span>${escapeHtml(cat?.name || 'Khác')}</span><span>${a.type === 'font' ? 'FONT' : 'WINGET'}</span></div></article>`;
      })
      .join('');
  }

  gridEl.querySelectorAll('[data-app]').forEach((el) =>
    el.addEventListener('change', (e) => {
      e.stopPropagation();
      el.checked ? state.selected.add(el.dataset.app) : state.selected.delete(el.dataset.app);
      FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
      renderCategories();
      renderApps();
      renderSelection();
    })
  );
  gridEl.querySelectorAll('[data-card]').forEach((card) =>
    card.addEventListener('click', (e) => {
      if (e.target.closest('.favorite') || e.target.closest('.app-select') || e.target.closest('input[data-app]')) return;
      const id = card.dataset.card;
      state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
      FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
      renderCategories();
      renderApps();
      renderSelection();
    })
  );
  gridEl.querySelectorAll('[data-fav]').forEach((el) =>
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = el.dataset.fav;
      const added = !state.favorites.has(id);
      added ? state.favorites.add(id) : state.favorites.delete(id);
      persistFavorites();
      renderApps();
      updateFavButton();
      const appObj = state.catalog.apps.find((a) => a.id === id);
      if (appObj) {
        showToast({
          type: 'info',
          title: added ? 'Đã lưu yêu thích' : 'Đã bỏ yêu thích',
          message: appObj.name,
          duration: 2400
        });
      }
    })
  );
}

function updateFavButton() {
  const btn = $('#selectFavBtn');
  if (!btn || !state.catalog) return;
  const enabledFavs = state.catalog.apps.filter((a) => a.enabled && state.favorites.has(a.id)).length;
  btn.disabled = enabledFavs === 0;
  btn.textContent = enabledFavs ? `♥ Chọn yêu thích (${enabledFavs})` : '♥ Chọn yêu thích';
}

function updateCatalogMeta() {
  if (!state.catalog) return;
  $('#catalogMeta').textContent = `${state.catalog.apps.filter((a) => a.enabled).length} ứng dụng · Phiên bản ${state.catalog.catalogVersion || '1.0'}`;
}

function renderSelection() {
  const apps = state.catalog.apps.filter((a) => state.selected.has(a.id));
  const fontCount = apps.filter((a) => a.type === 'font').length;
  const appCount = apps.length - fontCount;
  $('#selectedCount').textContent = apps.length;
  $('#selectedNames').textContent = apps.length ? apps.map((a) => a.name).join(', ') : 'Chưa chọn ứng dụng nào';
  const subNote = $('#selectionSubNote');
  if (subNote) {
    subNote.textContent = apps.length
      ? `Bao gồm ${appCount} phần mềm + ${fontCount} font tiếng Việt · Tải 1 file .cmd, nhấn đúp là chạy.`
      : 'Tải 1 file HACHIHI-Setup.cmd, nhấn đúp để cài tuần tự trên Windows.';
  }
  $('#downloadBtn').disabled = !apps.length;

  const fontStatus = FontManager.getStatus(state.selected, state.catalog, state.fontRepo);
  const dialogFontSummary = $('#dialogFontSummary');
  const dialogFontSwitch = $('#dialogFontSwitch');
  const dialogFontLabel = $('#dialogFontSwitchLabel');
  if (dialogFontSummary) dialogFontSummary.textContent = FontManager.getSelectionSummaryText(state.selected, state.catalog, state.fontRepo);
  if (dialogFontSwitch) dialogFontSwitch.checked = fontStatus.hasAnyFont;
  if (dialogFontLabel) dialogFontLabel.textContent = fontStatus.hasAnyFont ? `Đang bật (${fontStatus.selectedCount})` : 'Đang tắt';

  updateCategoryCheckControls();
  fontStepPanel.render({ catalog: state.catalog, fontRepo: state.fontRepo, selectedSet: state.selected, preset: state.fontPreset });
  syncIdleQueueWithSelection();
}

function getSelection(){
  const sessionId = typeof crypto?.randomUUID === 'function' ? crypto.randomUUID() : `hch-${Date.now()}`;
  return {
    schemaVersion:1,
    sessionId,
    generatedAt:new Date().toISOString(),
    source:'HACHIHI PC Setup',
    apps:state.catalog.apps.filter(a=>state.selected.has(a.id)).map(({id,name,type,packageId,downloadUrl,sha256,description})=>({id,name,type,packageId,downloadUrl,sha256,description}))
  };
}

function downloadBlob(name, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadText(name, text, mime) {
  downloadBlob(name, text, mime);
}

async function ensureRunnerScript() {
  if (state.runnerScript) return state.runnerScript;
  const res = await fetch(RUNNER_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Không tải được Runner (HTTP ${res.status})`);
  state.runnerScript = await res.text();
  return state.runnerScript;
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
    fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true
    }).catch(() => {});
  } catch {
    // Skip silently if blocked
  }
}

async function triggerOneClickDownload() {
  const errEl = $('#downloadError');
  errEl.style.display = 'none';
  const data = getSelection();
  $('#downloadCountLabel').textContent = `Gồm ${data.apps.length} ứng dụng · Chỉ cần nhấn đúp là chạy`;
  $('#jsonCountLabel').textContent = `Danh sách ${data.apps.length} ứng dụng đã chọn`;
  try {
    const runner = await ensureRunnerScript();
    const cmdText = buildOneClickCmdText(runner, data);
    downloadBlob('HACHIHI-Setup.cmd', cmdText, 'application/octet-stream');
    $('#downloadTitle').textContent = 'Đã tải HACHIHI-Setup.cmd';
    saveLog('Tải bộ cài 1-click', `${data.apps.length} ứng dụng (.cmd)`);
    trackEvent('download', {
      file: 'HACHIHI-Setup.cmd',
      appsCount: data.apps.length,
      apps: data.apps.map((a) => a.name)
    });

    lastNotifiedStatuses = new Map();
    completedNotified = false;
    queueState.mode = 'waiting';
    queueState.isActive = false;
    queueState.sessionId = data.sessionId;
    queueState.apps = data.apps.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      packageId: a.packageId,
      sub: a.type === 'font' ? 'Font' : a.packageId,
      status: 'pending',
      message: 'Đang chờ mở file .cmd trên Windows'
    }));
    progressPanel.render(queueState);
    InstallHistoryStore.recordSession({
      sessionId: data.sessionId,
      timestamp: data.generatedAt,
      source: 'cmd',
      apps: data.apps.map((a) => ({ ...a, status: 'queued' }))
    });
    analyticsDashboard.render();
    startLivePolling(false);

    showToast({
      type: 'success',
      title: 'Đã tải HACHIHI-Setup.cmd',
      message: `Gồm ${data.apps.length} ứng dụng. Mở file để bắt đầu cài và theo dõi tiến độ.`
    });
  } catch (e) {
    $('#downloadTitle').textContent = 'Không tạo được file .cmd';
    errEl.textContent = `Lỗi: ${e.message}. Bạn có thể dùng mục Tùy chọn nâng cao bên dưới.`;
    errEl.style.display = 'block';
    showToast({ type: 'error', title: 'Không tạo được bộ cài', message: e.message });
  }
}

function validateCatalog(c){
  if(!c||c.schemaVersion!==1||!Array.isArray(c.categories)||!Array.isArray(c.apps))throw new Error('Cấu trúc catalog không hợp lệ hoặc schemaVersion không phải 1.');
  const ids=new Set();
  for(const a of c.apps){
    if(!a.id||!a.name||!a.category||!['winget','font'].includes(a.type))throw new Error(`Ứng dụng thiếu trường bắt buộc hoặc type không hợp lệ: ${a.id||'(không có ID)'}`);
    if(ids.has(a.id))throw new Error(`Trùng ID ứng dụng: ${a.id}`);
    ids.add(a.id);
    if(a.type==='winget'&&!a.packageId)throw new Error(`${a.name}: thiếu packageId.`);
    if(a.type==='font'&&a.enabled&&!a.downloadUrl)throw new Error(`${a.name}: font đang bật nhưng chưa có downloadUrl.`);
    if(a.type==='font'&&a.downloadUrl&&!/^https:\/\//i.test(a.downloadUrl))throw new Error(`${a.name}: downloadUrl phải dùng HTTPS.`);
  }
  return true;
}

async function init(){
  try{
    const [res, fontRepo] = await Promise.all([
      fetch(CATALOG_URL,{cache:'no-store'}),
      FontRepo.load()
    ]);
    if(!res.ok)throw new Error(`HTTP ${res.status}`);
    state.fontRepo = fontRepo;
    state.catalog=await res.json();
    FontManager.ensureCatalogHasEssentialFonts(state.catalog, state.fontRepo);
    validateCatalog(state.catalog);
    state.selected=new Set(state.catalog.apps.filter(a=>a.enabled&&a.defaultSelected).map(a=>a.id));
    if (FontManager.getStoredEnabled()) {
      FontManager.applyInstallFontsToggle(state.selected, state.catalog, true, state.fontPreset, state.fontRepo);
    }
    updateCatalogMeta();
    renderCategories();
    renderApps();
    renderSelection();
    updateFavButton();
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
  const wingetItems = reviewItems.filter((a) => a.type === 'winget');
  const fontItems = reviewItems.filter((a) => a.type === 'font');

  const selectedAppsCount = wingetItems.filter((a) => state.selected.has(a.id)).length;
  const selectedFontsCount = fontItems.filter((a) => state.selected.has(a.id)).length;
  const totalSelected = selectedAppsCount + selectedFontsCount;

  $('#reviewSummaryStats').innerHTML = `
    <span class="review-stat-pill">💻 <b>${selectedAppsCount}</b> phần mềm Windows</span>
    <span class="review-stat-pill">🔤 <b>${selectedFontsCount}</b> font / gói font tiếng Việt</span>
    <span class="review-stat-pill is-total">✓ Tổng cộng <b>${totalSelected}</b> mục sẽ cài</span>
  `;

  const renderGroup = (title, emptyMsg, items, badgeFallback) => {
    const rows = items.length
      ? items
          .map((item) => {
            const checked = state.selected.has(item.id);
            const cat = state.catalog.categories.find((c) => c.id === item.category);
            const meta = item.type === 'font' ? item.publisher || 'Font tiếng Việt' : item.packageId || badgeFallback;
            return `
              <label class="review-item ${checked ? 'is-checked' : 'is-unchecked'}">
                <input type="checkbox" data-review-toggle="${escapeHtml(item.id)}" ${checked ? 'checked' : ''} />
                <span class="review-item-icon">${cat?.icon || (item.type === 'font' ? '🔤' : '▣')}</span>
                <span class="review-item-main">
                  <b>${escapeHtml(item.name)}</b>
                  <small>${escapeHtml(cat?.name || '')} · <code>${escapeHtml(meta)}</code></small>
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
    ${renderGroup('Phần mềm Windows (WinGet)', 'Chưa chọn phần mềm nào.', wingetItems, 'WinGet')}
    ${renderGroup('Font chữ tiếng Việt & Gói GitHub', 'Chưa chọn font chữ tiếng Việt nào.', fontItems, 'Font')}
  `;

  $('#reviewSectionsBody').querySelectorAll('[data-review-toggle]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.reviewToggle;
      if (cb.checked) state.selected.add(id);
      else state.selected.delete(id);
      FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
      renderCategories();
      renderApps();
      renderSelection();
      renderReviewConfirmModal();
    });
  });

  const changedFromSnapshot =
    reviewSnapshotIds.some((id) => !state.selected.has(id)) ||
    [...state.selected].some((id) => !reviewSnapshotIds.includes(id));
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
  if (!state.catalog || state.selected.size === 0) return;
  reviewSnapshotIds = [...state.selected];
  renderReviewConfirmModal();
  $('#reviewConfirmDialog').showModal();
}

function setSearchQuery(value, sourceInput = null) {
  state.search = value || '';
  const topEl = $('#topSearchInput');
  const toolEl = $('#searchInput');
  if (topEl && sourceInput !== topEl) topEl.value = state.search;
  if (toolEl && sourceInput !== toolEl) toolEl.value = state.search;
  renderApps();
}

applyTheme(savedTheme);
updateViewButtons();
analyticsDashboard.render();
document.querySelectorAll('[data-view-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.viewMode;
    if (!['grid', 'compact', 'list'].includes(mode)) return;
    state.viewMode = mode;
    localStorage.setItem('hch-view-mode', mode);
    renderApps();
  });
});
$('#themeToggle').addEventListener('click',()=>{applyTheme(document.documentElement.dataset.theme==='dark'?'light':'dark');});
$('#topSearchInput').addEventListener('input', (e) => setSearchQuery(e.target.value, e.target));
$('#topSearchInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    document.querySelector('.workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } else if (e.key === 'Escape') {
    setSearchQuery('');
    e.target.blur();
  }
});
$('#topSearchClear').addEventListener('click', () => {
  setSearchQuery('');
  $('#topSearchInput')?.focus();
});
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    $('#topSearchInput')?.focus();
    $('#topSearchInput')?.select();
  }
});
$('#searchInput').addEventListener('input', (e) => setSearchQuery(e.target.value, e.target));
$('#favoritesToggle').addEventListener('click',()=>{state.onlyFavorites=!state.onlyFavorites;state.category='all';$('#favoritesToggle').classList.toggle('active',state.onlyFavorites);renderCategories();renderApps();});
$('#selectFavBtn').addEventListener('click',()=>{state.catalog.apps.filter(a=>a.enabled&&state.favorites.has(a.id)).forEach(a=>state.selected.add(a.id));renderCategories();renderApps();renderSelection();});
$('#selectAllBtn').addEventListener('click',()=>{state.catalog.apps.filter(a=>a.enabled&&a.defaultSelected).forEach(a=>state.selected.add(a.id));if(FontManager.getStoredEnabled()){FontManager.applyInstallFontsToggle(state.selected,state.catalog,true,state.fontPreset,state.fontRepo);}renderCategories();renderApps();renderSelection();});
$('#clearBtn').addEventListener('click',()=>{state.selected.clear();FontManager.setStoredEnabled(false);renderCategories();renderApps();renderSelection();});

$('#catSelectAllCheck').addEventListener('change', (e) => {
  if (!state.catalog) return;
  const visible = getVisibleApps();
  for (const a of visible) {
    if (e.target.checked) state.selected.add(a.id);
    else state.selected.delete(a.id);
  }
  FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
  renderCategories();
  renderApps();
  renderSelection();
});

$('#catDeselectAllCheck').addEventListener('change', (e) => {
  if (!state.catalog) return;
  const visible = getVisibleApps();
  if (e.target.checked) {
    for (const a of visible) state.selected.delete(a.id);
  } else {
    for (const a of visible) state.selected.add(a.id);
  }
  FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
  renderCategories();
  renderApps();
  renderSelection();
});

$('#catRecommendCheck').addEventListener('change', (e) => {
  if (!state.catalog) return;
  const visible = getVisibleApps();
  const recApps = visible.filter(isAppRecommended);
  for (const a of recApps) {
    if (e.target.checked) state.selected.add(a.id);
    else state.selected.delete(a.id);
  }
  FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
  renderCategories();
  renderApps();
  renderSelection();
  showToast({
    type: e.target.checked ? 'success' : 'info',
    title: e.target.checked ? 'Đã chọn nhóm Recommend' : 'Đã bỏ nhóm Recommend',
    message: `${recApps.length} ứng dụng gợi ý trong mục hiện tại.`,
    duration: 2800
  });
});

$('#downloadBtn').addEventListener('click', () => openReviewConfirmModal());
$('#closeReviewDialog').addEventListener('click', () => $('#reviewConfirmDialog').close());
$('#reviewBackBtn').addEventListener('click', () => $('#reviewConfirmDialog').close());
$('#reviewRestoreBtn').addEventListener('click', () => {
  state.selected = new Set(reviewSnapshotIds);
  FontManager.setStoredEnabled(FontManager.getStatus(state.selected, state.catalog, state.fontRepo).hasAnyFont);
  renderCategories();
  renderApps();
  renderSelection();
  renderReviewConfirmModal();
});
$('#reviewConfirmBtn').addEventListener('click', async () => {
  if (state.selected.size === 0) return;
  $('#reviewConfirmDialog').close();
  await triggerOneClickDownload();
  $('#downloadDialog').showModal();
});
$('#cmdRedownloadBtn').addEventListener('click',async()=>{await triggerOneClickDownload();});
$('#dialogFontSwitch').addEventListener('change',(e)=>{
  if(!state.catalog)return;
  const enabled=e.target.checked;
  FontManager.setStoredEnabled(enabled);
  FontManager.applyInstallFontsToggle(state.selected,state.catalog,enabled,state.fontPreset,state.fontRepo);
  renderCategories();
  renderApps();
  renderSelection();
  const totalCount=state.selected.size;
  $('#downloadCountLabel').textContent=`Gồm ${totalCount} ứng dụng · Nhấn "Tải lại (.cmd)" để áp dụng thay đổi`;
  $('#jsonCountLabel').textContent=`Danh sách ${totalCount} ứng dụng đã chọn`;
  showToast({type:'info',title:enabled?'Đã thêm bộ font tiếng Việt':'Đã bỏ bộ font tiếng Việt',message:'Nhấn "Tải lại (.cmd)" để xuất file cài đặt mới.',duration:3500});
});
$('#closeDownload').addEventListener('click',()=>$('#downloadDialog').close());
$('#downloadDialog')?.querySelector(`a[href="${RUNNER_URL}"]`)?.addEventListener('click',()=>{trackEvent('download',{file:'Install-HachihiApps.ps1',appsCount:0,apps:[]});});
$('#selectionDownload').addEventListener('click',()=>{const data=getSelection();downloadText('selection.json',JSON.stringify(data,null,2),'application/json');saveLog('Tải selection.json',`${data.apps.length} ứng dụng`);trackEvent('download',{file:'selection.json',appsCount:data.apps.length,apps:data.apps.map(a=>a.name)});showToast({type:'success',title:'Đã tải selection.json',message:`Gồm ${data.apps.length} ứng dụng.`});});
$('#copyCommand').addEventListener('click',async()=>{await navigator.clipboard.writeText('powershell -ExecutionPolicy Bypass -File .\\Install-HachihiApps.ps1');$('#copyCommand').textContent='Đã sao chép';showToast({type:'info',title:'Đã sao chép lệnh PowerShell',duration:2500});});
$('#logsBtn').addEventListener('click',()=>{renderLogs();$('#logsDialog').showModal();});
function renderLogs(){ $('#logsList').innerHTML=state.logs.length?state.logs.map(l=>`<div class="log-row"><b>${escapeHtml(l.action)}</b><span>${escapeHtml(l.detail)}</span><small>${escapeHtml(l.time)}</small></div>`).join(''):'<div class="empty">Chưa có nhật ký trên website.</div>'; }
$('#closeLogs').addEventListener('click',()=>$('#logsDialog').close());$('#closeLogs2').addEventListener('click',()=>$('#logsDialog').close());
$('#clearLogsBtn').addEventListener('click',()=>{state.logs=[];localStorage.setItem('hch-logs','[]');renderLogs();showToast({type:'info',title:'Đã xóa nhật ký web',duration:2500});});
$('#adminBtn').addEventListener('click',()=>{$('#catalogEditor').value=JSON.stringify(state.catalog,null,2);$('#adminDialog').showModal();});
$('#adminDialog').addEventListener('close',()=>{$('#ghToken').value='';});
$('#loadCatalogBtn').addEventListener('click',async()=>{try{const owner=$('#ghOwner').value.trim(),repo=$('#ghRepo').value.trim(),branch=$('#ghBranch').value.trim()||'main',token=$('#ghToken').value.trim();if(!owner||!repo||!token)throw new Error('Nhập owner, repository và token.');const r=await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/public/catalog/apps.json?ref=${encodeURIComponent(branch)}`,{headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}});if(!r.ok)throw new Error(`GitHub trả về HTTP ${r.status}`);const j=await r.json();$('#catalogEditor').value=decodeURIComponent(escape(atob(j.content.replace(/\n/g,''))));$('#adminStatus').textContent='Đã tải catalog từ GitHub.';showToast({type:'success',title:'Đã tải catalog từ GitHub'});}catch(e){$('#adminStatus').textContent=e.message;showToast({type:'error',title:'Lỗi tải catalog',message:e.message});}});
$('#validateBtn').addEventListener('click',()=>{try{const c=JSON.parse($('#catalogEditor').value);validateCatalog(c);$('#adminStatus').textContent=`JSON hợp lệ · ${c.apps.length} ứng dụng.`;showToast({type:'success',title:'JSON hợp lệ',message:`${c.apps.length} ứng dụng trong catalog.`});}catch(e){$('#adminStatus').textContent=`Lỗi: ${e.message}`;showToast({type:'error',title:'JSON không hợp lệ',message:e.message});}});
$('#exportCatalogBtn').addEventListener('click',()=>{try{const c=JSON.parse($('#catalogEditor').value);validateCatalog(c);downloadText('apps.json',JSON.stringify(c,null,2),'application/json');showToast({type:'success',title:'Đã xuất apps.json'});}catch(e){$('#adminStatus').textContent=`Lỗi: ${e.message}`;showToast({type:'error',title:'Lỗi xuất JSON',message:e.message});}});
$('#publishBtn').addEventListener('click',async()=>{try{const owner=$('#ghOwner').value.trim(),repo=$('#ghRepo').value.trim(),branch=$('#ghBranch').value.trim()||'main',token=$('#ghToken').value.trim();if(!owner||!repo||!token)throw new Error('Nhập owner, repository và token.');const c=JSON.parse($('#catalogEditor').value);validateCatalog(c);const api=`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/public/catalog/apps.json`;const headers={Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};const old=await fetch(`${api}?ref=${encodeURIComponent(branch)}`,{headers});if(!old.ok)throw new Error(`Không đọc được file trên GitHub (HTTP ${old.status}). Kiểm tra quyền Contents.`);const oldData=await old.json();const content=btoa(unescape(encodeURIComponent(JSON.stringify(c,null,2)+'\n')));const put=await fetch(api,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({message:'Update HACHIHI PC Setup app catalog',content,sha:oldData.sha,branch})});if(!put.ok){const err=await put.json();throw new Error(err.message||`GitHub HTTP ${put.status}`);}$('#adminStatus').textContent='Đã commit catalog lên GitHub. Vercel sẽ tự deploy nếu đã kết nối repository.';saveLog('Cập nhật danh mục',`${c.apps.length} ứng dụng`);showToast({type:'success',title:'Đã lưu catalog lên GitHub',message:`${c.apps.length} ứng dụng.`});}catch(e){$('#adminStatus').textContent=`Không thể lưu: ${e.message}`;showToast({type:'error',title:'Không thể lưu lên GitHub',message:e.message});}});
init();
