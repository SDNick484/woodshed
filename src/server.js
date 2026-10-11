// Woodshed: a self-hosted guitar practice notebook.
// Plain node:http, no framework. Serves the JSON API, the static UI and the
// vendored alphaTab / ChordSheetJS browser bundles straight from node_modules.
import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, validateSong } from './db.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 8484);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = path.resolve(process.env.WOODSHED_DATA ?? path.join(ROOT, 'data'));

const store = openDb(DATA_DIR);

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
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.sf2': 'application/octet-stream',
  '.sf3': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
};

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
  });
  res.end(data);
}

async function readJson(req, limit = 1_000_000) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Payload too large'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api','songs',':id']
  if (parts[1] !== 'songs' || parts.length > 3) return sendJson(res, 404, { error: 'Not found' });

  if (parts.length === 2) {
    if (req.method === 'GET') return sendJson(res, 200, store.list(url.searchParams.get('q') ?? ''));
    if (req.method === 'POST') {
      const { song, error } = validateSong(await readJson(req));
      if (error) return sendJson(res, 400, { error });
      return sendJson(res, 201, store.create(song));
    }
    return sendJson(res, 405, { error: 'Method not allowed' });
  }

  const id = Number.parseInt(parts[2], 10);
  if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { error: 'Bad id' });

  if (req.method === 'GET') {
    const song = store.get(id);
    return song ? sendJson(res, 200, song) : sendJson(res, 404, { error: 'Not found' });
  }
  if (req.method === 'PUT') {
    const { song, error } = validateSong(await readJson(req));
    if (error) return sendJson(res, 400, { error });
    const updated = store.update(id, song);
    return updated ? sendJson(res, 200, updated) : sendJson(res, 404, { error: 'Not found' });
  }
  if (req.method === 'DELETE') {
    if (!store.remove(id)) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(204).end();
    return;
  }
  return sendJson(res, 405, { error: 'Method not allowed' });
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true });
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    serveStatic(req, res, url);
  } catch (err) {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`woodshed listening on http://${HOST}:${PORT} (data: ${DATA_DIR})`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
