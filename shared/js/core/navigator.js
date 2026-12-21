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

    slides.forEach((slide, idx) => {
      const isActive = idx === current.slideIndex;
      slide.classList.toggle('is-active', isActive);

      const levels = stepLevelsBySlide[idx] || [];
      const activeThreshold =
        current.mode === 'doc'
          ? Infinity
          : isActive && current.stepIndex > 0
            ? levels[current.stepIndex - 1] ?? 0
            : 0;

      slide.querySelectorAll('[data-step]').forEach((el) => {
        const stepNum = Number.parseInt(el.dataset.step, 10);
        const revealed = current.mode === 'doc' || (isActive && stepNum <= activeThreshold);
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

  function goToSlide(index, { revealAll = false } = {}) {
    if (slides.length === 0) return;
    const clampedIndex = clamp(index, 0, slides.length - 1);
    const maxSteps = getMaxStepCount(clampedIndex);
    state.setState({
      slideIndex: clampedIndex,
      stepIndex: revealAll ? maxSteps : 0,
    });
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
      state.setState({ slideIndex: slideIndex + 1, stepIndex: 0 });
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
      state.setState({ slideIndex: prevIndex, stepIndex: prevMaxSteps });
    }
  }

  function setMode(mode) {
    if (mode !== 'present' && mode !== 'doc') return;
    state.setState({ mode });
  }

  function toggleMode() {
    const { mode } = state.getState();
    setMode(mode === 'present' ? 'doc' : 'present');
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
      goToSlide(parsed, { revealAll: false });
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
    setMode,
    toggleMode,
    getSlideStepInfo,
  };
}
