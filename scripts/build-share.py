#!/usr/bin/env python3
"""
Build offline team-shareable outputs for Toe Studio PPT:
  1. dist/ToeStudio_PPT_Share/         (zero-install file:// interactive bundle + assets + 사용법.txt)
  2. dist/ToeStudio_PPT_Share.zip      (single archive ready to share)
  3. dist/ToeStudio_PPT_26p.pdf        (exact 26-page 1280x720 high-res PDF for mobile/KakaoTalk)
"""

from __future__ import annotations

import functools
import http.server
import json
import os
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path
from typing import Dict, List, Tuple

ROOT = Path(__file__).resolve().parent.parent
DECK_DIR = ROOT / "decks" / "2026-kosme-youth-loan"
SHARED_DIR = ROOT / "shared"
DIST_DIR = ROOT / "dist"
SHARE_DIR = DIST_DIR / "ToeStudio_PPT_Share"
SHARE_ASSETS_DIR = SHARE_DIR / "assets"
ZIP_PATH = DIST_DIR / "ToeStudio_PPT_Share.zip"
PDF_PATH = DIST_DIR / "ToeStudio_PPT_26p.pdf"

CHROME_CANDIDATES = [
    Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"),
    Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    Path(r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"),
]


class AssetCollector:
    """Tracks every actually referenced local asset and rewrites paths to ./assets/<name>."""

    def __init__(self) -> None:
        self.by_name: Dict[str, Path] = {}

    def register(self, raw_ref: str, base_dir: Path) -> str:
        ref = raw_ref.strip()
        if (
            not ref
            or ref.startswith(("http://", "https://", "data:", "#", "mailto:", "tel:", "javascript:"))
        ):
            return raw_ref

        clean_ref = ref.split("?", 1)[0].split("#", 1)[0]
        resolved = (base_dir / clean_ref).resolve()
        if not resolved.is_file():
            # Fallback lookup inside deck assets or shared assets by basename
            basename = Path(clean_ref).name
            for candidate in (DECK_DIR / "assets" / basename, SHARED_DIR / "assets" / basename):
                if candidate.is_file():
                    resolved = candidate.resolve()
                    break
            else:
                raise FileNotFoundError(f"Referenced asset not found: {raw_ref} (base={base_dir})")

        name = resolved.name
        if name in self.by_name and self.by_name[name] != resolved:
            raise ValueError(f"Asset filename collision: {name} -> {self.by_name[name]} vs {resolved}")
        self.by_name[name] = resolved
        return f"./assets/{name}"


def parse_deck_slides(config_text: str) -> List[str]:
    match = re.search(r"slides\s*:\s*\[(.*?)\]", config_text, re.DOTALL)
    if not match:
        raise ValueError("Could not parse slides array from deck.config.js")
    return re.findall(r"['\"]([^'\"]+\.html)['\"]", match.group(1))


def rewrite_css_urls(css_text: str, css_file: Path, collector: AssetCollector) -> str:
    url_pattern = re.compile(r"url\(\s*(['\"]?)([^)'\"]+)\1\s*\)")

    def _replace(match: re.Match[str]) -> str:
        quote = match.group(1) or "'"
        raw_ref = match.group(2).strip()
        if raw_ref.startswith(("http://", "https://", "data:", "#")):
            return match.group(0)
        new_ref = collector.register(raw_ref, css_file.parent)
        return f"url({quote}{new_ref}{quote})"

    return url_pattern.sub(_replace, css_text)


def collect_and_inline_css(collector: AssetCollector) -> str:
    index_css = SHARED_DIR / "css" / "index.css"
    index_text = index_css.read_text(encoding="utf-8")
    imported_rel = re.findall(r"@import\s+url\(['\"]([^'\"]+)['\"]\)\s*;", index_text)

    css_files: List[Path] = []
    for rel in imported_rel:
        target = (index_css.parent / rel).resolve()
        if target.name == "editor.css":
            continue
        css_files.append(target)
    css_files.append((DECK_DIR / "deck.css").resolve())

    external_imports: List[str] = []
    blocks: List[str] = []

    import_line_re = re.compile(r"^@import\s+url\((['\"])(https?://[^'\"]+)\1\)\s*;\s*$", re.MULTILINE)

    for css_file in css_files:
        raw = css_file.read_text(encoding="utf-8")
        for m in import_line_re.finditer(raw):
            stmt = m.group(0).strip()
            if stmt not in external_imports:
                external_imports.append(stmt)
        stripped = import_line_re.sub("", raw)
        rewritten = rewrite_css_urls(stripped, css_file, collector)
        rel_label = css_file.relative_to(ROOT).as_posix()
        blocks.append(f"/* === {rel_label} === */\n{rewritten.strip()}")

    share_override_css = """
/* === Share Build Read-Only Overrides === */
.deck-controls__btn[data-action="edit"] {
  display: none !important;
}
""".strip()
    blocks.append(share_override_css)

    header = "\n".join(external_imports)
    body = "\n\n".join(blocks)
    return f"{header}\n\n{body}" if header else body


def rewrite_html_assets(html_text: str, collector: AssetCollector) -> str:
    attr_re = re.compile(r"""(\b(?:src|poster|href)\s*=\s*)(["'])([^"']+)\2""")

    def _replace_attr(match: re.Match[str]) -> str:
        prefix, quote, val = match.group(1), match.group(2), match.group(3)
        if val.startswith(("http://", "https://", "data:", "#", "mailto:", "tel:")):
            return match.group(0)
        if "assets/" not in val:
            return match.group(0)
        new_ref = collector.register(val, DECK_DIR)
        return f"{prefix}{quote}{new_ref}{quote}"

    updated = attr_re.sub(_replace_attr, html_text)

    url_re = re.compile(r"url\(\s*(['\"]?)([^)'\"]+)\1\s*\)")

    def _replace_url(match: re.Match[str]) -> str:
        quote = match.group(1) or "'"
        val = match.group(2).strip()
        if val.startswith(("http://", "https://", "data:", "#")) or "assets/" not in val:
            return match.group(0)
        new_ref = collector.register(val, DECK_DIR)
        return f"url({quote}{new_ref}{quote})"

    return url_re.sub(_replace_url, updated)


def strip_esm_syntax(js_text: str) -> str:
    # Remove single-line and multi-line import statements
    text = re.sub(r"^\s*import\s+[\s\S]*?from\s+['\"][^'\"]+['\"]\s*;\s*$", "", js_text, flags=re.MULTILINE)
    # Remove `export ` prefix on function/const/let/var declarations
    text = re.sub(r"^\s*export\s+(async\s+function|function|const|let|var)\b", r"\1", text, flags=re.MULTILINE)
    return text.strip()


def rewrite_js_assets(js_text: str, collector: AssetCollector) -> str:
    asset_str_re = re.compile(r"""(['"])((?:\.\./|\./)*?(?:shared/)?assets/[^'"\s]+)\1""")

    def _replace(match: re.Match[str]) -> str:
        quote, ref = match.group(1), match.group(2)
        new_ref = collector.register(ref, DECK_DIR)
        return f"{quote}{new_ref}{quote}"

    return asset_str_re.sub(_replace, js_text)


def patch_slide_loader_for_offline(js_text: str) -> str:
    target = """  const fetchedHtmlList = await Promise.all(
    slideFiles.map(async (filePath) => {
      const response = await fetch(filePath, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`슬라이드 로드 오류 (${response.status}): ${filePath}`);
      }
      return { filePath, html: await response.text() };
    }),
  );"""

    replacement = """  const preloaded = window.__PRELOADED_SLIDES__ || null;
  const fetchedHtmlList = await Promise.all(
    slideFiles.map(async (filePath) => {
      if (preloaded && Object.prototype.hasOwnProperty.call(preloaded, filePath)) {
        return { filePath, html: preloaded[filePath] };
      }
      const response = await fetch(filePath, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`슬라이드 로드 오류 (${response.status}): ${filePath}`);
      }
      return { filePath, html: await response.text() };
    }),
  );"""

    if target not in js_text:
        raise RuntimeError("slide-loader.js fetch block changed; cannot patch for offline preloaded slides")
    return js_text.replace(target, replacement, 1)


def build_offline_js_bundle(config_text: str, collector: AssetCollector) -> str:
    module_specs: List[Tuple[str, Path, List[str]]] = [
        ("state", SHARED_DIR / "js" / "core" / "state.js", ["createState"]),
        ("navigator", SHARED_DIR / "js" / "core" / "navigator.js", ["createNavigator"]),
        ("viewport", SHARED_DIR / "js" / "core" / "viewport.js", ["initViewport"]),
        ("slideLoader", SHARED_DIR / "js" / "loader" / "slide-loader.js", ["loadSlides"]),
        ("pointer", SHARED_DIR / "js" / "ui" / "pointer.js", ["initPointer"]),
        ("kikiDemo", SHARED_DIR / "js" / "ui" / "kiki-demo.js", ["initKikiDemo"]),
        ("hatTransition", SHARED_DIR / "js" / "ui" / "hat-transition.js", ["initHatTransition"]),
        ("controls", SHARED_DIR / "js" / "ui" / "controls.js", ["initControls"]),
    ]

    parts: List[str] = ["(function () {", "  'use strict';"]

    for mod_name, mod_path, exports in module_specs:
        raw = mod_path.read_text(encoding="utf-8")
        if mod_name == "slideLoader":
            raw = patch_slide_loader_for_offline(raw)
        raw = rewrite_js_assets(raw, collector)
        body = strip_esm_syntax(raw)
        export_obj = ", ".join(exports)
        parts.append(
            f"\n  /* --- {mod_path.relative_to(ROOT).as_posix()} --- */\n"
            f"  const __mod_{mod_name} = (function () {{\n{body}\n    return {{ {export_obj} }};\n  }})();"
        )

    config_body = re.sub(r"^\s*export\s+default\s+", "const deckConfig = ", config_text.strip())

    bootstrap = f"""
  /* --- Share Read-Only Deck Bootstrap --- */
  const {{ createState }} = __mod_state;
  const {{ createNavigator }} = __mod_navigator;
  const {{ initViewport }} = __mod_viewport;
  const {{ loadSlides }} = __mod_slideLoader;
  const {{ initPointer }} = __mod_pointer;
  const {{ initKikiDemo }} = __mod_kikiDemo;
  const {{ initHatTransition }} = __mod_hatTransition;
  const {{ initControls }} = __mod_controls;

  {config_body}

  async function initShareDeck(config) {{
    const stage = document.getElementById('deck-stage');
    const controlsMount = document.getElementById('deck-controls');
    if (!stage) throw new Error('Missing #deck-stage container.');
    if (config && config.title) document.title = config.title;

    try {{
      const slides = await loadSlides({{ container: stage, config }});
      const queryMode = new URLSearchParams(window.location.search).get('mode');
      const resolvedMode =
        queryMode === 'doc' || queryMode === 'present'
          ? queryMode
          : config && config.defaultMode === 'doc'
            ? 'doc'
            : 'present';

      const state = createState({{
        slideIndex: 0,
        stepIndex: 0,
        mode: resolvedMode,
        totalSlides: slides.length,
      }});

      const viewportEl = stage.closest('.deck-viewport') || stage.parentElement;
      const navigator = createNavigator({{ state, slides }});
      const viewport = initViewport({{ stage, state }});
      const pointer = initPointer({{ stage, viewportEl, defaultEnabled: true }});
      const kikiDemo = initKikiDemo({{ state, slides }});
      const hatTransition = initHatTransition({{ state, navigator, slides, stage }});

      initControls({{
        container: controlsMount,
        stage,
        viewportEl,
        state,
        navigator,
        viewport,
        pointer,
        editor: null,
        hatTransition,
      }});

      // Remove edit button cleanly in share-only viewing bundle
      const editBtn = controlsMount && controlsMount.querySelector('[data-action="edit"]');
      if (editBtn) editBtn.remove();

      navigator.start();
      viewport.update();
      window.__TOE_SHARE_DECK__ = {{ state, navigator, viewport, pointer, kikiDemo, hatTransition, slides }};
    }} catch (error) {{
      console.error('[ToeStudio Share Deck] Failed to initialize:', error);
      stage.innerHTML = `<div class="deck-message"><strong>슬라이드 로드 실패</strong><span>${{error.message}}</span></div>`;
    }}
  }}

  if (document.readyState === 'loading') {{
    document.addEventListener('DOMContentLoaded', () => initShareDeck(deckConfig));
  }} else {{
    initShareDeck(deckConfig);
  }}
}})();
"""
    parts.append(bootstrap)
    return "\n".join(parts)


def escape_script_json(obj: object) -> str:
    # Prevent </script> inside serialized HTML from prematurely closing inline script tag
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")


def build_share_folder() -> Tuple[int, int]:
    collector = AssetCollector()

    # Register favicon explicitly
    favicon_ref = collector.register("../../shared/assets/favicon.png", DECK_DIR)

    config_text = (DECK_DIR / "deck.config.js").read_text(encoding="utf-8")
    slide_files = parse_deck_slides(config_text)

    preloaded_slides: Dict[str, str] = {}
    for rel_slide in slide_files:
        slide_path = DECK_DIR / rel_slide
        if not slide_path.is_file():
            raise FileNotFoundError(f"Slide not found: {slide_path}")
        raw_html = slide_path.read_text(encoding="utf-8")
        preloaded_slides[rel_slide] = rewrite_html_assets(raw_html, collector)

    inlined_css = collect_and_inline_css(collector)
    inlined_js = build_offline_js_bundle(config_text, collector)

    # Extract title from deck.config.js
    title_match = re.search(r"title\s*:\s*['\"]([^'\"]+)['\"]", config_text)
    doc_title = title_match.group(1) if title_match else "Toe Studio Inc. | Project Beat 사업소개서"

    html_output = f"""<!DOCTYPE html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{doc_title}</title>
    <link rel="icon" type="image/png" href="{favicon_ref}" />
    <style>
{inlined_css}
    </style>
  </head>
  <body data-mode="present">
    <main class="deck-viewport">
      <div id="deck-stage" class="deck-stage" aria-live="polite"></div>
    </main>
    <nav id="deck-controls" class="deck-controls no-print"></nav>

    <script>
window.__PRELOADED_SLIDES__ = {escape_script_json(preloaded_slides)};
    </script>
    <script>
{inlined_js}
    </script>
  </body>
</html>
"""

    if SHARE_DIR.exists():
        shutil.rmtree(SHARE_DIR)
    SHARE_ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    (SHARE_DIR / "index.html").write_text(html_output, encoding="utf-8")

    for name, src_path in sorted(collector.by_name.items()):
        shutil.copy2(src_path, SHARE_ASSETS_DIR / name)

    usage_text = (
        "Toe Studio Inc. — Project Beat 사업소개서 (팀원 공유용 오프라인 인터랙티브 버전)\n"
        "==============================================================================\n"
        "1. 압축을 모두 푼 뒤 index.html 파일을 크롬(Chrome) 또는 엣지(Edge)로 더블클릭해 여세요.\n"
        "2. F 키로 전체화면 전환 후 방향키(←/→), 스페이스바 또는 화면 클릭으로 넘길 수 있습니다. (L: 레이저 포인터, D: 서류 모드)\n"
        "3. 9페이지에서 다음으로 넘기면 모자 워프 반전 연출이 재생되고, 14페이지 키키 전투 버튼·상단 5개 폴더 탭·목차 항목도 직접 클릭해 체험할 수 있습니다!\n"
    )
    (SHARE_DIR / "사용법.txt").write_text(usage_text, encoding="utf-8")

    return len(slide_files), len(collector.by_name)


def build_zip() -> float:
    if ZIP_PATH.exists():
        ZIP_PATH.unlink()

    with zipfile.ZipFile(ZIP_PATH, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for file_path in sorted(SHARE_DIR.rglob("*")):
            if file_path.is_file():
                arcname = Path(SHARE_DIR.name) / file_path.relative_to(SHARE_DIR)
                zf.write(file_path, arcname.as_posix())

    return ZIP_PATH.stat().st_size / (1024 * 1024)


def find_chrome() -> Path:
    for p in CHROME_CANDIDATES:
        if p.is_file():
            return p
    raise FileNotFoundError("Chrome/Edge executable not found for PDF export")


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:
        pass


def count_pdf_pages(pdf_bytes: bytes) -> int:
    # Standard reliable PDF page count regex: matches `/Type /Page` but excludes `/Type /Pages`
    return len(re.findall(rb"/Type\s*/Page(?![A-Za-z0-9_])", pdf_bytes))


def build_pdf() -> Tuple[int, float]:
    chrome = find_chrome()
    handler = functools.partial(QuietHandler, directory=str(ROOT))

    class ReusableTCPServer(socketserver.TCPServer):
        allow_reuse_address = True

    httpd = ReusableTCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    profile_dir = Path(tempfile.mkdtemp(prefix="toe_pdf_profile_"))
    try:
        if PDF_PATH.exists():
            PDF_PATH.unlink()

        url = f"http://127.0.0.1:{port}/decks/2026-kosme-youth-loan/index.html?mode=doc"
        cmd = [
            str(chrome),
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--run-all-compositor-stages-before-draw",
            "--virtual-time-budget=10000",
            "--no-pdf-header-footer",
            f"--user-data-dir={profile_dir}",
            f"--print-to-pdf={PDF_PATH}",
            url,
        ]
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=90)
        if result.returncode != 0 or not PDF_PATH.is_file():
            raise RuntimeError(f"Chrome PDF export failed (rc={result.returncode}): {result.stderr}")

        pdf_bytes = PDF_PATH.read_bytes()
        pages = count_pdf_pages(pdf_bytes)
        size_mb = len(pdf_bytes) / (1024 * 1024)
        return pages, size_mb
    finally:
        httpd.shutdown()
        httpd.server_close()
        time.sleep(0.2)
        shutil.rmtree(profile_dir, ignore_errors=True)


def main() -> int:
    with_pdf = "--with-pdf" in sys.argv[1:]
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    slide_count, asset_count = build_share_folder()
    zip_mb = build_zip()

    summary = {
        "shareDir": str(SHARE_DIR),
        "slidesBundled": slide_count,
        "assetsCopied": asset_count,
        "zipPath": str(ZIP_PATH),
        "zipSizeMB": round(zip_mb, 2),
    }

    if with_pdf:
        pdf_pages, pdf_mb = build_pdf()
        summary["pdfPath"] = str(PDF_PATH)
        summary["pdfPages"] = pdf_pages
        summary["pdfSizeMB"] = round(pdf_mb, 2)
        if pdf_pages != slide_count:
            print(json.dumps(summary, ensure_ascii=False, indent=2))
            print(f"WARNING: Expected {slide_count} PDF pages, got {pdf_pages}", file=sys.stderr)
            return 1

    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
