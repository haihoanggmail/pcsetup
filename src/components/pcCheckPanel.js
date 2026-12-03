import { withBaseUrl } from '../modules/repositoryManager.js';

const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUS_META = {
  pass: { label: 'Đạt', icon: '✓', cls: 'is-pass' },
  warn: { label: 'Lưu ý', icon: '!', cls: 'is-warn' },
  fail: { label: 'Thiếu điều kiện', icon: '✕', cls: 'is-fail' },
  pending: { label: 'Chờ Runner Windows', icon: '○', cls: 'is-pending' }
};

export async function runBrowserPreflightChecks() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isWindows = /Windows/i.test(ua);
  const isWin10Plus = /Windows NT 10\.0/i.test(ua);
  let is64Bit = /WOW64|Win64|x64|amd64/i.test(ua);

  try {
    if (navigator.userAgentData?.getHighEntropyValues) {
      const hints = await navigator.userAgentData.getHighEntropyValues(['platform', 'platformVersion', 'bitness']);
      if (hints.bitness === '64') is64Bit = true;
    }
  } catch {}

  const online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  let sourcesReachable = online;
  if (online) {
    try {
      const res = await fetch(`${withBaseUrl('catalog/apps.json')}?t=${Date.now()}`, { cache: 'no-store' });
      sourcesReachable = res.ok;
    } catch {
      sourcesReachable = false;
    }
  }

  return {
    browserCheckedAt: new Date().toISOString(),
    os: {
      id: 'os',
      label: 'Hệ điều hành Windows 10/11 (64-bit)',
      status: isWin10Plus && is64Bit ? 'pass' : isWindows ? 'warn' : 'fail',
      detail: isWin10Plus && is64Bit
        ? 'Phát hiện trình duyệt trên Windows 10/11 (64-bit)'
        : isWindows
        ? 'Phát hiện Windows — cần xác nhận kiến trúc 64-bit khi chạy bộ cài'
        : 'Bạn đang mở trên thiết bị không phải Windows (file .cmd chỉ chạy trên Windows 10/11 64-bit)',
      remediation: isWin10Plus && is64Bit
        ? ''
        : 'Vẫn có thể chọn sẵn bộ phần mềm và tải file HACHIHI-Setup.cmd để chép sang máy Windows 10/11 cài đặt.'
    },
    internet: {
      id: 'internet',
      label: 'Kết nối Internet',
      status: online ? 'pass' : 'fail',
      detail: online ? 'Trình duyệt đang trực tuyến' : 'Trình duyệt báo đang ngoại tuyến (Offline)',
      remediation: online ? '' : 'Kết nối Wi-Fi hoặc dây mạng LAN trước khi tải và chạy bộ cài.'
    },
    sources: {
      id: 'sources',
      label: 'Nguồn tải danh mục & Font tin cậy',
      status: sourcesReachable ? 'pass' : 'warn',
      detail: sourcesReachable ? 'Catalog HACHIHI & kho tin cậy sẵn sàng' : 'Chưa kết nối được máy chủ catalog',
      remediation: sourcesReachable ? '' : 'Kiểm tra lại kết nối mạng hoặc tải lại trang.'
    }
  };
}

