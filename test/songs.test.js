// Songs, tags and config API with the v2 fields (spec 4.1.1, 4.6).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

let app;
before(async () => {
  app = await startApp();
});
after(() => app.close());

const song = (extra = {}) => ({ title: 'A song', artist: 'Someone', ...extra });
const post = async (body) => app.request('POST', '/api/songs', body);

test('create without a body gives format null and status queued', async () => {
  const r = await post(song({ format: 'chordpro', body: '   ' }));
  assert.equal(r.status, 201);
  assert.equal(r.json.format, null);
  assert.equal(r.json.body, '');
  assert.equal(r.json.status, 'queued');
  assert.deepEqual(r.json.tracks, []);
  assert.deepEqual(r.json.styles, []);
  assert.deepEqual(r.json.chords, []);
  assert.equal(r.json.tab_url, null);
  for (const k of ['id', 'title', 'artist', 'bpm', 'notes', 'photo', 'created_at', 'updated_at']) assert.ok(k in r.json, k);
});

test('a body without a format is 400', async () => {
  const r = await post(song({ body: '[G]la' }));
  assert.equal(r.status, 400);
  assert.match(r.json.error, /format/);
  const bad = await post(song({ body: '[G]la', format: 'pdf' }));
  assert.equal(bad.status, 400);
});

test('unknown status is 400; every new status is accepted', async () => {
  assert.equal((await post(song({ status: 'practicing' }))).status, 400);
  for (const status of ['queued', 'bring_to_lesson', 'learning', 'playable', 'mastered']) {
    assert.equal((await post(song({ status }))).json.status, status);
  }
});

test("chords: 'Em Hm' is 400 naming Hm", async () => {
  const r = await post(song({ chords: 'Em Hm' }));
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'chords not recognised: Hm');
  const two = await post(song({ chords: ['Hm', 'Em', 'X7'] }));
  assert.equal(two.json.error, 'chords not recognised: Hm, X7');
  const ok = await post(song({ chords: 'Em, C  G D' }));
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.json.chords, ['Em', 'C', 'G', 'D']);
  const many = await post(song({ chords: Array(25).fill('C').join(' ') }));
  assert.equal(many.status, 400);
  assert.equal((await post(song({ chords: 7 }))).status, 400);
});

test('tab_url must be an https link', async () => {
  assert.equal((await post(song({ tab_url: 'http://example.com/tab' }))).status, 400);
  assert.equal((await post(song({ tab_url: 'not a url' }))).status, 400);
  assert.equal((await post(song({ tab_url: 'javascript:alert(1)' }))).status, 400);
  assert.equal((await post(song({ tab_url: `https://example.com/${'x'.repeat(2000)}` }))).status, 400);
  assert.equal((await post(song({ tab_url: '' }))).json.tab_url, null);
  const ok = await post(song({ tab_url: ' https://www.songsterr.com/a/wsa/x-tab-s27 ' }));
  assert.equal(ok.status, 201);
  assert.equal(ok.json.tab_url, 'https://www.songsterr.com/a/wsa/x-tab-s27');
});

test('tags are trimmed, deduplicated and reuse existing spelling', async () => {
  const r = await post(song({ title: 'Tagged', tracks: [' power chords ', 'Power Chords', ''], styles: ['seattle rock', 'grunge-ish'] }));
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.tracks, ['power chords']);
  assert.deepEqual(r.json.styles, ['Seattle rock', 'grunge-ish']);
  // A new tag's first spelling sticks too.
  const again = await post(song({ title: 'Tagged 2', styles: ['GRUNGE-ISH'] }));
  assert.deepEqual(again.json.styles, ['grunge-ish']);

  assert.equal((await post(song({ tracks: 'open chords' }))).status, 400);
  assert.equal((await post(song({ tracks: ['x'.repeat(41)] }))).status, 400);
  assert.equal((await post(song({ styles: Array.from({ length: 11 }, (_, i) => `s${i}`) }))).status, 400);
  assert.equal((await post(song({ styles: [3] }))).status, 400);
});

