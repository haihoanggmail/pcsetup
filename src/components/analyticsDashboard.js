const STORAGE_HISTORY_KEY = 'hch-install-history-v1';
const MAX_SESSIONS = 200;

const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toLocalDateKey(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) return toLocalDateKey(new Date());
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDayLabel(dateKey) {
  const [, m, d] = dateKey.split('-');
  return `${d}/${m}`;
}

function getLastNDays(n = 7) {
  const days = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    days.push(toLocalDateKey(d));
  }
  return days;
}

export const InstallHistoryStore = {
  load() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_HISTORY_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  },

  saveAll(sessions) {
    const trimmed = Array.isArray(sessions) ? sessions.slice(0, MAX_SESSIONS) : [];
    try {
      localStorage.setItem(STORAGE_HISTORY_KEY, JSON.stringify(trimmed));
    } catch {}
    return trimmed;
  },

  clear() {
    try {
      localStorage.removeItem(STORAGE_HISTORY_KEY);
    } catch {}
    return [];
  },

  getLatestOutcomeSession() {
    const sessions = this.load();
    if (!sessions.length) return null;
    const withOutcomes = sessions.find(
      (s) =>
        (s.success || 0) + (s.skipped || 0) + (s.failed || 0) > 0 ||
        (Array.isArray(s.apps) && s.apps.some((a) => a.status && a.status !== 'queued' && a.status !== 'pending'))
    );
    return withOutcomes || sessions[0];
  },

  recordSession({ sessionId, timestamp, source = 'live', apps = [] }) {
    if (!Array.isArray(apps) || apps.length === 0) return this.load();
    const id = String(sessionId || `${source}-${Date.now()}`);
    const ts = timestamp || new Date().toISOString();
    const dateKey = toLocalDateKey(ts);

    let success = 0;
    let skipped = 0;
    let failed = 0;
    let queued = 0;

    const normalizedApps = apps.map((a) => {
      const st = String(a.status || 'queued').toLowerCase();
      if (st === 'success' || st === 'reboot_required') success++;
      else if (st === 'skipped') skipped++;
      else if (st === 'failed' || st === 'network_error' || st === 'cancelled' || st === 'manual_required') failed++;
      else queued++;
      const type = a.type === 'font' ? 'font' : a.type === 'multi_source_download' ? 'multi_source_download' : a.type === 'windows_feature' ? 'windows_feature' : 'winget';
      const packageId = String(a.packageId || '');
      const sub = String(a.sub || (type === 'font' ? 'Font' : type === 'multi_source_download' ? 'Portable ZIP' : type === 'windows_feature' ? 'Windows Feature' : packageId || ''));
      return {
        id: String(a.id || a.name),
        name: String(a.name || a.id || 'Ứng dụng'),
        type,
        packageId,
        sub,
        category: String(a.category || ''),
        status: st,
        message: String(a.message || ''),
        checkState: String(a.checkState || ''),
        finishedAt: String(a.finishedAt || '')
      };
    });

    const entry = {
      sessionId: id,
      timestamp: ts,
      dateKey,
      source,
      total: normalizedApps.length,
      success,
      skipped,
      failed,
      queued,
      apps: normalizedApps
    };

    const existing = this.load().filter((s) => s.sessionId !== id);
    existing.unshift(entry);
    return this.saveAll(existing);
  },

  computeMetrics(sessions = this.load()) {
    let totalSessions = sessions.length;
    let outcomeSessions = 0;
    let totalSuccess = 0;
    let totalSkipped = 0;
    let totalFailed = 0;
    let totalQueued = 0;

    const appStats = new Map();
    const days = getLastNDays(7);
    const trendMap = new Map(
      days.map((dk) => [dk, { dateKey: dk, label: formatDayLabel(dk), success: 0, skipped: 0, failed: 0, queued: 0, sessions: 0 }])
    );

    for (const s of sessions) {
      const hasOutcome = (s.success || 0) + (s.skipped || 0) + (s.failed || 0) > 0;
      if (hasOutcome) outcomeSessions++;
      totalSuccess += s.success || 0;
      totalSkipped += s.skipped || 0;
      totalFailed += s.failed || 0;
      totalQueued += s.queued || 0;

      const dayBucket = trendMap.get(s.dateKey);
      if (dayBucket) {
        dayBucket.sessions++;
        dayBucket.success += s.success || 0;
        dayBucket.skipped += s.skipped || 0;
        dayBucket.failed += s.failed || 0;
        dayBucket.queued += s.queued || 0;
      }

      for (const a of s.apps || []) {
        const key = a.id || a.name;
        const cur = appStats.get(key) || {
          id: key,
          name: a.name || key,
          type: a.type || 'winget',
          totalCount: 0,
          success: 0,
          skipped: 0,
          failed: 0,
          queued: 0,
          lastUsed: s.timestamp
        };
        cur.totalCount++;
        if (a.status === 'success' || a.status === 'reboot_required') cur.success++;
        else if (a.status === 'skipped') cur.skipped++;
        else if (a.status === 'failed' || a.status === 'network_error' || a.status === 'cancelled' || a.status === 'manual_required') cur.failed++;
        else cur.queued++;
        if (s.timestamp > cur.lastUsed) cur.lastUsed = s.timestamp;
        appStats.set(key, cur);
      }
    }

    const totalOutcomes = totalSuccess + totalSkipped + totalFailed;
    const activeAttempts = totalSuccess + totalFailed;
    const successRate =
      activeAttempts > 0
        ? Math.round((totalSuccess / activeAttempts) * 100)
        : totalSkipped > 0
        ? 100
        : null;
    const overallPassRate = totalOutcomes > 0 ? Math.round(((totalSuccess + totalSkipped) / totalOutcomes) * 100) : null;

    const topApps = [...appStats.values()]
      .sort((a, b) => b.totalCount - a.totalCount || b.success - a.success)
      .slice(0, 7);

    const trendDays = [...trendMap.values()];
    const maxDayTotal = Math.max(
      1,
      ...trendDays.map((d) => d.success + d.skipped + d.failed + d.queued)
    );

    return {
      totalSessions,
      outcomeSessions,
      totalSuccess,
      totalSkipped,
      totalFailed,
      totalQueued,
      totalOutcomes,
      successRate,
      overallPassRate,
      topApps,
      trendDays,
      maxDayTotal,
      recentSessions: sessions.slice(0, 5)
    };
  },

  toCsv(sessions = this.load()) {
    const csvCell = (val) => {
      let str = val === null || val === undefined ? '' : String(val);
      if (/^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
      }
      if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const headers = [
      'Session ID',
      'Timestamp',
      'Date',
      'Source',
      'App ID',
      'App Name',
      'Type',
      'Category',
      'Status',
      'Session Total',
      'Session Success',
      'Session Skipped',
      'Session Failed',
      'Session Queued'
    ];

    const rows = [headers.map(csvCell).join(',')];

    for (const s of sessions) {
      const sourceLabel = SOURCE_LABELS[s.source] || s.source || '';
      const apps = Array.isArray(s.apps) && s.apps.length > 0 ? s.apps : [null];
      for (const a of apps) {
        rows.push(
          [
            s.sessionId || '',
            s.timestamp || '',
            s.dateKey || '',
            sourceLabel,
            a?.id || '',
            a?.name || '',
            a?.type || '',
            a?.category || '',
            a?.status || '',
            s.total ?? 0,
            s.success ?? 0,
            s.skipped ?? 0,
            s.failed ?? 0,
            s.queued ?? 0
          ]
            .map(csvCell)
            .join(',')
        );
      }
    }

    return {
      csv: rows.join('\r\n'),
      rowsCount: rows.length - 1
    };
  }
};

