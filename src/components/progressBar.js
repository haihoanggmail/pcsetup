const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUS_LABEL = {
  pending: 'Đang chờ',
  queued: 'Trong hàng đợi',
  waiting_dependency: 'Chờ phụ thuộc',
  waiting_lock: 'Chờ tài nguyên',
  retry_waiting: 'Chờ thử lại',
  running: 'Đang chạy…',
  downloading: 'Đang tải xuống…',
  verifying: 'Đang kiểm tra…',
  extracting: 'Đang giải nén…',
  installing: 'Đang cài đặt…',
  success: 'Cài thành công',
  success_with_warning: 'Xong (có lưu ý)',
  already_installed: 'Đã có sẵn',
  skipped: 'Đã có sẵn',
  reboot_required: 'Cần khởi động lại',
  network_error: 'Mất kết nối',
  cancelled: 'Đã hủy',
  blocked: 'Bị chặn',
  timed_out: 'Quá thời gian',
  manual_required: 'Cần thao tác thủ công',
  failed: 'Cài thất bại'
};

const STATUS_ICON = {
  pending: '○',
  queued: '○',
  waiting_dependency: '⏳',
  waiting_lock: '⏳',
  retry_waiting: '↻',
  running: '◌',
  downloading: '↓',
  verifying: '◌',
  extracting: '◌',
  installing: '◌',
  success: '✓',
  success_with_warning: '!',
  already_installed: '•',
  skipped: '•',
  reboot_required: '↻',
  network_error: '⚠',
  cancelled: '⊘',
  blocked: '⛔',
  timed_out: '⏱',
  manual_required: '!',
  failed: '✕'
};

const SOURCE_LABEL = {
  cache: 'Cache',
  website: 'Website',
  official: 'Chính hãng',
  github: 'GitHub',
  google_drive: 'Google Drive',
  winget: 'WinGet',
  dism: 'DISM'
};

