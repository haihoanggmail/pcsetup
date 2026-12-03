const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUS_LABELS = {
  pending: 'Đang chờ',
  queued: 'Đã đóng gói (.cmd)',
  waiting_dependency: 'Chờ phụ thuộc',
  waiting_lock: 'Chờ tài nguyên',
  retry_waiting: 'Chờ thử lại',
  running: 'Đang cài đặt',
  downloading: 'Đang tải xuống',
  verifying: 'Đang kiểm tra',
  extracting: 'Đang giải nén',
  installing: 'Đang triển khai',
  success: 'Thành công',
  success_with_warning: 'Thành công (có lưu ý)',
  already_installed: 'Đã có sẵn (Bỏ qua)',
  skipped: 'Đã có sẵn (Bỏ qua)',
  reboot_required: 'Cần khởi động lại',
  network_error: 'Mất kết nối mạng',
  cancelled: 'Người dùng đã hủy',
  blocked: 'Bị chặn',
  timed_out: 'Quá thời gian',
  manual_required: 'Cần thao tác thủ công',
  failed: 'Cài thất bại'
};

function normalizeStatus(rawStatus) {
  const st = String(rawStatus || 'pending').toLowerCase();
  if (st === 'queued') return 'pending';
  if (st === 'already_installed') return 'skipped';
  if (st === 'success_with_warning') return 'success';
  if (['downloading', 'verifying', 'extracting', 'installing', 'retry_waiting'].includes(st)) return 'running';
  if (st === 'blocked' || st === 'timed_out') return 'failed';
  return st in STATUS_LABELS ? st : 'failed';
}

function triggerBlobDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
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

function getFileStamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function summarizeApps(apps = []) {
  const counts = {
    total: apps.length,
    success: 0,
    skipped: 0,
    reboot_required: 0,
    network_error: 0,
    cancelled: 0,
    manual_required: 0,
    failed: 0,
    running: 0,
    pending: 0
  };
  for (const a of apps) {
    const st = normalizeStatus(a.status);
    if (st in counts) counts[st]++;
    else counts.failed++;
  }
  return counts;
}

export function exportTxtReport({ apps = [], preflight = null, sessionId = '', modeLabel = '' } = {}) {
  const counts = summarizeApps(apps);
  const nowStr = new Date().toLocaleString('vi-VN');
  const issuesCount = counts.failed + counts.network_error + counts.cancelled + counts.manual_required;
  const lines = [
    '====================================================================',
    'HACHIHI PC SETUP - BÁO CÁO KẾT QUẢ CÀI ĐẶT',
    '====================================================================',
    `Thời gian xuất báo cáo : ${nowStr}`,
    ...(modeLabel ? [`Nguồn dữ liệu          : ${modeLabel}`] : []),
    `Mã phiên               : ${sessionId || 'local-session'}`,
    `Tổng số mục            : ${counts.total}`,
    `Thành công             : ${counts.success}`,
    `Đã có sẵn (bỏ qua)     : ${counts.skipped}`,
    `Cần khởi động lại      : ${counts.reboot_required}`,
    `Mất kết nối            : ${counts.network_error}`,
    `Người dùng hủy         : ${counts.cancelled}`,
    `Cần thao tác thủ công  : ${counts.manual_required}`,
    `Thất bại               : ${counts.failed}`,
    `Đang cài / Đang chờ    : ${counts.running + counts.pending}`,
    `Tổng lỗi cần xử lý     : ${issuesCount}`,
    ''
  ];

  if (preflight?.checks?.length) {
    lines.push('--- KIỂM TRA MÁY TÍNH (SMART PC CHECK) ---');
    for (const c of preflight.checks) {
      lines.push(`[${String(c.status || 'pending').toUpperCase()}] ${c.label}: ${c.detail}`);
      if (c.remediation) lines.push(`  -> Khắc phục: ${c.remediation}`);
    }
    if (preflight.driverReport) {
      lines.push(`[DRIVER CHECK] ${preflight.driverReport.summary}`);
    }
    lines.push('');
  }

  lines.push('--- CHI TIẾT TỪNG ỨNG DỤNG / FONT ---');
  apps.forEach((a, idx) => {
    const st = normalizeStatus(a.status);
    const stLabel = STATUS_LABELS[st] || st || 'Đang chờ';
    const pkg = a.sub || (a.type === 'font' ? 'Font' : a.packageId || '-');
    const msg = a.message || stLabel;
    lines.push(`[${idx + 1}] ${a.name} (${pkg})\r\n    Trạng thái: ${stLabel}\r\n    Chi tiết  : ${msg}`);
  });
  lines.push('====================================================================');

  const filename = `HACHIHI-Report-${getFileStamp()}.txt`;
  triggerBlobDownload(filename, `\uFEFF${lines.join('\r\n')}\r\n`, 'text/plain;charset=utf-8');
  return { filename, counts };
}

