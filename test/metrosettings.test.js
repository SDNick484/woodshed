// The Metronome tab's settings and timing maths (public/metrosettings.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BPM_RANGE, BEATS_RANGE, SUBS, VIEWS, MUTE, NORMAL, ACCENT, DEFAULT_SETTINGS,
  clampBpm, cleanSettings, withBeats, cycleLevel, clicksBetween, catchUp, TapTempo,
} from '../public/metrosettings.js';

test('the ranges and defaults are the ones the design names', () => {
  assert.deepEqual(BPM_RANGE, [30, 240]);
  assert.deepEqual(BEATS_RANGE, [2, 7]);
  assert.deepEqual(SUBS, [1, 2, 3, 4]);
  assert.deepEqual(VIEWS, ['ring', 'bars', 'swing']);
  assert.deepEqual([MUTE, NORMAL, ACCENT], [0, 1, 2]);
  assert.deepEqual(DEFAULT_SETTINGS, { bpm: 90, beats: 4, sub: 1, levels: [2, 1, 1, 1], view: 'ring' });
});

test('clicks: 4 beats at 120 with eighths are a quarter second apart, beat 1 accented', () => {
  const s = { ...DEFAULT_SETTINGS, bpm: 120, sub: 2 };
  const r = clicksBetween({ settings: s, nextTime: 10, step: 0, until: 12 });
  assert.deepEqual(r.clicks.map((c) => [c.time, c.beat, c.sub, c.level]), [
    [10, 0, 0, 2], [10.25, 0, 1, 2], [10.5, 1, 0, 1], [10.75, 1, 1, 1], [11, 2, 0, 1], [11.25, 2, 1, 1], [11.5, 3, 0, 1], [11.75, 3, 1, 1]]);
  assert.deepEqual([r.nextTime, r.step], [12, 0]);
});

test('clicks: a tempo change takes effect from the next click, without restarting the bar', () => {
  const a = clicksBetween({ settings: { ...DEFAULT_SETTINGS, bpm: 60 }, nextTime: 0, step: 0, until: 1.5 });
  assert.deepEqual([a.clicks.length, a.nextTime, a.step], [2, 2, 2]);
  const b = clicksBetween({ settings: { ...DEFAULT_SETTINGS, bpm: 120 }, nextTime: a.nextTime, step: a.step, until: 3.1 });
  assert.deepEqual(b.clicks.map((c) => [c.time, c.beat]), [[2, 2], [2.5, 3], [3, 0]]);
});

test('clicks: a muted beat is reported with level 0, and so are the clicks inside it', () => {
  const s = { ...DEFAULT_SETTINGS, sub: 3, levels: [2, 0, 1, 1] };
  const r = clicksBetween({ settings: s, nextTime: 0, step: 0, until: 60 / 90 * 2 });
  assert.deepEqual(r.clicks.filter((c) => c.beat === 1).map((c) => c.level), [0, 0, 0]);
});

test('clicks: every clicks-per-beat value fills one bar with beats * sub clicks', () => {
  for (const sub of SUBS) for (const beats of [2, 3, 7]) {
    const s = withBeats({ ...DEFAULT_SETTINGS, sub, bpm: 60 }, beats);
    assert.equal(clicksBetween({ settings: s, nextTime: 0, step: 0, until: beats - 1e-9 }).clicks.length, beats * sub);
  }
});

test('clicks: nothing is due before the next click, and the place in the bar is kept', () => {
  const r = clicksBetween({ settings: DEFAULT_SETTINGS, nextTime: 5, step: 3, until: 5 });
  assert.deepEqual(r, { clicks: [], nextTime: 5, step: 3 });
});

test('clicks: junk settings or a place past the end of the bar cannot stall the scheduler', () => {
  const r = clicksBetween({ settings: { ...DEFAULT_SETTINGS, bpm: -60 }, nextTime: 0, step: 0, until: 4 });
  assert.equal(r.clicks.length, 2, 'a tempo below the range plays at 30');
  assert.ok(r.nextTime >= 4);
  // The bar was shortened from seven beats to two while the place was in beat six.
  const shrunk = clicksBetween({ settings: withBeats(DEFAULT_SETTINGS, 2), nextTime: 0, step: 5, until: 0.1 });
  assert.deepEqual(shrunk.clicks.map((c) => c.beat), [1]);
  assert.equal(shrunk.step, 0);
  for (const bad of [NaN, -1, 2.5, 'x', undefined]) {
    assert.deepEqual(clicksBetween({ settings: DEFAULT_SETTINGS, nextTime: 0, step: bad, until: 0.1 }).clicks.map((c) => c.beat), [0]);
  }
});

test('catching up: clicks missed while the page slept are skipped, not played in a burst', () => {
  // 120 with eighths: a click every quarter second. The next was due at 10.
  const s = { ...DEFAULT_SETTINGS, bpm: 120, sub: 2 };
  assert.deepEqual(catchUp({ settings: s, nextTime: 10, step: 1, now: 11.1 }), { nextTime: 11.25, step: 6, skipped: 5 });
  assert.deepEqual(catchUp({ settings: s, nextTime: 10, step: 7, now: 10.01 }), { nextTime: 10.25, step: 0, skipped: 1 });
  assert.deepEqual(catchUp({ settings: s, nextTime: 10, step: 1, now: 9.9 }), { nextTime: 10, step: 1, skipped: 0 });
  assert.deepEqual(catchUp({ settings: s, nextTime: 10, step: 1, now: 10 }), { nextTime: 10, step: 1, skipped: 0 });
  assert.deepEqual(catchUp({ settings: s, nextTime: 10, step: 1, now: NaN }), { nextTime: 10, step: 1, skipped: 0 });
});

