import { createState } from './core/state.js';
import { createNavigator } from './core/navigator.js';
import { initViewport } from './core/viewport.js';
import { loadSlides } from './loader/slide-loader.js';
import { initControls } from './ui/controls.js';
import { initPointer } from './ui/pointer.js';
import { initEditor } from './ui/editor.js';
import { initKikiDemo } from './ui/kiki-demo.js';
import { initHatTransition } from './ui/hat-transition.js';

export async function initDeck(config) {
  const stage = document.getElementById('deck-stage');
  const controlsMount = document.getElementById('deck-controls');

  if (!stage) {
    throw new Error('Missing #deck-stage container.');
  }

  if (config?.title) {
    document.title = config.title;
  }

  try {
    const slides = await loadSlides({ container: stage, config });
    const queryMode = new URLSearchParams(window.location.search).get('mode');
    const resolvedMode =
      queryMode === 'doc' || queryMode === 'present' || queryMode === 'edit'
        ? queryMode
        : config?.defaultMode === 'doc'
          ? 'doc'
          : 'present';
    const state = createState({
      slideIndex: 0,
      stepIndex: 0,
      mode: resolvedMode,
      totalSlides: slides.length,
    });

    const viewportEl = stage.closest('.deck-viewport') || stage.parentElement;
    const navigator = createNavigator({ state, slides });
    const viewport = initViewport({ stage, state });
    const pointer = initPointer({ stage, viewportEl, defaultEnabled: true });
    const editor = initEditor({ state, navigator, slides });
    const kikiDemo = initKikiDemo({ state, slides });
    const hatTransition = initHatTransition({ state, navigator, slides, stage });
    initControls({
      container: controlsMount,
      stage,
      viewportEl,
      state,
      navigator,
      viewport,
      pointer,
      editor,
      hatTransition,
    });

    navigator.start();
    editor.sync();
    viewport.update();
    return { state, navigator, viewport, pointer, editor, kikiDemo, hatTransition, slides };
  } catch (error) {
    console.error('[ToeStudio Deck] Failed to initialize:', error);
    stage.innerHTML = `<div class="deck-message"><strong>슬라이드 로드 실패</strong><span>${error.message}</span></div>`;
    throw error;
  }
}
