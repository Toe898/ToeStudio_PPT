#!/usr/bin/env python3
"""ToeStudio PPT Local Preview & Safe Inline-Edit Server (127.0.0.1 only)."""

from __future__ import annotations

import datetime
import http.server
import json
import os
import posixpath
import re
import socketserver
import subprocess
import sys
import urllib.parse
from pathlib import Path

REPO_ROOT = Path(os.environ.get("PREVIEW_ROOT", os.getcwd())).resolve()
PORT_START = int(os.environ.get("PREVIEW_PORT_START", "18080"))
PORT_END = int(os.environ.get("PREVIEW_PORT_END", "18099"))
DECK_PATH = os.environ.get("PREVIEW_DECK_PATH", "/decks/2026-kosme-youth-loan/")
NO_BROWSER = os.environ.get("PREVIEW_NO_BROWSER", "0") == "1"

DECK_DIR_RE = re.compile(r"^decks/[a-zA-Z0-9_-]+$")
SLIDE_FILE_RE = re.compile(r"^[a-zA-Z0-9_-]+\.html$")
MAX_BODY_BYTES = 2 * 1024 * 1024

MIME_MAP = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".pdf": "application/pdf",
    ".txt": "text/plain; charset=utf-8",
    ".md": "text/markdown; charset=utf-8",
}


def is_within(base: Path, target: Path) -> bool:
    try:
        target.resolve().relative_to(base.resolve())
        return True
    except ValueError:
        return False


