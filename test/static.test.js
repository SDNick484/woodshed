// Static files over the wire. node:http, not fetch: fetch unpacks gzip by itself and hides
// the headers and bytes these tests are about.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createApp } from '../src/app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALPHATAB = path.join(ROOT, 'node_modules/@coderline/alphatab/dist');
const CORE = '/vendor/alphatab/alphaTab.core.mjs';
const coreOnDisk = () => readFileSync(path.join(ALPHATAB, 'alphaTab.core.mjs'));

/**
 * A running app. With `files`, it serves those from a temporary directory instead of the
 * real mounts. `calls()` counts compressions.
 */
async function start(t, { files, gzip = async (buf) => gzipSync(buf) } = {}) {
  const tmp = mkdtempSync(path.join(tmpdir(), 'woodshed-static-'));
  const dir = path.join(tmp, 'www');
  let mounts;
  if (files) {
    mkdirSync(dir);
    for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), body);
    mounts = [['/', dir]];
  }
  let calls = 0;
  const app = createApp({
    dataDir: path.join(tmp, 'data'),
    env: {},
    mounts,
    gzip: (buf) => {
      calls += 1;
      return gzip(buf);
    },
  });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    app.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  const { port } = server.address();

  /** @returns {Promise<{ status: number, headers: object, body: Buffer }>} */
  const get = (p, { accept = 'gzip', method = 'GET' } = {}) =>
    new Promise((resolve, reject) => {
      const headers = accept === null ? {} : { 'Accept-Encoding': accept };
      http
        .request({ host: '127.0.0.1', port, path: p, method, headers, agent: false }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
          res.on('error', reject);
        })
        .on('error', reject)
        .end();
    });

  return { get, dir, calls: () => calls };
}

test('static: a script is sent compressed and unpacks to the file on disk', async (t) => {
  const { get } = await start(t);
  const res = await get(CORE);
  const disk = coreOnDisk();
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.equal(res.headers.vary, 'Accept-Encoding');
  assert.equal(Number(res.headers['content-length']), res.body.length);
  assert.equal(res.headers['cache-control'], 'public, max-age=604800');
  assert.ok(res.body.length < disk.length / 3, `${res.body.length} of ${disk.length}`);
  assert.ok(gunzipSync(res.body).equals(disk));
});

test('static: a client that does not accept gzip gets the plain file', async (t) => {
  const { get, calls } = await start(t);
  const disk = coreOnDisk();
  for (const accept of [null, '', 'identity', 'br', 'gzip;q=0', 'br, gzip; q=0.0', 'gzip;q=0, *', '*;q=0']) {
    const res = await get(CORE, { accept });
    assert.equal(res.headers['content-encoding'], undefined, String(accept));
    assert.equal(res.headers.vary, 'Accept-Encoding', String(accept));
    assert.equal(Number(res.headers['content-length']), disk.length, String(accept));
    assert.ok(res.body.equals(disk), String(accept));
  }
  assert.equal(calls(), 0);
});

test('static: the ways of accepting gzip', async (t) => {
  const { get } = await start(t, { files: { 'a.js': 'x'.repeat(5000) } });
  for (const accept of ['gzip', 'GZIP', 'x-gzip', 'br, gzip;q=0.5', 'gzip ; q=1.0', '*', 'br;q=1, *;q=0.1']) {
    const res = await get('/a.js', { accept });
    assert.equal(res.headers['content-encoding'], 'gzip', accept);
  }
});

test('static: a file is compressed once, and two requests at once share it', async (t) => {
  const { get, calls } = await start(t);
  const [a, b] = await Promise.all([get(CORE), get(CORE)]);
  assert.equal(calls(), 1);
  const c = await get(CORE);
  assert.equal(calls(), 1);
  assert.ok(a.body.equals(b.body) && a.body.equals(c.body));
});

test('static: a changed file is served fresh', async (t) => {
  const { get, dir, calls } = await start(t, { files: { 'a.js': 'one();\n' } });
  const file = path.join(dir, 'a.js');
  const text = async () => gunzipSync((await get('/a.js')).body).toString();
  assert.equal(await text(), 'one();\n');
  writeFileSync(file, 'three();\n'); // another size
  assert.equal(await text(), 'three();\n');
  writeFileSync(file, 'seven();\n'); // the same size, a later time
  utimesSync(file, new Date(), new Date(Date.now() + 60_000));
  assert.equal(await text(), 'seven();\n');
  assert.equal(calls(), 3);
});

