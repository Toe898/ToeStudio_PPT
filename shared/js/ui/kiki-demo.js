const MAX_ENEMY_MARKS = 5;
const MAX_PALETTE_SLOTS = 4;
const CLIMAX_COST = 2;

const DEFAULT_FEEDBACK = '① 평타 버튼을 눌러 키키의 물감 전투 기믹을 직접 시연해 보세요';
const SPLASH_SRC = './assets/gimmick-paint-splash.png';

const CHAIN_SPLASH_PRESETS = [
  { xPct: 36, yPct: 34, sizePx: 124, rotDeg: -22 },
  { xPct: 68, yPct: 54, sizePx: 142, rotDeg: 18 },
  { xPct: 50, yPct: 44, sizePx: 176, rotDeg: -6 },
  { xPct: 72, yPct: 26, sizePx: 118, rotDeg: 28 },
  { xPct: 32, yPct: 64, sizePx: 132, rotDeg: -30 },
  { xPct: 54, yPct: 28, sizePx: 158, rotDeg: 12 },
];

const CHAIN_DMG_OFFSETS = [
  { xPct: 30, yPct: 18 },
  { xPct: 72, yPct: 24 },
  { xPct: 50, yPct: 8 },
  { xPct: 24, yPct: 42 },
  { xPct: 76, yPct: 46 },
];

function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function restartClass(el, className, durationMs = 520) {
  if (!el) return;
  el.classList.remove(className);
  // Force synchronous reflow so rapid consecutive clicks replay the CSS animation cleanly
  void el.offsetWidth;
  el.classList.add(className);
  window.clearTimeout(el.__kikiAnimTimer);
  el.__kikiAnimTimer = window.setTimeout(() => {
    el.classList.remove(className);
  }, durationMs);
}

export function initKikiDemo({ state, slides } = {}) {
  const roots = [];
  if (Array.isArray(slides)) {
    slides.forEach((slide) => {
      const root = slide.querySelector('[data-kiki-demo]');
      if (root) roots.push(root);
    });
  } else {
    document.querySelectorAll('[data-kiki-demo]').forEach((el) => roots.push(el));
  }

  if (roots.length === 0) {
    return { reset: () => {} };
  }

  const instances = roots.map((root) => createKikiDemoInstance(root, state));

  return {
    reset() {
      instances.forEach((inst) => inst.reset());
    },
  };
}

