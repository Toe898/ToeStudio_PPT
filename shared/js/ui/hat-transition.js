function getBasename(filePath) {
  const s = String(filePath || '');
  const i = s.lastIndexOf('/');
  return i >= 0 ? s.slice(i + 1) : s;
}

export function initHatTransition({ state, navigator, slides, stage }) {
  const stageEl = stage || document.body;

  // Build full-stage stealth cinema portal & archive-return overlay (zero fake cartoon SVG hat!)
  const overlay = document.createElement('div');
  overlay.id = 'hat-transition-overlay';
  overlay.className = 'hat-transition-overlay no-print';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="hat-cinema-backdrop"></div>
    <div class="hat-cinema-frame" data-hat-role="cinema-frame">
      <img class="hat-cinema-poster" src="./assets/project-beat-main-menu.png" alt="" />
    </div>
    <div class="hat-plunge-blackout"></div>
    <div class="hat-exit-curtain hat-exit-curtain--top"></div>
    <div class="hat-exit-curtain hat-exit-curtain--bottom"></div>
  `;
  stageEl.appendChild(overlay);

  const cinemaFrame = overlay.querySelector('[data-hat-role="cinema-frame"]');
  const cinemaPoster = overlay.querySelector('.hat-cinema-poster');

  let activeTransition = null;
  const timers = new Set();
  const rafs = new Set();

  function schedule(fn, ms) {
    const id = window.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
    return id;
  }

  function scheduleRaf(fn) {
    const id = window.requestAnimationFrame(() => {
      rafs.delete(id);
      fn();
    });
    rafs.add(id);
    return id;
  }

  function clearAllPending() {
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
    rafs.forEach((id) => window.cancelAnimationFrame(id));
    rafs.clear();
  }

  function restoreVideoToOverview(overviewSlide, video) {
    if (overviewSlide) {
      overviewSlide.classList.remove('is-hat-expanding');
    }
    if (!video) return;
    try {
      video.pause();
      video.currentTime = 0;
    } catch {
      // ignore if unloaded
    }
    video.classList.remove('is-playing', 'hat-cinema-video');
    const homeViewport = overviewSlide?.querySelector('[data-hat-portal-viewport]');
    if (homeViewport && video.parentElement !== homeViewport) {
      homeViewport.appendChild(video);
    }
  }

  function resetCinemaFrameStyle() {
    cinemaFrame.classList.remove('is-fullscreen', 'is-plunging', 'is-fallback-plunge');
    cinemaFrame.style.left = '';
    cinemaFrame.style.top = '';
    cinemaFrame.style.width = '';
    cinemaFrame.style.height = '';
    cinemaFrame.style.borderRadius = '';
  }

  function cleanupOverlay() {
    overlay.classList.remove(
      'is-active',
      'is-cinema-enter',
      'is-blackout-locked',
      'is-plunging',
      'is-revealing',
      'is-fast-reveal',
      'is-exiting',
    );
    overlay.dataset.phase = '';
    resetCinemaFrameStyle();
  }

  function ensureGameplayVideosPlaying(targetSlide) {
    if (!targetSlide) return;
    targetSlide.querySelectorAll('video').forEach((v) => {
      try {
        if (v.paused) v.play().catch(() => {});
      } catch {
        // ignore
      }
    });
  }

  /**
   * Atomic Zero-Flash Blackout Lock Sequence:
   * 1) Lock top-most #000000 curtain (z-index: 10) at opacity: 1 immediately
   * 2) Wait 1x RAF so #000000 lock is composited on screen
   * 3) Underneath the solid #000000 lock: hide & restore video + commit slide swap to 10p
   * 4) Wait 2x RAF so 10p dark stage is 100% painted underneath
   * 5) Smoothly lift #000000 curtain (opacity: 1 -> 0) with ZERO 09p flash!
   */
  function runAtomicZeroFlashSwap({ fast = false } = {}) {
    if (!activeTransition || activeTransition.swapping) return;
    const tx = activeTransition;
    tx.swapping = true;

    clearAllPending();
    if (tx.cleanupVideoListeners) {
      tx.cleanupVideoListeners();
      tx.cleanupVideoListeners = null;
    }

    // Step 1: Lock solid #000000 curtain ABOVE the video immediately
    overlay.dataset.phase = 'blackout-lock';
    overlay.classList.add('is-active', 'is-blackout-locked');
    void overlay.offsetWidth;

    // Step 2: 1x RAF -> guaranteed #000000 painted on screen -> swap slide underneath
    scheduleRaf(() => {
      if (activeTransition !== tx) return;
      overlay.classList.remove('is-cinema-enter', 'is-plunging');
      restoreVideoToOverview(tx.overviewSlide, tx.video);
      if (!tx.committed) {
        tx.committed = true;
        tx.commit();
      }
      ensureGameplayVideosPlaying(tx.targetSlide);

      // Step 3: 2x RAF -> guaranteed 10p dark circus stage completely painted underneath
      scheduleRaf(() => {
        if (activeTransition !== tx) return;
        scheduleRaf(() => {
          if (activeTransition !== tx) return;
          // Step 4: Release #000000 lock smoothly -> pure darkness opens straight onto 10p!
          overlay.dataset.phase = 'reveal';
          overlay.classList.remove('is-blackout-locked');
          overlay.classList.add('is-revealing');
          if (fast) overlay.classList.add('is-fast-reveal');

          schedule(() => {
            if (activeTransition !== tx) return;
            cleanupOverlay();
            activeTransition = null;
          }, fast ? 170 : 410);
        });
      });
    });
  }

  function skipOrFinishImmediately() {
    if (!activeTransition) return false;
    const tx = activeTransition;

    // If entering Hat World and 10p is NOT yet committed, run fast Zero-Flash atomic lock so skipping ALSO has 0 frames of 09p flash!
    if (tx.kind === 'enter' && !tx.committed && !tx.swapping) {
      runAtomicZeroFlashSwap({ fast: true });
      return true;
    }

    // Otherwise (already in reveal or exit), tear down immediately
    activeTransition = null;
    clearAllPending();
    if (tx.cleanupVideoListeners) tx.cleanupVideoListeners();
    restoreVideoToOverview(tx.overviewSlide, tx.video);
    if (tx.targetSlide) tx.targetSlide.classList.remove('is-archive-restoring');
    cleanupOverlay();
    if (!tx.committed) {
      tx.commit();
    }
    ensureGameplayVideosPlaying(tx.targetSlide);
    return true;
  }

  function computeLocalViewportRect(viewportEl) {
    const stageRect = stageEl.getBoundingClientRect();
    const vpRect = viewportEl?.getBoundingClientRect();
    if (!vpRect || !stageRect.width || !stageRect.height) {
      return { left: 590, top: 175, width: 576, height: 324 };
    }
    const scaleX = stageRect.width / 1280;
    const scaleY = stageRect.height / 720;
    return {
      left: (vpRect.left - stageRect.left) / scaleX,
      top: (vpRect.top - stageRect.top) / scaleY,
      width: vpRect.width / scaleX,
      height: vpRect.height / scaleY,
    };
  }

  function startHatEnterTransition({ fromSlide, toSlide, commit }) {
    const viewportEl = fromSlide?.querySelector('[data-hat-portal-viewport]');
    const video = fromSlide?.querySelector('[data-continue-video]');
    const posterImg = fromSlide?.querySelector('.hero-photo-mount__img');

    if (posterImg && posterImg.getAttribute('src')) {
      cinemaPoster.src = posterImg.getAttribute('src');
    }

    const startRect = computeLocalViewportRect(viewportEl);
    let fallbackStarted = false;
    let videoCleanup = null;

    const triggerFallbackPlunge = () => {
      if (fallbackStarted || !activeTransition || activeTransition.swapping) return;
      fallbackStarted = true;
      if (videoCleanup) {
        videoCleanup();
        videoCleanup = null;
      }
      overlay.dataset.phase = 'plunge';
      overlay.classList.add('is-plunging');
      cinemaFrame.classList.add('is-fallback-plunge');
      schedule(() => runAtomicZeroFlashSwap({ fast: false }), 430);
    };

    activeTransition = {
      kind: 'enter',
      overviewSlide: fromSlide,
      video,
      targetSlide: toSlide,
      commit,
      committed: false,
      swapping: false,
      cleanupVideoListeners: () => {
        if (videoCleanup) {
          videoCleanup();
          videoCleanup = null;
        }
      },
    };

    // Step 1: Position cinema frame pixel-for-pixel over 09p's "static screenshot" (keeping poster underneath to prevent frame-0 flicker)
    resetCinemaFrameStyle();
    cinemaFrame.style.left = `${startRect.left}px`;
    cinemaFrame.style.top = `${startRect.top}px`;
    cinemaFrame.style.width = `${startRect.width}px`;
    cinemaFrame.style.height = `${startRect.height}px`;
    cinemaFrame.style.borderRadius = '4px';

    if (video) {
      video.classList.add('hat-cinema-video');
      cinemaFrame.appendChild(video);
    }

    overlay.dataset.phase = 'expand';
    overlay.classList.add('is-active', 'is-cinema-enter');

    // Flush layout at exact startRect, then smoothly expand to full 1280x720 over 0.50s
    void cinemaFrame.offsetWidth;
    cinemaFrame.classList.add('is-fullscreen');

    if (!video || (!video.getAttribute('src') && !video.dataset.src)) {
      schedule(() => triggerFallbackPlunge(), 500);
      return;
    }

    let playStarted = false;
    let rafWatchId = null;

    const watchVideoTail = () => {
      if (!activeTransition || activeTransition.swapping) return;
      const dur = video.duration;
      // Trigger atomic #000000 blackout lock right at 4.43s (or duration - 0.14s) inside pure black tail, strictly BEFORE video resets or ends!
      if (video.ended || (dur && Number.isFinite(dur) && dur > 0.6 && video.currentTime >= Math.min(4.43, dur - 0.14))) {
        runAtomicZeroFlashSwap({ fast: false });
        return;
      }
      rafWatchId = window.requestAnimationFrame(watchVideoTail);
    };

    const onTimeUpdate = () => {
      const dur = video.duration;
      if (video.ended || (dur && Number.isFinite(dur) && dur > 0.6 && video.currentTime >= Math.min(4.43, dur - 0.14))) {
        runAtomicZeroFlashSwap({ fast: false });
      }
    };

    const onEnded = () => {
      runAtomicZeroFlashSwap({ fast: false });
    };

    const onError = () => {
      schedule(() => triggerFallbackPlunge(), 420);
    };

    const onPlaying = () => {
      playStarted = true;
      video.classList.add('is-playing');
      if (!rafWatchId) {
        rafWatchId = window.requestAnimationFrame(watchVideoTail);
      }
    };

    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('ended', onEnded);
    video.addEventListener('error', onError);
    video.addEventListener('playing', onPlaying);

    videoCleanup = () => {
      if (rafWatchId) {
        window.cancelAnimationFrame(rafWatchId);
        rafWatchId = null;
      }
      video.removeEventListener('timeupdate', onTimeUpdate);
      video.removeEventListener('ended', onEnded);
      video.removeEventListener('error', onError);
      video.removeEventListener('playing', onPlaying);
    };

    try {
      video.currentTime = 0;
    } catch {
      // ignore if metadata loading
    }

    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        schedule(() => triggerFallbackPlunge(), 500);
      });
    }

    schedule(() => {
      if (!playStarted && activeTransition && !activeTransition.swapping) {
        triggerFallbackPlunge();
      }
    }, 650);
  }

  function startHatExitTransition({ toSlide, commit }) {
    activeTransition = {
      kind: 'exit',
      overviewSlide: null,
      video: null,
      targetSlide: toSlide,
      commit,
      committed: false,
      swapping: false,
      cleanupVideoListeners: null,
    };

    overlay.dataset.phase = 'exit';
    overlay.classList.add('is-active', 'is-exiting');

    // Swap back to archive folder slide (17p) cleanly while top/bottom curtains meet at 100% opaque center (270ms)
    schedule(() => {
      if (!activeTransition) return;
      activeTransition.committed = true;
      commit();
      if (toSlide) {
        toSlide.classList.remove('is-archive-restoring');
        void toSlide.offsetWidth;
        toSlide.classList.add('is-archive-restoring');
      }
    }, 270);

    schedule(() => {
      if (!activeTransition) return;
      if (toSlide) toSlide.classList.remove('is-archive-restoring');
      cleanupOverlay();
      activeTransition = null;
    }, 760);
  }

  navigator.setTransitionHandler(({ fromSlide, toSlide, commit }) => {
    if (state.getState().mode !== 'present') return false;

    if (activeTransition) {
      skipOrFinishImmediately();
      return true;
    }

    const fromBase = getBasename(fromSlide?.dataset.slideFile);
    const toBase = getBasename(toSlide?.dataset.slideFile);
    const fromWorld = fromSlide?.dataset.world || 'archive';
    const toWorld = toSlide?.dataset.world || 'archive';

    if (fromBase === '07-project-overview.html' && toBase === '08-gameplay.html') {
      startHatEnterTransition({ fromSlide, toSlide, commit });
      return true;
    }

    if (fromWorld === 'hat' && toWorld === 'archive') {
      startHatExitTransition({ toSlide, commit });
      return true;
    }

    return false;
  });

  const overviewSlide = slides.find((s) => getBasename(s.dataset.slideFile) === '07-project-overview.html');
  const overviewVideo = overviewSlide?.querySelector('[data-continue-video]');
  if (overviewVideo) {
    overviewVideo.addEventListener('error', () => {
      overviewVideo.dataset.loadFailed = 'true';
    });
  }

  overlay.addEventListener('pointerdown', (event) => {
    if (activeTransition) event.stopPropagation();
  });
  overlay.addEventListener('click', (event) => {
    if (activeTransition) {
      event.stopPropagation();
      event.preventDefault();
      skipOrFinishImmediately();
    }
  });

  state.subscribe((curr) => {
    if (curr.mode !== 'present' && activeTransition) {
      skipOrFinishImmediately();
    }
  });

  return {
    isActive: () => Boolean(activeTransition),
    skipIfActive: skipOrFinishImmediately,
  };
}
