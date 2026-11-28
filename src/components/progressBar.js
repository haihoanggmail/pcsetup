const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUS_LABEL = {
  pending: 'Đang chờ',
  running: 'Đang cài đặt…',
  success: 'Thành công',
  skipped: 'Bỏ qua',
  failed: 'Thất bại'
};

const STATUS_ICON = {
  pending: '○',
  running: '◌',
  success: '✓',
  skipped: '•',
  failed: '✕'
};

export function createProgressPanel(container, { onRunDemo, onStop, onLoadSummary, onRetryLive } = {}) {
  container.innerHTML = `
    <section class="progress-panel" id="installProgressPanel">
      <div class="progress-head">
        <div>
          <div class="eyebrow">INSTALLATION QUEUE</div>
          <h3 id="progressHeading">Hàng đợi cài đặt</h3>
        </div>
        <div class="progress-actions">
          <span class="progress-badge is-idle" id="progressModeBadge">Sẵn sàng</span>
          <label class="demo-fail-toggle" title="Giả lập 1 ứng dụng lỗi để kiểm tra cảnh báo">
            <input type="checkbox" id="demoIncludeError" />
            <span>Kèm 1 lỗi mẫu</span>
          </label>
          <button type="button" class="btn btn-soft" id="demoRunBtn">▶ Chạy thử tiến trình</button>
          <button type="button" class="btn btn-soft" id="liveConnectBtn" title="Tự động đồng bộ từ Runner Windows (127.0.0.1:47832)">↻ Kết nối Runner</button>
          <label class="btn btn-ghost file-upload-btn" title="Đọc file *-summary.json từ thư mục logs">
            Nạp log JSON
            <input type="file" id="summaryFileInput" accept=".json,application/json" hidden />
          </label>
          <button type="button" class="btn btn-ghost" id="stopProgressBtn" hidden>Dừng</button>
        </div>
      </div>

      <div class="progress-meter-wrap">
        <div class="progress-stats">
          <span id="progressCurrentText">Chọn ứng dụng và tải .cmd hoặc nhấn "Chạy thử tiến trình" để xem tiến độ theo thời gian thực.</span>
          <strong class="progress-pct" id="progressPct">0%</strong>
        </div>
        <div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="progressTrack">
          <div class="progress-fill" id="progressFill" style="width:0%"></div>
        </div>
        <div class="progress-counters">
          <span id="progressFraction">0 / 0 ứng dụng</span>
          <div class="counter-pills">
            <span class="counter-pill is-success" id="cntSuccess">✓ 0 thành công</span>
            <span class="counter-pill is-skipped" id="cntSkipped">• 0 bỏ qua</span>
            <span class="counter-pill is-failed" id="cntFailed">✕ 0 lỗi</span>
          </div>
        </div>
      </div>

      <div class="queue-list" id="progressQueueList"></div>
    </section>
  `;

  const refs = {
    panel: container.querySelector('#installProgressPanel'),
    heading: container.querySelector('#progressHeading'),
    badge: container.querySelector('#progressModeBadge'),
    demoErrorCheck: container.querySelector('#demoIncludeError'),
    demoBtn: container.querySelector('#demoRunBtn'),
    liveBtn: container.querySelector('#liveConnectBtn'),
    summaryInput: container.querySelector('#summaryFileInput'),
    stopBtn: container.querySelector('#stopProgressBtn'),
    currentText: container.querySelector('#progressCurrentText'),
    pct: container.querySelector('#progressPct'),
    track: container.querySelector('#progressTrack'),
    fill: container.querySelector('#progressFill'),
    fraction: container.querySelector('#progressFraction'),
    cntSuccess: container.querySelector('#cntSuccess'),
    cntSkipped: container.querySelector('#cntSkipped'),
    cntFailed: container.querySelector('#cntFailed'),
    queueList: container.querySelector('#progressQueueList')
  };

  refs.demoBtn.addEventListener('click', () => onRunDemo?.({ includeError: refs.demoErrorCheck.checked }));
  refs.liveBtn.addEventListener('click', () => onRetryLive?.());
  refs.stopBtn.addEventListener('click', () => onStop?.());
  refs.summaryInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) onLoadSummary?.(file);
    e.target.value = '';
  });

  function render(queueState) {
    const {
      mode = 'idle', // 'idle' | 'demo' | 'live' | 'waiting' | 'summary'
      isActive = false,
      apps = [],
      currentName = ''
    } = queueState;

    const total = apps.length;
    let success = 0;
    let skipped = 0;
    let failed = 0;
    let runningCount = 0;

    for (const item of apps) {
      if (item.status === 'success') success++;
      else if (item.status === 'skipped') skipped++;
      else if (item.status === 'failed') failed++;
      else if (item.status === 'running') runningCount++;
    }

    const done = success + skipped + failed;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    refs.pct.textContent = `${pct}%`;
    refs.track.setAttribute('aria-valuenow', String(pct));
    refs.fill.style.width = `${pct}%`;
    refs.fill.classList.toggle('is-running', isActive || runningCount > 0);
    refs.fill.classList.toggle('has-errors', failed > 0);
    refs.fill.classList.toggle('is-complete', total > 0 && done === total && failed === 0);

    refs.fraction.textContent = `${done} / ${total} ứng dụng`;
    refs.cntSuccess.textContent = `✓ ${success} thành công`;
    refs.cntSkipped.textContent = `• ${skipped} bỏ qua`;
    refs.cntFailed.textContent = `✕ ${failed} lỗi`;

    const modeLabels = {
      idle: 'Sẵn sàng',
      waiting: 'Đang chờ Runner…',
      live: isActive ? 'Đang đồng bộ Windows' : 'Đã hoàn tất (Windows)',
      demo: isActive ? 'Đang chạy thử…' : 'Hoàn tất chạy thử',
      summary: 'Từ file nhật ký'
    };
    refs.badge.textContent = modeLabels[mode] || 'Sẵn sàng';
    refs.badge.className = `progress-badge is-${isActive ? 'running' : done === total && total > 0 ? (failed > 0 ? 'error' : 'done') : 'idle'}`;

    if (mode === 'waiting') {
      refs.currentText.textContent = 'Đã tải HACHIHI-Setup.cmd — mở file trên Windows để tự động hiển thị tiến trình tại đây.';
    } else if (isActive && currentName) {
      refs.currentText.textContent = `Đang xử lý: ${currentName}…`;
    } else if (total > 0 && done === total) {
      refs.currentText.textContent = failed > 0
        ? `Hoàn tất với ${failed} lỗi. Kiểm tra chi tiết từng mục bên dưới.`
        : `Hoàn tất toàn bộ ${total} ứng dụng trong hàng đợi!`;
    } else if (total > 0) {
      refs.currentText.textContent = `Sẵn sàng cài ${total} ứng dụng đã chọn.`;
    } else {
      refs.currentText.textContent = 'Hãy chọn ít nhất 1 ứng dụng để bắt đầu.';
    }

    refs.demoBtn.disabled = isActive || total === 0;
    refs.stopBtn.hidden = !isActive;

    if (!apps.length) {
      refs.queueList.innerHTML = '<div class="queue-empty">Chưa có ứng dụng nào trong hàng đợi.</div>';
      return;
    }

    refs.queueList.innerHTML = apps
      .map((app) => {
        const st = app.status || 'pending';
        const note = app.message || STATUS_LABEL[st] || 'Đang chờ';
        return `
          <div class="queue-item is-${escapeHtml(st)}">
            <span class="queue-status-icon">${STATUS_ICON[st] || '○'}</span>
            <div class="queue-item-main">
              <b>${escapeHtml(app.name)}</b>
              <small>${escapeHtml(app.sub || (app.type === 'font' ? 'Font' : app.packageId || ''))}</small>
            </div>
            <span class="queue-item-msg">${escapeHtml(note)}</span>
          </div>
        `;
      })
      .join('');
  }

  return { render };
}