test('static: text types and the sound font are compressed, pictures and fonts are not', async (t) => {
  const packed = ['a.html', 'a.js', 'a.mjs', 'a.css', 'a.json', 'a.svg', 'a.webmanifest', 'a.sf2'];
  const plain = ['a.png', 'a.jpg', 'a.webp', 'a.ico', 'a.woff', 'a.woff2', 'a.otf', 'a.eot', 'a.sf3'];
  const body = 'abc'.repeat(1000);
  const { get, calls } = await start(t, { files: Object.fromEntries([...packed, ...plain].map((n) => [n, body])) });
  for (const name of packed) {
    const res = await get(`/${name}`);
    assert.equal(res.headers['content-encoding'], 'gzip', name);
    assert.equal(res.headers.vary, 'Accept-Encoding', name);
    assert.equal(res.headers['cache-control'], 'no-cache', name);
  }
  assert.equal(calls(), packed.length);
  for (const name of plain) {
    const res = await get(`/${name}`);
    assert.equal(res.headers['content-encoding'], undefined, name);
    assert.equal(res.headers.vary, undefined, name);
    assert.equal(res.body.toString(), body, name);
  }
  assert.equal(calls(), packed.length);
});

test('static: HEAD gives the headers GET gives, and no body', async (t) => {
  const { get } = await start(t);
  const pick = ({ date, ...headers }) => headers;
  for (const accept of ['gzip', null]) {
    const head = await get(CORE, { accept, method: 'HEAD' });
    const full = await get(CORE, { accept });
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.deepEqual(pick(head.headers), pick(full.headers));
  }
});

test('static: when compression fails the file is sent as it is, and tried again', async (t) => {
  const body = 'x'.repeat(5000);
  const { get, calls } = await start(t, {
    files: { 'a.js': body },
    gzip: async () => {
      throw new Error('no memory');
    },
  });
  t.mock.method(console, 'error', () => {});
  for (let i = 0; i < 2; i += 1) {
    const res = await get('/a.js');
    assert.equal(res.status, 200);
    assert.equal(res.headers['content-encoding'], undefined);
    assert.equal(res.headers.vary, 'Accept-Encoding');
    assert.equal(res.body.toString(), body);
  }
  assert.equal(calls(), 2);
});

const asRoot = process.getuid?.() === 0 && 'root reads any file';

test('static: a file that cannot be read is an error, and the server keeps running', { skip: asRoot }, async (t) => {
  const { get, dir } = await start(t, { files: { 'a.js': 'secret();\n', 'a.png': 'png', 'b.js': 'ok();\n' } });
  t.mock.method(console, 'error', () => {});
  chmodSync(path.join(dir, 'a.js'), 0);
  chmodSync(path.join(dir, 'a.png'), 0);
  for (const name of ['a.js', 'a.png']) {
    for (const [accept, method] of [['gzip', 'GET'], [null, 'GET'], ['gzip', 'HEAD']]) {
      const res = await get(`/${name}`, { accept, method });
      assert.equal(res.status, 500, `${name} ${accept} ${method}`);
      assert.ok(!res.body.toString().includes(dir), 'the server path is not sent');
    }
  }
  assert.equal((await get('/b.js')).status, 200);
  chmodSync(path.join(dir, 'a.js'), 0o600);
  assert.equal((await get('/a.js')).status, 200);
});

// A regular file to stat() that opens and then fails on the first read (Linux).
test('static: a read that fails after opening is an error too', { skip: process.platform !== 'linux' && 'needs /proc' }, async (t) => {
  const { get, dir } = await start(t, { files: { 'b.js': 'ok();\n' } });
  t.mock.method(console, 'error', () => {});
  symlinkSync('/proc/self/mem', path.join(dir, 'mem.js'));
  assert.equal((await get('/mem.js')).status, 500);
  assert.equal((await get('/b.js')).status, 200);
});

test('static: the path traversal guard holds', async (t) => {
  const { get, calls } = await start(t);
  for (const p of ['/%2e%2e%2fpackage.json', '/vendor/alphatab/%2e%2e%2fpackage.json', '/..%2fsrc%2fapp.js']) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal(calls(), 0);
});

/** Every module a page imports up front, following `from '…'` and leaving `import()` alone. */
function modules(entry, seen = new Set()) {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const file = entry.startsWith('/vendor/alphatab/')
    ? path.join(ALPHATAB, entry.slice('/vendor/alphatab/'.length))
    : path.join(ROOT, 'public', entry);
  for (const [, spec] of readFileSync(file, 'utf8').matchAll(/^(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/gm)) {
    modules(path.posix.resolve(path.posix.dirname(entry), spec), seen);
  }
  return seen;
}

test('static: a first visit to a song page is under 2048 KB', async (t) => {
  const { get } = await start(t);
  const graph = modules('/views/song.js', modules('/app.js'));
  assert.ok(graph.has(CORE), 'the walk reaches alphaTab');
  const page = [
    '/',
    '/style.css',
    '/views/library.css',
    '/icon.svg',
    '/manifest.webmanifest',
    '/vendor/chordsheetjs/bundle.min.js',
    '/vendor/alphatab/font/Bravura.woff2',
    '/vendor/alphatab/soundfont/sonivox.sf2',
    ...graph,
  ];
  let total = 0;
  for (const p of page) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    total += res.body.length;
  }
  t.diagnostic(`${page.length} files, ${Math.round(total / 1024)} KB on the wire`);
  assert.ok(total < 2048 * 1024, `${Math.round(total / 1024)} KB`);
});
