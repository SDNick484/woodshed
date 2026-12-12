// The Metronome tab's player (public/metroplayer.js), run against a fake audio clock so the
// tests need no browser.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createMetronome, metronome, STORAGE_KEY, LOOK_AHEAD } from '../public/metroplayer.js';
import { DEFAULT_SETTINGS } from '../public/metrosettings.js';
import { PAGE_CLICK_EVENT } from '../public/metronome.js';

// Enough of AudioContext for the player, with currentTime set by the test.
class FakeParam {
  constructor() { this.value = 1; this.calls = []; }
  setValueAtTime(v, t) { this.calls.push(['set', v, t]); }
  linearRampToValueAtTime(v, t) { this.calls.push(['linear', v, t]); }
  exponentialRampToValueAtTime(v, t) { this.calls.push(['exp', v, t]); }
  cancelScheduledValues(t) { this.calls.push(['cancel', t]); }
}
class FakeNode {
  constructor(ctx) { this.ctx = ctx; this.gain = new FakeParam(); this.frequency = new FakeParam(); }
  connect(node) { return node; }
  disconnect() { this.disconnected = true; }
  start(t) { this.ctx.started.push({ t, freq: this.frequency.value }); }
  stop(t) { this.stopAt = t; }
}
class FakeContext {
  constructor() { this.currentTime = 0; this.started = []; this.destination = {}; this.state = 'running'; this.resumed = 0; this.suspended = 0; }
  resume() { this.resumed += 1; return Promise.resolve(); }
  suspend() { this.suspended += 1; return Promise.resolve(); }
  createOscillator() { return new FakeNode(this); }
  createGain() { return new FakeNode(this); }
}
class FakeStorage {
  constructor(initial = {}) { this.data = new Map(Object.entries(initial)); }
  getItem(k) { return this.data.has(k) ? this.data.get(k) : null; }
  setItem(k, v) { this.data.set(k, String(v)); }
}
class FakePage extends EventTarget {
  visibilityState = 'visible';
  hide() { this.visibilityState = 'hidden'; this.dispatchEvent(new Event('visibilitychange')); }
}

/** A player on fakes: returns everything a test might look at. */
function rig({ saved, settings } = {}) {
  const ctx = new FakeContext();
  const storage = new FakeStorage(saved === undefined ? {} : { [STORAGE_KEY]: saved });
  const page = new FakePage();
  const held = [];
  const keep = { hold: (r) => held.push(`+${r}`), release: (r) => held.push(`-${r}`) };
  const clock = { ms: 0 };
  const m = createMetronome({ makeContext: () => ctx, storage, page, keep, clockMs: () => clock.ms });
  if (settings) m.set(settings);
  return { m, ctx, storage, page, held, clock };
}

/** Advances the audio clock and the player's 25 ms timer together. */
function runFor(ctx, seconds) {
  for (let t = 0; t < seconds - 1e-9; t += 0.025) {
    ctx.currentTime += 0.025;
    mock.timers.tick(25);
  }
}
const timers = (t) => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  t.after(() => mock.timers.reset());
};
const near = (a, b) => Math.abs(a - b) < 1e-6;

test('clicks are scheduled on the audio clock: accent, clicks inside the beat, then normal beats', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 120, sub: 2 } });
  assert.equal(m.isRunning(), false);
  assert.equal(m.start(), true);
  assert.equal(m.isRunning(), true);
  runFor(ctx, 2);
  const first = ctx.started.slice(0, 5);
  assert.deepEqual(first.map((s) => s.freq), [1760, 880, 1175, 880, 1175]);
  for (let i = 1; i < first.length; i++) assert.ok(near(first[i].t - first[i - 1].t, 0.25), `gap ${i}`);
  assert.ok(first[0].t > 0, 'the first click is a moment ahead, never in the past');
  m.stop();
});

test('nothing is scheduled further ahead than a short look-ahead', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 240, sub: 4 } });
  m.start();
  runFor(ctx, 1);
  assert.ok(LOOK_AHEAD >= 0.2 && LOOK_AHEAD <= 0.3, 'long enough to ride out a hold-up, short enough that a change is heard at once');
  assert.ok(ctx.started.every((s) => s.t <= 1 + LOOK_AHEAD + 1e-9));
  assert.ok(ctx.started.some((s) => s.t > 1), 'and it does look ahead');
  m.stop();
});

