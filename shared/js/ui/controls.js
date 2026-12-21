const INTERACTIVE_SELECTOR =
  '.deck-controls, button, a, input, textarea, select, label, [role="button"], [contenteditable="true"]';
const DRAG_THRESHOLD_PX = 6;

function isEditableTarget(target) {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function isInteractiveClick(target) {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_SELECTOR));
}

function hasTextSelection() {
  const selection = window.getSelection?.();
  return Boolean(selection && selection.toString().length > 0);
}

function padTwo(num) {
  return String(num).padStart(2, '0');
}

export function initControls({ container, stage, viewportEl, state, navigator, viewport, pointer }) {
  let prevBtn;
  let nextBtn;
  let pageLabel;
  let stepBadge;
  let modeBtn;
  let pointerBtn;
  let fsBtn;

  let pointerDownPos = null;
  let hadSelectionOnDown = false;

  if (container) {
    container.className = 'deck-controls no-print';
    container.setAttribute('aria-label', '슬라이드 컨트롤');
    container.innerHTML = `
      <button type="button" class="deck-controls__btn" data-action="prev" title="이전 (←)">← 이전</button>
      <div class="deck-controls__status">
        <span data-role="page">01 / 01</span>
        <span class="deck-controls__step" data-role="step" hidden></span>
      </div>
      <button type="button" class="deck-controls__btn" data-action="next" title="다음 (→ / Space / 슬라이드 클릭)">다음 →</button>
      <span class="deck-controls__divider" aria-hidden="true"></span>
      <button type="button" class="deck-controls__btn" data-action="mode" title="발표/서류 모드 전환 (P / D)">발표 모드</button>
      <button type="button" class="deck-controls__btn" data-action="pointer" title="레이저 포인터 토글 (L)">포인터 ON (L)</button>
      <button type="button" class="deck-controls__btn" data-action="fullscreen" title="전체화면 토글 (F)">전체화면</button>
    `;

    prevBtn = container.querySelector('[data-action="prev"]');
    nextBtn = container.querySelector('[data-action="next"]');
    pageLabel = container.querySelector('[data-role="page"]');
    stepBadge = container.querySelector('[data-role="step"]');
    modeBtn = container.querySelector('[data-action="mode"]');
    pointerBtn = container.querySelector('[data-action="pointer"]');
    fsBtn = container.querySelector('[data-action="fullscreen"]');

    prevBtn.addEventListener('click', () => navigator.prev());
    nextBtn.addEventListener('click', () => navigator.next());
    modeBtn.addEventListener('click', () => navigator.toggleMode());
    pointerBtn.addEventListener('click', () => pointer?.toggle());
    fsBtn.addEventListener('click', () => viewport.toggleFullscreen());
  }

  function render() {
    if (!container) return;
    const { slideIndex, totalSlides, mode } = state.getState();
    const { currentStep, totalSteps } = navigator.getSlideStepInfo(slideIndex);

    pageLabel.textContent = `${padTwo(slideIndex + 1)} / ${padTwo(totalSlides)}`;

    if (mode === 'present' && totalSteps > 0) {
      stepBadge.hidden = false;
      stepBadge.textContent = `Step ${currentStep}/${totalSteps}`;
    } else {
      stepBadge.hidden = true;
    }

    const atStart = slideIndex === 0 && (mode === 'doc' || currentStep === 0);
    const atEnd = slideIndex >= totalSlides - 1 && (mode === 'doc' || currentStep >= totalSteps);
    prevBtn.disabled = atStart;
    nextBtn.disabled = atEnd;

    modeBtn.textContent = mode === 'present' ? '발표 모드 (P)' : '서류 모드 (D)';
    modeBtn.classList.toggle('deck-controls__btn--active', mode === 'doc');

    if (pointerBtn) {
      const pointerOn = Boolean(pointer?.isEnabled());
      pointerBtn.textContent = pointerOn ? '포인터 ON (L)' : '포인터 OFF (L)';
      pointerBtn.classList.toggle('deck-controls__btn--active', pointerOn);
    }

    fsBtn.textContent = viewport.isFullscreen() ? '창 모드 (F)' : '전체화면 (F)';
  }

  function handleKeyDown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey || isEditableTarget(event.target)) {
      return;
    }

    const { mode } = state.getState();

    switch (event.key) {
      case 'ArrowRight':
      case 'PageDown':
        event.preventDefault();
        navigator.next();
        break;
      case ' ':
      case 'Spacebar':
        if (mode === 'present') {
          event.preventDefault();
          navigator.next();
        }
        break;
      case 'ArrowLeft':
      case 'PageUp':
        event.preventDefault();
        navigator.prev();
        break;
      case 'Home':
        event.preventDefault();
        navigator.goToSlide(0, { revealAll: false });
        break;
      case 'End':
        event.preventDefault();
        navigator.goToSlide(state.getState().totalSlides - 1, { revealAll: false });
        break;
      case 'f':
      case 'F':
        event.preventDefault();
        viewport.toggleFullscreen();
        break;
      case 'p':
      case 'P':
        event.preventDefault();
        navigator.setMode('present');
        break;
      case 'd':
      case 'D':
        event.preventDefault();
        navigator.setMode('doc');
        break;
      case 'l':
      case 'L':
        event.preventDefault();
        pointer?.toggle();
        break;
      default:
        break;
    }
  }

  const clickTarget = viewportEl || stage;
  if (clickTarget) {
    clickTarget.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) {
        pointerDownPos = null;
        return;
      }
      pointerDownPos = { x: event.clientX, y: event.clientY };
      hadSelectionOnDown = hasTextSelection();
    });

    clickTarget.addEventListener('click', (event) => {
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
        return;
      }
      if (isInteractiveClick(event.target)) {
        return;
      }
      if (hadSelectionOnDown || hasTextSelection()) {
        return;
      }
      if (pointerDownPos) {
        const dist = Math.hypot(event.clientX - pointerDownPos.x, event.clientY - pointerDownPos.y);
        if (dist > DRAG_THRESHOLD_PX) {
          return;
        }
      }
      navigator.next();
    });
  }

  document.addEventListener('keydown', handleKeyDown);
  document.addEventListener('fullscreenchange', render);
  state.subscribe(render);
  pointer?.subscribe(render);
  render();

  return { render };
}
