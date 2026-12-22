function padPageNumber(num) {
  return String(num).padStart(2, '0');
}

export async function loadSlides({ container, config }) {
  const slideFiles = Array.isArray(config?.slides) ? config.slides : [];
  if (slideFiles.length === 0) {
    throw new Error('deck.config.js에 slides 목록이 비어 있습니다.');
  }

  const fetchedHtmlList = await Promise.all(
    slideFiles.map(async (filePath) => {
      const response = await fetch(filePath, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`슬라이드 로드 오류 (${response.status}): ${filePath}`);
      }
      return { filePath, html: await response.text() };
    }),
  );

  container.innerHTML = '';
  const total = fetchedHtmlList.length;
  const footerDefault = config?.footerLabel || config?.title || '';
  const mountedSlides = [];

  fetchedHtmlList.forEach(({ filePath, html }, index) => {
    const template = document.createElement('template');
    template.innerHTML = html.trim();

    let slideEl = template.content.querySelector('.slide');
    if (!slideEl) {
      slideEl = document.createElement('section');
      slideEl.className = 'slide';
      slideEl.appendChild(template.content.cloneNode(true));
    }

    slideEl.dataset.slideIndex = String(index);
    slideEl.dataset.slideFile = filePath;

    const pageNumEl = slideEl.querySelector('.slide-page-number');
    if (pageNumEl) {
      pageNumEl.textContent = `${padPageNumber(index + 1)} / ${padPageNumber(total)}`;
    }

    const footerMetaEl = slideEl.querySelector('.slide-footer-meta');
    if (footerMetaEl && !footerMetaEl.textContent.trim() && footerDefault) {
      footerMetaEl.textContent = footerDefault;
    }

    const isStageSlide =
      slideEl.classList.contains('slide--cover') ||
      slideEl.classList.contains('slide--divider') ||
      slideEl.classList.contains('slide--closing');
    const innerEl = slideEl.querySelector('.slide-inner');
    const headerEl = slideEl.querySelector('.slide-header');
    if (!isStageSlide && innerEl && headerEl) {
      // Build 4-chapter physical Manila Folder Index Tabs along top-left
      const sectionBadge = headerEl.querySelector('.badge--section');
      const badgeText = sectionBadge ? sectionBadge.textContent.trim() : '';
      const activeMatch = badgeText.match(/^(0[1-4])/);
      const activeCh = activeMatch ? activeMatch[1] : '00';

      if (!innerEl.querySelector('.folder-tabs')) {
        const chapters = [
          { id: '01', label: '01 기업·대표자' },
          { id: '02', label: '02 Project Beat' },
          { id: '03', label: '03 시장·수익' },
          { id: '04', label: '04 자금·로드맵' },
        ];
        const tabsWrap = document.createElement('div');
        tabsWrap.className = 'folder-tabs';
        tabsWrap.setAttribute('aria-hidden', 'true');

        if (activeCh === '00') {
          const idxTab = document.createElement('span');
          idxTab.className = 'folder-tab is-active';
          idxTab.innerHTML = `<span class="folder-tab__dot"></span><span class="folder-tab__label">목차 · INDEX</span>`;
          tabsWrap.appendChild(idxTab);
        }

        chapters.forEach((ch) => {
          const tab = document.createElement('span');
          const isAct = ch.id === activeCh;
          tab.className = isAct ? 'folder-tab is-active' : 'folder-tab';
          tab.innerHTML = isAct
            ? `<span class="folder-tab__dot"></span><span class="folder-tab__label">${ch.label}</span>`
            : `<span class="folder-tab__label">${ch.label}</span>`;
          tabsWrap.appendChild(tab);
        });

        innerEl.insertBefore(tabsWrap, innerEl.firstChild);
        if (sectionBadge) sectionBadge.remove();
      }

      // Pin larger funky full-color brand logo sticker at top-right corner of archive sheet
      if (!innerEl.querySelector('.header-logo-sticker')) {
        slideEl.classList.add('has-header-logo');
        const logoImg = document.createElement('img');
        logoImg.src = '../../shared/assets/toe-studio-logo.png';
        logoImg.alt = 'THE TOE STUDIO';
        logoImg.className = 'header-logo-sticker';
        logoImg.setAttribute('aria-hidden', 'true');
        innerEl.appendChild(logoImg);
      }
    }

    container.appendChild(slideEl);
    mountedSlides.push(slideEl);
  });

  return mountedSlides;
}
