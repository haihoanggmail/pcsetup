const ICONS = {
  success: '✓',
  error: '✕',
  warning: '!',
  info: 'i'
};

let containerEl = null;

function ensureContainer() {
  if (containerEl && document.body.contains(containerEl)) return containerEl;
  containerEl = document.createElement('div');
  containerEl.id = 'toastContainer';
  containerEl.className = 'toast-container';
  containerEl.setAttribute('aria-live', 'polite');
  containerEl.setAttribute('aria-atomic', 'false');
  if ('popover' in HTMLElement.prototype) {
    containerEl.setAttribute('popover', 'manual');
  }
  document.body.appendChild(containerEl);
  return containerEl;
}

function promoteContainer() {
  const el = ensureContainer();
  if (typeof el.showPopover === 'function') {
    try {
      if (el.matches(':popover-open')) el.hidePopover();
      el.showPopover();
    } catch {
      // Ignore if popover API is blocked in current browser context
    }
  }
}

export function showToast({ title, message = '', type = 'info', duration = 4500 } = {}) {
  const el = ensureContainer();
  promoteContainer();

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'toast-icon';
  icon.textContent = ICONS[type] || ICONS.info;

  const body = document.createElement('div');
  body.className = 'toast-body';

  const titleEl = document.createElement('strong');
  titleEl.textContent = title || '';
  body.appendChild(titleEl);

  if (message) {
    const msgEl = document.createElement('p');
    msgEl.textContent = message;
    body.appendChild(msgEl);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Đóng thông báo');
  closeBtn.textContent = '✕';

  const timerBar = document.createElement('div');
  timerBar.className = 'toast-timer';
  if (duration > 0) {
    timerBar.style.animationDuration = `${duration}ms`;
  } else {
    timerBar.style.display = 'none';
  }

  toast.append(icon, body, closeBtn, timerBar);
  el.appendChild(toast);

  // Keep max 5 visible toasts so screen never overflows
  while (el.children.length > 5) {
    el.firstElementChild?.remove();
  }

  requestAnimationFrame(() => toast.classList.add('is-visible'));

  let timeoutId = null;
  const dismiss = () => {
    if (timeoutId) clearTimeout(timeoutId);
    toast.classList.remove('is-visible');
    toast.classList.add('is-leaving');
    setTimeout(() => {
      toast.remove();
      if (el.children.length === 0 && typeof el.hidePopover === 'function') {
        try {
          if (el.matches(':popover-open')) el.hidePopover();
        } catch {}
      }
    }, 220);
  };

  closeBtn.addEventListener('click', dismiss);

  if (duration > 0) {
    timeoutId = setTimeout(dismiss, duration);
    toast.addEventListener('mouseenter', () => {
      if (timeoutId) clearTimeout(timeoutId);
      timerBar.style.animationPlayState = 'paused';
    });
    toast.addEventListener('mouseleave', () => {
      timerBar.style.animationPlayState = 'running';
      timeoutId = setTimeout(dismiss, Math.min(duration, 2200));
    });
  }

  return dismiss;
}