test('filters by status, track and style', async () => {
  const a = (await post(song({ title: 'Filter A', status: 'mastered', tracks: ['stretch'], styles: ['jangle rock'] }))).json;
  const b = (await post(song({ title: 'Filter B', status: 'mastered', tracks: ['stretch'] }))).json;
  const ids = async (qs) => (await app.request('GET', `/api/songs?${qs}`)).json.map((s) => s.id).sort((x, y) => x - y);

  const mastered = await ids('status=mastered');
  assert.ok(mastered.includes(a.id) && mastered.includes(b.id));
  assert.deepEqual(await ids('status=mastered&track=STRETCH'), [a.id, b.id].sort((x, y) => x - y));
  assert.deepEqual(await ids('status=mastered&style=Jangle%20Rock'), [a.id]);
  assert.deepEqual(await ids('q=Filter%20B&track=stretch'), [b.id]);
  assert.equal((await app.request('GET', '/api/songs?status=nope')).status, 400);

  // The seed queue is in the library.
  const zombie = (await app.request('GET', '/api/songs?q=zombie&track=open%20chords&style=alternative')).json;
  assert.equal(zombie.length, 1);
  const item = zombie[0];
  assert.equal(item.title, 'Zombie');
  assert.deepEqual(item.chords, ['Em', 'C', 'G', 'D']);
  assert.equal(item.has_body, false);
  assert.equal(item.has_photo, false);
  assert.ok(!('body' in item));
  for (const k of ['id', 'title', 'artist', 'status', 'tracks', 'styles', 'chords', 'tab_url', 'format', 'bpm', 'notes', 'photo', 'created_at', 'updated_at']) {
    assert.ok(k in item, k);
  }
  const practice = (await app.request('GET', '/api/songs?q=Practice')).json;
  assert.ok(practice.length >= 3 && practice.every((s) => s.has_body === true));
});

test('/api/tags includes defaults and new tags', async () => {
  await post(song({ title: 'New tags', tracks: ['Travis picking'], styles: ['blues'] }));
  const { status, json } = await app.request('GET', '/api/tags');
  assert.equal(status, 200);
  for (const t of ['open chords', 'power chords', 'fingerpicking', 'stretch', 'Travis picking']) assert.ok(json.tracks.includes(t), t);
  for (const t of ['Seattle rock', 'Americana/folk', 'jangle rock', 'Alternative', 'blues']) assert.ok(json.styles.includes(t), t);
  const lower = json.styles.map((s) => s.toLowerCase());
  assert.equal(new Set(lower).size, lower.length, 'no case duplicates');
  assert.deepEqual(json.styles, [...json.styles].sort((x, y) => x.localeCompare(y, undefined, { sensitivity: 'base' })));
});

test('PUT replaces the given fields and keeps omitted tag, chord and link fields', async () => {
  const created = (await post(song({ title: 'Keep', tracks: ['stretch'], styles: ['blues'], chords: 'Em', tab_url: 'https://example.com/t' }))).json;
  const plain = await app.request('PUT', `/api/songs/${created.id}`, { title: 'Keep 2', status: 'learning' });
  assert.equal(plain.status, 200);
  assert.equal(plain.json.title, 'Keep 2');
  assert.deepEqual(plain.json.tracks, ['stretch']);
  assert.deepEqual(plain.json.styles, ['blues']);
  assert.deepEqual(plain.json.chords, ['Em']);
  assert.equal(plain.json.tab_url, 'https://example.com/t');

  const cleared = await app.request('PUT', `/api/songs/${created.id}`, { title: 'Keep 3', tracks: [], styles: [], chords: '', tab_url: '' });
  assert.deepEqual(cleared.json.tracks, []);
  assert.deepEqual(cleared.json.styles, []);
  assert.deepEqual(cleared.json.chords, []);
  assert.equal(cleared.json.tab_url, null);
  assert.equal((await app.request('PUT', '/api/songs/999999', { title: 'x' })).status, 404);
});

test('/api/config.lessonDay comes from WOODSHED_LESSON_DAY', async () => {
  const unset = await app.request('GET', '/api/config');
  assert.equal(unset.json.lessonDay, null);
  const other = await startApp({ env: { WOODSHED_LESSON_DAY: 'tue' } });
  try {
    const cfg = await other.request('GET', '/api/config');
    assert.equal(cfg.json.lessonDay, 2);
    assert.equal(typeof cfg.json.scan, 'boolean');
  } finally {
    await other.close();
  }
});

test('deleting a song removes its tags', async () => {
  const created = (await post(song({ title: 'Doomed', tracks: ['only-here'] }))).json;
  assert.ok((await app.request('GET', '/api/tags')).json.tracks.includes('only-here'));
  assert.equal((await app.request('DELETE', `/api/songs/${created.id}`)).status, 204);
  assert.equal(app.app.db.prepare('SELECT count(*) AS n FROM song_tags WHERE song_id = ?').get(created.id).n, 0);
  assert.ok(!(await app.request('GET', '/api/tags')).json.tracks.includes('only-here'));
});
