function getStepLevels(slide) {
  if (!slide) return [];
  const levels = new Set();
  slide.querySelectorAll('[data-step]').forEach((el) => {
    const num = Number.parseInt(el.dataset.step, 10);
    if (Number.isFinite(num) && num > 0) {
      levels.add(num);
    }
  });
  return Array.from(levels).sort((a, b) => a - b);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function createNavigator({ state, slides }) {
  const stepLevelsBySlide = slides.map((slide) => getStepLevels(slide));
  let transitionHandler = null;

  function setTransitionHandler(handler) {
    transitionHandler = typeof handler === 'function' ? handler : null;
  }

  function getMaxStepCount(slideIndex) {
    return stepLevelsBySlide[slideIndex]?.length ?? 0;
  }

  function parseHashIndex() {
    const match = window.location.hash.match(/^#(\d+)$/);
    if (!match) return null;
    const oneBased = Number.parseInt(match[1], 10);
    if (!Number.isFinite(oneBased) || slides.length === 0) return null;
    return clamp(oneBased - 1, 0, slides.length - 1);
  }

  function syncHash(slideIndex) {
    const targetHash = `#${slideIndex + 1}`;
    if (window.location.hash !== targetHash) {
      window.history.replaceState(null, '', targetHash);
    }
  }

  function applyDom(current, prev) {
    document.body.dataset.mode = current.mode;
    document.body.classList.toggle('mode-doc', current.mode === 'doc');
    document.body.classList.toggle('mode-edit', current.mode === 'edit');

    const activeSlide = slides[current.slideIndex];
    document.body.dataset.world = activeSlide?.dataset.world || 'archive';

    slides.forEach((slide, idx) => {
      const isActive = idx === current.slideIndex;
      slide.classList.toggle('is-active', isActive);

      const levels = stepLevelsBySlide[idx] || [];
      const activeThreshold =
        current.mode === 'doc' || current.mode === 'edit'
          ? Infinity
          : isActive && current.stepIndex > 0
            ? levels[current.stepIndex - 1] ?? 0
            : 0;

      slide.querySelectorAll('[data-step]').forEach((el) => {
        const stepNum = Number.parseInt(el.dataset.step, 10);
        const revealed =
          current.mode === 'doc' || current.mode === 'edit' || (isActive && stepNum <= activeThreshold);
        el.classList.toggle('is-revealed', revealed);
      });
    });

    syncHash(current.slideIndex);

    if (
      current.mode === 'doc' &&
      prev &&
      (prev.mode !== 'doc' || prev.slideIndex !== current.slideIndex)
    ) {
      const targetSlide = slides[current.slideIndex];
      targetSlide?.scrollIntoView({ behavior: prev.mode !== 'doc' ? 'auto' : 'smooth', block: 'start' });
    }
  }

  function commitSlideChange(targetIndex, { revealAll = false, stepIndex = null, skipTransition = false } = {}) {
    if (slides.length === 0) return;
    const clampedIndex = clamp(targetIndex, 0, slides.length - 1);
    const { slideIndex: fromIndex, mode } = state.getState();
    const maxSteps = getMaxStepCount(clampedIndex);
    const nextStep = stepIndex !== null ? stepIndex : revealAll ? maxSteps : 0;

    const doCommit = () => {
      state.setState({
        slideIndex: clampedIndex,
        stepIndex: nextStep,
      });
    };

    if (
      !skipTransition &&
      transitionHandler &&
      mode === 'present' &&
      clampedIndex !== fromIndex
    ) {
      const handled = transitionHandler({
        fromIndex,
        toIndex: clampedIndex,
        fromSlide: slides[fromIndex] || null,
        toSlide: slides[clampedIndex] || null,
        commit: doCommit,
      });
      if (handled) return;
    }

    doCommit();
  }

  function goToSlide(index, { revealAll = false, skipTransition = false } = {}) {
    commitSlideChange(index, { revealAll, skipTransition });
  }

  function goToSlideByFile(targetSlide, { revealAll = false, skipTransition = false } = {}) {
    if (!targetSlide || slides.length === 0) return false;
    const normalized = String(targetSlide).trim();
    const targetIndex = slides.findIndex((slide) => {
      const file = slide.dataset.slideFile || '';
      return file === normalized || file.endsWith('/' + normalized) || file.endsWith(normalized);
    });
    if (targetIndex < 0) return false;
    goToSlide(targetIndex, { revealAll, skipTransition });
    return true;
  }

  function next() {
    if (slides.length === 0) return;
    const { slideIndex, stepIndex, mode } = state.getState();
    const maxSteps = getMaxStepCount(slideIndex);

    if (mode === 'present' && stepIndex < maxSteps) {
      state.setState({ stepIndex: stepIndex + 1 });
      return;
    }

    if (slideIndex < slides.length - 1) {
      commitSlideChange(slideIndex + 1, { stepIndex: 0 });
    }
  }

  function prev() {
    if (slides.length === 0) return;
    const { slideIndex, stepIndex, mode } = state.getState();

    if (mode === 'present' && stepIndex > 0) {
      state.setState({ stepIndex: stepIndex - 1 });
      return;
    }

    if (slideIndex > 0) {
      const prevIndex = slideIndex - 1;
      const prevMaxSteps = mode === 'present' ? getMaxStepCount(prevIndex) : 0;
      commitSlideChange(prevIndex, { stepIndex: prevMaxSteps });
    }
  }

  function setMode(mode) {
    if (mode !== 'present' && mode !== 'doc' && mode !== 'edit') return;
    state.setState({ mode });
  }

  function toggleMode() {
    const { mode } = state.getState();
    setMode(mode === 'doc' ? 'present' : 'doc');
  }

  function getSlideStepInfo(slideIndex = state.getState().slideIndex) {
    const { stepIndex } = state.getState();
    return {
      currentStep: stepIndex,
      totalSteps: getMaxStepCount(slideIndex),
    };
  }

  function handleHashChange() {
    const parsed = parseHashIndex();
    if (parsed !== null && parsed !== state.getState().slideIndex) {
      goToSlide(parsed, { revealAll: false, skipTransition: true });
    }
  }

  function start() {
    state.subscribe(applyDom);
    window.addEventListener('hashchange', handleHashChange);

    const hashIndex = parseHashIndex();
    if (hashIndex !== null) {
      state.setState({ slideIndex: hashIndex, stepIndex: 0 });
    }
    applyDom(state.getState(), null);
  }

  return {
    start,
    next,
    prev,
    goToSlide,
    goToSlideByFile,
    setMode,
    toggleMode,
    getSlideStepInfo,
    setTransitionHandler,
  };
}
