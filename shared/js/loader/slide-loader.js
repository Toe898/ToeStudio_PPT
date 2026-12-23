function padPageNumber(num) {
  return String(num).padStart(2, '0');
}

const HAT_WORLD_SLIDES = new Set([
  '08-gameplay.html',
  '09-show-structure.html',
  '10-story-twist.html',
  '11-art-production.html',
  '12-character-gimmick.html',
  '12b-character-roster.html',
  '13-demo-alpha.html',
]);

function getSlideBasename(filePath) {
  const str = String(filePath || '');
  const idx = str.lastIndexOf('/');
  return idx >= 0 ? str.slice(idx + 1) : str;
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
  const rawSlideMap = new Map();
  window.__TOE_RAW_SLIDES__ = rawSlideMap;

  fetchedHtmlList.forEach(({ filePath, html }, index) => {
    rawSlideMap.set(filePath, html);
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

    const isHatWorld = HAT_WORLD_SLIDES.has(getSlideBasename(filePath));
    slideEl.dataset.world = isHatWorld ? 'hat' : 'archive';
    if (isHatWorld) {
      slideEl.classList.add('slide--hat-world');
    }

    const pageNumEl = slideEl.querySelector('.slide-page-number');
    if (pageNumEl) {
      pageNumEl.textContent = `${padPageNumber(index + 1)} / ${padPageNumber(total)}`;
    }

    const footerMetaEl = slideEl.querySelector('.slide-footer-meta');
    if (footerMetaEl && !footerMetaEl.textContent.trim() && footerDefault) {
      footerMetaEl.textContent = footerDefault;
    }

    const isCoverOrClosing =
      slideEl.classList.contains('slide--cover') ||
      slideEl.classList.contains('slide--closing');
    const isDividerFolder = slideEl.classList.contains('slide--divider-folder');
    const innerEl = slideEl.querySelector('.slide-inner');
    const headerEl = slideEl.querySelector('.slide-header');

    const buildFolderTabs = (activeCh, extraClass = '') => {
      const folderTabs = [
        { id: '00', label: '목차', targetSlide: 'slides/02-toc.html' },
        { id: '01', label: '01 기업·대표자', targetSlide: 'slides/03-company.html' },
        { id: '02', label: '02 Project Beat', targetSlide: 'slides/07-project-overview.html' },
        { id: '03', label: '03 시장·수익', targetSlide: 'slides/14-market.html' },
        { id: '04', label: '04 자금·로드맵', targetSlide: 'slides/17a-before-after.html' },
      ];
      const tabsWrap = document.createElement('nav');
      tabsWrap.className = extraClass ? `folder-tabs ${extraClass}` : 'folder-tabs';
      tabsWrap.dataset.injected = 'true';
      tabsWrap.setAttribute('aria-label', '챕터 폴더 탭');

      folderTabs.forEach((item) => {
        const tab = document.createElement('button');
        const isAct = item.id === activeCh;
        tab.type = 'button';
        tab.className = isAct
          ? 'folder-tab archive-folder-tab is-active'
          : 'folder-tab archive-folder-tab';
        tab.dataset.tabId = item.id;
        tab.dataset.targetSlide = item.targetSlide;
        tab.title = `${item.label} 이동`;
        if (isAct) {
          tab.setAttribute('aria-current', 'page');
        }
        tab.innerHTML = isAct
          ? `<span class="folder-tab__dot" aria-hidden="true"></span><span class="folder-tab__label">${item.label}</span>`
          : `<span class="folder-tab__label">${item.label}</span>`;
        tabsWrap.appendChild(tab);
      });
      return tabsWrap;
    };

    if (isDividerFolder) {
      const folderEl = slideEl.querySelector('.cover-folder');
      const divMatch = getSlideBasename(filePath).match(/^section-(0[1-4])-/);
      const activeCh = divMatch ? divMatch[1] : '01';
      if (folderEl && !folderEl.querySelector('.folder-tabs')) {
        const legacyTab = folderEl.querySelector('.cover-folder-tab');
        if (legacyTab) legacyTab.remove();
        folderEl.insertBefore(buildFolderTabs(activeCh, 'folder-tabs--divider'), folderEl.firstChild);
      }
    } else if (!isCoverOrClosing && !slideEl.classList.contains('slide--divider') && innerEl && headerEl) {
      // Build 5-tab clickable physical Manila Folder Index Tabs along top-left
      const sectionBadge = headerEl.querySelector('.badge--section');
      const badgeText = sectionBadge ? sectionBadge.textContent.trim() : '';
      const activeMatch = badgeText.match(/^(0[1-4])/);
      const activeCh = activeMatch ? activeMatch[1] : '00';

      if (!innerEl.querySelector('.folder-tabs')) {
        innerEl.insertBefore(buildFolderTabs(activeCh), innerEl.firstChild);
        if (sectionBadge) sectionBadge.remove();
      }

      // Pin larger funky full-color brand logo sticker at top-right corner of archive sheet
      if (!innerEl.querySelector('.header-logo-sticker')) {
        slideEl.classList.add('has-header-logo');
        const logoImg = document.createElement('img');
        logoImg.src = '../../shared/assets/toe-studio-logo.png';
        logoImg.alt = 'THE TOE STUDIO';
        logoImg.className = 'header-logo-sticker';
        logoImg.dataset.injected = 'true';
        logoImg.setAttribute('aria-hidden', 'true');
        innerEl.appendChild(logoImg);
      }
    }

    container.appendChild(slideEl);
    mountedSlides.push(slideEl);
  });

  return mountedSlides;
}
