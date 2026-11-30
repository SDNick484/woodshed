// GET /api/coach/summary: one call for the assistant (spec 4.6).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';
import { addDays, localToday } from '../src/store/sessions.js';
import { todayIn } from '../src/routes/coach.js';

let app;
beforeEach(async () => {
  app = await startApp();
});
afterEach(() => app.close());

const req = (m, p, b) => app.request(m, p, b);
const summary = async () => {
  const r = await req('GET', '/api/coach/summary');
  assert.equal(r.status, 200);
  return r.json;
};

test('summary has every part, with sessions from the last 14 days only', async () => {
  const today = localToday();
  const song = (await req('POST', '/api/songs', { title: 'Wonderwall', artist: 'Oasis', chords: 'Em7 G Dsus4', sheet: '[G]Today is gonna be' })).json;
  const lesson = await req('POST', '/api/lessons', {
    date: addDays(today, -2),
    notes: 'Slow down.',
    songs: [{ song_id: song.id }],
    exercises: [{ name: 'Spider', target_bpm: 60 }],
  });
  assert.equal(lesson.status, 201);
  const spider = lesson.json.exercises[0].id;
  for (const [days, minutes] of [[0, 20], [-5, 15], [-20, 30]]) {
    const r = await req('POST', '/api/sessions', {
      date: addDays(today, days),
      minutes,
      song_id: song.id,
      tempos: [{ exercise_id: spider, bpm: 50 + minutes }],
    });
    assert.equal(r.status, 201);
  }

  const s = await summary();
  assert.deepEqual(Object.keys(s).sort(), [
    'best_changes',
    'best_tempos',
    'current_exercises',
    'generated_at',
    'latest_lesson',
    'recent_sessions',
    'songs',
    'today',
  ]);
  assert.equal(s.today, today);
  assert.ok(!Number.isNaN(Date.parse(s.generated_at)));
  assert.deepEqual(s.recent_sessions.map((x) => [x.date, x.minutes]), [[today, 20], [addDays(today, -5), 15]]);
  assert.equal(s.recent_sessions[0].song.title, 'Wonderwall');
  assert.equal(s.latest_lesson.id, lesson.json.id);
  assert.equal(s.latest_lesson.notes, 'Slow down.');
  assert.deepEqual(s.current_exercises.map((e) => [e.name, e.target_bpm, e.best_bpm]), [['Spider', 60, 80]]);
  // Best ever, not best in the window: the 20-day-old session holds it.
  assert.deepEqual(s.best_tempos, [{ exercise_id: spider, name: 'Spider', best: 80, date: addDays(today, -20) }]);
});

test('songs items have no body, only the fields an assistant needs', async () => {
  await req('POST', '/api/songs', {
    title: 'Practice Song',
    artist: 'Example Band',
    status: 'learning',
    tracks: ['open chords'],
    styles: ['Alternative'],
    chords: 'A F#m D E',
    tab_url: 'https://www.songsterr.com/a/wsa/example-practice-song-tab-s123',
    notes: 'Capo 2',
    tab: '0.6.4',
    sheet: '[A]la la la',
  });
  const { songs } = await summary();
  assert.ok(songs.length > 1); // the seed queue is there too
  for (const s of songs) for (const k of ['tab', 'sheet', 'body']) assert.equal(k in s, false, k);
  const song = songs.find((s) => s.title === 'Practice Song');
  assert.deepEqual(song, {
    id: song.id,
    title: 'Practice Song',
    artist: 'Example Band',
    status: 'learning',
    tracks: ['open chords'],
    styles: ['Alternative'],
    chords: ['A', 'F#m', 'D', 'E'],
    tab_url: 'https://www.songsterr.com/a/wsa/example-practice-song-tab-s123',
    notes: 'Capo 2',
  });
});

test('best_changes groups a pair given in either order', async () => {
  const today = localToday();
  const post = (date, changes) => req('POST', '/api/sessions', { date, minutes: 10, changes });
  assert.equal((await post(addDays(today, -3), [{ chord_a: 'G', chord_b: 'C', count: 24 }])).status, 201);
  assert.equal((await post(addDays(today, -1), [{ chord_a: 'C', chord_b: 'G', count: 31 }, { chord_a: 'D', chord_b: 'A', count: 12 }])).status, 201);
  assert.deepEqual((await summary()).best_changes, [
    { pair: 'A|D', label: 'A ↔ D', best: 12, date: addDays(today, -1) },
    { pair: 'C|G', label: 'C ↔ G', best: 31, date: addDays(today, -1) },
  ]);
});

test('no lessons or sessions yet gives empty lists and a null lesson', async () => {
  const s = await summary();
  assert.deepEqual(
    { ...s, generated_at: undefined, today: undefined, songs: undefined },
    {
      generated_at: undefined,
      today: undefined,
      songs: undefined,
      recent_sessions: [],
      latest_lesson: null,
      current_exercises: [],
      best_changes: [],
      best_tempos: [],
    }
  );
});

test('today respects WOODSHED_TZ', async () => {
  const zone = 'Pacific/Kiritimati'; // UTC+14: a day ahead of UTC most of the day
  const tz = await startApp({ env: { WOODSHED_TZ: zone } });
  try {
    const r = await tz.request('GET', '/api/coach/summary');
    assert.equal(r.status, 200);
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
        .formatToParts(new Date())
        .map(({ type, value }) => [type, value])
    );
    const expected = `${p.year}-${p.month}-${p.day}`;
    assert.equal(r.json.today, expected);
  } finally {
    await tz.close();
  }
});

test('todayIn gives YYYY-MM-DD even when ICU has only en-US data (Alpine icu-data-en)', (t) => {
  // Alpine's nodejs uses system ICU with English (US) data only, so a request for en-CA
  // falls back to en-US and formats as MM/DD/YYYY. Simulate that fallback.
  const Real = Intl.DateTimeFormat;
  t.mock.method(Intl, 'DateTimeFormat', function (_locale, options) {
    return new Real('en-US', options);
  });
  const zone = 'Pacific/Kiritimati';
  const got = todayIn(zone)();
  t.mock.restoreAll();
  const p = Object.fromEntries(
    new Real('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
      .formatToParts(new Date())
      .map(({ type, value }) => [type, value])
  );
  assert.equal(got, `${p.year}-${p.month}-${p.day}`);
});

test('an unknown WOODSHED_TZ falls back to the server date instead of failing', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const tz = await startApp({ env: { WOODSHED_TZ: 'Mars/Olympus_Mons' } });
  try {
    const r = await tz.request('GET', '/api/coach/summary');
    assert.equal(r.status, 200);
    assert.equal(r.json.today, localToday());
    assert.equal(console.warn.mock.callCount(), 1);
  } finally {
    await tz.close();
  }
});