const SOURCE_LABELS = {
  live: 'Windows Runner',
  summary: 'Log JSON',
  demo: 'Chạy thử',
  cmd: 'Tạo .cmd'
};

export function createAnalyticsDashboard(container, { onClearHistory, onSelectTopApps, onExportCsv } = {}) {
  if (!container) return { render: () => {} };

  container.innerHTML = `
    <section class="analytics-panel" id="analyticsDashboardPanel" aria-label="Bảng tổng kết và xu hướng cài đặt">
      <div class="analytics-head">
        <div>
          <div class="eyebrow">LOCAL INSTALLATION ANALYTICS</div>
          <h3>Tổng kết cài đặt &amp; Xu hướng sử dụng</h3>
        </div>
        <div class="analytics-actions">
          <button type="button" class="btn btn-soft" id="dashSelectTopBtn" title="Chọn nhanh các phần mềm hay cài nhất" hidden>★ Chọn Top hay dùng</button>
          <button type="button" class="btn btn-soft" id="dashExportCsvBtn" title="Xuất lịch sử cài đặt ra file CSV để lưu trữ ngoài trình duyệt" hidden>⬇ Xuất CSV</button>
          <button type="button" class="btn btn-ghost" id="dashClearHistoryBtn" hidden>Xóa thống kê</button>
        </div>
      </div>

      <div class="analytics-kpis" id="dashKpiGrid"></div>

      <div class="analytics-body" id="dashBodyGrid">
        <div class="analytics-card">
          <div class="analytics-card-head">
            <strong>Xu hướng 7 ngày gần nhất</strong>
            <div class="analytics-legend">
              <span class="leg-item is-success"><i></i>Thành công</span>
              <span class="leg-item is-skipped"><i></i>Bỏ qua</span>
              <span class="leg-item is-failed"><i></i>Lỗi</span>
              <span class="leg-item is-queued"><i></i>Đã đóng gói</span>
            </div>
          </div>
          <div id="dashTrendChart" class="trend-chart-wrap"></div>
        </div>

        <div class="analytics-card">
          <div class="analytics-card-head">
            <strong>Ứng dụng &amp; Font cài nhiều nhất</strong>
            <small id="dashUniqueAppsLabel">0 mục</small>
          </div>
          <div id="dashTopAppsList" class="top-apps-list"></div>
        </div>
      </div>

      <div class="analytics-recent" id="dashRecentSessions"></div>
    </section>
  `;

  const refs = {
    selectTopBtn: container.querySelector('#dashSelectTopBtn'),
    exportCsvBtn: container.querySelector('#dashExportCsvBtn'),
    clearBtn: container.querySelector('#dashClearHistoryBtn'),
    kpiGrid: container.querySelector('#dashKpiGrid'),
    trendChart: container.querySelector('#dashTrendChart'),
    uniqueLabel: container.querySelector('#dashUniqueAppsLabel'),
    topAppsList: container.querySelector('#dashTopAppsList'),
    recentEl: container.querySelector('#dashRecentSessions')
  };

  let latestTopIds = [];

  refs.selectTopBtn.addEventListener('click', () => {
    if (latestTopIds.length) onSelectTopApps?.(latestTopIds);
  });

  refs.exportCsvBtn.addEventListener('click', () => {
    const sessions = InstallHistoryStore.load();
    if (!sessions.length) return;
    const { csv, rowsCount } = InstallHistoryStore.toCsv(sessions);
    const filename = `hachihi-install-history-${toLocalDateKey()}.csv`;
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onExportCsv?.({ filename, rowsCount, sessionsCount: sessions.length });
  });

  refs.clearBtn.addEventListener('click', () => {
    InstallHistoryStore.clear();
    onClearHistory?.();
    render();
  });

  function render(sessions = InstallHistoryStore.load()) {
    const metrics = InstallHistoryStore.computeMetrics(sessions);
    latestTopIds = metrics.topApps.slice(0, 5).map((a) => a.id);

    refs.clearBtn.hidden = metrics.totalSessions === 0;
    refs.exportCsvBtn.hidden = metrics.totalSessions === 0;
    refs.selectTopBtn.hidden = latestTopIds.length === 0;

    const rateDisplay =
      metrics.successRate !== null
        ? `${metrics.successRate}%`
        : metrics.totalSessions > 0
        ? 'Chờ chạy'
        : '—';

    const rateSub =
      metrics.totalOutcomes > 0
        ? `${metrics.totalSuccess} thành công · ${metrics.totalSkipped} bỏ qua · ${metrics.totalFailed} lỗi`
        : metrics.totalQueued > 0
        ? `Đã đóng gói ${metrics.totalQueued} mục vào .cmd (chưa có kết quả từ Runner)`
        : 'Chưa có lượt cài đặt nào';

    const topApp = metrics.topApps[0];

    refs.kpiGrid.innerHTML = `
      <div class="kpi-card">
        <span>Tỷ lệ thành công</span>
        <strong class="${metrics.successRate !== null && metrics.successRate < 80 ? 'is-warn' : 'is-good'}">${rateDisplay}</strong>
        <small>${escapeHtml(rateSub)}</small>
      </div>
      <div class="kpi-card">
        <span>Tổng phiên &amp; gói cài</span>
        <strong>${metrics.totalSessions}</strong>
        <small>${metrics.outcomeSessions} phiên có kết quả · ${metrics.totalOutcomes + metrics.totalQueued} lượt app</small>
      </div>
      <div class="kpi-card">
        <span>Cài nhiều nhất</span>
        <strong>${topApp ? escapeHtml(topApp.name) : '—'}</strong>
        <small>${topApp ? `${topApp.totalCount} lần (${topApp.type === 'font' ? 'Font' : topApp.type === 'multi_source_download' ? 'Portable ZIP' : topApp.type === 'windows_feature' ? 'Windows Feature' : 'WinGet'})` : 'Chưa có dữ liệu tần suất'}</small>
      </div>
      <div class="kpi-card">
        <span>Độ ổn định chung</span>
        <strong>${metrics.overallPassRate !== null ? `${metrics.overallPassRate}%` : '—'}</strong>
        <small>${metrics.overallPassRate !== null ? 'Tính cả ứng dụng đã cài sẵn (bỏ qua)' : 'Tự cập nhật khi cài xong'}</small>
      </div>
    `;

    // 7-day trend stacked bars
    refs.trendChart.innerHTML = `
      <div class="trend-bars">
        ${metrics.trendDays
          .map((d) => {
            const total = d.success + d.skipped + d.failed + d.queued;
            const hPct = (v) => (total > 0 ? Math.max(v > 0 ? 4 : 0, Math.round((v / metrics.maxDayTotal) * 100)) : 0);
            const tip = `${d.label}: ${d.success} thành công, ${d.skipped} bỏ qua, ${d.failed} lỗi, ${d.queued} đóng gói (${d.sessions} phiên)`;
            return `
              <div class="trend-col" title="${escapeHtml(tip)}">
                <span class="trend-col-total">${total > 0 ? total : ''}</span>
                <div class="trend-col-track">
                  <div class="trend-seg is-failed" style="height:${hPct(d.failed)}%"></div>
                  <div class="trend-seg is-skipped" style="height:${hPct(d.skipped)}%"></div>
                  <div class="trend-seg is-queued" style="height:${hPct(d.queued)}%"></div>
                  <div class="trend-seg is-success" style="height:${hPct(d.success)}%"></div>
                </div>
                <small class="trend-col-label">${d.label}</small>
              </div>
            `;
          })
          .join('')}
      </div>
    `;

    refs.uniqueLabel.textContent = `${metrics.topApps.length} mục nổi bật`;

    if (metrics.topApps.length === 0) {
      refs.topAppsList.innerHTML =
        '<div class="analytics-empty">Chưa có dữ liệu cài đặt cục bộ. Hãy tải bộ cài, nạp file <code>*-summary.json</code> hoặc chạy thử tiến trình để xem thống kê.</div>';
    } else {
      const maxCount = Math.max(1, metrics.topApps[0].totalCount);
      refs.topAppsList.innerHTML = metrics.topApps
        .map((item, idx) => {
          const barWidth = Math.max(8, Math.round((item.totalCount / maxCount) * 100));
          const attempts = item.success + item.failed;
          const itemRate = attempts > 0 ? `${Math.round((item.success / attempts) * 100)}% OK` : item.skipped > 0 ? 'Đã có sẵn' : 'Đã đóng gói';
          return `
            <div class="top-app-row">
              <div class="top-app-meta">
                <span class="top-app-rank">#${idx + 1}</span>
                <b title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</b>
                <span class="top-app-badge">${item.type === 'font' ? 'FONT' : 'APP'}</span>
                <small class="top-app-rate ${item.failed > 0 ? 'has-fail' : ''}">${escapeHtml(itemRate)}</small>
                <strong class="top-app-count">${item.totalCount}×</strong>
              </div>
              <div class="top-app-bar-track">
                <div class="top-app-bar-fill" style="width:${barWidth}%"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }

    if (metrics.recentSessions.length === 0) {
      refs.recentEl.innerHTML = '';
    } else {
      refs.recentEl.innerHTML = `
        <div class="recent-sessions-head">Phiên ghi nhận gần đây (lưu cục bộ trên trình duyệt)</div>
        <div class="recent-sessions-list">
          ${metrics.recentSessions
            .map((s) => {
              const dt = new Date(s.timestamp);
              const timeStr = Number.isNaN(dt.getTime()) ? s.dateKey : dt.toLocaleString('vi-VN');
              const outcomeText =
                s.success + s.skipped + s.failed > 0
                  ? `${s.success} OK · ${s.skipped} bỏ qua · ${s.failed} lỗi`
                  : `${s.queued} mục đã đóng gói`;
              return `
                <div class="recent-session-pill">
                  <span class="recent-src">${escapeHtml(SOURCE_LABELS[s.source] || s.source)}</span>
                  <b>${escapeHtml(outcomeText)}</b>
                  <small>${escapeHtml(timeStr)}</small>
                </div>
              `;
            })
            .join('')}
        </div>
      `;
    }
  }

  return { render };
}
