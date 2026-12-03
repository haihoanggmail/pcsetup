const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const FAQ_TOPICS = [
  { id: 'all', label: 'Tất cả' },
  { id: 'cmd', label: 'Chạy file .cmd' },
  { id: 'winget', label: 'Lỗi WinGet & UAC' },
  { id: 'fonts', label: 'Font tiếng Việt' }
];

const FAQ_ITEMS = [
  {
    id: 'smartscreen',
    topic: 'cmd',
    question: 'Windows SmartScreen hiện "Windows protected your PC" khi mở HACHIHI-Setup.cmd?',
    answer:
      'File .cmd được tạo trực tiếp trên trình duyệt nên chưa có chữ ký số doanh nghiệp. Bạn nhấn vào dòng chữ <b>More info</b> (Thông tin thêm) rồi chọn <b>Run anyway</b> (Vẫn chạy). Bạn cũng có thể chuột phải chọn <b>Edit / Open with Notepad</b> để kiểm tra toàn bộ nội dung trước khi chạy.'
  },
  {
    id: 'winget-missing',
    topic: 'winget',
    question: 'Máy báo chưa có WinGet hoặc không tìm thấy gói phần mềm?',
    answer:
      'Trên Windows 10/11 mới cài, WinGet đi kèm gói <b>App Installer</b> trong Microsoft Store. Hãy mở <b>Microsoft Store → Library → Get updates</b> để cập nhật App Installer lên bản mới nhất. Ngoài ra bạn có thể bấm biểu tượng bánh răng <b>⚙</b> ở thanh đáy và bật <b>Tự động cập nhật WinGet trước</b> trước khi tải file .cmd.'
  },
  {
    id: 'error-1603',
    topic: 'winget',
    question: 'Một ứng dụng báo lỗi 1603 hoặc cài đặt thất bại giữa chừng thì xử lý sao?',
    answer:
      'Lỗi 1603 thường xảy ra khi ứng dụng đó đang chạy nền (ví dụ Chrome, Zalo, Office) hoặc hộp thoại xác nhận quyền <b>UAC</b> bị bỏ qua. Hãy đóng các ứng dụng đang mở, kiểm tra kết nối Internet rồi nhấn đúp chạy lại <b>HACHIHI-Setup.cmd</b> — các phần mềm đã cài xong trước đó sẽ tự động được bỏ qua.'
  },
  {
    id: 'already-installed',
    topic: 'winget',
    question: 'Phần mềm đã có sẵn trên máy có bị cài đè hoặc mất dữ liệu không?',
    answer:
      'Không. Trước khi cài mỗi phần mềm, Runner kiểm tra danh sách hiện có qua <code>winget list</code>. Nếu ứng dụng đã tồn tại trên Windows, bộ cài sẽ ghi nhận trạng thái <b>Bỏ qua</b> và chuyển sang ứng dụng kế tiếp để tiết kiệm thời gian và giữ nguyên thiết lập cũ.'
  },
  {
    id: 'font-restart',
    topic: 'fonts',
    question: 'Đã cài Font tiếng Việt (Unicode / ABC / VNI) nhưng Word, Photoshop chưa thấy font?',
    answer:
      'Bộ cài đăng ký font trực tiếp vào hồ sơ người dùng hiện tại (<code>%LOCALAPPDATA%\\Microsoft\\Windows\\Fonts</code>) nên không cần quyền Administrator. Nếu bạn đang mở sẵn Word, Excel, Photoshop hoặc CorelDRAW trước khi cài, hãy <b>đóng hoàn toàn rồi mở lại ứng dụng</b> (hoặc khởi động lại máy) để phần mềm nạp lại danh sách font mới.'
  },
  {
    id: 'live-bridge',
    topic: 'cmd',
    question: 'Làm sao xem tiến trình cài đặt theo thời gian thực và tìm file nhật ký lỗi?',
    answer:
      'Giữ nguyên tab website này khi chạy <b>HACHIHI-Setup.cmd</b> trên cùng máy Windows, thanh tiến trình ở mục <b>Tiến trình</b> sẽ tự đồng bộ qua cổng cục bộ <code>127.0.0.1:47832</code>. Toàn bộ log chi tiết và file <code>*-summary.json</code> được lưu trong thư mục <b>logs</b> nằm ngay cạnh file .cmd.'
  }
];

export function createFaqSection(container, { onOpenSupport } = {}) {
  if (!container) return { render: () => {} };

  let activeTopic = 'all';
  let openId = FAQ_ITEMS[0].id;

  function render() {
    const visibleItems = activeTopic === 'all' ? FAQ_ITEMS : FAQ_ITEMS.filter((item) => item.topic === activeTopic);
    if (visibleItems.length && !visibleItems.some((item) => item.id === openId)) {
      openId = visibleItems[0].id;
    }

    container.innerHTML = `
      <section class="faq-panel" id="faqSection" aria-label="Câu hỏi thường gặp khi cài đặt">
        <div class="faq-head">
          <div>
            <div class="eyebrow">SELF-SUPPORT · TROUBLESHOOTING</div>
            <h3>Câu hỏi thường gặp &amp; Tự xử lý lỗi cài đặt</h3>
            <p>Tổng hợp các tình huống phổ biến khi chạy bộ cài WinGet và Font tiếng Việt trên Windows 10 / 11.</p>
          </div>
          <div class="faq-filters" role="tablist" aria-label="Lọc câu hỏi theo chủ đề">
            ${FAQ_TOPICS.map(
              (t) => `
                <button type="button" role="tab" aria-selected="${activeTopic === t.id}" class="faq-filter-btn ${activeTopic === t.id ? 'active' : ''}" data-faq-topic="${escapeHtml(t.id)}">
                  ${escapeHtml(t.label)}
                </button>
              `
            ).join('')}
          </div>
        </div>

        <div class="faq-list">
          ${visibleItems
            .map((item) => {
              const isOpen = item.id === openId;
              const panelId = `faq-answer-${item.id}`;
              return `
                <div class="faq-item ${isOpen ? 'is-open' : ''}">
                  <button
                    type="button"
                    class="faq-trigger"
                    aria-expanded="${isOpen}"
                    aria-controls="${escapeHtml(panelId)}"
                    data-faq-toggle="${escapeHtml(item.id)}"
                  >
                    <span class="faq-question">${escapeHtml(item.question)}</span>
                    <span class="faq-icon" aria-hidden="true">${isOpen ? '−' : '+'}</span>
                  </button>
                  <div id="${escapeHtml(panelId)}" class="faq-answer" ${isOpen ? '' : 'hidden'}>
                    <p>${item.answer}</p>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="faq-foot">
          <span>Vẫn gặp sự cố chưa giải quyết được? Đội kỹ thuật luôn sẵn sàng hỗ trợ từ xa.</span>
          <button type="button" class="btn btn-soft" id="faqSupportBtn">Liên hệ hỗ trợ &amp; Gửi phản hồi</button>
        </div>
      </section>
    `;

    container.querySelectorAll('[data-faq-topic]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTopic = btn.dataset.faqTopic;
        render();
      });
    });

    container.querySelectorAll('[data-faq-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.faqToggle;
        openId = openId === id ? null : id;
        render();
      });
    });

    container.querySelector('#faqSupportBtn')?.addEventListener('click', () => {
      onOpenSupport?.();
    });
  }

  render();
  return { render };
}
