import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Router } from '../src/router.js';
import { isDate, httpError } from '../src/http.js';
import { startApp } from './helpers.js';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** A minimal stand-in for ServerResponse that records what sendJson wrote. */
function fakeRes() {
  return {
    status: null,
    body: '',
    headersSent: false,
    writeHead(status) {
      this.status = status;
      this.headersSent = true;
      return this;
    },
    end(data = '') {
      this.body += data;
    },
    get json() {
      return this.body ? JSON.parse(this.body) : null;
    },
  };
}

const call = async (router, method, p) => {
  const res = fakeRes();
  const handled = await router.handle({ method }, res, new URL(p, 'http://x'));
  return { handled, res };
};

test('router: matches :id and passes params', async () => {
  const r = new Router();
  let seen;
  r.add('GET', '/api/x/:id', (ctx) => {
    seen = ctx;
    ctx.res.writeHead(200).end('{}');
  });
  const { handled } = await call(r, 'GET', '/api/x/7?a=1');
  assert.equal(handled, true);
  assert.equal(seen.params.id, 7);
  assert.equal(seen.query.get('a'), '1');
  assert.equal(typeof seen.body, 'function');
});

test('router: non-numeric id is 400', async () => {
  const r = new Router();
  r.add('GET', '/api/x/:id', () => assert.fail('should not be called'));
  for (const bad of ['abc', '0', '-1', '7abc', '1.5', '01', '9999999999999999']) {
    const { handled, res } = await call(r, 'GET', `/api/x/${bad}`);
    assert.equal(handled, true);
    assert.equal(res.status, 400, bad);
    assert.deepEqual(res.json, { error: 'Bad id' });
  }
});

test('router: wrong method is 405', async () => {
  const r = new Router();
  r.add('GET', '/api/x', () => assert.fail('should not be called'));
  const { handled, res } = await call(r, 'POST', '/api/x');
  assert.equal(handled, true);
  assert.equal(res.status, 405);
  assert.deepEqual(res.json, { error: 'Method not allowed' });
});

test('router: unknown path returns false', async () => {
  const r = new Router();
  r.add('GET', '/api/x/:id', () => assert.fail('should not be called'));
  assert.equal((await call(r, 'GET', '/api/y/1')).handled, false);
  assert.equal((await call(r, 'GET', '/api/x/1/more')).handled, false);
  assert.equal((await call(r, 'GET', '/api/x')).handled, false);
});

test('router: a literal segment wins over :id', async () => {
  const r = new Router();
  const hits = [];
  r.add('GET', '/api/x/:id', (ctx) => hits.push(['id', ctx.params.id]));
  r.add('GET', '/api/x/latest', () => hits.push(['latest']));
  await call(r, 'GET', '/api/x/latest');
  await call(r, 'GET', '/api/x/3');
  assert.deepEqual(hits, [['latest'], ['id', 3]]);
});

test('router: other params are passed as decoded strings', async () => {
  const r = new Router();
  let name;
  r.add('GET', '/api/photos/:name', (ctx) => (name = ctx.params.name));
  await call(r, 'GET', '/api/photos/a%20b.jpg');
  assert.equal(name, 'a b.jpg');
});

test('isDate accepts real calendar dates only', () => {
  assert.equal(isDate('2026-11-27'), true);
  assert.equal(isDate('2024-02-29'), true);
  assert.equal(isDate('2026-02-30'), false);
  assert.equal(isDate('2026-1-5'), false);
  assert.equal(isDate(''), false);
  assert.equal(isDate(null), false);
  assert.equal(isDate('2026-13-01'), false);
});

test('httpError carries a status', () => {
  const e = httpError(409, 'taken');
  assert.ok(e instanceof Error);
  assert.equal(e.status, 409);
  assert.equal(e.message, 'taken');
});

