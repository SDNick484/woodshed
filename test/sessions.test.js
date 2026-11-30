// Practice sessions, progress aggregates and the best-of lists (spec 4.5, 4.6).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { SessionStore, addDays, weekStart } from '../src/store/sessions.js';

let app;
let store;
const TODAY = '2026-06-17'; // a Wednesday
before(async () => {
  app = await startApp();
  store = new SessionStore(app.app.db, { today: () => TODAY });
});
after(() => app.close());

const db = () => app.app.db;
const exercise = (name) => Number(db().prepare('INSERT INTO exercises (name) VALUES (?)').run(name).lastInsertRowid);
const song = (title) => Number(db().prepare('INSERT INTO songs (title) VALUES (?)').run(title).lastInsertRowid);
const reset = () => {
  for (const t of ['sessions', 'lesson_exercises', 'lessons', 'exercises', 'songs']) db().exec(`DELETE FROM ${t}`);
};
const post = (body) => app.request('POST', '/api/sessions', body);
const session = (extra = {}) => ({ date: '2026-06-10', minutes: 20, ...extra });

test('date helpers: Monday starts and day arithmetic', () => {
  assert.equal(weekStart('2026-06-17'), '2026-06-15');
  assert.equal(weekStart('2026-06-15'), '2026-06-15');
  assert.equal(weekStart('2026-06-21'), '2026-06-15'); // Sunday belongs to the week before it ends
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('create with changes and tempos round-trips', async () => {
  reset();
  const ex = exercise('Spider');
  const id = song('Wonderwall');
  const r = await post(
    session({
      song_id: id,
      notes: ' felt good ',
      changes: [{ chord_a: 'G', chord_b: 'C', count: 24 }, { chord_a: 'Em', chord_b: 'D', count: 31 }],
      tempos: [{ exercise_id: ex, bpm: 70 }],
    })
  );
  assert.equal(r.status, 201);
  assert.deepEqual(
    { ...r.json, id: undefined, created_at: undefined },
    {
      id: undefined,
      date: '2026-06-10',
      minutes: 20,
      song: { id, title: 'Wonderwall', artist: '' },
      notes: 'felt good',
      source: 'manual',
      changes: [
        { chord_a: 'G', chord_b: 'C', count: 24, pair: 'C|G' },
        { chord_a: 'Em', chord_b: 'D', count: 31, pair: 'D|Em' },
      ],
      tempos: [{ exercise_id: ex, name: 'Spider', bpm: 70 }],
      created_at: undefined,
    }
  );
  const got = await app.request('GET', `/api/sessions/${r.json.id}`);
  assert.deepEqual(got.json, r.json);
});

test('source defaults to manual and accepts routine and mcp only', async () => {
  reset();
  assert.equal((await post(session({ source: 'mcp' }))).json.source, 'mcp');
  assert.equal((await post(session({ source: 'routine' }))).json.source, 'routine');
  const bad = await post(session({ source: 'robot' }));
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /^source:/);
});

test('invalid input is 400 and names the field; nothing is stored', async () => {
  reset();
  const ex = exercise('Spider');
  const cases = [
    [{ minutes: 0 }, /^minutes:/],
    [{ minutes: 601 }, /^minutes:/],
    [{ minutes: 12.5 }, /^minutes:/],
    [{ minutes: '20' }, /^minutes:/],
    [{ date: '2026-13-01' }, /^date:/],
    [{ date: '2026-02-30' }, /^date:/],
    [{ date: '2099-01-01' }, /^date: cannot be later than tomorrow/],
    [{ song_id: 999 }, /^song_id: no such song/],
    [{ changes: [{ chord_a: 'G', chord_b: 'C', count: 5 }, { chord_a: 'G', chord_b: 'Hm', count: 5 }] }, /^changes\[1\]\.chord_b: not a chord$/],
    [{ changes: [{ chord_a: 'G', chord_b: 'C', count: 301 }] }, /^changes\[0\]\.count:/],
    [{ changes: [{ chord_a: 'G', chord_b: 'C', count: -1 }] }, /^changes\[0\]\.count:/],
    [{ tempos: [{ exercise_id: 999, bpm: 60 }] }, /^tempos\[0\]\.exercise_id: no such exercise/],
    [{ tempos: [{ exercise_id: ex, bpm: 19 }] }, /^tempos\[0\]\.bpm:/],
    [{ tempos: [{ exercise_id: ex, bpm: 301 }] }, /^tempos\[0\]\.bpm:/],
  ];
  for (const [extra, re] of cases) {
    const r = await post({ ...session(), ...extra, tempos: extra.tempos ?? [] });
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.match(r.json.error, re, JSON.stringify(extra));
  }
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM session_changes').get().n, 0);
});

test('tomorrow is allowed, the day after is not (server local date)', async () => {
  reset();
  const t = new Date();
  t.setDate(t.getDate() + 1);
  const p = (n) => String(n).padStart(2, '0');
  const tomorrow = `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  assert.equal((await post(session({ date: tomorrow }))).status, 201);
});

test('PUT replaces the changes and tempos; unknown id is 404', async () => {
  reset();
  const ex = exercise('Spider');
  const made = await post(session({ changes: [{ chord_a: 'G', chord_b: 'C', count: 10 }], tempos: [{ exercise_id: ex, bpm: 60 }] }));
  const r = await app.request('PUT', `/api/sessions/${made.json.id}`, {
    date: '2026-06-11',
    minutes: 30,
    changes: [{ chord_a: 'A', chord_b: 'D', count: 12 }],
  });
  assert.equal(r.status, 200);
  assert.equal(r.json.date, '2026-06-11');
  assert.equal(r.json.minutes, 30);
  assert.deepEqual(r.json.changes.map((c) => c.pair), ['A|D']);
  assert.deepEqual(r.json.tempos, []);
  assert.equal((await app.request('PUT', '/api/sessions/9999', session())).status, 404);
  assert.equal((await app.request('PUT', `/api/sessions/${made.json.id}`, session({ minutes: 0 }))).status, 400);
  assert.equal((await app.request('GET', `/api/sessions/${made.json.id}`)).json.minutes, 30);
});

test('DELETE removes the session and its rows; unknown id is 404', async () => {
  reset();
  const made = await post(session({ changes: [{ chord_a: 'G', chord_b: 'C', count: 10 }] }));
  assert.equal((await app.request('DELETE', `/api/sessions/${made.json.id}`)).status, 204);
  assert.equal((await app.request('GET', `/api/sessions/${made.json.id}`)).status, 404);
  assert.equal(db().prepare('SELECT COUNT(*) AS n FROM session_changes').get().n, 0);
  assert.equal((await app.request('DELETE', `/api/sessions/${made.json.id}`)).status, 404);
});

test('deleting the song keeps the session with song: null', async () => {
  reset();
  const id = song('Gone Soon');
  const made = await post(session({ song_id: id, notes: 'keep me', changes: [{ chord_a: 'G', chord_b: 'C', count: 9 }] }));
  assert.equal((await app.request('DELETE', `/api/songs/${id}`)).status, 204);
  const got = await app.request('GET', `/api/sessions/${made.json.id}`);
  assert.equal(got.status, 200);
  assert.equal(got.json.song, null);
  assert.equal(got.json.notes, 'keep me');
  assert.equal(got.json.minutes, 20);
  assert.equal(got.json.changes.length, 1);
});

test('list: newest first by date then id; since, until and limit', async () => {
  reset();
  for (const date of ['2026-06-01', '2026-06-05', '2026-06-05', '2026-06-09']) await post(session({ date }));
  const all = (await app.request('GET', '/api/sessions')).json;
  assert.deepEqual(all.map((s) => s.date), ['2026-06-09', '2026-06-05', '2026-06-05', '2026-06-01']);
  assert.ok(all[1].id > all[2].id);
  const since = (await app.request('GET', '/api/sessions?since=2026-06-05')).json;
  assert.equal(since.length, 3);
  const both = (await app.request('GET', '/api/sessions?since=2026-06-02&until=2026-06-05')).json;
  assert.deepEqual(both.map((s) => s.date), ['2026-06-05', '2026-06-05']);
  const limited = (await app.request('GET', '/api/sessions?limit=2')).json;
  assert.deepEqual(limited.map((s) => s.date), ['2026-06-09', '2026-06-05']);
  assert.equal((await app.request('GET', '/api/sessions?limit=0')).status, 400);
  assert.equal((await app.request('GET', '/api/sessions?since=junk')).status, 400);
  // The cap is 500 even if more is asked for.
  assert.equal((await app.request('GET', '/api/sessions?limit=100000')).status, 200);
});

test('list limit defaults to 50 and caps at 500', async () => {
  reset();
  db().exec('BEGIN');
  const ins = db().prepare("INSERT INTO sessions (date, minutes) VALUES ('2026-05-01', 5)");
  for (let i = 0; i < 520; i++) ins.run();
  db().exec('COMMIT');
  assert.equal((await app.request('GET', '/api/sessions')).json.length, 50);
  assert.equal((await app.request('GET', '/api/sessions?limit=9999')).json.length, 500);
});

test('progress groups G to C and C to G under C|G with the best per day', () => {
  reset();
  store.create(session({ date: '2026-06-10', changes: [{ chord_a: 'G', chord_b: 'C', count: 20 }] }));
  store.create(session({ date: '2026-06-10', changes: [{ chord_a: 'C', chord_b: 'G', count: 26 }] }));
  store.create(session({ date: '2026-06-12', changes: [{ chord_a: 'G', chord_b: 'C', count: 30 }, { chord_a: 'A', chord_b: 'D', count: 8 }] }));
  const { pairs } = store.progress(12, TODAY);
  assert.equal(pairs.length, 2);
  const cg = pairs.find((p) => p.pair === 'C|G');
  assert.equal(cg.label, 'C ↔ G');
  assert.deepEqual(cg.points, [{ date: '2026-06-10', best: 26 }, { date: '2026-06-12', best: 30 }]);
});

test('progress weeks start on Monday, oldest first, with zero weeks filled', () => {
  reset();
  store.create(session({ date: '2026-06-17', minutes: 15 })); // Wed this week
  store.create(session({ date: '2026-06-15', minutes: 5 })); // Mon this week
  store.create(session({ date: '2026-06-07', minutes: 40 })); // Sun, the week of 06-01
  store.create(session({ date: '2026-03-01', minutes: 99 })); // outside the window
  const { weeks } = store.progress(4, TODAY);
  assert.deepEqual(weeks, [
    { week_start: '2026-05-25', minutes: 0 },
    { week_start: '2026-06-01', minutes: 40 },
    { week_start: '2026-06-08', minutes: 0 },
    { week_start: '2026-06-15', minutes: 20 },
  ]);
  assert.equal(store.progress(12, TODAY).weeks.length, 12);
});

test('progress API: weeks parameter is validated', async () => {
  reset();
  const r = await app.request('GET', '/api/progress');
  assert.equal(r.status, 200);
  assert.equal(r.json.weeks.length, 12);
  assert.equal((await app.request('GET', '/api/progress?weeks=3')).json.weeks.length, 3);
  for (const w of ['0', '-1', 'x', '1000']) assert.equal((await app.request('GET', `/api/progress?weeks=${w}`)).status, 400, w);
});

test('exercise points use the best per day', () => {
  reset();
  const ex = exercise('Spider');
  store.create(session({ date: '2026-06-10', tempos: [{ exercise_id: ex, bpm: 60 }] }));
  store.create(session({ date: '2026-06-10', tempos: [{ exercise_id: ex, bpm: 72 }] }));
  store.create(session({ date: '2026-06-14', tempos: [{ exercise_id: ex, bpm: 66 }] }));
  const { exercises } = store.progress(12, TODAY);
  assert.equal(exercises.length, 1);
  assert.deepEqual(exercises[0].points, [{ date: '2026-06-10', best: 72 }, { date: '2026-06-14', best: 66 }]);
  assert.equal(exercises[0].name, 'Spider');
});

test('target_bpm comes from the latest lesson, null when not current', () => {
  reset();
  const a = exercise('Spider');
  const b = exercise('Scale');
  const c = exercise('Barre');
  const lesson = (date) => Number(db().prepare('INSERT INTO lessons (date) VALUES (?)').run(date).lastInsertRowid);
  const le = db().prepare('INSERT INTO lesson_exercises (lesson_id, exercise_id, target_bpm, position) VALUES (?, ?, ?, ?)');
  const first = lesson('2026-06-01');
  le.run(first, a, 60, 0);
  le.run(first, b, 80, 1);
  const second = lesson('2026-06-08');
  le.run(second, a, 70, 0); // Scale dropped; Barre has no target
  le.run(second, c, null, 1);
  for (const ex of [a, b, c]) store.create(session({ date: '2026-06-10', tempos: [{ exercise_id: ex, bpm: 65 }] }));
  const { exercises } = store.progress(12, TODAY);
  const target = Object.fromEntries(exercises.map((e) => [e.name, e.target_bpm]));
  assert.deepEqual(target, { Spider: 70, Scale: null, Barre: null });
  // Deleting the latest lesson makes the previous lesson's exercises current again.
  db().prepare('DELETE FROM lessons WHERE id = ?').run(second);
  const again = Object.fromEntries(store.progress(12, TODAY).exercises.map((e) => [e.name, e.target_bpm]));
  assert.deepEqual(again, { Spider: 60, Scale: 80, Barre: null });
});

test('bestChanges and bestTempos return a max per pair or exercise, with its date', () => {
  reset();
  const a = exercise('Spider');
  const b = exercise('Scale');
  store.create(session({ date: '2026-06-01', changes: [{ chord_a: 'G', chord_b: 'C', count: 20 }], tempos: [{ exercise_id: a, bpm: 60 }] }));
  store.create(session({ date: '2026-06-05', changes: [{ chord_a: 'C', chord_b: 'G', count: 31 }, { chord_a: 'A', chord_b: 'D', count: 12 }], tempos: [{ exercise_id: a, bpm: 75 }, { exercise_id: b, bpm: 50 }] }));
  store.create(session({ date: '2026-06-09', changes: [{ chord_a: 'G', chord_b: 'C', count: 25 }], tempos: [{ exercise_id: a, bpm: 70 }] }));
  assert.deepEqual(store.bestChanges(), [
    { pair: 'A|D', label: 'A ↔ D', best: 12, date: '2026-06-05' },
    { pair: 'C|G', label: 'C ↔ G', best: 31, date: '2026-06-05' },
  ]);
  assert.deepEqual(store.bestTempos(), [
    { exercise_id: b, name: 'Scale', best: 50, date: '2026-06-05' },
    { exercise_id: a, name: 'Spider', best: 75, date: '2026-06-05' },
  ]);
});

test('progress and bests work on an empty log', () => {
  reset();
  const p = store.progress(12, TODAY);
  assert.deepEqual([p.pairs, p.exercises], [[], []]);
  assert.equal(p.weeks.every((w) => w.minutes === 0), true);
  assert.deepEqual(store.bestChanges(), []);
  assert.deepEqual(store.bestTempos(), []);
});