export function exportHtmlReport({ apps = [], preflight = null, sessionId = '', modeLabel = '' } = {}) {
  const counts = summarizeApps(apps);
  const nowStr = new Date().toLocaleString('vi-VN');
  const stamp = getFileStamp();
  const rows = apps
    .map((a, idx) => {
      const st = normalizeStatus(a.status);
      const stLabel = STATUS_LABELS[st] || st;
      const pkg = a.sub || (a.type === 'font' ? 'Font' : a.packageId || '—');
      const msg = a.message || stLabel;
      return `
        <tr>
          <td>${idx + 1}</td>
          <td><strong>${escapeHtml(a.name)}</strong></td>
          <td><code>${escapeHtml(pkg)}</code></td>
          <td><span class="badge is-${escapeHtml(st)}">${escapeHtml(stLabel)}</span></td>
          <td>${escapeHtml(msg)}</td>
        </tr>
      `;
    })
    .join('');

  const preflightHtml = preflight?.checks?.length
    ? `
      <h2>Kiểm tra máy tính (Smart PC Check)</h2>
      <ul>
        ${preflight.checks
          .map((c) => `<li><strong>${escapeHtml(c.label)}:</strong> ${escapeHtml(c.detail)}${c.remediation ? ` <em>(${escapeHtml(c.remediation)})</em>` : ''}</li>`)
          .join('')}
      </ul>
      ${preflight.driverReport ? `<p><strong>Driver Check (chỉ đọc):</strong> ${escapeHtml(preflight.driverReport.summary)}</p>` : ''}
    `
    : '';

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>HACHIHI PC Setup - Báo cáo cài đặt (${escapeHtml(stamp)})</title>
  <style>
    body{font-family:'Segoe UI',Arial,sans-serif;background:#f4f8ff;color:#0f172a;margin:0;padding:28px}
    .wrap{max-width:980px;margin:0 auto;background:#fff;border:1px solid #d6e4f7;border-radius:14px;padding:24px;box-shadow:0 8px 28px rgba(37,99,235,.08)}
    .head{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;border-bottom:1px solid #e2ecfa;padding-bottom:16px;margin-bottom:18px}
    .eyebrow{font-size:11px;font-weight:800;letter-spacing:.12em;color:#2563eb;text-transform:uppercase}
    h1{margin:4px 0 6px;color:#0f172a;font-size:22px}
    .meta{color:#475569;font-size:12.5px;line-height:1.6}
    .print-btn{border:0;background:#2563eb;color:#fff;padding:9px 14px;border-radius:8px;font-weight:700;cursor:pointer}
    .kpis{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:18px}
    .kpi{padding:10px 14px;border-radius:10px;border:1px solid #d6e4f7;background:#f8fbff;font-size:13px}
    .kpi b{font-size:18px;display:block;color:#1d4ed8;margin-top:2px}
    table{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px}
    th,td{padding:10px 12px;border-bottom:1px solid #e2ecfa;text-align:left;vertical-align:middle}
    th{background:#eff6ff;color:#1e3a8a;font-size:12px;text-transform:uppercase;letter-spacing:.04em}
    code{font-family:Consolas,monospace;font-size:11.5px;background:#eff6ff;color:#1d4ed8;padding:2px 6px;border-radius:5px}
    .badge{display:inline-block;padding:3px 9px;border-radius:6px;font-weight:700;font-size:11.5px;background:#e2e8f0;color:#1e293b;white-space:nowrap}
    .badge.is-success{background:#dcfce7;color:#15803d}
    .badge.is-skipped{background:#fef3c7;color:#92400e}
    .badge.is-reboot_required,.badge.is-running{background:#dbeafe;color:#1d4ed8}
    .badge.is-network_error,.badge.is-failed{background:#fee2e2;color:#b91c1c}
    .badge.is-cancelled,.badge.is-manual_required{background:#ffedd5;color:#9a3412}
    .badge.is-pending{background:#f1f5f9;color:#475569}
    @media print{body{background:#fff;padding:0}.wrap{box-shadow:none;border:0}.print-btn{display:none}}
  </style>
</head>
<body>
  <div class="wrap">
    <div class="head">
      <div>
        <div class="eyebrow">HACHIHI PC SETUP · BÁO CÁO TIẾN TRÌNH</div>
        <h1>Kết quả cài đặt phần mềm &amp; Font tiếng Việt</h1>
        <div class="meta">Thời gian xuất: ${escapeHtml(nowStr)}${modeLabel ? ` · Nguồn dữ liệu: ${escapeHtml(modeLabel)}` : ''} · Phiên: ${escapeHtml(sessionId || 'local')}</div>
      </div>
      <button class="print-btn" onclick="window.print()">In / Lưu PDF</button>
    </div>
    <div class="kpis">
      <div class="kpi">Tổng mục<b>${counts.total}</b></div>
      <div class="kpi">Thành công<b>${counts.success}</b></div>
      <div class="kpi">Đã có (bỏ qua)<b>${counts.skipped}</b></div>
      <div class="kpi">Cần khởi động lại<b>${counts.reboot_required}</b></div>
      <div class="kpi">Lỗi / Cần xử lý<b>${counts.failed + counts.network_error + counts.cancelled + counts.manual_required}</b></div>
      <div class="kpi">Đang chờ<b>${counts.running + counts.pending}</b></div>
    </div>
    ${preflightHtml}
    <h2>Chi tiết danh sách phần mềm</h2>
    <table>
      <thead><tr><th>#</th><th>Ứng dụng / Font</th><th>Mã gói / Loại</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
</body>
</html>`;

  const filename = `HACHIHI-Report-${stamp}.html`;
  triggerBlobDownload(filename, `\uFEFF${html}`, 'text/html;charset=utf-8');
  return { filename, counts };
}
