const INTERACTIVE_SELECTOR =
  '.deck-controls, .archive-folder-tab, .folder-tab, [data-interactive-demo], button, a, input, textarea, select, label, [role="button"], [contenteditable="true"]';
const SLIDE_AREA_SELECTOR = '.deck-stage, .deck-viewport, .slide';

function isInteractive(target) {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_SELECTOR));
}

function isInsideSlideArea(target, stage, viewportEl) {
  if (!(target instanceof Element)) return false;
  if (stage?.contains(target) || viewportEl?.contains(target)) {
    return true;
  }
  return Boolean(target.closest(SLIDE_AREA_SELECTOR));
}

export function initPointer({ stage, viewportEl, defaultEnabled = true } = {}) {
  let enabled = Boolean(defaultEnabled);
  const listeners = new Set();

  function syncBodyClass() {
    document.body.classList.toggle('pointer-enabled', enabled);
  }

  function notify() {
    listeners.forEach((listener) => listener(enabled));
  }

  function spawnRipple(x, y) {
    const ripple = document.createElement('span');
    ripple.className = 'deck-pointer-ripple no-print';
    ripple.setAttribute('aria-hidden', 'true');
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    document.body.appendChild(ripple);

    const cleanup = () => ripple.remove();
    ripple.addEventListener('animationend', cleanup, { once: true });
    window.setTimeout(cleanup, 340);
  }

  function handlePointerDown(event) {
    if (!enabled || event.button !== 0 || event.pointerType === 'touch') return;
    if (document.body.dataset.mode === 'edit' || document.body.classList.contains('mode-edit')) return;
    if (isInteractive(event.target) || !isInsideSlideArea(event.target, stage, viewportEl)) return;
    spawnRipple(event.clientX, event.clientY);
  }

  function setEnabled(next) {
    const normalized = Boolean(next);
    if (normalized === enabled) return;
    enabled = normalized;
    syncBodyClass();
    notify();
  }

  function toggle() {
    setEnabled(!enabled);
  }

  function isEnabled() {
    return enabled;
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  syncBodyClass();
  document.addEventListener('pointerdown', handlePointerDown, { passive: true });

  return { isEnabled, setEnabled, toggle, subscribe };
}
