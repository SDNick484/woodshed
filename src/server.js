// Woodshed: a self-hosted guitar practice notebook.
// Plain node:http, no framework. Serves the JSON API, the static UI and the
// vendored alphaTab / ChordSheetJS browser bundles straight from node_modules.
import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, validateSong } from './db.js';
import { PhotoStore } from './photos.js';
import { transcribe, scanEnabled, ScanError, MODEL } from './scan.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 8484);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = path.resolve(process.env.WOODSHED_DATA ?? path.join(ROOT, 'data'));

const store = openDb(DATA_DIR);
const photos = new PhotoStore(DATA_DIR);
photos.sweepPending();
setInterval(() => photos.sweepPending(), 3600 * 1000).unref();

const MAX_IMAGE_BYTES = 7_500_000; // stays under the API's 10 MB base64 limit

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

function sniffImageType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

// Works out which photo a saved song should point at, moving a freshly scanned
// photo out of "pending" if needed. Throws a 400 for an unknown photo.
function resolvePhoto(requested, current) {
  if (requested === undefined) return current ?? null;
  if (requested === null) return null;
  if (requested === current) return current;
  if (!photos.commit(requested)) throw Object.assign(new Error('photo not found; scan it again'), { status: 400 });
  return requested;
}

async function handleScan(req, res) {
  if (!scanEnabled()) {
    return sendJson(res, 503, { error: 'Scanning needs an Anthropic API key. Set ANTHROPIC_API_KEY on the server.' });
  }
  const { image, hint = 'auto' } = await readJson(req, 12_000_000);
  if (typeof image !== 'string' || !image) return sendJson(res, 400, { error: 'image is required (base64)' });
  const buf = Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64');
  if (buf.length > MAX_IMAGE_BYTES) return sendJson(res, 413, { error: 'Image is too large; keep it under 7 MB' });
  const mediaType = sniffImageType(buf);
  if (!mediaType) return sendJson(res, 400, { error: 'Send a JPEG, PNG or WebP photo' });

  const photo = photos.savePending(buf, mediaType);
  try {
    const result = await transcribe(buf.toString('base64'), mediaType, hint);
    console.log(
      `scan: ${result.draft.format} "${result.draft.title}" model=${result.model} ` +
        `tokens=${result.usage?.input_tokens ?? '?'}/${result.usage?.output_tokens ?? '?'}` +
        `${result.repaired ? ' (repaired)' : ''} errors=${result.errors.length} warnings=${result.warnings.length}`
    );
    return sendJson(res, 200, { ...result, photo });
  } catch (e) {
    photos.discardPending(photo);
    if (e instanceof ScanError) return sendJson(res, e.status, { error: e.message });
    throw e;
  }
}

function servePhoto(req, res, name) {
  const file = photos.locate(name);
  if (!file) return sendJson(res, 404, { error: 'Not found' });
  const st = statSync(file);
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'private, max-age=31536000, immutable',
  });
  createReadStream(file).pipe(res);
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', resource, id?]

  if (parts[1] === 'config' && parts.length === 2 && req.method === 'GET') {
    return sendJson(res, 200, { scan: scanEnabled(), model: scanEnabled() ? MODEL : null });
  }
  if (parts[1] === 'scan' && parts.length === 2) {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
    return handleScan(req, res);
  }
  if (parts[1] === 'photos' && parts.length === 3 && req.method === 'GET') {
    return servePhoto(req, res, parts[2]);
  }
  if (parts[1] !== 'songs' || parts.length > 3) return sendJson(res, 404, { error: 'Not found' });

  if (parts.length === 2) {
    if (req.method === 'GET') return sendJson(res, 200, store.list(url.searchParams.get('q') ?? ''));
    if (req.method === 'POST') {
      const { song, error } = validateSong(await readJson(req));
      if (error) return sendJson(res, 400, { error });
      song.photo = resolvePhoto(song.photo, null);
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
    const existing = store.get(id);
    if (!existing) return sendJson(res, 404, { error: 'Not found' });
    song.photo = resolvePhoto(song.photo, existing.photo);
    const updated = store.update(id, song);
    if (existing.photo && existing.photo !== updated.photo) photos.remove(existing.photo);
    return sendJson(res, 200, updated);
  }
  if (req.method === 'DELETE') {
    const existing = store.get(id);
    if (!existing || !store.remove(id)) return sendJson(res, 404, { error: 'Not found' });
    if (existing.photo) photos.remove(existing.photo);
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