test('app: /healthz is ok, with no commit when there is no COMMIT file', async () => {
  const app = await startApp();
  try {
    const r = await app.request('GET', '/healthz');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, status: 'ok', commit: null });
  } finally {
    await app.close();
  }
});

test('app: /healthz reports the first line of COMMIT, read on every request', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'woodshed-commit-'));
  const commitFile = path.join(dir, 'COMMIT');
  const a = 'a'.repeat(40);
  const b = '0123456789abcdef0123456789abcdef01234567';
  writeFileSync(commitFile, `${a}\nSDNick484/woodshed\n`);
  const app = await startApp({ commitFile });
  try {
    assert.deepEqual((await app.request('GET', '/healthz')).json, { ok: true, status: 'ok', commit: a });
    // a deploy swaps the release under a running process only by restarting it, but the
    // contract is "read per request": a changed file shows up without a restart
    writeFileSync(commitFile, `${b}\nSDNick484/woodshed\n`);
    assert.equal((await app.request('GET', '/healthz')).json.commit, b);
    // anything that isn't a full SHA is no commit, not a wrong one
    writeFileSync(commitFile, 'not-a-sha\n');
    assert.equal((await app.request('GET', '/healthz')).json.commit, null);
  } finally {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('app: unknown API path is 404 JSON, bad JSON is 400', async () => {
  const app = await startApp();
  try {
    const r = await app.request('GET', '/api/nosuch');
    assert.equal(r.status, 404);
    assert.deepEqual(r.json, { error: 'Not found' });
    const bad = await app.request('POST', '/api/songs', '{not json');
    assert.equal(bad.status, 400);
    assert.deepEqual(bad.json, { error: 'Invalid JSON' });
  } finally {
    await app.close();
  }
});

test('app: existing songs API still works', async () => {
  const app = await startApp();
  try {
    const payload = {
      title: 'Test song',
      artist: 'Tester',
      sheet: '[G]Hello [C]world',
      bpm: 90,
      status: 'learning',
      notes: 'slow',
    };
    const created = await app.request('POST', '/api/songs', payload);
    assert.equal(created.status, 201);
    const id = created.json.id;
    assert.ok(Number.isInteger(id));
    assert.equal(created.json.title, 'Test song');
    assert.equal(created.json.sheet, '[G]Hello [C]world');
    assert.equal(created.json.tab, '');

    const got = await app.request('GET', `/api/songs/${id}`);
    assert.equal(got.status, 200);
    assert.equal(got.json.sheet, '[G]Hello [C]world');
    assert.equal(got.json.bpm, 90);

    const list = await app.request('GET', '/api/songs?q=Tester');
    assert.equal(list.status, 200);
    assert.deepEqual(list.json.map((s) => s.id), [id]);

    const put = await app.request('PUT', `/api/songs/${id}`, { ...payload, title: 'Renamed', bpm: 100 });
    assert.equal(put.status, 200);
    assert.equal(put.json.title, 'Renamed');
    assert.equal(put.json.bpm, 100);

    const del = await app.request('DELETE', `/api/songs/${id}`);
    assert.equal(del.status, 204);
    assert.equal((await app.request('GET', `/api/songs/${id}`)).status, 404);
    assert.equal((await app.request('DELETE', `/api/songs/${id}`)).status, 404);
    assert.equal((await app.request('GET', '/api/songs/abc')).status, 400);
    assert.equal((await app.request('PATCH', `/api/songs/${id}`)).status, 405);
  } finally {
    await app.close();
  }
});

test('app: config and static files are served', async () => {
  const app = await startApp();
  try {
    const cfg = await app.request('GET', '/api/config');
    assert.equal(cfg.status, 200);
    assert.equal(typeof cfg.json.scan, 'boolean');
    const res = await fetch(`${app.url}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    await res.text();
    const miss = await fetch(`${app.url}/nosuch.js`);
    assert.equal(miss.status, 404);
    await miss.text();
  } finally {
    await app.close();
  }
});