test('a muted beat makes no sound but is still reported as it goes by', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 120, levels: [2, 0, 1, 1] } });
  m.start();
  const seen = [];
  for (let i = 0; i < 100; i++) {
    runFor(ctx, 0.025);
    const c = m.current();
    if (c && seen.at(-1)?.beatCount !== c.beatCount) seen.push(c);
  }
  // 2.5 seconds at 120: beats 1 to 4 and beat 1 again.
  assert.deepEqual(seen.slice(0, 5).map((c) => [c.beat, c.level, c.beatCount]), [[0, 2, 0], [1, 0, 1], [2, 1, 2], [3, 1, 3], [0, 2, 4]]);
  assert.deepEqual(ctx.started.slice(0, 4).map((s) => s.freq), [1760, 1175, 1175, 1760], 'three sounds per bar');
  assert.ok(near(ctx.started[1].t - ctx.started[0].t, 1), 'the muted beat keeps its time');
  m.stop();
});

test('current: null until the first click is due, then that click with the start of its beat', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 60, sub: 2 } });
  assert.equal(m.current(), null);
  assert.equal(m.now(), 0, 'no audio clock before the first start');
  m.start();
  assert.equal(m.current(), null);
  const firstAt = ctx.started[0].t;
  runFor(ctx, 0.7);
  assert.equal(m.now(), ctx.currentTime);
  let c = m.current();
  assert.deepEqual([c.beat, c.sub, c.level, c.beatCount], [0, 1, 2, 0]);
  assert.ok(near(c.beatStart, firstAt));
  runFor(ctx, 0.5);
  c = m.current();
  assert.deepEqual([c.beat, c.sub, c.beatCount], [1, 0, 1]);
  assert.ok(near(c.beatStart, firstAt + 1));
  m.stop();
  assert.equal(m.current(), null);
});

test('start while running does nothing; stop is clean and can be repeated', (t) => {
  timers(t);
  const { m, ctx, held } = rig({ settings: { bpm: 120 } });
  m.start();
  runFor(ctx, 1);
  assert.equal(m.start(), true);
  runFor(ctx, 1);
  const gaps = ctx.started.slice(1).map((s, i) => s.t - ctx.started[i].t);
  for (const g of gaps) assert.ok(near(g, 0.5), 'no second timer and no restart');
  assert.deepEqual(ctx.started.slice(0, 5).map((s) => s.freq), [1760, 1175, 1175, 1175, 1760]);
  m.stop();
  m.stop();
  assert.equal(m.isRunning(), false);
  const count = ctx.started.length;
  runFor(ctx, 1);
  assert.equal(ctx.started.length, count, 'nothing is scheduled after stop');
  assert.deepEqual(held, ['+metronome', '-metronome'], 'the screen is held only while it runs');
});

test('a tempo change takes effect from the next click and the bar carries on', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 120 } });
  m.start();
  runFor(ctx, 1);
  const before = ctx.started.length;
  const lastTime = ctx.started.at(-1).t;
  m.set({ bpm: 60 });
  assert.equal(m.isRunning(), true);
  assert.equal(m.settings.bpm, 60);
  runFor(ctx, 3);
  assert.ok(near(ctx.started[before].t, lastTime + 0.5), 'the click already due keeps its time');
  assert.ok(near(ctx.started[before + 1].t - ctx.started[before].t, 1), 'then the new tempo');
  const freqs = ctx.started.map((s) => s.freq);
  assert.deepEqual(freqs.slice(0, 5), [1760, 1175, 1175, 1175, 1760], 'accents stay every four beats');
  m.stop();
});