export function createPcCheckPanel(container, { onRunWindowsPreflight, onRefreshBrowserCheck, onGoToStep2 } = {}) {
  if (!container) return { render: () => {} };

  let lastState = {
    browserChecks: null,
    windowsPreflight: null,
    selectedCount: 0,
    isCheckingBrowser: false
  };

  function buildChecklist(state) {
    const b = state.browserChecks || {};
    const wChecks = new Map((state.windowsPreflight?.checks || []).map((c) => [c.id, c]));

    const pick = (id, fallback) => wChecks.get(id) || b[id] || fallback;

    return [
      pick('os', {
        id: 'os',
        label: 'Hệ điều hành Windows 10/11 (64-bit)',
        status: 'pending',
        detail: 'Đang kiểm tra…',
        remediation: ''
      }),
      pick('winget', {
        id: 'winget',
        label: 'WinGet & App Installer',
        status: 'pending',
        detail: 'Cần chạy kiểm tra trên Windows để xác minh phiên bản App Installer',
        remediation: 'Nếu thiếu WinGet: mở Microsoft Store → Library → Get updates cho "App Installer".'
      }),
      pick('internet', {
        id: 'internet',
        label: 'Kết nối Internet',
        status: 'pending',
        detail: 'Đang kiểm tra…',
        remediation: ''
      }),
      pick('disk', {
        id: 'disk',
        label: 'Dung lượng trống ổ C:',
        status: 'pending',
        detail: 'Chạy file kiểm tra để đo dung lượng trống thực tế trên ổ C: (khuyến nghị ≥ 5 GB)',
        remediation: ''
      }),
      pick('account', {
        id: 'account',
        label: 'Quyền tài khoản Windows',
        status: 'pending',
        detail: 'Sẽ kiểm tra quyền Standard User / Administrator & nhắc UAC khi chạy trên Windows',
        remediation: ''
      }),
      pick('sources', {
        id: 'sources',
        label: 'Nguồn cài đặt (WinGet & Font tin cậy)',
        status: 'pending',
        detail: 'Kiểm tra khả năng truy cập WinGet và raw.githubusercontent.com',
        remediation: ''
      }),
      pick('appsScan', {
        id: 'appsScan',
        label: 'Quét phần mềm đã có trên máy',
        status: 'pending',
        detail: state.selectedCount > 0
          ? `Sẽ tự động kiểm tra ${state.selectedCount} mục đã chọn (đã cài / cần cập nhật / chưa cài)`
          : 'Chọn phần mềm ở Bước 2 hoặc chạy kiểm tra máy ngay',
        remediation: ''
      })
    ];
  }

  function render(state = lastState) {
    lastState = { ...lastState, ...state };
    const checklist = buildChecklist(lastState);
    const hasWinData = Boolean(lastState.windowsPreflight);
    const failItems = checklist.filter((c) => c.status === 'fail');
    const warnItems = checklist.filter((c) => c.status === 'warn');
    const passCount = checklist.filter((c) => c.status === 'pass').length;

    const driverReport = lastState.windowsPreflight?.driverReport;
    const essentials = lastState.windowsPreflight?.windowsEssentials || [];

    const overallText = hasWinData
      ? failItems.length > 0
        ? `Phát hiện ${failItems.length} điều kiện cần khắc phục trước khi cài`
        : warnItems.length > 0
        ? `Sẵn sàng cài đặt (${warnItems.length} lưu ý nhỏ)`
        : 'Máy tính đạt đầy đủ 7/7 điều kiện cài đặt'
      : `Đã kiểm tra nhanh trên trình duyệt (${passCount}/7) · Sẵn sàng quét sâu trên Windows`;

    const overallCls = failItems.length > 0 ? 'is-fail' : warnItems.length > 0 ? 'is-warn' : hasWinData ? 'is-pass' : 'is-pending';

    container.innerHTML = `
      <section class="pccheck-panel" id="stepCheckSection" aria-label="Bước 1: Kiểm tra máy tính trước khi cài">
        <div class="pccheck-head">
          <div>
            <div class="step-kicker">Bước 1 / 4 · Smart PC Check</div>
            <h3>Kiểm tra máy tính trước khi cài đặt</h3>
            <p>Đảm bảo Windows 10/11 64-bit, WinGet, mạng, ổ C: và danh sách phần mềm hiện có đều sẵn sàng trước khi cài hàng loạt.</p>
          </div>
          <div class="pccheck-actions">
            <span class="pccheck-overall ${overallCls}">${escapeHtml(overallText)}</span>
            <button type="button" class="btn btn-soft" id="pcCheckRefreshBtn" ${lastState.isCheckingBrowser ? 'disabled' : ''}>↻ Kiểm tra lại</button>
            <button type="button" class="btn btn-primary" id="pcCheckWindowsBtn" title="Tải file HACHIHI-CheckPC.cmd chỉ kiểm tra máy, không cài đặt phần mềm">🔍 Kiểm tra máy trên Windows (.cmd)</button>
            <button type="button" class="btn btn-ghost" id="pcCheckNextBtn">Sang Bước 2: Chọn nhu cầu →</button>
          </div>
        </div>

        <div class="pccheck-grid">
          ${checklist
            .map((item) => {
              const meta = STATUS_META[item.status] || STATUS_META.pending;
              return `
                <article class="pccheck-card ${meta.cls}">
                  <div class="pccheck-card-top">
                    <span class="pccheck-badge ${meta.cls}"><span aria-hidden="true">${meta.icon}</span> ${escapeHtml(meta.label)}</span>
                  </div>
                  <h4>${escapeHtml(item.label)}</h4>
                  <p>${escapeHtml(item.detail)}</p>
                  ${
                    item.remediation && (item.status === 'fail' || item.status === 'warn' || item.status === 'pending')
                      ? `<div class="pccheck-fix"><b>Cách xử lý:</b> ${escapeHtml(item.remediation)}</div>`
                      : ''
                  }
                </article>
              `;
            })
            .join('')}
        </div>

        ${
          driverReport || essentials.length > 0
            ? `
              <div class="pccheck-extra-row">
                ${
                  driverReport
                    ? `
                      <div class="pccheck-extra-card">
                        <div class="pccheck-extra-head">
                          <strong>Driver Check (Chỉ kiểm tra · Không tự cài)</strong>
                          <span class="pccheck-readonly-note">${driverReport.issueCount > 0 ? `${driverReport.issueCount} cảnh báo` : 'Ổn định'}</span>
                        </div>
                        <p>${escapeHtml(driverReport.summary)}</p>
                        ${
                          driverReport.issues?.length
                            ? `<ul class="pccheck-issue-list">${driverReport.issues
                                .map((d) => `<li>${escapeHtml(d.name)} (Mã lỗi ${escapeHtml(d.errorCode)})</li>`)
                                .join('')}</ul>`
                            : ''
                        }
                      </div>
                    `
                    : ''
                }
                ${
                  essentials.length > 0
                    ? `
                      <div class="pccheck-extra-card">
                        <div class="pccheck-extra-head">
                          <strong>Windows Essentials (Kiểm tra nhanh hệ thống)</strong>
                        </div>
                        <ul class="pccheck-essentials-list">
                          ${essentials
                            .map((e) => `<li><b>${escapeHtml(e.label)}:</b> ${escapeHtml(e.detail)}</li>`)
                            .join('')}
                        </ul>
                      </div>
                    `
                    : ''
                }
              </div>
            `
            : ''
        }
      </section>
    `;

    container.querySelector('#pcCheckRefreshBtn')?.addEventListener('click', () => onRefreshBrowserCheck?.());
    container.querySelector('#pcCheckWindowsBtn')?.addEventListener('click', () => onRunWindowsPreflight?.());
    container.querySelector('#pcCheckNextBtn')?.addEventListener('click', () => onGoToStep2?.());
  }

  return { render };
}
