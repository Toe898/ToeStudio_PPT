const BLOCK_EDIT_TAGS = new Set([
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'P',
  'LI',
  'DT',
  'DD',
  'TD',
  'TH',
  'FIGCAPTION',
  'BLOCKQUOTE',
]);

const LEAF_EDIT_TAGS = new Set(['DIV', 'SPAN', 'STRONG', 'EM', 'SMALL', 'A']);
const SKIP_TAGS = new Set(['SVG', 'VIDEO', 'IMG', 'BUTTON', 'NAV', 'SCRIPT', 'STYLE', 'IFRAME', 'CANVAS']);
const INLINE_SAFE_TAGS = new Set(['STRONG', 'B', 'EM', 'I', 'BR', 'SPAN', 'SUB', 'SUP', 'SMALL', 'CODE']);

function isExcludedElement(el) {
  if (!(el instanceof Element)) return true;
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (el.getAttribute('data-injected') === 'true') return true;
  if (el.getAttribute('data-no-edit') === 'true') return true;
  if (el.getAttribute('aria-hidden') === 'true') return true;
  if (el.classList.contains('badge--section')) return true;
  if (el.classList.contains('slide-footer')) return true;
  if (el.classList.contains('slide-footer-meta')) return true;
  if (el.classList.contains('slide-page-number')) return true;
  if (el.classList.contains('folder-tabs')) return true;
  if (el.classList.contains('header-logo-sticker')) return true;
  if (el.classList.contains('no-print')) return true;
  return false;
}

function hasDirectNonEmptyText(el) {
  for (const node of el.childNodes) {
    if (node.nodeType === 3 && node.nodeValue && node.nodeValue.trim().length > 0) {
      return true;
    }
  }
  return false;
}

function containsEditableBlockDescendant(el) {
  for (const child of el.children) {
    if (isExcludedElement(child)) continue;
    if (BLOCK_EDIT_TAGS.has(child.tagName)) return true;
    if (containsEditableBlockDescendant(child)) return true;
  }
  return false;
}

function containsOnlySafeInlineChildren(el) {
  for (const child of el.children) {
    if (isExcludedElement(child)) return false;
    if (!INLINE_SAFE_TAGS.has(child.tagName)) return false;
    if (!containsOnlySafeInlineChildren(child)) return false;
  }
  return true;
}

/**
 * Deterministically collects non-nested editable text elements inside a slide root.
 * Identical rules run on BOTH live DOM and DOMParser-parsed raw HTML so indices map 1:1.
 */
export function collectEditableElements(rootEl) {
  const result = [];
  if (!rootEl) return result;

  function walk(node) {
    for (const child of node.children) {
      if (isExcludedElement(child)) continue;

      const tag = child.tagName;
      if (BLOCK_EDIT_TAGS.has(tag)) {
        if (!containsEditableBlockDescendant(child) && (child.textContent || '').trim().length > 0) {
          result.push(child);
          continue; // Never nest contenteditable inside block target
        }
        walk(child);
        continue;
      }

      if (
        LEAF_EDIT_TAGS.has(tag) &&
        hasDirectNonEmptyText(child) &&
        !containsEditableBlockDescendant(child) &&
        containsOnlySafeInlineChildren(child)
      ) {
        result.push(child);
        continue; // Leaf text element; do not nest
      }

      walk(child);
    }
  }

  walk(rootEl);
  return result;
}

function normalizeText(el) {
  return (el.innerText ?? el.textContent ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\u00a0/g, ' ')
    .trim();
}

function padTwo(num) {
  return String(num).padStart(2, '0');
}

function detectDeckDir() {
  const match = window.location.pathname.match(/\/(decks\/[a-zA-Z0-9_-]+)(?:\/|$)/);
  return match ? match[1] : 'decks/2026-kosme-youth-loan';
}

