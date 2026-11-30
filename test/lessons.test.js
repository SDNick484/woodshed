// Lessons, exercises and current exercises (spec 4.2, 4.6).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

let app;
beforeEach(async () => {
  app = await startApp();
});
afterEach(() => app.close());

const req = (m, p, b) => app.request(m, p, b);
const song = async (extra = {}) => (await req('POST', '/api/songs', { title: 'A song', artist: 'Someone', ...extra })).json;
const lesson = (date, extra = {}) => req('POST', '/api/lessons', { date, notes: '', songs: [], exercises: [], ...extra });
const names = (list) => list.map((e) => e.name);

test('create with two songs and two exercises; latest lists them in order', async () => {
  const a = await song({ title: 'One' });
  const b = await song({ title: 'Two' });
  const r = await lesson('2026-03-03', {
    notes: 'Work on the pinky.',
    songs: [{ song_id: b.id }, { song_id: a.id }],
    exercises: [{ name: 'Spider', details: '1-2-3-4 on each string', target_bpm: 60 }, { name: 'Scale' }],
  });
  assert.equal(r.status, 201);
  assert.deepEqual(Object.keys(r.json).sort(), ['created_at', 'date', 'exercises', 'id', 'notes', 'songs', 'updated_at']);
  assert.deepEqual(r.json.songs.map((s) => s.title), ['Two', 'One']);
  assert.deepEqual(Object.keys(r.json.songs[0]).sort(), ['artist', 'id', 'status', 'title']);
  assert.deepEqual(Object.keys(r.json.exercises[0]).sort(), ['details', 'id', 'name', 'target_bpm']);
  assert.equal(r.json.exercises[0].target_bpm, 60);
  assert.equal(r.json.exercises[1].target_bpm, null);

  const latest = (await req('GET', '/api/lessons/latest')).json;
  assert.equal(latest.lesson.id, r.json.id);
  assert.deepEqual(names(latest.current_exercises), ['Spider', 'Scale']);
  assert.deepEqual(Object.keys(latest.current_exercises[0]).sort(), ['best_bpm', 'best_date', 'details', 'id', 'name', 'target_bpm']);
  assert.equal(latest.current_exercises[0].best_bpm, null);
  assert.equal(latest.current_exercises[0].best_date, null);
  assert.equal(latest.current_exercises[0].details, '1-2-3-4 on each string');
});

test('latest with no lessons', async () => {
  assert.deepEqual((await req('GET', '/api/lessons/latest')).json, { lesson: null, current_exercises: [] });
  assert.deepEqual((await req('GET', '/api/lessons')).json, []);
  assert.deepEqual((await req('GET', '/api/exercises')).json, []);
});

test('a later lesson that keeps one exercise at 70 and drops the other; deleting it brings the first back', async () => {
  const first = (await lesson('2026-03-03', { exercises: [{ name: 'Spider', target_bpm: 60 }, { name: 'Scale', target_bpm: 80 }] })).json;
  const spider = first.exercises[0].id;
  const second = (await lesson('2026-03-10', { exercises: [{ exercise_id: spider, target_bpm: 70 }] })).json;

  let cur = (await req('GET', '/api/lessons/latest')).json;
  assert.equal(cur.lesson.id, second.id);
  assert.deepEqual(cur.current_exercises.map((e) => [e.name, e.target_bpm]), [['Spider', 70]]);
  assert.deepEqual((await req('GET', '/api/exercises')).json.map((e) => [e.name, e.current]), [['Scale', false], ['Spider', true]]);

  assert.equal((await req('DELETE', `/api/lessons/${second.id}`)).status, 204);
  cur = (await req('GET', '/api/lessons/latest')).json;
  assert.equal(cur.lesson.id, first.id);
  assert.deepEqual(cur.current_exercises.map((e) => [e.name, e.target_bpm]), [['Spider', 60], ['Scale', 80]]);
  assert.deepEqual((await req('GET', '/api/exercises')).json.map((e) => e.current), [true, true]);
});

test('the latest lesson is by date, not by when it was entered', async () => {
  await lesson('2026-03-10', { exercises: [{ name: 'Newer' }] });
  await lesson('2026-03-03', { exercises: [{ name: 'Older' }] });
  assert.deepEqual(names((await req('GET', '/api/lessons/latest')).json.current_exercises), ['Newer']);
  assert.deepEqual((await req('GET', '/api/lessons')).json.map((l) => l.date), ['2026-03-10', '2026-03-03']);
});

