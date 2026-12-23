import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const REPO_ROOT = path.resolve(process.env.PREVIEW_ROOT || process.cwd());
const PORT_START = Number(process.env.PREVIEW_PORT_START || 18080);
const PORT_END = Number(process.env.PREVIEW_PORT_END || 18099);
const DECK_PATH = process.env.PREVIEW_DECK_PATH || '/decks/2026-kosme-youth-loan/';
const NO_BROWSER = process.env.PREVIEW_NO_BROWSER === '1';

const DECK_DIR_RE = /^decks\/[a-zA-Z0-9_-]+$/;
const SLIDE_FILE_RE = /^[a-zA-Z0-9_-]+\.html$/;
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function isWithin(base, target) {
  const rel = path.relative(base, target);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function sendJson(res, status, payload) {
  const buf = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}

function formatNow() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function appendOwnerEditsLog(deckPath, slideFile, pageNumber, edits) {
  const clean = [];
  for (const item of edits) {
    if (!item || typeof item !== 'object') continue;
    const before = String(item.before ?? '').trim();
    const after = String(item.after ?? '').trim();
    if (before === after) continue;
    clean.push({ before, after });
  }
  if (clean.length === 0) return false;

  const logPath = path.resolve(deckPath, 'owner-edits.md');
  if (!isWithin(REPO_ROOT, logPath)) {
    throw new Error('Invalid log path');
  }

  let out = '';
  if (!fs.existsSync(logPath)) {
    out += '# 오너 인라인 수정 이력 (Owner Edits Log)\n';
    out += '> 브라우저 편집 모드(`Ctrl+S`)로 저장된 텍스트 수정 내역입니다.\n\n';
  }

  const pageLabel = pageNumber ? `${pageNumber}p` : 'slide';
  out += `## ${formatNow()} · ${pageLabel} (\`${slideFile}\`)\n\n`;
  clean.forEach(({ before, after }, idx) => {
    const bSingle = before.replace(/\r\n/g, '\n').replace(/\n/g, ' / ');
    const aSingle = after.replace(/\r\n/g, '\n').replace(/\n/g, ' / ');
    out += `${idx + 1}.\n- 이전: ${bSingle}\n- 수정: ${aSingle}\n\n`;
  });

  fs.appendFileSync(logPath, out, 'utf8');
  return true;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const rawUrl = req.url || '/';
    const rawPath = rawUrl.split('?')[0];

    if (req.method === 'GET' && rawPath === '/api/edit-health') {
      return sendJson(res, 200, { ok: true, runtime: 'node' });
    }

    if (req.method === 'POST' && rawPath === '/api/save-slide') {
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }

      const deckDir = String(body?.deckDir || '').trim();
      const slideFile = String(body?.slideFile || '').trim();
      const html = body?.html;
      const pageNumber = String(body?.pageNumber || '').trim();
      const edits = Array.isArray(body?.edits) ? body.edits : [];

      if (!DECK_DIR_RE.test(deckDir)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid deckDir' });
      }
      if (!SLIDE_FILE_RE.test(slideFile)) {
        return sendJson(res, 400, { ok: false, error: 'Invalid slideFile' });
      }
      if (typeof html !== 'string' || !html.includes('<section')) {
        return sendJson(res, 400, { ok: false, error: 'Invalid slide html' });
      }

      const deckPath = path.resolve(REPO_ROOT, deckDir);
      const slidesDir = path.resolve(deckPath, 'slides');
      const targetFile = path.resolve(slidesDir, slideFile);

      if (!isWithin(REPO_ROOT, deckPath) || !isWithin(slidesDir, targetFile)) {
        return sendJson(res, 403, { ok: false, error: 'Path outside workspace' });
      }
      if (!fs.existsSync(slidesDir) || !fs.statSync(slidesDir).isDirectory()) {
        return sendJson(res, 404, { ok: false, error: 'Deck slides directory not found' });
      }

      const normalizedHtml = html.replace(/\r\n/g, '\n').trimEnd() + '\n';
      fs.writeFileSync(targetFile, normalizedHtml, 'utf8');
      const logUpdated = appendOwnerEditsLog(deckPath, slideFile, pageNumber, edits);

      return sendJson(res, 200, {
        ok: true,
        savedFile: `${deckDir}/slides/${slideFile}`,
        editCount: edits.length,
        logUpdated,
      });
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Method Not Allowed');
    }

    let rel = decodeURIComponent(rawPath).replace(/^\/+/, '');
    if (rel === 'favicon.ico') {
      rel = 'shared/assets/favicon.png';
    }

    let fp = path.resolve(REPO_ROOT, rel);
    if (fp !== REPO_ROOT && !isWithin(REPO_ROOT, fp)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Forbidden');
    }

    if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) {
      if (!rawPath.endsWith('/')) {
        res.writeHead(302, { Location: rawPath + '/' });
        return res.end();
      }
      fp = path.join(fp, 'index.html');
    }

    if (!fs.existsSync(fp) || !fs.statSync(fp).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }

    const st = fs.statSync(fp);
    const ext = path.extname(fp).toLowerCase();
    const ct = MIME[ext] || 'application/octet-stream';
    const rng = req.headers.range;

    if (rng && rng.startsWith('bytes=')) {
      const parts = rng.slice(6).split(',')[0].trim().split('-');
      const start = Math.max(0, Number(parts[0]) || 0);
      const end = parts[1] ? Math.min(Number(parts[1]), st.size - 1) : st.size - 1;
      if (start > end || start >= st.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': ct,
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(fp, { start, end }).pipe(res);
    }

    res.writeHead(200, {
      'Content-Type': ct,
      'Content-Length': st.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(fp).pipe(res);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server Error: ' + err.message);
  }
});

let currentPort = PORT_START;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && currentPort < PORT_END) {
    currentPort += 1;
    server.listen(currentPort, '127.0.0.1');
    return;
  }
  console.error('[ERROR]', err.message);
  process.exit(1);
});

server.on('listening', () => {
  const openUrl = `http://localhost:${currentPort}${DECK_PATH}`;
  console.log(`[READY] ${openUrl}`);
  console.log(`[API]   http://127.0.0.1:${currentPort}/api/edit-health (inline edit autosave enabled)`);
  if (!NO_BROWSER && process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', openUrl], { detached: true, stdio: 'ignore' }).unref();
  }
});

server.listen(currentPort, '127.0.0.1');