function createKikiDemoInstance(root, state) {
  let enemyMarks = 0;
  let paletteStack = 0;
  let feedbackText = DEFAULT_FEEDBACK;
  let feedbackTone = 'neutral'; // 'neutral' | 'paint' | 'detonate' | 'climax' | 'warn'
  let calloutTimer = null;
  const activeTimers = new Set();

  const slotEls = [1, 2, 3, 4].map((n) => root.querySelector(`[data-kiki-slot="${n}"]`));
  const dotEls = [1, 2, 3, 4].map((n) => root.querySelector(`[data-kiki-dot="${n}"]`));
  const markEls = [1, 2, 3, 4, 5].map((n) => root.querySelector(`[data-kiki-mark="${n}"]`));

  const paletteCountEl = root.querySelector('[data-kiki-role="palette-count"]');
  const enemyCountEl = root.querySelector('[data-kiki-role="enemy-count"]');
  const enemyBadgeEl = root.querySelector('[data-kiki-role="enemy-badge"]');
  const feedbackEl = root.querySelector('[data-kiki-role="feedback"]');
  const feedbackBarEl = root.querySelector('[data-kiki-role="feedback-bar"]');
  const monsterWrapEl = root.querySelector('[data-kiki-role="monster"]');
  const splashEl = root.querySelector('[data-kiki-role="splash"]');
  const vfxLayerEl = root.querySelector('[data-kiki-role="vfx-layer"]');
  const calloutEl = root.querySelector('[data-kiki-role="callout"]');
  const kikiStickerEl = root.querySelector('[data-kiki-role="kiki-sticker"]');

  const attackBtn = root.querySelector('[data-kiki-action="attack"]');
  const detonateBtn = root.querySelector('[data-kiki-action="detonate"]');
  const climaxBtn = root.querySelector('[data-kiki-action="climax"]');
  const resetBtn = root.querySelector('[data-kiki-action="reset"]');

  function isEditMode() {
    return state?.getState?.().mode === 'edit' || document.body.classList.contains('mode-edit');
  }

  function schedule(fn, delayMs) {
    const id = window.setTimeout(() => {
      activeTimers.delete(id);
      fn();
    }, delayMs);
    activeTimers.add(id);
    return id;
  }

  function clearScheduledTimers() {
    activeTimers.forEach((id) => window.clearTimeout(id));
    activeTimers.clear();
  }

  function showCallout(text, tone) {
    if (!calloutEl) return;
    calloutEl.textContent = text;
    calloutEl.dataset.tone = tone;
    calloutEl.classList.remove('is-visible');
    void calloutEl.offsetWidth;
    calloutEl.classList.add('is-visible');
    window.clearTimeout(calloutTimer);
    calloutTimer = window.setTimeout(() => {
      calloutEl.classList.remove('is-visible');
    }, 980);
  }

  function setFeedback(text, tone = 'neutral') {
    feedbackText = text;
    feedbackTone = tone;
    if (feedbackEl) feedbackEl.textContent = feedbackText;
    if (feedbackBarEl) feedbackBarEl.dataset.tone = feedbackTone;
  }

  function spawnDamageNumber({ text, variant = 'normal', xPct = 50, yPct = 22, delayMs = 0 }) {
    if (!vfxLayerEl) return;
    const emit = () => {
      const el = document.createElement('span');
      el.className = `kiki-dmg-num kiki-dmg-num--${variant}`;
      el.setAttribute('data-no-edit', 'true');
      el.setAttribute('aria-hidden', 'true');
      el.textContent = text;
      el.style.left = `${xPct}%`;
      el.style.top = `${yPct}%`;
      vfxLayerEl.appendChild(el);
      schedule(() => el.remove(), variant === 'crit' ? 1150 : 960);
    };
    if (delayMs > 0) schedule(emit, delayMs);
    else emit();
  }

  function spawnPaintParticles({ xPct = 50, yPct = 48, count = 5, tone = 'red', delayMs = 0 }) {
    if (!vfxLayerEl) return;
    const emit = () => {
      for (let i = 0; i < count; i += 1) {
        const dot = document.createElement('span');
        dot.className = `kiki-particle kiki-particle--${tone}`;
        dot.setAttribute('data-no-edit', 'true');
        dot.setAttribute('aria-hidden', 'true');
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.55;
        const dist = randInt(34, tone === 'gold' ? 78 : 62);
        const dx = Math.round(Math.cos(angle) * dist);
        const dy = Math.round(Math.sin(angle) * dist - 10);
        const size = randInt(6, tone === 'gold' ? 11 : 10);
        dot.style.left = `${xPct}%`;
        dot.style.top = `${yPct}%`;
        dot.style.width = `${size}px`;
        dot.style.height = `${size}px`;
        dot.style.setProperty('--dx', `${dx}px`);
        dot.style.setProperty('--dy', `${dy}px`);
        vfxLayerEl.appendChild(dot);
        schedule(() => dot.remove(), 560);
      }
    };
    if (delayMs > 0) schedule(emit, delayMs);
    else emit();
  }

  function spawnSplashBurst({ xPct = 50, yPct = 48, sizePx = 148, rotDeg = 0, variant = 'chain', delayMs = 0 }) {
    if (!vfxLayerEl) return;
    const emit = () => {
      const img = document.createElement('img');
      img.src = SPLASH_SRC;
      img.alt = '';
      img.className = `kiki-dyn-splash kiki-dyn-splash--${variant}`;
      img.setAttribute('data-no-edit', 'true');
      img.setAttribute('aria-hidden', 'true');
      img.style.left = `${xPct}%`;
      img.style.top = `${yPct}%`;
      img.style.width = `${sizePx}px`;
      img.style.setProperty('--rot', `${rotDeg}deg`);
      vfxLayerEl.appendChild(img);
      schedule(() => img.remove(), variant === 'climax' ? 700 : 580);
    };
    if (delayMs > 0) schedule(emit, delayMs);
    else emit();
  }

  function render({ newlyFilledSlots = [], consumedSlots = [] } = {}) {
    slotEls.forEach((el, idx) => {
      if (!el) return;
      const slotNum = idx + 1;
      const filled = slotNum <= paletteStack;
      el.classList.toggle('is-filled', filled);
      if (newlyFilledSlots.includes(slotNum)) {
        const delayMs = newlyFilledSlots.indexOf(slotNum) * 90;
        schedule(() => {
          restartClass(el, 'is-popping', 460);
        }, delayMs);
      }
      if (consumedSlots.includes(slotNum)) {
        restartClass(el, 'is-consuming', 460);
      }
    });

    dotEls.forEach((dot, idx) => {
      if (!dot) return;
      dot.classList.toggle('is-filled', idx + 1 <= paletteStack);
    });

    markEls.forEach((mark, idx) => {
      if (!mark) return;
      const visible = idx + 1 <= enemyMarks;
      const wasVisible = mark.classList.contains('is-visible');
      mark.classList.toggle('is-visible', visible);
      if (visible && !wasVisible) {
        restartClass(mark, 'is-popping', 360);
      }
    });

    if (paletteCountEl) {
      paletteCountEl.textContent = `팔레트 스택 ${paletteStack} / ${MAX_PALETTE_SLOTS}`;
    }

    if (enemyCountEl) {
      enemyCountEl.textContent = `×${enemyMarks}`;
    }

    if (enemyBadgeEl) {
      enemyBadgeEl.classList.toggle('has-marks', enemyMarks > 0);
    }

    if (feedbackEl) {
      feedbackEl.textContent = feedbackText;
    }
    if (feedbackBarEl) {
      feedbackBarEl.dataset.tone = feedbackTone;
    }

    if (attackBtn) {
      attackBtn.classList.toggle('is-recommended', enemyMarks === 0 && paletteStack < CLIMAX_COST);
    }
    if (detonateBtn) {
      detonateBtn.classList.toggle('is-ready', enemyMarks >= 1);
    }
    if (climaxBtn) {
      climaxBtn.classList.toggle('is-ready', paletteStack >= CLIMAX_COST);
    }

    root.dataset.enemyMarks = String(enemyMarks);
    root.dataset.paletteStack = String(paletteStack);
  }

  function handleAttack() {
    if (isEditMode()) return;
    restartClass(kikiStickerEl, 'is-acting', 420);
    restartClass(attackBtn, 'is-pressed', 260);

    const dmg = randInt(12, 16);
    spawnDamageNumber({
      text: `-${dmg}`,
      variant: 'normal',
      xPct: randInt(44, 58),
      yPct: randInt(16, 28),
    });
    spawnPaintParticles({ xPct: 50, yPct: 48, count: 4, tone: 'red' });

    if (enemyMarks < MAX_ENEMY_MARKS) {
      enemyMarks += 1;
      restartClass(monsterWrapEl, 'is-hit', 340);
      showCallout(`물감 +1 (×${enemyMarks})`, 'paint');
      setFeedback(`보잉 페인트 명중! -${dmg} 피해 · 적 물감 표식 +1 (현재 ×${enemyMarks})`, 'paint');
    } else {
      restartClass(monsterWrapEl, 'is-hit', 300);
      showCallout('MAX ×5!', 'paint');
      setFeedback(`보잉 페인트 -${dmg}! 적 물감 최대(×5) — ② 팝핑 스매시로 터트려 팔레트를 채워보세요`, 'paint');
    }

    render();
  }

  function handleDetonate() {
    if (isEditMode()) return;
    restartClass(detonateBtn, 'is-pressed', 260);

    if (enemyMarks <= 0) {
      restartClass(detonateBtn, 'is-nudge', 360);
      setFeedback('먼저 ① 평타로 적에게 물감을 묻혀주세요', 'warn');
      render();
      return;
    }

    const popped = enemyMarks;
    enemyMarks = 0;

    const prevStack = paletteStack;
    paletteStack = Math.min(MAX_PALETTE_SLOTS, paletteStack + popped);
    const newlyFilledSlots = [];
    for (let s = prevStack + 1; s <= paletteStack; s += 1) {
      newlyFilledSlots.push(s);
    }
    const gained = newlyFilledSlots.length;

    restartClass(kikiStickerEl, 'is-acting', 480);

    // Base hit number (-20)
    spawnDamageNumber({ text: '-20', variant: 'normal', xPct: 50, yPct: 26, delayMs: 0 });

    // Multi-burst chain explosions: min 3, up to min(6, popped + 2)
    const splashCount = Math.min(6, Math.max(3, popped + 2));
    for (let i = 0; i < splashCount; i += 1) {
      const preset = CHAIN_SPLASH_PRESETS[i % CHAIN_SPLASH_PRESETS.length];
      const delayMs = i * 85;
      spawnSplashBurst({
        xPct: preset.xPct,
        yPct: preset.yPct,
        sizePx: preset.sizePx,
        rotDeg: preset.rotDeg,
        variant: 'chain',
        delayMs,
      });
      spawnPaintParticles({
        xPct: preset.xPct,
        yPct: preset.yPct,
        count: 5,
        tone: 'red',
        delayMs,
      });
      schedule(() => {
        restartClass(monsterWrapEl, i % 2 === 0 ? 'is-heavy-hit' : 'is-hit', 260);
      }, delayMs);
    }

    // Chained red magic-burst damage pops (-25! x popped, min 2 pops for juicy punch)
    const burstDmgCount = Math.max(2, popped);
    for (let j = 0; j < burstDmgCount; j += 1) {
      const pos = CHAIN_DMG_OFFSETS[j % CHAIN_DMG_OFFSETS.length];
      spawnDamageNumber({
        text: '-25!',
        variant: 'burst',
        xPct: pos.xPct,
        yPct: pos.yPct,
        delayMs: 75 + j * 95,
      });
    }

    showCallout(gained > 0 ? `POP! 빨간 팔레트 +${gained}` : 'POP! MAX 4/4', 'detonate');

    if (gained > 0) {
      setFeedback(
        `팝핑 스매시 연쇄 기폭! 물감 ×${popped} 폭발 → 빨간 팔레트 +${gained}칸 충전 (${paletteStack} / ${MAX_PALETTE_SLOTS})`,
        'detonate',
      );
    } else {
      setFeedback(
        `팝핑 스매시 연쇄 기폭! 물감 ×${popped} 폭발 (팔레트 4 / 4 가득 참 — ③ 클라이맥스 스윙 준비!)`,
        'detonate',
      );
    }

    render({ newlyFilledSlots });
  }

  function handleClimax() {
    if (isEditMode()) return;
    restartClass(climaxBtn, 'is-pressed', 260);

    if (paletteStack < CLIMAX_COST) {
      restartClass(climaxBtn, 'is-nudge', 360);
      setFeedback('② 팝핑 스매시로 팔레트를 2칸 이상 채워주세요', 'warn');
      render();
      return;
    }

    const consumedSlots = [paletteStack, paletteStack - 1];
    paletteStack -= CLIMAX_COST;

    const critDmg = randInt(88, 96);

    restartClass(kikiStickerEl, 'is-climax-act', 560);
    restartClass(monsterWrapEl, 'is-climax-hit', 560);
    restartClass(splashEl, 'is-climax-splashing', 680);

    // Double-impact finisher splash + rich crimson & gold paint particles
    spawnSplashBurst({ xPct: 50, yPct: 46, sizePx: 234, rotDeg: -10, variant: 'climax', delayMs: 0 });
    spawnSplashBurst({ xPct: 56, yPct: 42, sizePx: 192, rotDeg: 22, variant: 'climax', delayMs: 85 });
    spawnPaintParticles({ xPct: 50, yPct: 46, count: 7, tone: 'red', delayMs: 0 });
    spawnPaintParticles({ xPct: 52, yPct: 42, count: 6, tone: 'gold', delayMs: 70 });

    spawnDamageNumber({
      text: `-${critDmg} CRIT!`,
      variant: 'crit',
      xPct: 50,
      yPct: 16,
      delayMs: 25,
    });

    showCallout('1.5× SPLASH!', 'climax');
    setFeedback(
      `클라이맥스 스윙! 팔레트 2칸 소모 · -${critDmg} CRIT! 1.5배 강화 스플래시 폭딜! (잔여 ${paletteStack} / ${MAX_PALETTE_SLOTS})`,
      'climax',
    );

    render({ consumedSlots });
  }

  function reset() {
    clearScheduledTimers();
    enemyMarks = 0;
    paletteStack = 0;
    setFeedback(DEFAULT_FEEDBACK, 'neutral');
    if (calloutEl) calloutEl.classList.remove('is-visible');
    if (vfxLayerEl) vfxLayerEl.innerHTML = '';
    render();
  }

  function bindIsolatedAction(el, handler) {
    if (!el) return;
    el.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
    });
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      event.preventDefault();
      handler();
      el.blur();
    });
  }

  bindIsolatedAction(attackBtn, handleAttack);
  bindIsolatedAction(detonateBtn, handleDetonate);
  bindIsolatedAction(climaxBtn, handleClimax);
  bindIsolatedAction(resetBtn, () => {
    if (isEditMode()) return;
    restartClass(resetBtn, 'is-pressed', 220);
    reset();
  });

  // Also prevent clicks on the demo control panel itself from advancing the slide accidentally
  root.querySelectorAll('[data-interactive-demo]').forEach((zone) => {
    zone.addEventListener('pointerdown', (event) => {
      if (isEditMode()) return;
      event.stopPropagation();
    });
    zone.addEventListener('click', (event) => {
      if (isEditMode()) return;
      event.stopPropagation();
    });
  });

  render();

  return { reset };
}