function getSlideBasename(slideFile) {
  const raw = String(slideFile || '').trim();
  const idx = raw.lastIndexOf('/');
  return idx >= 0 ? raw.slice(idx + 1) : raw;
}

/**
 * Converts a live edited element's inner DOM into clean, safe HTML for saving back into raw slide HTML.
 * Strips all browser-injected styles, contenteditable, data-edit-* attributes, and converts <div>/<p> line breaks into <br>.
 */
function sanitizeEditedFragment(liveEl, doc) {
  const frag = doc.createDocumentFragment();

  function appendSanitizedChildren(sourceNode, targetParent) {
    sourceNode.childNodes.forEach((child, idx) => {
      if (child.nodeType === 3) {
        const text = (child.nodeValue || '').replace(/\u00a0/g, ' ');
        targetParent.appendChild(doc.createTextNode(text));
        return;
      }
      if (child.nodeType !== 1) return;

      const tag = child.tagName.toUpperCase();
      if (tag === 'BR') {
        targetParent.appendChild(doc.createElement('br'));
        return;
      }

      if (tag === 'DIV' || tag === 'P') {
        if (idx > 0 && targetParent.lastChild && targetParent.lastChild.nodeName !== 'BR') {
          targetParent.appendChild(doc.createElement('br'));
        }
        appendSanitizedChildren(child, targetParent);
        return;
      }

      if (INLINE_SAFE_TAGS.has(tag)) {
        const clean = doc.createElement(tag.toLowerCase());
        const cls = child.getAttribute('class');
        if (cls) clean.setAttribute('class', cls);
        appendSanitizedChildren(child, clean);
        targetParent.appendChild(clean);
        return;
      }

      appendSanitizedChildren(child, targetParent);
    });
  }

  appendSanitizedChildren(liveEl, frag);
  return frag;
}

function formatNowString() {
  const d = new Date();
  return `${d.getFullYear()}-${padTwo(d.getMonth() + 1)}-${padTwo(d.getDate())} ${padTwo(d.getHours())}:${padTwo(d.getMinutes())}:${padTwo(d.getSeconds())}`;
}

