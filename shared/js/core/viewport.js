const SLIDE_WIDTH = 1280;
const SLIDE_HEIGHT = 720;

export function initViewport({ stage, state }) {
  function isFullscreen() {
    return Boolean(document.fullscreenElement);
  }

  function update() {
    const { mode } = state.getState();
    const fullscreen = isFullscreen();
    document.body.classList.toggle('is-fullscreen', fullscreen);

    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (mode === 'present' || mode === 'edit') {
      const padX = fullscreen && mode !== 'edit' ? 0 : 32;
      const padY = mode === 'edit' ? 124 : fullscreen ? 0 : 84;
      const availW = Math.max(320, vw - padX);
      const availH = Math.max(180, vh - padY);
      const scale = Math.min(availW / SLIDE_WIDTH, availH / SLIDE_HEIGHT);
      document.documentElement.style.setProperty('--deck-scale', scale.toFixed(4));
      stage.style.marginBottom = '';
      return;
    }

    const docScale = Math.min(1, Math.max(0.25, (vw - 48) / SLIDE_WIDTH));
    document.documentElement.style.setProperty('--doc-scale', docScale.toFixed(4));

    if (docScale < 1) {
      const unscaledHeight = stage.scrollHeight;
      const collapsedDelta = unscaledHeight * (1 - docScale);
      stage.style.marginBottom = `-${Math.round(collapsedDelta)}px`;
    } else {
      stage.style.marginBottom = '';
    }
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (error) {
      console.warn('[ToeStudio Viewport] Fullscreen toggle unavailable:', error);
    } finally {
      update();
    }
  }

  window.addEventListener('resize', update);
  document.addEventListener('fullscreenchange', update);
  state.subscribe((next, prev) => {
    if (!prev || next.mode !== prev.mode) {
      requestAnimationFrame(update);
    }
  });

  return { update, toggleFullscreen, isFullscreen };
}
