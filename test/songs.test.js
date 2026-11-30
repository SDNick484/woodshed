// Songs, tags and config API: the v2 fields (spec 4.1.1, 4.6) and v3's tab and sheet parts.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { startApp } from './helpers.js';
import { PhotoStore } from '../src/photos.js';

let app;
before(async () => {
  app = await startApp();
});
after(() => app.close());

const song = (extra = {}) => ({ title: 'A song', artist: 'Someone', ...extra });
const post = async (body) => app.request('POST', '/api/songs', body);

test('create with no music gives empty parts and status queued', async () => {
  const r = await post(song({ tab: '   ' }));
  assert.equal(r.status, 201);
  assert.equal(r.json.tab, '');
  assert.equal(r.json.sheet, '');
  assert.equal(r.json.tab_photo, null);
  assert.equal(r.json.sheet_photo, null);
  assert.equal(r.json.status, 'queued');
  assert.deepEqual(r.json.tracks, []);
  assert.deepEqual(r.json.styles, []);
  assert.deepEqual(r.json.chords, []);
  assert.equal(r.json.tab_url, null);
  for (const k of ['id', 'title', 'artist', 'bpm', 'notes', 'created_at', 'updated_at']) assert.ok(k in r.json, k);
  for (const gone of ['format', 'body', 'photo']) assert.ok(!(gone in r.json), gone);
});

test('create with tab only, sheet only, both and neither', async () => {
  const cases = {
    'Parts tab': { tab: '0.6.4', has: [true, false] },
    'Parts sheet': { sheet: '[G]la', has: [false, true] },
    'Parts both': { tab: '0.6.4', sheet: '[G]la', has: [true, true] },
    'Parts neither': { has: [false, false] },
  };
  for (const [title, { has, ...parts }] of Object.entries(cases)) {
    const r = await post(song({ title, ...parts }));
    assert.equal(r.status, 201, title);
    assert.equal(r.json.tab, parts.tab ?? '', title);
    assert.equal(r.json.sheet, parts.sheet ?? '', title);
  }
  const list = (await app.request('GET', '/api/songs')).json;
  for (const [title, { has }] of Object.entries(cases)) {
    const item = list.find((x) => x.title === title);
    assert.deepEqual([item.has_tab, item.has_sheet], has, title);
    assert.equal(item.has_photo, false, title);
    for (const gone of ['tab', 'sheet', 'format', 'body', 'has_body']) assert.ok(!(gone in item), `${title} ${gone}`);
  }
});

test('PUT without sheet keeps it; PUT with sheet "" clears it', async () => {
  const created = (await post(song({ title: 'Keep sheet', tab: '0.6.4', sheet: '[G]la' }))).json;
  const kept = await app.request('PUT', `/api/songs/${created.id}`, { title: 'Keep sheet', tab: '3.6.4' });
  assert.equal(kept.json.tab, '3.6.4');
  assert.equal(kept.json.sheet, '[G]la');
  const cleared = await app.request('PUT', `/api/songs/${created.id}`, { title: 'Keep sheet', sheet: '' });
  assert.equal(cleared.json.sheet, '');
  assert.equal(cleared.json.tab, '3.6.4');
});

test('a tab that does not parse is still saved', async () => {
  const r = await post(song({ title: 'WIP', tab: '\\title "x"\n(((' }));
  assert.equal(r.status, 201);
  assert.equal(r.json.tab, '\\title "x"\n(((');
});

test('the old format/body fields get a 400 naming tab and sheet', async () => {
  const r = await post(song({ title: 'Old client', format: 'alphatex', body: '0.6.4' }));
  assert.equal(r.status, 400);
  assert.match(r.json.error, /tab.*sheet/);
  const created = (await post(song({ title: 'Old client 2', tab: '0.6.4' }))).json;
  const put = await app.request('PUT', `/api/songs/${created.id}`, { title: 'Old client 2', format: 'alphatex', body: '' });
  assert.equal(put.status, 400);
  assert.equal((await app.request('GET', `/api/songs/${created.id}`)).json.tab, '0.6.4');
});

/** A pending photo, as /api/scan leaves one. */
const pendingPhoto = () => new PhotoStore(app.dataDir).savePending(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg');
const savedPhoto = (name) => existsSync(path.join(app.dataDir, 'photos', name));

test('a new scan photo replaces only that part\'s photo', async () => {
  const [tabPhoto, sheetPhoto, newTabPhoto] = [pendingPhoto(), pendingPhoto(), pendingPhoto()];
  const created = (await post(song({ title: 'Photos', tab: '0.6.4', sheet: '[G]la', tab_photo: tabPhoto, sheet_photo: sheetPhoto }))).json;
  assert.equal(created.tab_photo, tabPhoto);
  assert.equal(created.sheet_photo, sheetPhoto);
  assert.ok(savedPhoto(tabPhoto) && savedPhoto(sheetPhoto));
  const list = (await app.request('GET', '/api/songs')).json;
  assert.equal(list.find((x) => x.id === created.id).has_photo, true);

  const r = await app.request('PUT', `/api/songs/${created.id}`, { title: 'Photos', tab: '3.6.4', tab_photo: newTabPhoto });
  assert.equal(r.status, 200);
  assert.equal(r.json.tab_photo, newTabPhoto);
  assert.equal(r.json.sheet_photo, sheetPhoto);
  assert.ok(!savedPhoto(tabPhoto), 'the replaced photo is removed');
  assert.ok(savedPhoto(newTabPhoto) && savedPhoto(sheetPhoto));
  assert.equal((await app.request('PUT', `/api/songs/${created.id}`, { title: 'Photos', sheet_photo: 'nope.jpg' })).status, 400);
});

test('clearing a part keeps its photo', async () => {
  const photo = pendingPhoto();
  const created = (await post(song({ title: 'Cleared', tab: '0.6.4', tab_photo: photo }))).json;
  const r = await app.request('PUT', `/api/songs/${created.id}`, { title: 'Cleared', tab: '' });
  assert.equal(r.json.tab, '');
  assert.equal(r.json.tab_photo, photo);
  assert.ok(savedPhoto(photo));
});

test('deleting a song removes both photos', async () => {
  const [a, b] = [pendingPhoto(), pendingPhoto()];
  const created = (await post(song({ title: 'Gone', tab: '0.6.4', sheet: '[G]x', tab_photo: a, sheet_photo: b }))).json;
  assert.equal((await app.request('DELETE', `/api/songs/${created.id}`)).status, 204);
  assert.ok(!savedPhoto(a) && !savedPhoto(b));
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
  assert.equal(item.has_tab, false);
  assert.equal(item.has_sheet, false);
  assert.equal(item.has_photo, false);
  assert.ok(!('tab' in item) && !('sheet' in item));
  for (const k of ['id', 'title', 'artist', 'status', 'tracks', 'styles', 'chords', 'tab_url', 'tab_photo', 'sheet_photo', 'bpm', 'notes', 'created_at', 'updated_at']) {
    assert.ok(k in item, k);
  }
  const practice = (await app.request('GET', '/api/songs?q=Practice')).json;
  assert.ok(practice.length >= 3 && practice.every((s) => s.has_tab !== s.has_sheet), 'each practice piece has one part');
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