export function initEditor({ state, navigator, slides }) {
  let prevNonEditMode = state.getState().mode === 'doc' ? 'doc' : 'present';
  let saveApiAvailable = false;
  let healthChecked = false;
  let toastTimer = null;
  let overflowTimer = null;

  // Baseline snapshots per slideFile: Map<slideFile, Array<{ baselineText, baselineHtml }>>
  const baselineMap = new Map();
  // Session edit log for .md download fallback
  const sessionEditLog = [];

  // Build Floating Top Edit Toolbar (hidden outside edit mode & @media print)
  const toolbar = document.createElement('div');
  toolbar.id = 'deck-edit-toolbar';
  toolbar.className = 'deck-edit-toolbar no-print';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', '슬라이드 인라인 편집 툴바');
  toolbar.innerHTML = `
    <div class="deck-edit-toolbar__info">
      <span class="deck-edit-toolbar__pill"><span class="deck-edit-toolbar__dot" aria-hidden="true"></span>편집 모드</span>
      <span class="deck-edit-toolbar__meta" data-edit-role="meta">01 / 01</span>
      <span class="deck-edit-toolbar__dirty" data-edit-role="dirty" hidden>수정 0건</span>
      <span class="deck-edit-toolbar__overflow" data-edit-role="overflow" hidden>넘침 감지 (저장 후 봇에게 다듬기 요청 가능)</span>
    </div>
    <span class="deck-edit-toolbar__sep" aria-hidden="true"></span>
    <div class="deck-edit-toolbar__actions">
      <button type="button" class="deck-edit-btn" data-edit-action="prev" title="이전 슬라이드 (Alt+←)">← 이전</button>
      <button type="button" class="deck-edit-btn" data-edit-action="next" title="다음 슬라이드 (Alt+→)">다음 →</button>
      <button type="button" class="deck-edit-btn deck-edit-btn--save" data-edit-action="save" title="로컬 파일에 저장 (Ctrl+S)">저장 (Ctrl+S)</button>
      <button type="button" class="deck-edit-btn" data-edit-action="revert" title="현재 슬라이드 미저장 수정 되돌리기">되돌리기</button>
      <button type="button" class="deck-edit-btn" data-edit-action="export-md" title="수정 내역 마크다운(.md) 다운로드">수정 내역 (.md)</button>
      <button type="button" class="deck-edit-btn deck-edit-btn--exit" data-edit-action="exit" title="편집 모드 종료 (Esc)">편집 종료 (Esc)</button>
    </div>
  `;
  document.body.appendChild(toolbar);

  const toastEl = document.createElement('div');
  toastEl.id = 'deck-edit-toast';
  toastEl.className = 'deck-edit-toast no-print';
  toastEl.hidden = true;
  document.body.appendChild(toastEl);

  const metaEl = toolbar.querySelector('[data-edit-role="meta"]');
  const dirtyEl = toolbar.querySelector('[data-edit-role="dirty"]');
  const overflowEl = toolbar.querySelector('[data-edit-role="overflow"]');
  const prevBtn = toolbar.querySelector('[data-edit-action="prev"]');
  const nextBtn = toolbar.querySelector('[data-edit-action="next"]');
  const saveBtn = toolbar.querySelector('[data-edit-action="save"]');
  const revertBtn = toolbar.querySelector('[data-edit-action="revert"]');
  const exportBtn = toolbar.querySelector('[data-edit-action="export-md"]');
  const exitBtn = toolbar.querySelector('[data-edit-action="exit"]');

  function showToast(message, { warn = false, duration = 2800 } = {}) {
    toastEl.textContent = message;
    toastEl.classList.toggle('deck-edit-toast--warn', warn);
    toastEl.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, duration);
  }

  async function checkEditHealth() {
    try {
      const resp = await fetch('/api/edit-health', { cache: 'no-store' });
      if (resp.ok) {
        const json = await resp.json();
        saveApiAvailable = Boolean(json?.ok);
      } else {
        saveApiAvailable = false;
      }
    } catch {
      saveApiAvailable = false;
    }
  }

  function getActiveSlide() {
    const { slideIndex } = state.getState();
    return slides[slideIndex] || null;
  }

  function ensureBaselines(slide) {
    if (!slide) return [];
    const fileKey = slide.dataset.slideFile || '';
    const targets = collectEditableElements(slide);
    if (!baselineMap.has(fileKey)) {
      baselineMap.set(
        fileKey,
        targets.map((el) => ({
          baselineText: normalizeText(el),
          baselineHtml: el.innerHTML,
        })),
      );
    }
    return targets;
  }

  function getSlideEdits(slide) {
    if (!slide) return [];
    const fileKey = slide.dataset.slideFile || '';
    const targets = ensureBaselines(slide);
    const baselines = baselineMap.get(fileKey) || [];
    const edits = [];

    targets.forEach((el, idx) => {
      const base = baselines[idx];
      if (!base) return;
      const currentText = normalizeText(el);
      const isDirty = currentText !== base.baselineText;
      if (isDirty) {
        el.dataset.editDirty = 'true';
        edits.push({ index: idx, el, before: base.baselineText, after: currentText });
      } else {
        delete el.dataset.editDirty;
      }
    });

    return edits;
  }

  function checkSlideOverflow(slide) {
    if (!slide) return false;
    const sr = slide.getBoundingClientRect();
    if (sr.width === 0 || sr.height === 0) return false;
    if (slide.scrollHeight > 721 || slide.scrollWidth > 1281) return true;
    const body = slide.querySelector('.slide-body');
    if (body && body.scrollHeight > body.clientHeight + 2) return true;
    const cards = slide.querySelectorAll('.card, .kpi-compact, .roster-card, .bm-hero-box');
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (r.bottom > sr.bottom + 2 || r.right > sr.right + 2) return true;
    }
    return false;
  }

  function updateToolbar() {
    const { mode, slideIndex, totalSlides } = state.getState();
    if (mode !== 'edit') return;

    const slide = slides[slideIndex];
    const basename = getSlideBasename(slide?.dataset.slideFile || '');
    metaEl.textContent = `${padTwo(slideIndex + 1)} / ${padTwo(totalSlides)} · ${basename}`;

    prevBtn.disabled = slideIndex <= 0;
    nextBtn.disabled = slideIndex >= totalSlides - 1;

    const edits = getSlideEdits(slide);
    if (edits.length > 0) {
      dirtyEl.hidden = false;
      dirtyEl.textContent = `수정 ${edits.length}건`;
      revertBtn.disabled = false;
    } else {
      dirtyEl.hidden = true;
      revertBtn.disabled = true;
    }

    overflowEl.hidden = !checkSlideOverflow(slide);
  }

  function handleEditablePaste(event) {
    event.preventDefault();
    const plain = event.clipboardData?.getData('text/plain') || '';
    if (document.queryCommandSupported && document.queryCommandSupported('insertText')) {
      document.execCommand('insertText', false, plain);
      return;
    }
    const sel = window.getSelection?.();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    range.deleteContents();
    range.insertNode(document.createTextNode(plain));
    range.collapse(false);
  }

  function handleEditableInput() {
    window.clearTimeout(overflowTimer);
    overflowTimer = window.setTimeout(() => {
      updateToolbar();
    }, 100);
  }

  function attachEditHandlers(slide) {
    const targets = ensureBaselines(slide);
    targets.forEach((el, idx) => {
      el.setAttribute('contenteditable', 'true');
      el.setAttribute('spellcheck', 'false');
      el.dataset.editId = String(idx);
      if (!el.__toeEditBound) {
        el.addEventListener('paste', handleEditablePaste);
        el.addEventListener('input', handleEditableInput);
        el.__toeEditBound = true;
      }
    });
  }

  function detachEditHandlers(slide) {
    if (!slide) return;
    slide.querySelectorAll('[contenteditable="true"], [data-edit-id]').forEach((el) => {
      el.removeAttribute('contenteditable');
      el.removeAttribute('spellcheck');
      delete el.dataset.editId;
      delete el.dataset.editDirty;
    });
  }

  function syncEditableState() {
    const { mode, slideIndex } = state.getState();
    slides.forEach((slide, idx) => {
      if (mode === 'edit' && idx === slideIndex) {
        attachEditHandlers(slide);
      } else {
        detachEditHandlers(slide);
      }
    });
    if (mode === 'edit') {
      updateToolbar();
      if (!healthChecked) {
        healthChecked = true;
        checkEditHealth();
      }
    }
  }

  function buildCleanSerializedSlideHtml(slide, edits) {
    const fileKey = slide.dataset.slideFile || '';
    const rawStore = window.__TOE_RAW_SLIDES__;
    const rawHtml = rawStore instanceof Map ? rawStore.get(fileKey) : null;
    if (!rawHtml) {
      throw new Error('원본 슬라이드 HTML 캐시를 찾을 수 없습니다.');
    }

    const parser = new DOMParser();
    const rawDoc = parser.parseFromString(rawHtml, 'text/html');
    const rawSection = rawDoc.querySelector('section.slide') || rawDoc.body.firstElementChild;
    if (!rawSection) {
      throw new Error('원본 슬라이드 섹션 파싱에 실패했습니다.');
    }

    const rawTargets = collectEditableElements(rawSection);
    const liveTargets = collectEditableElements(slide);
    if (rawTargets.length !== liveTargets.length) {
      throw new Error(`편집 대상 매핑 불일치 (raw=${rawTargets.length}, live=${liveTargets.length})`);
    }

    for (const edit of edits) {
      const targetRaw = rawTargets[edit.index];
      const targetLive = liveTargets[edit.index];
      if (!targetRaw || !targetLive) continue;
      targetRaw.innerHTML = '';
      targetRaw.appendChild(sanitizeEditedFragment(targetLive, rawDoc));
    }

    // Paranoid cleanup pass: guarantee zero edit attributes or injected chrome ever leak
    rawSection.querySelectorAll('[data-injected="true"], .folder-tabs, .header-logo-sticker').forEach((n) => n.remove());
    rawSection.querySelectorAll('[contenteditable], [data-edit-id], [data-edit-dirty], [spellcheck]').forEach((el) => {
      el.removeAttribute('contenteditable');
      el.removeAttribute('data-edit-id');
      el.removeAttribute('data-edit-dirty');
      el.removeAttribute('spellcheck');
    });
    rawSection.classList.remove('is-active', 'has-header-logo', 'slide--hat-world', 'is-hat-plunging', 'is-archive-restoring');
    rawSection.removeAttribute('data-slide-index');
    rawSection.removeAttribute('data-slide-file');
    rawSection.removeAttribute('data-world');

    return rawSection.outerHTML;
  }

  function buildMarkdownSummary() {
    const lines = [
      '# 오너 인라인 수정 내역 (Owner Edits Export)',
      `> 생성 시각: ${formatNowString()}`,
      '',
    ];

    const allBlocks = [...sessionEditLog];
    const activeSlide = getActiveSlide();
    if (activeSlide) {
      const unsaved = getSlideEdits(activeSlide);
      if (unsaved.length > 0) {
        allBlocks.push({
          timestamp: `${formatNowString()} (미저장)`,
          pageNumber: padTwo(state.getState().slideIndex + 1),
          slideFile: getSlideBasename(activeSlide.dataset.slideFile || ''),
          edits: unsaved.map(({ before, after }) => ({ before, after })),
        });
      }
    }

    if (allBlocks.length === 0) {
      lines.push('기록된 수정 내역이 아직 없습니다.');
      return lines.join('\n') + '\n';
    }

    allBlocks.forEach((entry) => {
      lines.push(`## ${entry.timestamp} · ${entry.pageNumber}p (\`${entry.slideFile}\`)`);
      lines.push('');
      entry.edits.forEach((ed, idx) => {
        lines.push(`${idx + 1}.`);
        lines.push(`- 이전: ${ed.before.replace(/\n/g, ' / ')}`);
        lines.push(`- 수정: ${ed.after.replace(/\n/g, ' / ')}`);
        lines.push('');
      });
    });

    return lines.join('\n');
  }

  function downloadMarkdownEdits() {
    const md = buildMarkdownSummary();
    const blob = new Blob([md], { type: 'text/markdown; charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'owner-edits.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('수정 내역(owner-edits.md)을 다운로드했습니다.');
  }

  async function saveCurrentSlide() {
    const slide = getActiveSlide();
    if (!slide) return false;

    const { slideIndex } = state.getState();
    const fileKey = slide.dataset.slideFile || '';
    const slideFile = getSlideBasename(fileKey);
    const pageNumber = padTwo(slideIndex + 1);
    const edits = getSlideEdits(slide);

    if (edits.length === 0) {
      showToast('변경된 텍스트가 없습니다.');
      return true;
    }

    let cleanHtml;
    try {
      cleanHtml = buildCleanSerializedSlideHtml(slide, edits);
    } catch (err) {
      console.error('[ToeStudio Editor] Serialize failed:', err);
      showToast(`저장 준비 오류: ${err.message}`, { warn: true, duration: 4000 });
      return false;
    }

    const editPairs = edits.map(({ before, after }) => ({ before, after }));

    if (!saveApiAvailable) {
      await checkEditHealth();
    }

    if (!saveApiAvailable) {
      downloadMarkdownEdits();
      showToast('로컬 서버 저장 API가 없어 수정 내역(.md)으로 다운로드했습니다.', { warn: true, duration: 4200 });
      return false;
    }

    saveBtn.disabled = true;
    try {
      const resp = await fetch('/api/save-slide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          deckDir: detectDeckDir(),
          slideFile,
          html: cleanHtml,
          pageNumber,
          edits: editPairs,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
      }

      // Update in-memory raw HTML cache & baseline snapshots after confirmed disk save
      if (window.__TOE_RAW_SLIDES__ instanceof Map) {
        window.__TOE_RAW_SLIDES__.set(fileKey, cleanHtml);
      }
      const liveTargets = collectEditableElements(slide);
      baselineMap.set(
        fileKey,
        liveTargets.map((el) => ({
          baselineText: normalizeText(el),
          baselineHtml: el.innerHTML,
        })),
      );
      sessionEditLog.push({ timestamp: formatNowString(), pageNumber, slideFile, edits: editPairs });

      updateToolbar();
      showToast('저장 완료! (owner-edits.md에 수정 내역 기록됨)');
      return true;
    } catch (err) {
      console.error('[ToeStudio Editor] Save failed:', err);
      showToast(`저장 실패: ${err.message}`, { warn: true, duration: 4200 });
      return false;
    } finally {
      saveBtn.disabled = false;
    }
  }

  function revertCurrentSlide() {
    const slide = getActiveSlide();
    if (!slide) return;
    const fileKey = slide.dataset.slideFile || '';
    const baselines = baselineMap.get(fileKey);
    if (!baselines) return;

    const liveTargets = collectEditableElements(slide);
    liveTargets.forEach((el, idx) => {
      if (baselines[idx]) {
        el.innerHTML = baselines[idx].baselineHtml;
        delete el.dataset.editDirty;
      }
    });

    updateToolbar();
    showToast('현재 슬라이드의 미저장 변경을 되돌렸습니다.');
  }

  function enterEditMode() {
    const { mode } = state.getState();
    if (mode !== 'edit') {
      prevNonEditMode = mode === 'doc' ? 'doc' : 'present';
      navigator.setMode('edit');
    }
  }

  function exitEditMode() {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    const targetMode = prevNonEditMode === 'doc' ? 'doc' : 'present';
    navigator.setMode(targetMode);
  }

  function toggleEditMode() {
    if (state.getState().mode === 'edit') {
      exitEditMode();
    } else {
      enterEditMode();
    }
  }

  // Toolbar Button Listeners
  prevBtn.addEventListener('click', () => navigator.prev());
  nextBtn.addEventListener('click', () => navigator.next());
  saveBtn.addEventListener('click', () => saveCurrentSlide());
  revertBtn.addEventListener('click', () => revertCurrentSlide());
  exportBtn.addEventListener('click', () => downloadMarkdownEdits());
  exitBtn.addEventListener('click', () => exitEditMode());

  // Global Edit-Mode Shortcuts (Ctrl+S, Esc, Alt+Left/Right)
  document.addEventListener('keydown', (event) => {
    const { mode } = state.getState();
    if (mode !== 'edit') return;

    if ((event.ctrlKey || event.metaKey) && (event.key === 's' || event.key === 'S')) {
      event.preventDefault();
      event.stopPropagation();
      saveCurrentSlide();
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      exitEditMode();
      return;
    }

    if (event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      navigator.prev();
      return;
    }

    if (event.altKey && event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      navigator.next();
    }
  });

  state.subscribe(() => {
    syncEditableState();
  });

  return {
    enter: enterEditMode,
    exit: exitEditMode,
    toggle: toggleEditMode,
    save: saveCurrentSlide,
    revert: revertCurrentSlide,
    sync: syncEditableState,
    isEditing: () => state.getState().mode === 'edit',
  };
}
