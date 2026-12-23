const VALID_MODES = new Set(['present', 'doc', 'edit']);

export function createState(initial = {}) {
  let current = {
    slideIndex: Number.isInteger(initial.slideIndex) ? initial.slideIndex : 0,
    stepIndex: Number.isInteger(initial.stepIndex) ? initial.stepIndex : 0,
    mode: VALID_MODES.has(initial.mode) ? initial.mode : 'present',
    totalSlides: Number.isInteger(initial.totalSlides) ? initial.totalSlides : 0,
  };

  const listeners = new Set();

  function getState() {
    return { ...current };
  }

  function setState(patch) {
    const next = { ...current, ...patch };
    if (!VALID_MODES.has(next.mode)) {
      next.mode = current.mode;
    }

    const changed =
      next.slideIndex !== current.slideIndex ||
      next.stepIndex !== current.stepIndex ||
      next.mode !== current.mode ||
      next.totalSlides !== current.totalSlides;

    if (!changed) {
      return current;
    }

    const prev = current;
    current = next;
    listeners.forEach((listener) => listener(getState(), prev));
    return getState();
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { getState, setState, subscribe };
}
