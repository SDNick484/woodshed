// The metronome's pure parts (public/metronome.js) and its scheduler, run against a fake
// AudioContext so the tests need no browser.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { beatTimes, clampBpm, TapTempo, Metronome, PAGE_CLICK_EVENT } from '../public/metronome.js';

test('beatTimes at 120 bpm: five beats, accents on 0 and 4', () => {
  const beats = beatTimes({ start: 0, bpm: 120, fromBeat: 0, until: 2.01, beatsPerBar: 4 });
  assert.deepEqual(beats.map((b) => b.time), [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(beats.map((b) => b.beat), [0, 1, 2, 3, 4]);
  assert.deepEqual(beats.map((b) => b.accent), [true, false, false, false, true]);
});

test('beatTimes with three beats per bar accents beat 3', () => {
  const beats = beatTimes({ start: 0, bpm: 120, fromBeat: 0, until: 2.01, beatsPerBar: 3 });
  assert.deepEqual(beats.map((b) => b.accent), [true, false, false, true, false]);
});

test('beatTimes starts at fromBeat and stops before until', () => {
  const beats = beatTimes({ start: 10, bpm: 60, fromBeat: 3, until: 15, beatsPerBar: 4 });
  assert.deepEqual(beats, [
    { time: 13, beat: 3, accent: false },
    { time: 14, beat: 4, accent: true },
  ]);
  assert.deepEqual(beatTimes({ start: 0, bpm: 60, fromBeat: 0, until: 0, beatsPerBar: 4 }), []);
});

test('clampBpm keeps 30 to 250 and rounds', () => {
  assert.equal(clampBpm(10), 30);
  assert.equal(clampBpm(400), 250);
  assert.equal(clampBpm(99.6), 100);
  assert.equal(clampBpm('72'), 72);
  assert.equal(clampBpm(NaN), 80);
  assert.equal(clampBpm(undefined), 80);
});

test('TapTempo averages the last intervals and resets after a 2 s gap', () => {
  const tap = new TapTempo();
  assert.equal(tap.tap(0), null);
  assert.equal(tap.tap(500), 120);
  assert.equal(tap.tap(1000), 120);
  assert.equal(tap.tap(1500), 120);
  assert.equal(tap.tap(4000), null, 'a 2500 ms gap starts over');
  assert.equal(tap.tap(5000), 60);
});

test('TapTempo uses only the last four intervals', () => {
  const tap = new TapTempo();
  // One slow interval (1000 ms), then four at 400 ms: the slow one drops out.
  for (const t of [0, 1000, 1400, 1800, 2200]) tap.tap(t);
  assert.equal(tap.tap(2600), 150);
});

test('TapTempo clamps to the metronome range', () => {
  const tap = new TapTempo();
  tap.tap(0);
  assert.equal(tap.tap(100), 250);
});

// A fake Web Audio clock: enough of AudioContext for the scheduler, with currentTime set by
// the test.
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
  start(t) { this.ctx.started.push({ t, freq: this.frequency.value, node: this }); }
  stop(t) { this.stopAt = t; }
}
class FakeContext {
  constructor() { this.currentTime = 0; this.started = []; this.destination = {}; this.gains = []; }
  resume() { return Promise.resolve(); }
  createOscillator() { return new FakeNode(this); }
  createGain() { const g = new FakeNode(this); this.gains.push(g); return g; }
}

function runFor(ctx, seconds) {
  // Advance the audio clock and the 25 ms interval together.
  for (let t = 0; t < seconds; t += 0.025) {
    ctx.currentTime += 0.025;
    mock.timers.tick(25);
  }
}

test('Metronome schedules accented beats and stops cleanly', (t) => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  t.after(() => mock.timers.reset());
  const ctx = new FakeContext();
  const metro = new Metronome({ context: ctx });
  const beats = [];
  metro.onBeat = (beat, accent) => beats.push([beat, accent]);
  assert.equal(metro.running, false);
  metro.start(120, { beatsPerBar: 3 });
  assert.equal(metro.running, true);
  assert.equal(metro.bpm, 120);
  runFor(ctx, 2);
  assert.deepEqual(beats.slice(0, 4), [[0, true], [1, false], [2, false], [3, true]]);
  const gaps = ctx.started.slice(1).map((s, i) => s.t - ctx.started[i].t);
  for (const g of gaps) assert.ok(Math.abs(g - 0.5) < 1e-9);
  assert.equal(ctx.started[0].freq > ctx.started[1].freq, true, 'the accent is higher');
  metro.stop();
  assert.equal(metro.running, false);
  const count = ctx.started.length;
  runFor(ctx, 1);
  assert.equal(ctx.started.length, count, 'nothing is scheduled after stop');
});

test('Metronome clicks ramp in and out over 5 ms', (t) => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  t.after(() => mock.timers.reset());
  const ctx = new FakeContext();
  const metro = new Metronome({ context: ctx });
  metro.start(60);
  const { node, t: at } = ctx.started[0];
  // The oscillator's own gain node is the one created just before it in the click.
  const env = ctx.gains.find((g) => g.gain.calls.some(([kind, , when]) => kind === 'set' && when === at));
  assert.ok(env, 'the click has an envelope');
  assert.deepEqual(env.gain.calls[0], ['set', 0, at]);
  assert.equal(env.gain.calls[1][0], 'linear');
  assert.ok(Math.abs(env.gain.calls[1][2] - (at + 0.005)) < 1e-9);
  const last = env.gain.calls.at(-1);
  assert.deepEqual([last[0], last[1]], ['linear', 0]);
  assert.ok(node.stopAt >= last[2]);
  metro.stop();
});

test('setBpm while running changes tempo from the next beat without restarting', (t) => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  t.after(() => mock.timers.reset());
  const ctx = new FakeContext();
  const metro = new Metronome({ context: ctx });
  const beats = [];
  metro.onBeat = (beat) => beats.push(beat);
  metro.start(120);
  runFor(ctx, 1);
  const before = ctx.started.length;
  const lastTime = ctx.started.at(-1).t;
  metro.setBpm(60);
  assert.equal(metro.running, true);
  assert.equal(metro.bpm, 60);
  runFor(ctx, 3);
  assert.ok(Math.abs(ctx.started[before].t - (lastTime + 1)) < 1e-9, 'next beat one second later');
  assert.ok(Math.abs(ctx.started[before + 1].t - ctx.started[before].t - 1) < 1e-9);
  assert.deepEqual(beats, beats.map((_, i) => i), 'beat numbers carry on, no restart');
  // The song page sets the tempo by assignment; that goes through setBpm and clamps.
  metro.bpm = 400;
  assert.equal(metro.bpm, 250);
  metro.stop();
});

test('Metronome imports and constructs without an AudioContext', () => {
  assert.equal(typeof globalThis.AudioContext, 'undefined');
  const metro = new Metronome();
  assert.equal(metro.running, false);
  metro.stop(); // stopping a metronome that never started is harmless
  assert.equal(metro.running, false);
});

test('Metronome tells the page when it starts, so the Metronome tab can stop its own', (t) => {
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  t.after(() => mock.timers.reset());
  const page = new EventTarget();
  globalThis.document = page;
  t.after(() => delete globalThis.document);
  let heard = 0;
  page.addEventListener(PAGE_CLICK_EVENT, () => (heard += 1));
  const metro = new Metronome({ context: new FakeContext() });
  metro.start(100);
  assert.equal(heard, 1);
  metro.setBpm(120);
  assert.equal(heard, 1, 'a tempo change is not a start');
  metro.stop();
});