test('changing the beats in a bar or the clicks per beat starts the bar again', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 120 } });
  m.start();
  runFor(ctx, 0.8); // beats 1 and 2 are scheduled; beat 3 is next
  const before = ctx.started.length;
  assert.equal(before, 2);
  m.set({ beats: 3 });
  assert.deepEqual(m.settings.levels, [2, 1, 1]);
  runFor(ctx, 2);
  assert.deepEqual(ctx.started.slice(before, before + 4).map((s) => s.freq), [1760, 1175, 1175, 1760]);
  const n = ctx.started.length;
  m.set({ sub: 3 });
  runFor(ctx, 1);
  assert.deepEqual(ctx.started.slice(n, n + 4).map((s) => s.freq), [1760, 880, 880, 1175]);
  m.stop();
});

test('settings are cleaned on the way in, saved, and restored', () => {
  const a = rig();
  assert.deepEqual(a.m.settings, DEFAULT_SETTINGS);
  a.m.set({ bpm: 999, view: 'bars', sub: 9 });
  assert.deepEqual(a.m.settings, { ...DEFAULT_SETTINGS, bpm: 240, view: 'bars' });
  a.m.set({ beats: 6 });
  a.m.tapBeat(1);
  assert.deepEqual(a.m.settings.levels, [2, 2, 1, 1, 1, 1]);
  const b = rig({ saved: a.storage.getItem(STORAGE_KEY) });
  assert.deepEqual(b.m.settings, a.m.settings);
  assert.equal(b.m.isRunning(), false, 'a restored metronome never starts by itself');
});

test('saved settings that are junk, or storage that fails, give the defaults', () => {
  assert.deepEqual(rig({ saved: '{' }).m.settings, DEFAULT_SETTINGS);
  assert.deepEqual(rig({ saved: '"ring"' }).m.settings, DEFAULT_SETTINGS);
  assert.deepEqual(rig({ saved: '{"bpm":"fast","beats":40,"levels":7}' }).m.settings, DEFAULT_SETTINGS);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); } };
  const m = createMetronome({ makeContext: () => new FakeContext(), storage: broken, page: new FakePage(), keep: { hold() {}, release() {} } });
  assert.deepEqual(m.settings, DEFAULT_SETTINGS);
  m.set({ bpm: 100 });
  assert.equal(m.settings.bpm, 100, 'the change still applies for this visit');
});

test('the settings handed out cannot be used to change the metronome behind its back', () => {
  const { m } = rig();
  const s = m.settings;
  assert.throws(() => { 'use strict'; s.bpm = 5; });
  assert.throws(() => { 'use strict'; s.levels[0] = 0; });
  assert.deepEqual(m.settings, DEFAULT_SETTINGS);
});

test('subscribers hear about start, stop, and every settings change, until they leave', (t) => {
  timers(t);
  const { m } = rig();
  let calls = 0;
  const leave = m.subscribe(() => { calls += 1; });
  m.set({ bpm: 100 });
  m.tapBeat(2);
  m.start();
  m.start();
  m.stop();
  m.stop();
  assert.equal(calls, 4);
  leave();
  m.set({ bpm: 110 });
  assert.equal(calls, 4);
  // One subscriber failing does not stop the others, or the metronome.
  let other = 0;
  m.subscribe(() => { throw new Error('view went away'); });
  m.subscribe(() => { other += 1; });
  m.set({ bpm: 120 });
  assert.equal(other, 1);
});

test('it stops itself when the page is hidden', (t) => {
  timers(t);
  const { m, ctx, page, held } = rig();
  m.start();
  runFor(ctx, 0.5);
  page.hide();
  assert.equal(m.isRunning(), false);
  assert.deepEqual(held, ['+metronome', '-metronome']);
});

test('it stops when the song or practice page starts its own metronome', (t) => {
  timers(t);
  const { m, ctx, page, held } = rig();
  m.start();
  runFor(ctx, 0.5);
  page.dispatchEvent(new Event(PAGE_CLICK_EVENT));
  assert.equal(m.isRunning(), false);
  assert.deepEqual(held, ['+metronome', '-metronome']);
});

