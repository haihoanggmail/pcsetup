const escapeHtml = (v = '') =>
  String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const WIZARD_STEPS = [
  {
    id: 'check',
    number: '01',
    label: 'Kiểm tra',
    defaultSub: 'Smart PC Check'
  },
  {
    id: 'selection',
    number: '02',
    label: 'Chọn phần mềm',
    defaultSub: 'Nhu cầu & Font chữ'
  },
  {
    id: 'review',
    number: '03',
    label: 'Xem lại',
    defaultSub: 'Dung lượng & Bản quyền'
  },
  {
    id: 'install',
    number: '04',
    label: 'Cài đặt',
    defaultSub: 'Tiến trình & Báo cáo'
  }
];

export function createWizardStepper(container, { onStepChange } = {}) {
  if (!container) return { render: () => {} };

  let currentActive = 'check';

  function render({
    activeStep = 'check',
    completedSteps = new Set(),
    stepSummaries = {}
  } = {}) {
    currentActive = activeStep;
    const activeIndex = Math.max(
      0,
      WIZARD_STEPS.findIndex((s) => s.id === activeStep)
    );

    container.innerHTML = `
      <nav class="wizard-stepper" aria-label="Quy trình cài đặt 4 bước">
        <div class="wizard-stepper-meta">
          <span class="wizard-stepper-progress-label">Bước <strong class="tabular-nums">${activeIndex + 1} / ${WIZARD_STEPS.length}</strong></span>
          <div class="wizard-stepper-track" aria-hidden="true">
            <span class="wizard-stepper-track-fill" style="width:${((activeIndex + 1) / WIZARD_STEPS.length) * 100}%"></span>
          </div>
        </div>
        <ol class="wizard-stepper-list" role="tablist" aria-label="Các bước cài đặt">
          ${WIZARD_STEPS.map((step, idx) => {
            const isActive = step.id === activeStep;
            const isCompleted = completedSteps instanceof Set ? completedSteps.has(step.id) : Boolean(completedSteps?.[step.id]);
            const statusClass = isActive
              ? 'is-active'
              : isCompleted || idx < activeIndex
              ? 'is-completed'
              : 'is-upcoming';
            const subText = stepSummaries[step.id] || step.defaultSub;
            const showCheck = !isActive && (isCompleted || idx < activeIndex);

            return `
              <li class="wizard-stepper-item ${statusClass}">
                <button
                  type="button"
                  role="tab"
                  id="wizard-tab-${step.id}"
                  class="wizard-step-btn ${statusClass}"
                  data-wizard-step="${step.id}"
                  aria-selected="${isActive ? 'true' : 'false'}"
                  aria-controls="wizard-pane-${step.id}"
                  aria-current="${isActive ? 'step' : 'false'}"
                  tabindex="${isActive ? '0' : '-1'}"
                >
                  <span class="wizard-step-index" aria-hidden="true">${showCheck ? '✓' : step.number}</span>
                  <span class="wizard-step-copy">
                    <span class="wizard-step-title">${escapeHtml(step.label)}</span>
                    <span class="wizard-step-sub">${escapeHtml(subText)}</span>
                  </span>
                </button>
              </li>
            `;
          }).join('')}
        </ol>
      </nav>
    `;

    const buttons = [...container.querySelectorAll('[data-wizard-step]')];
    buttons.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        const nextId = btn.dataset.wizardStep;
        if (nextId && nextId !== currentActive) {
          onStepChange?.(nextId, { focusTab: false });
        }
      });

      btn.addEventListener('keydown', (e) => {
        let targetIdx = -1;
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          targetIdx = (idx + 1) % buttons.length;
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          targetIdx = (idx - 1 + buttons.length) % buttons.length;
        } else if (e.key === 'Home') {
          targetIdx = 0;
        } else if (e.key === 'End') {
          targetIdx = buttons.length - 1;
        }
        if (targetIdx >= 0) {
          e.preventDefault();
          const targetBtn = buttons[targetIdx];
          const nextId = targetBtn?.dataset.wizardStep;
          if (nextId) {
            onStepChange?.(nextId, { focusTab: true });
          }
        }
      });
    });
  }

  return { render };
}