test('settings: junk falls back to defaults field by field', () => {
  assert.deepEqual(cleanSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(cleanSettings('{'), DEFAULT_SETTINGS);
  assert.deepEqual(cleanSettings({ bpm: 9999, beats: 3, sub: 5, levels: [2, 9], view: 'disco' }), { bpm: 240, beats: 3, sub: 1, levels: [2, 1, 1], view: 'ring' });
  assert.equal(clampBpm('abc'), 90);
  assert.equal(clampBpm(12.6), 30);
});

test('settings: more junk, each field on its own', () => {
  assert.deepEqual(cleanSettings([]), DEFAULT_SETTINGS);
  assert.deepEqual(cleanSettings(42), DEFAULT_SETTINGS);
  assert.deepEqual(cleanSettings({ beats: 99 }), DEFAULT_SETTINGS);
  assert.deepEqual(cleanSettings({ beats: 2.5 }), DEFAULT_SETTINGS);
  assert.deepEqual(cleanSettings({ levels: 'loud' }), DEFAULT_SETTINGS);
  assert.deepEqual(cleanSettings({ beats: 5 }).levels, [2, 1, 1, 1, 1], 'a bar with no levels gets an accent on beat 1');
  assert.deepEqual(cleanSettings({ levels: [0, 0, 0, 0, 0, 0, 0, 0, 0] }).levels, [0, 0, 0, 0], 'extra levels are cut');
  assert.deepEqual(cleanSettings({ levels: [1.5, '2', null, -1] }).levels, [2, 1, 1, 1]);
  assert.deepEqual(cleanSettings({ bpm: '72', sub: 3, view: 'swing' }), { ...DEFAULT_SETTINGS, bpm: 72, sub: 3, view: 'swing' });
  assert.equal(cleanSettings({ view: 'constructor' }).view, 'ring');
});

test('settings: cleaning returns a copy, so the defaults cannot be changed by accident', () => {
  const s = cleanSettings(null);
  s.levels[0] = 0;
  s.bpm = 1;
  assert.deepEqual(cleanSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(DEFAULT_SETTINGS.levels, [2, 1, 1, 1]);
});

test('tempo: clamped to 30 to 240 and rounded', () => {
  assert.equal(clampBpm(10), 30);
  assert.equal(clampBpm(400), 240);
  assert.equal(clampBpm(99.6), 100);
  assert.equal(clampBpm('72'), 72);
  assert.equal(clampBpm(NaN), 90);
  assert.equal(clampBpm(undefined), 90);
  assert.equal(clampBpm(null), 90);
  assert.equal(clampBpm(''), 90);
  assert.equal(clampBpm(Infinity), 90);
});

test('settings: beats grow with normal beats and shrink by cutting; a tap cycles a beat', () => {
  const s = withBeats({ ...DEFAULT_SETTINGS, levels: [2, 0, 1, 1] }, 6);
  assert.deepEqual(s.levels, [2, 0, 1, 1, 1, 1]);
  assert.deepEqual(withBeats(s, 2).levels, [2, 0]);
  assert.deepEqual([1, 2, 3].reduce((x) => cycleLevel(x, 1), DEFAULT_SETTINGS).levels, [2, 1, 1, 1]);
  assert.deepEqual(cycleLevel(DEFAULT_SETTINGS, 1).levels, [2, 2, 1, 1]);
});

test('settings: beats outside 2 to 7 and a tap on a beat that is not there change nothing', () => {
  assert.equal(withBeats(DEFAULT_SETTINGS, 6).beats, 6);
  assert.deepEqual(withBeats(DEFAULT_SETTINGS, 1), DEFAULT_SETTINGS);
  assert.deepEqual(withBeats(DEFAULT_SETTINGS, 8), DEFAULT_SETTINGS);
  assert.deepEqual(withBeats(DEFAULT_SETTINGS, 'three'), DEFAULT_SETTINGS);
  assert.deepEqual(cycleLevel(DEFAULT_SETTINGS, 4), DEFAULT_SETTINGS);
  assert.deepEqual(cycleLevel(DEFAULT_SETTINGS, -1), DEFAULT_SETTINGS);
  assert.deepEqual(cycleLevel(DEFAULT_SETTINGS, 0).levels, [0, 1, 1, 1], 'beat 1 can be muted too');
  assert.deepEqual(DEFAULT_SETTINGS.levels, [2, 1, 1, 1], 'the input is not changed');
});

test('tap tempo: averages the last intervals and starts over after a gap of more than 2.5 seconds', () => {
  const tap = new TapTempo();
  assert.equal(tap.tap(0), null);
  assert.equal(tap.tap(500), 120);
  assert.equal(tap.tap(1000), 120);
  assert.equal(tap.tap(1500), 120);
  assert.equal(tap.tap(4000), 60, 'a gap of exactly 2.5 seconds still counts');
  assert.equal(tap.tap(6600), null, 'a 2.6 second gap starts over');
  assert.equal(tap.tap(7600), 60);
});

test('tap tempo: uses only the last four intervals', () => {
  const tap = new TapTempo();
  // One slow interval (1000 ms), then four at 400 ms: the slow one drops out.
  for (const t of [0, 1000, 1400, 1800, 2200]) tap.tap(t);
  assert.equal(tap.tap(2600), 150);
});

test('tap tempo: clamps to the metronome range, and a clock that steps back starts over', () => {
  const tap = new TapTempo();
  tap.tap(0);
  assert.equal(tap.tap(100), 240);
  assert.equal(tap.tap(50), null);
  assert.equal(tap.tap(1050), 60);
});