test("a 'spider' exercise reuses 'Spider' and keeps its spelling", async () => {
  const a = (await lesson('2026-03-03', { exercises: [{ name: 'Spider', details: 'original' }] })).json;
  const b = (await lesson('2026-03-10', { exercises: [{ name: ' spider ' }] })).json;
  assert.equal(b.exercises[0].id, a.exercises[0].id);
  assert.equal(b.exercises[0].name, 'Spider');
  assert.equal(b.exercises[0].details, 'original', 'blank details leave the old ones alone');
  const c = (await lesson('2026-03-17', { exercises: [{ name: 'SPIDER', details: 'new details' }] })).json;
  assert.equal(c.exercises[0].id, a.exercises[0].id);
  assert.equal(c.exercises[0].details, 'new details');
  assert.equal((await req('GET', '/api/exercises')).json.length, 1);
});

test('the same exercise or song listed twice is saved once', async () => {
  const s = await song();
  const r = (await lesson('2026-03-03', {
    songs: [{ song_id: s.id }, { song_id: s.id }],
    exercises: [{ name: 'Spider', target_bpm: 60 }, { name: 'spider', target_bpm: 90 }],
  })).json;
  assert.equal(r.songs.length, 1);
  assert.deepEqual(r.exercises.map((e) => [e.name, e.target_bpm]), [['Spider', 60]]);
});

test('a duplicate date is 409, on create and on update', async () => {
  const a = (await lesson('2026-03-03')).json;
  const dup = await lesson('2026-03-03');
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error, 'a lesson already exists on 2026-03-03');
  const b = (await lesson('2026-03-10')).json;
  const move = await req('PUT', `/api/lessons/${b.id}`, { date: '2026-03-03' });
  assert.equal(move.status, 409);
  // Saving a lesson on its own date is fine.
  assert.equal((await req('PUT', `/api/lessons/${a.id}`, { date: '2026-03-03', notes: 'edited' })).status, 200);
  assert.equal((await req('GET', `/api/lessons/${b.id}`)).json.date, '2026-03-10');
});

test('bad dates are 400 and nothing is stored', async () => {
  for (const date of ['2026-02-30', '2026-3-3', 'tomorrow', '', null, 20260303, undefined, '2999-01-01']) {
    const r = await lesson(date);
    assert.equal(r.status, 400, String(date));
  }
  assert.deepEqual((await req('GET', '/api/lessons')).json, []);
});

test('a date up to tomorrow is accepted, later is not', async () => {
  const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  assert.equal((await lesson(day(1))).status, 201);
  assert.equal((await lesson(day(2))).status, 400);
});

test('bad payloads are 400 and store nothing', async () => {
  const before = (await song({ title: 'Existing', status: 'queued' })).id;
  const libraryBefore = (await req('GET', '/api/songs')).json.map((s) => [s.id, s.status]);
  const bad = [
    { songs: 'x' },
    { songs: [{ song_id: 99999 }] },
    { songs: [{ title: '' }] },
    { songs: [{ title: 'Would be new' }], exercises: [{ name: 'Fine' }, { name: '' }] },
    { songs: [{ song_id: before }], exercises: [{ name: 'X', target_bpm: 5 }] },
    { exercises: [{ name: 'X', target_bpm: 301 }] },
    { exercises: [{ name: 'X', target_bpm: 'fast' }] },
    { exercises: [{ exercise_id: 42 }] },
    { exercises: [{}] },
    { notes: 7 },
  ];
  for (const extra of bad) {
    const r = await lesson('2026-03-03', extra);
    assert.equal(r.status, 400, JSON.stringify(extra));
  }
  assert.equal((await req('POST', '/api/lessons', [])).status, 400);
  assert.deepEqual((await req('GET', '/api/lessons')).json, []);
  assert.deepEqual((await req('GET', '/api/exercises')).json, []);
  const libraryAfter = (await req('GET', '/api/songs')).json.map((s) => [s.id, s.status]);
  assert.deepEqual(libraryAfter, libraryBefore, 'no inline song left behind, no status change');
});

test('a queued or bring_to_lesson song becomes learning; playable stays playable', async () => {
  const q = await song({ title: 'Q', status: 'queued' });
  const bl = await song({ title: 'B', status: 'bring_to_lesson' });
  const p = await song({ title: 'P', status: 'playable' });
  const m = await song({ title: 'M', status: 'mastered' });
  const r = await lesson('2026-03-03', { songs: [q, bl, p, m].map((s) => ({ song_id: s.id })) });
  assert.deepEqual(r.json.songs.map((s) => s.status), ['learning', 'learning', 'playable', 'mastered']);
  assert.equal((await req('GET', `/api/songs/${q.id}`)).json.status, 'learning');
  assert.equal((await req('GET', `/api/songs/${p.id}`)).json.status, 'playable');
});

test('updating a lesson also moves queued songs to learning', async () => {
  const q = await song({ status: 'queued' });
  const l = (await lesson('2026-03-03')).json;
  const r = await req('PUT', `/api/lessons/${l.id}`, { date: l.date, songs: [{ song_id: q.id }] });
  assert.equal(r.status, 200);
  assert.equal(r.json.songs[0].status, 'learning');
});

