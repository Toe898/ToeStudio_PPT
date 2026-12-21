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

    container.appendChild(slideEl);
    mountedSlides.push(slideEl);
  });

  return mountedSlides;
}