test('clicks missed while the timer was held up are skipped, not played in a burst', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 120 } });
  m.start();
  runFor(ctx, 1);
  const before = ctx.started.length;
  ctx.currentTime += 5; // the timer did not run for five seconds
  mock.timers.tick(25);
  const late = ctx.started.slice(before);
  assert.ok(late.length <= 1, `one click at most, not ${late.length}`);
  for (const s of late) assert.ok(s.t >= ctx.currentTime, 'nothing is scheduled in the past');
  runFor(ctx, 1);
  const after = ctx.started.slice(before);
  for (let i = 1; i < after.length; i++) assert.ok(near(after[i].t - after[i - 1].t, 0.5));
  m.stop();
});

test('a hold-up of a fifth of a second loses no click, whenever in the beat it comes', (t) => {
  timers(t);
  // 60 bpm: a beat a second. Try the hold-up at every 25 ms of the beat.
  for (let phase = 0; phase < 40; phase++) {
    const { m, ctx } = rig({ settings: { bpm: 60 } });
    m.start();
    runFor(ctx, 1 + phase * 0.025);
    ctx.currentTime += 0.2; // nothing ran for 200 ms: a page being drawn, a file being read
    runFor(ctx, 3);
    const times = ctx.started.map((s) => s.t);
    assert.ok(times.length >= 4);
    for (let i = 1; i < times.length; i++) assert.ok(near(times[i] - times[i - 1], 1), `hold-up ${phase * 25} ms into the beat: a gap of ${times[i] - times[i - 1]} s`);
    m.stop();
  }
});

test('a click that is only a hair late is played at once rather than dropped, and the beat keeps its place', (t) => {
  timers(t);
  const { m, ctx } = rig({ settings: { bpm: 60 } });
  m.start(); // clicks at 0.06, 1.06, 2.06
  runFor(ctx, 0.8); // 1.06 is not yet close enough to be scheduled
  ctx.currentTime += 0.27; // held up until 1.07: the click is 10 ms late
  mock.timers.tick(25);
  assert.equal(ctx.started.length, 2, 'the late click still sounds');
  assert.ok(near(ctx.started[1].t, ctx.currentTime), 'now, not in the past');
  const c = m.current();
  assert.deepEqual([c.beat, c.beatCount], [1, 1], 'and the view shows it');
  runFor(ctx, 1.5);
  assert.ok(near(ctx.started[2].t, 2.06), 'the next beat is where it always was');
  m.stop();
});

test('tap tempo sets the tempo from the gaps between taps', () => {
  const { m, clock } = rig();
  assert.equal(m.tapTempo(), null);
  clock.ms = 500;
  assert.equal(m.tapTempo(), 120);
  assert.equal(m.settings.bpm, 120);
  clock.ms = 900;
  assert.equal(m.tapTempo(), 133);
  assert.equal(m.settings.bpm, 133);
});

test('a phone that cannot make sound leaves the metronome stopped instead of failing', () => {
  const held = [];
  const m = createMetronome({
    makeContext: () => { throw new Error('no audio'); },
    storage: new FakeStorage(), page: new FakePage(), keep: { hold: (r) => held.push(r), release() {} },
  });
  assert.equal(m.start(), false);
  assert.equal(m.isRunning(), false);
  assert.deepEqual(held, []);
});

test('an audio clock that was suspended is resumed on start', (t) => {
  timers(t);
  const { m, ctx } = rig();
  ctx.state = 'suspended';
  m.start();
  assert.equal(ctx.resumed, 1);
  m.stop();
});

test('the audio clock is put to sleep a moment after stopping, unless it was started again', (t) => {
  timers(t);
  const { m, ctx } = rig();
  m.start();
  runFor(ctx, 0.5);
  m.stop();
  assert.equal(ctx.suspended, 0, 'not at once: the fade has to finish');
  mock.timers.tick(1000);
  assert.equal(ctx.suspended, 1);
  m.start();
  assert.equal(ctx.resumed, 2, 'every start wakes it');
  m.stop();
  m.start();
  mock.timers.tick(1000);
  assert.equal(ctx.suspended, 1, 'started again before the pause: left awake');
  m.stop();
});

test("the app's own metronome loads without a browser and starts out stopped", () => {
  assert.equal(metronome.isRunning(), false);
  assert.equal(metronome.now(), 0);
  assert.equal(metronome.current(), null);
  assert.deepEqual(metronome.settings, DEFAULT_SETTINGS);
  metronome.stop();
});