function formatBytesMb(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

const ACTIVE_RUNNING_STATUSES = new Set(['running', 'downloading', 'verifying', 'extracting', 'installing']);
const RETRYABLE_STATUSES = new Set(['failed', 'network_error', 'cancelled', 'blocked', 'timed_out', 'manual_required', 'pending']);
const ISSUE_STATUSES = new Set(['failed', 'network_error', 'cancelled', 'blocked', 'timed_out', 'manual_required']);
const QUEUE_VIEW_STORAGE_KEY = 'hch-queue-view';

export function createProgressPanel(
  container,
  { onPause, onResume, onStop, onStopApp, onRetryFailed, onResumePending, onOpenLogs, onShowErrors, onExportTxt, onExportHtml } = {}
) {
  let queueViewMode = (() => {
    try {
      const saved = localStorage.getItem(QUEUE_VIEW_STORAGE_KEY);
      return saved === 'grid' || saved === 'list' ? saved : 'list';
    } catch {
      return 'list';
    }
  })();

  let lastQueueState = {
    mode: 'idle',
    isActive: false,
    controlState: 'idle',
    stopReason: '',
    apps: [],
    currentName: '',
    hasResumable: false,
    hasStoredReport: false
  };

  container.innerHTML = `
    <section class="progress-panel" id="installProgressPanel">
      <div class="progress-head">
        <div>
          <div class="step-kicker">Bước 4 / 4 · Cài đặt tự động &amp; Báo cáo</div>
          <h3 id="progressHeading">Theo dõi tiến trình cài đặt</h3>
        </div>
        <div class="progress-actions">
          <span class="progress-badge is-idle" id="progressModeBadge">Sẵn sàng</span>
          <div class="view-switcher" role="group" aria-label="Chế độ xem hàng đợi">
            <button type="button" class="view-btn ${queueViewMode === 'grid' ? 'active' : ''}" data-queue-view="grid" title="Xem dạng lưới">⊞ Lưới</button>
            <button type="button" class="view-btn ${queueViewMode === 'list' ? 'active' : ''}" data-queue-view="list" title="Xem dạng bảng như Excel">▤ Bảng (Excel)</button>
          </div>
          <button type="button" class="btn btn-soft" id="pauseProgressBtn" hidden>⏸ Tạm dừng</button>
          <button type="button" class="btn btn-primary" id="resumeProgressBtn" hidden>▶ Tiếp tục</button>
          <button type="button" class="btn btn-danger-ghost" id="stopProgressBtn" hidden>⏹ Dừng</button>
        </div>
      </div>

      <div class="progress-meter-wrap">
        <div class="progress-stats">
          <span id="progressCurrentText">Chọn ứng dụng và tải .cmd để theo dõi tiến trình cài đặt từng phần mềm.</span>
          <strong class="progress-pct" id="progressPct">0%</strong>
        </div>
        <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="progressTrack">
          <div class="progress-fill" id="progressFill" style="width:0%"></div>
        </div>
        <div class="progress-counters">
          <span id="progressFraction">0 / 0 ứng dụng</span>
          <div class="counter-pills">
            <span class="counter-pill is-success" id="cntSuccess">✓ 0 thành công</span>
            <span class="counter-pill is-skipped" id="cntSkipped">• 0 đã có sẵn</span>
            <span class="counter-pill is-reboot" id="cntReboot" hidden>↻ 0 cần restart</span>
            <span class="counter-pill is-cancelled" id="cntCancelled" hidden>⊘ 0 đã hủy</span>
            <span class="counter-pill is-failed" id="cntFailed">✕ 0 lỗi / cần xử lý</span>
          </div>
        </div>
      </div>

      <div class="progress-recovery-bar" id="progressRecoveryBar">
        <div class="progress-recovery-left">
          <button type="button" class="btn btn-soft" id="retryFailedBtn" hidden>↻ Cài lại các app lỗi / đã hủy</button>
          <button type="button" class="btn btn-soft" id="resumeQueueBtn" hidden>⏯ Tiếp tục phần chưa xong</button>
          <button type="button" class="btn btn-ghost" id="showErrorDetailsBtn" hidden>🔎 Xem chi tiết lỗi</button>
          <button type="button" class="btn btn-ghost" id="openLogsFolderBtn" hidden>📂 Mở thư mục Log</button>
        </div>
        <div class="progress-recovery-right">
          <button type="button" class="btn btn-ghost" id="exportTxtReportBtn" disabled>📄 Xuất báo cáo TXT</button>
          <button type="button" class="btn btn-soft" id="exportHtmlReportBtn" disabled>🌐 Xuất báo cáo HTML</button>
        </div>
      </div>

      <div class="progress-reboot-note" id="progressRebootNote" hidden></div>

      <div class="queue-list ${queueViewMode === 'list' ? 'is-table' : ''}" id="progressQueueList"></div>
    </section>
  `;

  const refs = {
    panel: container.querySelector('#installProgressPanel'),
    heading: container.querySelector('#progressHeading'),
    badge: container.querySelector('#progressModeBadge'),
    viewBtns: [...container.querySelectorAll('[data-queue-view]')],
    pauseBtn: container.querySelector('#pauseProgressBtn'),
    resumeBtn: container.querySelector('#resumeProgressBtn'),
    stopBtn: container.querySelector('#stopProgressBtn'),
    currentText: container.querySelector('#progressCurrentText'),
    pct: container.querySelector('#progressPct'),
    track: container.querySelector('#progressTrack'),
    fill: container.querySelector('#progressFill'),
    fraction: container.querySelector('#progressFraction'),
    cntSuccess: container.querySelector('#cntSuccess'),
    cntSkipped: container.querySelector('#cntSkipped'),
    cntReboot: container.querySelector('#cntReboot'),
    cntCancelled: container.querySelector('#cntCancelled'),
    cntFailed: container.querySelector('#cntFailed'),
    retryFailedBtn: container.querySelector('#retryFailedBtn'),
    resumeQueueBtn: container.querySelector('#resumeQueueBtn'),
    showErrorDetailsBtn: container.querySelector('#showErrorDetailsBtn'),
    openLogsBtn: container.querySelector('#openLogsFolderBtn'),
    rebootNote: container.querySelector('#progressRebootNote'),
    exportTxtBtn: container.querySelector('#exportTxtReportBtn'),
    exportHtmlBtn: container.querySelector('#exportHtmlReportBtn'),
    queueList: container.querySelector('#progressQueueList')
  };

  function updateQueueViewButtons() {
    refs.viewBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.queueView === queueViewMode);
    });
  }

  refs.viewBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.queueView;
      if (next !== 'grid' && next !== 'list') return;
      queueViewMode = next;
      try {
        localStorage.setItem(QUEUE_VIEW_STORAGE_KEY, next);
      } catch {}
      updateQueueViewButtons();
      render(lastQueueState);
    });
  });

  refs.pauseBtn.addEventListener('click', () => onPause?.());
  refs.resumeBtn.addEventListener('click', () => onResume?.());
  refs.stopBtn.addEventListener('click', () => onStop?.());
  refs.retryFailedBtn.addEventListener('click', () => onRetryFailed?.());
  refs.resumeQueueBtn.addEventListener('click', () => onResumePending?.());
  refs.showErrorDetailsBtn.addEventListener('click', () => onShowErrors?.());
  refs.openLogsBtn.addEventListener('click', () => onOpenLogs?.());
  refs.exportTxtBtn.addEventListener('click', () => onExportTxt?.());
  refs.exportHtmlBtn.addEventListener('click', () => onExportHtml?.());

  refs.queueList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-stop-app]');
    if (!btn) return;
    const appId = btn.dataset.stopApp;
    if (appId) onStopApp?.(appId);
  });

  function render(queueState = lastQueueState) {
    lastQueueState = queueState;
    const {
      mode = 'idle',
      isActive = false,
      controlState = 'idle',
      stopReason = '',
      apps = [],
      currentName = '',
      hasResumable = false,
      hasStoredReport = false
    } = queueState;

    const total = apps.length;
    const activeWorkersCount = Number(queueState.activeWorkersCount) || 0;
    const maxWorkers = Number(queueState.maxWorkers) || 3;
    const bridgeReconnecting = Boolean(queueState.bridgeReconnecting);
    let success = 0;
    let skipped = 0;
    let reboot = 0;
    let cancelled = 0;
    let issues = 0;
    let runningCount = 0;
    let retryableCount = 0;

    for (const item of apps) {
      const st = item.status || 'pending';
      if (st === 'success' || st === 'success_with_warning') success++;
      else if (st === 'skipped' || st === 'already_installed') skipped++;
      else if (st === 'reboot_required') reboot++;
      else if (st === 'cancelled') cancelled++;
      else if (ISSUE_STATUSES.has(st)) issues++;
      else if (ACTIVE_RUNNING_STATUSES.has(st) || st === 'retry_waiting') runningCount++;

      if (RETRYABLE_STATUSES.has(st) && st !== 'pending') retryableCount++;
    }

    const totalIssues = issues + cancelled;
    const done = success + skipped + reboot + totalIssues;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    refs.pct.textContent = `${pct}%`;
    refs.track.setAttribute('aria-valuenow', String(pct));
    refs.fill.style.width = `${pct}%`;
    refs.fill.classList.toggle('is-running', (isActive && controlState !== 'paused') || runningCount > 0);
    refs.fill.classList.toggle('is-paused', controlState === 'paused' || controlState === 'pausing');
    refs.fill.classList.toggle('has-errors', totalIssues > 0);
    refs.fill.classList.toggle('is-complete', total > 0 && done === total && totalIssues === 0);

    refs.fraction.textContent =
      isActive && activeWorkersCount > 0
        ? `${done} / ${total} ứng dụng · Đang xử lý ${activeWorkersCount}/${maxWorkers} luồng`
        : `${done} / ${total} ứng dụng`;
    refs.cntSuccess.textContent = `✓ ${success} thành công`;
    refs.cntSkipped.textContent = `• ${skipped} đã có sẵn`;
    refs.cntReboot.hidden = reboot === 0;
    refs.cntReboot.textContent = `↻ ${reboot} cần restart`;
    refs.cntCancelled.hidden = cancelled === 0;
    refs.cntCancelled.textContent = `⊘ ${cancelled} đã hủy`;
    refs.cntFailed.textContent = `✕ ${issues} lỗi / cần xử lý`;

    let badgeLabel = 'Sẵn sàng';
    let badgeTone = 'idle';
    if (mode === 'waiting') {
      badgeLabel = 'Đang chờ mở .cmd…';
      badgeTone = 'idle';
    } else if (mode === 'checking') {
      badgeLabel = 'Đang kiểm tra máy…';
      badgeTone = 'running';
    } else if (mode === 'summary') {
      badgeLabel = 'Từ file nhật ký';
      badgeTone = total > 0 && done === total ? (totalIssues > 0 ? 'error' : 'done') : 'idle';
    } else if (mode === 'live') {
      if (bridgeReconnecting && isActive) {
        badgeLabel = 'Đang kết nối lại Bridge…';
        badgeTone = 'warn';
      } else if (controlState === 'stopping') {
        badgeLabel = 'Đang dừng an toàn…';
        badgeTone = 'warn';
      } else if (controlState === 'stopped' || controlState === 'disconnected') {
        badgeLabel = controlState === 'disconnected' ? 'Mất kết nối CMD' : 'Đã dừng phiên cài';
        badgeTone = 'warn';
      } else if (controlState === 'pausing') {
        badgeLabel = 'Đang tạm dừng…';
        badgeTone = 'warn';
      } else if (controlState === 'paused') {
        badgeLabel = 'Đã tạm dừng';
        badgeTone = 'warn';
      } else if (isActive) {
        badgeLabel = `Đang đồng bộ Windows (${activeWorkersCount || runningCount}/${maxWorkers})`;
        badgeTone = 'running';
      } else {
        badgeLabel = 'Đã hoàn tất (Windows)';
        badgeTone = totalIssues > 0 ? 'error' : 'done';
      }
    }
    refs.badge.textContent = badgeLabel;
    refs.badge.className = `progress-badge is-${badgeTone}`;

    if (mode === 'waiting') {
      refs.currentText.textContent = 'Đã tải file .cmd — nhấn đúp trên Windows để chạy Runner và điều khiển hai chiều tại đây.';
    } else if (mode === 'checking') {
      refs.currentText.textContent = 'Runner Windows đang chạy Smart PC Check & quét phần mềm hiện có…';
    } else if (bridgeReconnecting && isActive) {
      refs.currentText.textContent = 'Mất kết nối tạm thời tới Live Bridge — Runner Windows vẫn tiếp tục chạy; đang tự động kết nối lại…';
    } else if (controlState === 'stopping') {
      refs.currentText.textContent = `Đang dừng an toàn (${stopReason || 'đã gửi lệnh tới Runner'}) và xử lý tiến trình con…`;
    } else if (controlState === 'pausing') {
      refs.currentText.textContent = currentName
        ? `Đang tạm dừng — chờ các luồng đang chạy (${currentName}) hoàn tất an toàn…`
        : 'Đang tạm dừng — chờ luồng đang chạy hoàn tất an toàn…';
    } else if (controlState === 'paused') {
      refs.currentText.textContent = 'Hàng đợi đã tạm dừng an toàn. Bấm "Tiếp tục" trên web hoặc nhấn [R] trong CMD để chạy tiếp.';
    } else if (controlState === 'stopped') {
      refs.currentText.textContent = `Đã dừng phiên cài (${stopReason || 'theo yêu cầu'}). ${success + skipped + reboot} mục đã xong vẫn được giữ nguyên.`;
    } else if (controlState === 'disconnected') {
      refs.currentText.textContent = 'Không nhận được tín hiệu cầu nối từ CMD. Runner nếu đang chạy vẫn sẽ hoàn tất và lưu log cục bộ trên máy.';
    } else if (isActive && currentName) {
      refs.currentText.textContent = `Đang xử lý (${activeWorkersCount || runningCount}/${maxWorkers} luồng): ${currentName}…`;
    } else if (total > 0 && done === total) {
      if (totalIssues > 0) {
        refs.currentText.textContent = `Kết thúc với ${issues} mục lỗi / bị chặn và ${cancelled} mục đã hủy. Bạn có thể xem chi tiết, cài lại hoặc xuất báo cáo.`;
      } else if (reboot > 0) {
        refs.currentText.textContent = `Hoàn tất cài đặt (${reboot} ứng dụng cần bạn tự khởi động lại Windows để hoàn tất).`;
      } else {
        refs.currentText.textContent = `Hoàn tất toàn bộ ${total} ứng dụng trong hàng đợi!`;
      }
    } else if (total > 0) {
      refs.currentText.textContent = `Sẵn sàng cài ${total} ứng dụng đã chọn.`;
    } else {
      refs.currentText.textContent = 'Hãy chọn nhu cầu hoặc phần mềm ở Bước 2 để bắt đầu.';
    }

    const isLiveRunning = mode === 'live' && (controlState === 'running' || controlState === 'pausing');
    const isLivePaused = mode === 'live' && controlState === 'paused';
    const isStopping = mode === 'live' && controlState === 'stopping';
    const canStop = mode === 'waiting' || (mode === 'live' && isActive);

    refs.pauseBtn.hidden = !isLiveRunning;
    refs.pauseBtn.disabled = controlState === 'pausing';
    refs.pauseBtn.textContent = controlState === 'pausing' ? '⏸ Đang tạm dừng…' : '⏸ Tạm dừng';

    refs.resumeBtn.hidden = !isLivePaused;

    refs.stopBtn.hidden = !canStop;
    refs.stopBtn.disabled = isStopping;
    refs.stopBtn.textContent = isStopping ? '⏹ Đang dừng…' : mode === 'waiting' ? 'Hủy chờ' : '⏹ Dừng';

    const failedApps = apps.filter((a) => ISSUE_STATUSES.has(a.status));
    const pendingApps = apps.filter((a) => a.status === 'pending' || ISSUE_STATUSES.has(a.status));
    const canShowRecovery = !isActive && mode !== 'waiting';
    refs.retryFailedBtn.hidden = !canShowRecovery || failedApps.length === 0;
    refs.retryFailedBtn.textContent = `↻ Cài lại ${failedApps.length} mục lỗi / chưa xong (.cmd)`;

    refs.resumeQueueBtn.hidden = !canShowRecovery || (!hasResumable && !(done > 0 && pendingApps.length > 0 && done < total));
    refs.showErrorDetailsBtn.hidden = failedApps.length === 0;
    refs.openLogsBtn.hidden = !(mode === 'live' && isActive);
    refs.exportTxtBtn.disabled = total === 0 && !hasStoredReport;
    refs.exportHtmlBtn.disabled = total === 0 && !hasStoredReport;

    if (reboot > 0) {
      refs.rebootNote.hidden = false;
      refs.rebootNote.textContent = `↻ Có ${reboot} phần mềm yêu cầu khởi động lại Windows để hoàn tất thiết lập. Công cụ sẽ không tự động khởi động lại máy — vui lòng lưu công việc và khởi động lại khi thuận tiện.`;
    } else {
      refs.rebootNote.hidden = true;
    }

    updateQueueViewButtons();
    refs.queueList.className = `queue-list ${queueViewMode === 'list' ? 'is-table' : ''}`;

    if (!apps.length) {
      refs.queueList.innerHTML = '<div class="queue-empty">Chưa có ứng dụng nào trong hàng đợi.</div>';
      return;
    }

    const canStopSingleWorker = mode === 'live' && isActive && !isStopping;
    const formatProgressMeta = (app) => {
      const bits = [];
      if (app.source && SOURCE_LABEL[app.source]) {
        bits.push(SOURCE_LABEL[app.source]);
      }
      if (Number(app.bytesDownloaded) > 0 && app.status === 'downloading') {
        const dlMb = formatBytesMb(app.bytesDownloaded);
        const totMb = formatBytesMb(app.totalBytes);
        bits.push(totMb ? `${dlMb} / ${totMb}` : `Đã tải ${dlMb}`);
      }
      return bits.join(' · ');
    };

    if (queueViewMode === 'list') {
      refs.queueList.innerHTML = `
        <div class="excel-table-wrap queue-excel-wrap">
          <table class="excel-table queue-excel-table">
            <thead>
              <tr>
                <th class="col-idx">#</th>
                <th class="col-name">Tên ứng dụng / Font</th>
                <th class="col-id">Loại / Nguồn</th>
                <th class="col-q-status">Trạng thái</th>
                <th class="col-q-msg">Chi tiết tiến trình</th>
              </tr>
            </thead>
            <tbody>
              ${apps
                .map((app, idx) => {
                  const st = app.status || 'pending';
                  const stLabel = STATUS_LABEL[st] || 'Đang chờ';
                  const stIcon = STATUS_ICON[st] || '○';
                  const pkg = app.sub || (app.type === 'font' ? 'Font' : app.packageId || '');
                  const extraMeta = formatProgressMeta(app);
                  const note = extraMeta && app.message ? `${app.message} (${extraMeta})` : app.message || stLabel;
                  const showRowStop = canStopSingleWorker && (ACTIVE_RUNNING_STATUSES.has(st) || st === 'retry_waiting') && app.id;
                  return `
                    <tr class="queue-excel-row is-${escapeHtml(st)}">
                      <td class="col-idx">${idx + 1}</td>
                      <td class="col-name"><b>${escapeHtml(app.name)}</b></td>
                      <td class="col-id"><code>${escapeHtml(pkg)}</code>${app.source && SOURCE_LABEL[app.source] ? ` <span class="q-src-tag">${escapeHtml(SOURCE_LABEL[app.source])}</span>` : ''}</td>
                      <td class="col-q-status">
                        <span class="queue-status-pill is-${escapeHtml(st)}">
                          <span class="q-st-icon" aria-hidden="true">${stIcon}</span>
                          <span>${escapeHtml(stLabel)}</span>
                        </span>
                      </td>
                      <td class="col-q-msg" title="${escapeHtml(note)}">
                        <div class="q-msg-cell">
                          <span>${escapeHtml(note)}</span>
                          ${showRowStop ? `<button type="button" class="btn-stop-worker" data-stop-app="${escapeHtml(app.id)}" title="Dừng riêng luồng ${escapeHtml(app.name)} mà không ảnh hưởng luồng khác">Dừng luồng</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
      return;
    }

    refs.queueList.innerHTML = apps
      .map((app) => {
        const st = app.status || 'pending';
        const stLabel = STATUS_LABEL[st] || 'Đang chờ';
        const extraMeta = formatProgressMeta(app);
        const note = extraMeta && app.message ? `${app.message} (${extraMeta})` : app.message || stLabel;
        const showRowStop = canStopSingleWorker && (ACTIVE_RUNNING_STATUSES.has(st) || st === 'retry_waiting') && app.id;
        return `
          <div class="queue-item is-${escapeHtml(st)}">
            <span class="queue-status-icon">${STATUS_ICON[st] || '○'}</span>
            <div class="queue-item-main">
              <b>${escapeHtml(app.name)}</b>
              <small>${escapeHtml(stLabel)} · ${escapeHtml(app.source && SOURCE_LABEL[app.source] ? `${SOURCE_LABEL[app.source]} · ` : '')}${escapeHtml(app.sub || (app.type === 'font' ? 'Font' : app.packageId || ''))}</small>
            </div>
            <span class="queue-item-msg" title="${escapeHtml(note)}">${escapeHtml(note)}</span>
            ${showRowStop ? `<button type="button" class="btn-stop-worker" data-stop-app="${escapeHtml(app.id)}" title="Dừng riêng luồng này">Dừng</button>` : ''}
          </div>
        `;
      })
      .join('');
  }

  return { render };
}

