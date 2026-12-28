// Builds Woodshed's request handler: /healthz, /api/* through the route table, and
// static files (the UI plus the alphaTab and ChordSheetJS browser bundles straight
// from node_modules), gzipped when the browser accepts it. Listening happens in server.js, so
// tests can run it on port 0.
import { readFileSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { PhotoStore } from './photos.js';
import { Router } from './router.js';
import { httpError, sendJson } from './http.js';
import { acceptsGzip, GzipCache, isCompressible } from './gzip.js';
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

// A read error is reported without the server's path; the cause goes to the log.
const unreadable = (cause) => {
  throw Object.assign(httpError(500, 'Could not read the file'), { cause });
};

async function serveStatic(req, res, url, { mounts, cache }) {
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
  for (const [prefix, dir] of mounts) {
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
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': isVendor ? 'public, max-age=604800' : 'no-cache',
    };
    if (isCompressible(ext)) {
      headers.Vary = 'Accept-Encoding';
      if (acceptsGzip(req.headers['accept-encoding'])) {
        const body = await cache.get(file, st).catch(unreadable);
        if (body) {
          headers['Content-Encoding'] = 'gzip';
          headers['Content-Length'] = body.length;
          res.writeHead(200, headers);
          return void res.end(req.method === 'HEAD' ? undefined : body);
        }
      }
    }
    // Opened before the headers go out, so a file that cannot be read still gets an error.
    const handle = await open(file).catch(unreadable);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
      await handle.close();
      return void res.end();
    }
    // pipeline closes the file and drops the response when a read or the client fails.
    pipeline(handle.createReadStream(), res, (err) => {
      if (err && err.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(err);
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
}

/**
 * `mounts` and `gzip` are for tests.
 * @param {{ dataDir: string, env?: object, commitFile?: string,
 *   mounts?: [string, string][], gzip?: (data: Buffer) => Promise<Buffer> }} opts
 * @returns {{ handler: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>,
 *   db: import('node:sqlite').DatabaseSync, close: () => void }}
 */
export function createApp({
  dataDir,
  env = process.env,
  commitFile = path.join(ROOT, 'COMMIT'),
  mounts = STATIC_MOUNTS,
  gzip,
}) {
  const statics = { mounts, cache: new GzipCache(gzip) };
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
      await serveStatic(req, res, url, statics);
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
