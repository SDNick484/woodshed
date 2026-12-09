// Builds Woodshed's request handler: /healthz, /api/* through the route table, and
// static files (the UI plus the alphaTab and ChordSheetJS browser bundles straight
// from node_modules). Listening happens in server.js, so tests can run it on port 0.
import { createReadStream, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { PhotoStore } from './photos.js';
import { Router } from './router.js';
import { sendJson } from './http.js';
import * as songs from './routes/songs.js';
import * as lessons from './routes/lessons.js';
import * as sessions from './routes/sessions.js';
import * as routine from './routes/routine.js';
import * as coach from './routes/coach.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// URL prefix -> directory on disk
const STATIC_MOUNTS = [
  ['/vendor/alphatab/', path.join(ROOT, 'node_modules/@coderline/alphatab/dist')],
  ['/vendor/chordsheetjs/', path.join(ROOT, 'node_modules/chordsheetjs/lib')],
  ['/', path.join(ROOT, 'public')],
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.sf2': 'application/octet-stream',
  '.sf3': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
};

// The commit this code is: the first line of COMMIT beside src/ (ha-deploy writes it into each
// release; the installer writes it after a plain install), or null without one. Read on every
// request, never cached, so /healthz reports the release that is running.
function readCommit(file) {
  try {
    const line = readFileSync(file, 'utf8').split('\n', 1)[0].trim();
    return /^[0-9a-f]{40}$/.test(line) ? line : null;
  } catch {
    return null;
  }
}

function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  for (const [prefix, dir] of STATIC_MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    let rel = pathname.slice(prefix.length);
    if (rel === '' || rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) break; // path traversal guard
    let st;
    try {
      st = statSync(file);
    } catch {
      break;
    }
    if (!st.isFile()) break;
    const isVendor = prefix.startsWith('/vendor/');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': isVendor ? 'public, max-age=604800' : 'no-cache',
    });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).pipe(res);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
}

/**
 * @param {{ dataDir: string, env?: object, commitFile?: string }} opts
 * @returns {{ handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>,
 *   db: import('node:sqlite').DatabaseSync, close: () => void }}
 */
export function createApp({ dataDir, env = process.env, commitFile = path.join(ROOT, 'COMMIT') }) {
  const db = openDb(dataDir);
  const photos = new PhotoStore(dataDir);
  photos.sweepPending();
  const sweeper = setInterval(() => photos.sweepPending(), 3600 * 1000);
  sweeper.unref();

  const router = new Router();
  const deps = { db, photos, env };
  for (const area of [songs, lessons, sessions, routine, coach]) area.register(router, deps);

  async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    try {
      // No login, on every address: ha-deploy compares commit with the release it deployed, and
      // woodshed-mcp only needs the 200.
      if (url.pathname === '/healthz') {
        return sendJson(res, 200, { ok: true, status: 'ok', commit: readCommit(commitFile) });
      }
      if (url.pathname.startsWith('/api/')) {
        if (!(await router.handle(req, res, url))) sendJson(res, 404, { error: 'Not found' });
        return;
      }
      serveStatic(req, res, url);
    } catch (err) {
      const status = err.status ?? 500;
      if (status === 500) console.error(err);
      if (!res.headersSent) sendJson(res, status, { error: err.message });
    }
  }

  let closed = false;
  return {
    handler,
    db,
    close() {
      if (closed) return;
      closed = true;
      clearInterval(sweeper);
      db.close();
    },
  };
}