test("an inline { title } creates a learning song; the same title and artist again reuses it", async () => {
  const count = async () => (await req('GET', '/api/songs')).json.length;
  const start = await count();
  const r = await lesson('2026-03-03', { songs: [{ title: 'New One' }, { title: 'Another', artist: 'Band' }] });
  assert.equal(r.status, 201);
  assert.deepEqual(r.json.songs.map((s) => [s.title, s.artist, s.status]), [['New One', '', 'learning'], ['Another', 'Band', 'learning']]);
  const again = await lesson('2026-03-10', { songs: [{ title: 'another', artist: 'BAND' }] });
  assert.equal(again.json.songs[0].id, r.json.songs[1].id);
  assert.equal(await count(), start + 2);
});

test('deleting a song removes it from the lesson only', async () => {
  const a = await song({ title: 'Keep' });
  const b = await song({ title: 'Drop' });
  const l = (await lesson('2026-03-03', { songs: [{ song_id: a.id }, { song_id: b.id }], exercises: [{ name: 'Spider' }] })).json;
  assert.equal((await req('DELETE', `/api/songs/${b.id}`)).status, 204);
  const after = (await req('GET', `/api/lessons/${l.id}`)).json;
  assert.deepEqual(after.songs.map((s) => s.title), ['Keep']);
  assert.deepEqual(names(after.exercises), ['Spider']);
});

test('deleting a lesson keeps its exercises and songs', async () => {
  const s = await song();
  const l = (await lesson('2026-03-03', { songs: [{ song_id: s.id }], exercises: [{ name: 'Spider' }] })).json;
  assert.equal((await req('DELETE', `/api/lessons/${l.id}`)).status, 204);
  assert.equal((await req('GET', `/api/lessons/${l.id}`)).status, 404);
  assert.equal((await req('DELETE', `/api/lessons/${l.id}`)).status, 404);
  assert.deepEqual((await req('GET', '/api/exercises')).json.map((e) => [e.name, e.current]), [['Spider', false]]);
  assert.equal((await req('GET', `/api/songs/${s.id}`)).status, 200);
});

test('PUT replaces songs and exercises; leaving them out keeps them', async () => {
  const s = await song();
  const l = (await lesson('2026-03-03', { notes: 'a', songs: [{ song_id: s.id }], exercises: [{ name: 'Spider', target_bpm: 60 }] })).json;
  const kept = (await req('PUT', `/api/lessons/${l.id}`, { notes: 'b' })).json;
  assert.equal(kept.notes, 'b');
  assert.equal(kept.date, '2026-03-03');
  assert.equal(kept.songs.length, 1);
  assert.deepEqual(kept.exercises.map((e) => e.target_bpm), [60]);
  const cleared = (await req('PUT', `/api/lessons/${l.id}`, { date: '2026-03-03', songs: [], exercises: [{ name: 'Scale', target_bpm: null }] })).json;
  assert.equal(cleared.songs.length, 0);
  assert.deepEqual(names(cleared.exercises), ['Scale']);
  assert.equal((await req('PUT', '/api/lessons/9999', { notes: 'x' })).status, 404);
});

test('GET /api/lessons/:id, a bad id and the method check', async () => {
  const l = (await lesson('2026-03-03')).json;
  assert.equal((await req('GET', `/api/lessons/${l.id}`)).json.id, l.id);
  assert.equal((await req('GET', '/api/lessons/9999')).status, 404);
  assert.equal((await req('GET', '/api/lessons/abc')).status, 400);
  assert.equal((await req('POST', '/api/lessons/latest', {})).status, 405);
});

test('best_bpm and best_date come from the logged tempos', async () => {
  const l = (await lesson('2026-03-03', { exercises: [{ name: 'Spider', target_bpm: 60 }, { name: 'Scale' }] })).json;
  const [spider] = l.exercises;
  const { db } = app.app;
  const ses = (date) => Number(db.prepare('INSERT INTO sessions (date, minutes) VALUES (?, 10)').run(date).lastInsertRowid);
  const tempo = (sid, bpm) => db.prepare('INSERT INTO session_tempos (session_id, exercise_id, bpm) VALUES (?, ?, ?)').run(sid, spider.id, bpm);
  tempo(ses('2026-03-04'), 55);
  tempo(ses('2026-03-06'), 70);
  tempo(ses('2026-03-08'), 70);
  tempo(ses('2026-03-09'), 65);
  const cur = (await req('GET', '/api/lessons/latest')).json.current_exercises;
  assert.equal(cur[0].best_bpm, 70);
  assert.equal(cur[0].best_date, '2026-03-06', 'the first day the best was reached');
  assert.equal(cur[1].best_bpm, null);
});