def append_owner_edits_log(deck_path: Path, slide_file: str, page_number: str, edits: list[dict]) -> bool:
    clean_edits = []
    for item in edits:
        if not isinstance(item, dict):
            continue
        before = str(item.get("before", "")).strip()
        after = str(item.get("after", "")).strip()
        if before == after:
            continue
        clean_edits.append((before, after))

    if not clean_edits:
        return False

    log_path = (deck_path / "owner-edits.md").resolve()
    if not is_within(REPO_ROOT, log_path):
        raise ValueError("Invalid log path")

    now_str = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    page_label = f"{page_number}p" if page_number else "slide"

    lines: list[str] = []
    if not log_path.exists():
        lines.append("# 오너 인라인 수정 이력 (Owner Edits Log)\n")
        lines.append("> 브라우저 편집 모드(`Ctrl+S`)로 저장된 텍스트 수정 내역입니다.\n\n")

    lines.append(f"## {now_str} · {page_label} (`{slide_file}`)\n\n")
    for idx, (before, after) in enumerate(clean_edits, start=1):
        b_single = before.replace("\r\n", "\n").replace("\n", " / ")
        a_single = after.replace("\r\n", "\n").replace("\n", " / ")
        lines.append(f"{idx}.\n")
        lines.append(f"- 이전: {b_single}\n")
        lines.append(f"- 수정: {a_single}\n\n")

    with log_path.open("a", encoding="utf-8", newline="\n") as fh:
        fh.write("".join(lines))
    return True


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class PreviewRequestHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        # Keep console output tidy while still reporting errors
        if args and len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            sys.stderr.write(f"[HTTP] {self.address_string()} - {fmt % args}\n")

    def _send_json(self, status: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _send_text(self, status: int, text: str) -> None:
        raw = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(raw)

    def do_HEAD(self) -> None:
        self._handle_get(head_only=True)

    def do_GET(self) -> None:
        self._handle_get(head_only=False)

    def _handle_get(self, head_only: bool = False) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        raw_path = parsed.path or "/"

        if raw_path == "/api/edit-health":
            self._send_json(200, {"ok": True, "runtime": "python"})
            return

        rel = urllib.parse.unquote(raw_path).lstrip("/")
        if rel == "favicon.ico":
            rel = "shared/assets/favicon.png"

        rel_norm = posixpath.normpath("/" + rel).lstrip("/")
        target = (REPO_ROOT / rel_norm).resolve() if rel_norm else REPO_ROOT

        if target != REPO_ROOT and not is_within(REPO_ROOT, target):
            self._send_text(403, "Forbidden")
            return

        if target.exists() and target.is_dir():
            if not raw_path.endswith("/"):
                self.send_response(302)
                self.send_header("Location", raw_path + "/")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            target = target / "index.html"

        if not target.exists() or not target.is_file():
            self._send_text(404, "Not Found")
            return

        file_size = target.stat().st_size
        ct = MIME_MAP.get(target.suffix.lower(), "application/octet-stream")
        range_hdr = self.headers.get("Range")

        if range_hdr and range_hdr.startswith("bytes="):
            spec = range_hdr[6:].split(",")[0].strip()
            parts = spec.split("-", 1)
            try:
                start = int(parts[0]) if parts[0] else 0
                end = int(parts[1]) if len(parts) > 1 and parts[1] else file_size - 1
            except ValueError:
                self._send_text(416, "Invalid Range")
                return
            start = max(0, start)
            end = min(file_size - 1, end)
            if start > end or start >= file_size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{file_size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            length = end - start + 1
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(length))
            self.send_header("Content-Type", ct)
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            if not head_only:
                with target.open("rb") as fh:
                    fh.seek(start)
                    remaining = length
                    while remaining > 0:
                        chunk = fh.read(min(65536, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
            return

        self.send_response(200)
        self.send_header("Content-Type", ct)
        self.send_header("Content-Length", str(file_size))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if not head_only:
            with target.open("rb") as fh:
                while True:
                    chunk = fh.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)

    def do_POST(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        if parsed.path != "/api/save-slide":
            self._send_json(404, {"ok": False, "error": "Not Found"})
            return

        try:
            content_len = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"ok": False, "error": "Invalid Content-Length"})
            return

        if content_len <= 0 or content_len > MAX_BODY_BYTES:
            self._send_json(400, {"ok": False, "error": "Payload size out of bounds"})
            return

        try:
            body_bytes = self.rfile.read(content_len)
            data = json.loads(body_bytes.decode("utf-8"))
        except Exception:
            self._send_json(400, {"ok": False, "error": "Invalid JSON body"})
            return

        deck_dir = str(data.get("deckDir", "")).strip()
        slide_file = str(data.get("slideFile", "")).strip()
        html = data.get("html")
        page_number = str(data.get("pageNumber", "")).strip()
        edits = data.get("edits", [])

        if not DECK_DIR_RE.match(deck_dir):
            self._send_json(400, {"ok": False, "error": "Invalid deckDir"})
            return
        if not SLIDE_FILE_RE.match(slide_file):
            self._send_json(400, {"ok": False, "error": "Invalid slideFile"})
            return
        if not isinstance(html, str) or "<section" not in html:
            self._send_json(400, {"ok": False, "error": "Invalid slide html"})
            return
        if not isinstance(edits, list):
            edits = []

        deck_path = (REPO_ROOT / deck_dir).resolve()
        slides_dir = (deck_path / "slides").resolve()
        target_file = (slides_dir / slide_file).resolve()

        if not is_within(REPO_ROOT, deck_path) or not is_within(slides_dir, target_file):
            self._send_json(403, {"ok": False, "error": "Path outside workspace"})
            return
        if not slides_dir.exists() or not slides_dir.is_dir():
            self._send_json(404, {"ok": False, "error": "Deck slides directory not found"})
            return

        try:
            normalized_html = html.replace("\r\n", "\n").rstrip() + "\n"
            target_file.write_text(normalized_html, encoding="utf-8", newline="\n")
            log_updated = append_owner_edits_log(deck_path, slide_file, page_number, edits)
        except Exception as exc:
            self._send_json(500, {"ok": False, "error": str(exc)})
            return

        self._send_json(
            200,
            {
                "ok": True,
                "savedFile": f"{deck_dir}/slides/{slide_file}",
                "editCount": len(edits),
                "logUpdated": log_updated,
            },
        )


def start_server() -> None:
    last_err: Exception | None = None
    for port in range(PORT_START, PORT_END + 1):
        try:
            httpd = ThreadingHTTPServer(("127.0.0.1", port), PreviewRequestHandler)
        except OSError as exc:
            last_err = exc
            continue

        open_url = f"http://localhost:{port}{DECK_PATH}"
        print(f"[READY] {open_url}", flush=True)
        print(f"[API]   http://127.0.0.1:{port}/api/edit-health (inline edit autosave enabled)", flush=True)

        if not NO_BROWSER and os.name == "nt":
            try:
                subprocess.Popen(
                    ["cmd", "/c", "start", "", open_url],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
            except Exception:
                pass

        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n[INFO] Server stopped.", flush=True)
        finally:
            httpd.server_close()
        return

    print(f"[ERROR] No free port in {PORT_START}-{PORT_END}: {last_err}", file=sys.stderr)
    sys.exit(1)


if __name__ == "__main__":
    start_server()
