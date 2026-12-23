#!/usr/bin/env node
/**
 * Build offline team-shareable outputs for Toe Studio PPT (zero npm dependencies):
 *   1. dist/ToeStudio_PPT_Share/       (zero-install file:// interactive bundle + assets + 사용법.txt)
 *   2. dist/ToeStudio_PPT_Share.zip    (single UTF-8 archive ready to share)
 *
 * Mirrors scripts/build-share.py for environments with Node.js.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, '..');
const DECK_DIR = path.join(ROOT, 'decks', '2026-kosme-youth-loan');
const SHARED_DIR = path.join(ROOT, 'shared');
const DIST_DIR = path.join(ROOT, 'dist');
const SHARE_DIR = path.join(DIST_DIR, 'ToeStudio_PPT_Share');
const SHARE_ASSETS_DIR = path.join(SHARE_DIR, 'assets');
const ZIP_PATH = path.join(DIST_DIR, 'ToeStudio_PPT_Share.zip');

class AssetCollector {
  constructor() {
    this.byName = new Map();
  }

  register(rawRef, baseDir) {
    const ref = String(rawRef || '').trim();
    if (
      !ref ||
      /^(?:https?:|data:|#|mailto:|tel:|javascript:)/i.test(ref)
    ) {
      return rawRef;
    }

    const cleanRef = ref.split('?')[0].split('#')[0];
    let resolved = path.resolve(baseDir, cleanRef);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      const basename = path.basename(cleanRef);
      const candidates = [
        path.join(DECK_DIR, 'assets', basename),
        path.join(SHARED_DIR, 'assets', basename),
      ];
      const found = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
      if (!found) {
        throw new Error(`Referenced asset not found: ${rawRef} (base=${baseDir})`);
      }
      resolved = path.resolve(found);
    }

    const name = path.basename(resolved);
    if (this.byName.has(name) && this.byName.get(name) !== resolved) {
      throw new Error(`Asset filename collision: ${name} -> ${this.byName.get(name)} vs ${resolved}`);
    }
    this.byName.set(name, resolved);
    return `./assets/${name}`;
  }
}

function parseDeckSlides(configText) {
  const match = configText.match(/slides\s*:\s*\[([\s\S]*?)\]/);
  if (!match) {
    throw new Error('Could not parse slides array from deck.config.js');
  }
  const slides = [];
  for (const m of match[1].matchAll(/['"]([^'"]+\.html)['"]/g)) {
    slides.push(m[1]);
  }
  return slides;
}

function rewriteCssUrls(cssText, cssFile, collector) {
  const cssDir = path.dirname(cssFile);
  return cssText.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g, (full, quote, rawRef) => {
    const trimmed = rawRef.trim();
    if (/^(?:https?:|data:|#)/i.test(trimmed)) return full;
    const newRef = collector.register(trimmed, cssDir);
    const q = quote || "'";
    return `url(${q}${newRef}${q})`;
  });
}

function collectAndInlineCss(collector) {
  const indexCss = path.join(SHARED_DIR, 'css', 'index.css');
  const indexText = fs.readFileSync(indexCss, 'utf8');
  const cssFiles = [];

  for (const m of indexText.matchAll(/@import\s+url\(['"]([^'"]+)['"]\)\s*;/g)) {
    const target = path.resolve(path.dirname(indexCss), m[1]);
    if (path.basename(target) === 'editor.css') continue;
    cssFiles.push(target);
  }
  cssFiles.push(path.join(DECK_DIR, 'deck.css'));

  const externalImports = [];
  const blocks = [];
  const importLineRe = /^@import\s+url\((['"])(https?:\/\/[^'"]+)\1\)\s*;\s*$/gm;

  for (const cssFile of cssFiles) {
    const raw = fs.readFileSync(cssFile, 'utf8');
    for (const m of raw.matchAll(importLineRe)) {
      const stmt = m[0].trim();
      if (!externalImports.includes(stmt)) externalImports.push(stmt);
    }
    const stripped = raw.replace(importLineRe, '');
    const rewritten = rewriteCssUrls(stripped, cssFile, collector);
    const relLabel = path.relative(ROOT, cssFile).replace(/\\/g, '/');
    blocks.push(`/* === ${relLabel} === */\n${rewritten.trim()}`);
  }

  blocks.push(
    [
      '/* === Share Build Read-Only Overrides === */',
      '.deck-controls__btn[data-action="edit"] {',
      '  display: none !important;',
      '}',
    ].join('\n'),
  );

  const header = externalImports.join('\n');
  const body = blocks.join('\n\n');
  return header ? `${header}\n\n${body}` : body;
}

function rewriteHtmlAssets(htmlText, collector) {
  let updated = htmlText.replace(
    /(\b(?:src|poster|href)\s*=\s*)(["'])([^"']+)\2/g,
    (full, prefix, quote, val) => {
      if (/^(?:https?:|data:|#|mailto:|tel:)/i.test(val) || !val.includes('assets/')) {
        return full;
      }
      const newRef = collector.register(val, DECK_DIR);
      return `${prefix}${quote}${newRef}${quote}`;
    },
  );

  updated = updated.replace(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/g, (full, quote, val) => {
    const trimmed = val.trim();
    if (/^(?:https?:|data:|#)/i.test(trimmed) || !trimmed.includes('assets/')) {
      return full;
    }
    const newRef = collector.register(trimmed, DECK_DIR);
    const q = quote || "'";
    return `url(${q}${newRef}${q})`;
  });

  return updated;
}

function stripEsmSyntax(jsText) {
  return jsText
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;\s*$/gm, '')
    .replace(/^\s*export\s+(async\s+function|function|const|let|var)\b/gm, '$1')
    .trim();
}

function rewriteJsAssets(jsText, collector) {
  return jsText.replace(/(['"])((?:\.\.\/|\.\/)*?(?:shared\/)?assets\/[^'"\s]+)\1/g, (full, quote, ref) => {
    const newRef = collector.register(ref, DECK_DIR);
    return `${quote}${newRef}${quote}`;
  });
}

function patchSlideLoaderForOffline(jsText) {
  const target = `  const fetchedHtmlList = await Promise.all(
    slideFiles.map(async (filePath) => {
      const response = await fetch(filePath, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(\`슬라이드 로드 오류 (\${response.status}): \${filePath}\`);
      }
      return { filePath, html: await response.text() };
    }),
  );`;

  const replacement = `  const preloaded = window.__PRELOADED_SLIDES__ || null;
  const fetchedHtmlList = await Promise.all(
    slideFiles.map(async (filePath) => {
      if (preloaded && Object.prototype.hasOwnProperty.call(preloaded, filePath)) {
        return { filePath, html: preloaded[filePath] };
      }
      const response = await fetch(filePath, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(\`슬라이드 로드 오류 (\${response.status}): \${filePath}\`);
      }
      return { filePath, html: await response.text() };
    }),
  );`;

  const normalizedJs = jsText.replace(/\r\n/g, '\n');
  if (!normalizedJs.includes(target)) {
    throw new Error('slide-loader.js fetch block changed; cannot patch for offline preloaded slides');
  }
  return normalizedJs.replace(target, replacement);
}

function buildOfflineJsBundle(configText, collector) {
  const moduleSpecs = [
    ['state', path.join(SHARED_DIR, 'js', 'core', 'state.js'), ['createState']],
    ['navigator', path.join(SHARED_DIR, 'js', 'core', 'navigator.js'), ['createNavigator']],
    ['viewport', path.join(SHARED_DIR, 'js', 'core', 'viewport.js'), ['initViewport']],
    ['slideLoader', path.join(SHARED_DIR, 'js', 'loader', 'slide-loader.js'), ['loadSlides']],
    ['pointer', path.join(SHARED_DIR, 'js', 'ui', 'pointer.js'), ['initPointer']],
    ['kikiDemo', path.join(SHARED_DIR, 'js', 'ui', 'kiki-demo.js'), ['initKikiDemo']],
    ['hatTransition', path.join(SHARED_DIR, 'js', 'ui', 'hat-transition.js'), ['initHatTransition']],
    ['controls', path.join(SHARED_DIR, 'js', 'ui', 'controls.js'), ['initControls']],
  ];

  const parts = ['(function () {', "  'use strict';"];

  for (const [modName, modPath, exports] of moduleSpecs) {
    let raw = fs.readFileSync(modPath, 'utf8');
    if (modName === 'slideLoader') {
      raw = patchSlideLoaderForOffline(raw);
    }
    raw = rewriteJsAssets(raw, collector);
    const body = stripEsmSyntax(raw);
    const relLabel = path.relative(ROOT, modPath).replace(/\\/g, '/');
    parts.push(
      `\n  /* --- ${relLabel} --- */\n` +
        `  const __mod_${modName} = (function () {\n${body}\n    return { ${exports.join(', ')} };\n  })();`,
    );
  }

  const configBody = configText.trim().replace(/^\s*export\s+default\s+/, 'const deckConfig = ');

  parts.push(`
  /* --- Share Read-Only Deck Bootstrap --- */
  const { createState } = __mod_state;
  const { createNavigator } = __mod_navigator;
  const { initViewport } = __mod_viewport;
  const { loadSlides } = __mod_slideLoader;
  const { initPointer } = __mod_pointer;
  const { initKikiDemo } = __mod_kikiDemo;
  const { initHatTransition } = __mod_hatTransition;
  const { initControls } = __mod_controls;

  ${configBody}

  async function initShareDeck(config) {
    const stage = document.getElementById('deck-stage');
    const controlsMount = document.getElementById('deck-controls');
    if (!stage) throw new Error('Missing #deck-stage container.');
    if (config && config.title) document.title = config.title;

    try {
      const slides = await loadSlides({ container: stage, config });
      const queryMode = new URLSearchParams(window.location.search).get('mode');
      const resolvedMode =
        queryMode === 'doc' || queryMode === 'present'
          ? queryMode
          : config && config.defaultMode === 'doc'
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
        editor: null,
        hatTransition,
      });

      const editBtn = controlsMount && controlsMount.querySelector('[data-action="edit"]');
      if (editBtn) editBtn.remove();

      navigator.start();
      viewport.update();
      window.__TOE_SHARE_DECK__ = { state, navigator, viewport, pointer, kikiDemo, hatTransition, slides };
    } catch (error) {
      console.error('[ToeStudio Share Deck] Failed to initialize:', error);
      stage.innerHTML = \`<div class="deck-message"><strong>슬라이드 로드 실패</strong><span>\${error.message}</span></div>\`;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initShareDeck(deckConfig));
  } else {
    initShareDeck(deckConfig);
  }
})();`);

  return parts.join('\n');
}

function escapeScriptJson(obj) {
  return JSON.stringify(obj).replace(/<\//g, '<\\/');
}

function buildShareFolder() {
  const collector = new AssetCollector();
  const faviconRef = collector.register('../../shared/assets/favicon.png', DECK_DIR);

  const configText = fs.readFileSync(path.join(DECK_DIR, 'deck.config.js'), 'utf8');
  const slideFiles = parseDeckSlides(configText);

  const preloadedSlides = {};
  for (const relSlide of slideFiles) {
    const slidePath = path.join(DECK_DIR, relSlide);
    if (!fs.existsSync(slidePath)) {
      throw new Error(`Slide not found: ${slidePath}`);
    }
    const rawHtml = fs.readFileSync(slidePath, 'utf8');
    preloadedSlides[relSlide] = rewriteHtmlAssets(rawHtml, collector);
  }

  const inlinedCss = collectAndInlineCss(collector);
  const inlinedJs = buildOfflineJsBundle(configText, collector);

  const titleMatch = configText.match(/title\s*:\s*['"]([^'"]+)['"]/);
  const docTitle = titleMatch ? titleMatch[1] : 'Toe Studio Inc. | Project Beat 사업소개서';

  const htmlOutput = `<!DOCTYPE html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${docTitle}</title>
    <link rel="icon" type="image/png" href="${faviconRef}" />
    <style>
${inlinedCss}
    </style>
  </head>
  <body data-mode="present">
    <main class="deck-viewport">
      <div id="deck-stage" class="deck-stage" aria-live="polite"></div>
    </main>
    <nav id="deck-controls" class="deck-controls no-print"></nav>

    <script>
window.__PRELOADED_SLIDES__ = ${escapeScriptJson(preloadedSlides)};
    </script>
    <script>
${inlinedJs}
    </script>
  </body>
</html>
`;

  fs.rmSync(SHARE_DIR, { recursive: true, force: true });
  fs.mkdirSync(SHARE_ASSETS_DIR, { recursive: true });
  fs.writeFileSync(path.join(SHARE_DIR, 'index.html'), htmlOutput, 'utf8');

  const sortedAssets = Array.from(collector.byName.entries()).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, srcPath] of sortedAssets) {
    fs.copyFileSync(srcPath, path.join(SHARE_ASSETS_DIR, name));
  }

  const usageText = [
    'Toe Studio Inc. — Project Beat 사업소개서 (팀원 공유용 오프라인 인터랙티브 버전)',
    '==============================================================================',
    '1. 압축을 모두 푼 뒤 index.html 파일을 크롬(Chrome) 또는 엣지(Edge)로 더블클릭해 여세요.',
    '2. F 키로 전체화면 전환 후 방향키(←/→), 스페이스바 또는 화면 클릭으로 넘길 수 있습니다. (L: 레이저 포인터, D: 서류 모드)',
    '3. 9페이지에서 다음으로 넘기면 모자 워프 반전 연출이 재생되고, 14페이지 키키 전투 버튼·상단 5개 폴더 탭·목차 항목도 직접 클릭해 체험할 수 있습니다!',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(SHARE_DIR, '사용법.txt'), usageText, 'utf8');

  return {
    slideCount: slideFiles.length,
    assetNames: sortedAssets.map(([name]) => name),
  };
}

function buildZip() {
  if (fs.existsSync(ZIP_PATH)) {
    fs.unlinkSync(ZIP_PATH);
  }
  const psScript = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  '${SHARE_DIR.replace(/'/g, "''")}',
  '${ZIP_PATH.replace(/'/g, "''")}',
  [System.IO.Compression.CompressionLevel]::Optimal,
  $true,
  [System.Text.Encoding]::UTF8
)
`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], { stdio: 'inherit' });
  return fs.statSync(ZIP_PATH).size / (1024 * 1024);
}

fs.mkdirSync(DIST_DIR, { recursive: true });
const { slideCount, assetNames } = buildShareFolder();
const zipMb = buildZip();

console.log(
  JSON.stringify(
    {
      shareDir: SHARE_DIR,
      slidesBundled: slideCount,
      assetsCopied: assetNames.length,
      assets: assetNames,
      zipPath: ZIP_PATH,
      zipSizeMB: Number(zipMb.toFixed(2)),
    },
    null,
    2,
  ),
);
