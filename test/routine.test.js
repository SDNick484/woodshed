// The routine timer state machine (public/routine.js). Times are wall-clock ms; the routine is
// the default 5/8/7/10 minutes, so blocks end at 300 000, 780 000, 1 200 000 and 1 800 000.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRun, start, pause, resume, skip, end, tick, view, minutesPracticed,
} from '../public/routine.js';

const MIN = 60_000;
const BLOCKS = [
  { kind: 'warmup', label: 'Warm-up', minutes: 5 },
  { kind: 'changes', label: 'Chord changes', minutes: 8 },
  { kind: 'strumming', label: 'Strumming', minutes: 7 },
  { kind: 'song', label: 'Song work', minutes: 10 },
];
const fresh = () => createRun(BLOCKS);
const blockEnd = (index) => ({ type: 'block-end', index });
const FINISHED = { type: 'finished' };

test('a new run has not started', () => {
  const run = fresh();
  assert.deepEqual(run.spent, [0, 0, 0, 0]);
  assert.equal(run.index, 0);
  assert.equal(run.runningSince, null);
  assert.equal(run.finished, false);
  assert.equal(run.announced, -1);
  const v = view(run, 123_456);
  assert.equal(v.index, 0);
  assert.equal(v.remainingMs, 5 * MIN);
  assert.equal(v.elapsedMs, 0);
  assert.equal(v.totalMs, 30 * MIN);
  assert.equal(v.paused, false);
  assert.equal(v.finished, false);
  assert.deepEqual(tick(run, 10 * MIN).events, []);
  assert.equal(minutesPracticed(run, 10 * MIN), 0);
});

test('createRun refuses an empty or nonsensical routine', () => {
  assert.throws(() => createRun([]), TypeError);
  assert.throws(() => createRun([{ kind: 'song', label: 'Song', minutes: 0 }]), TypeError);
  assert.throws(() => createRun([{ kind: 'song', label: 'Song', minutes: 'x' }]), TypeError);
});

test('running: view counts down the current block', () => {
  const run = start(fresh(), 0);
  const v = view(run, 60_000);
  assert.equal(v.index, 0);
  assert.equal(v.block.label, 'Warm-up');
  assert.equal(v.remainingMs, 240_000);
  assert.equal(v.elapsedMs, 60_000);
  assert.equal(v.paused, false);
});

test('transitions return new runs and leave the old one alone', () => {
  const a = fresh();
  const b = start(a, 0);
  assert.notEqual(a, b);
  assert.equal(a.runningSince, null);
  const c = pause(b, 1000);
  assert.equal(b.runningSince, 0);
  assert.deepEqual(b.spent, [0, 0, 0, 0]);
  assert.deepEqual(c.spent, [1000, 0, 0, 0]);
});

test('pause and resume: time paused is not counted', () => {
  let run = start(fresh(), 0);
  run = pause(run, 60_000);
  assert.equal(view(run, 300_000).paused, true);
  assert.equal(view(run, 300_000).remainingMs, 240_000);
  run = resume(run, 600_000);
  const v = view(run, 660_000);
  assert.equal(v.index, 0);
  assert.equal(v.remainingMs, 180_000);
  assert.equal(v.paused, false);
});

test('tick announces a block end once', () => {
  let run = start(fresh(), 0);
  let r = tick(run, 299_999);
  assert.deepEqual(r.events, []);
  r = tick(r.run, 300_000);
  assert.deepEqual(r.events, [blockEnd(0)]);
  run = r.run;
  assert.equal(view(run, 300_000).index, 1);
  r = tick(run, 300_500);
  assert.deepEqual(r.events, []);
  assert.equal(view(r.run, 300_500).remainingMs, 8 * MIN - 500);
});

test('asleep past two blocks: each end once, in order, remaining time carried', () => {
  // Review Focus 1.
  const run = start(fresh(), 0);
  const r = tick(run, 1_000_000);
  assert.deepEqual(r.events, [blockEnd(0), blockEnd(1)]);
  const v = view(r.run, 1_000_000);
  assert.equal(v.index, 2);
  assert.equal(v.block.kind, 'strumming');
  assert.equal(v.remainingMs, 7 * MIN - (1_000_000 - 780_000)); // 200 000
  assert.equal(v.remainingMs, 200_000);
  assert.equal(v.elapsedMs, 1_000_000);
  assert.deepEqual(r.run.spent, [5 * MIN, 8 * MIN, 220_000, 0]);
  assert.deepEqual(tick(r.run, 1_000_250).events, []);
  // The next end still comes at the right wall-clock time.
  assert.deepEqual(tick(r.run, 1_199_999).events, []);
  assert.deepEqual(tick(r.run, 1_200_000).events, [blockEnd(2)]);
});

test('view catches up without a tick, and the next tick still announces', () => {
  const run = start(fresh(), 0);
  const v = view(run, 1_000_000);
  assert.equal(v.index, 2);
  assert.equal(v.remainingMs, 200_000);
  assert.deepEqual(tick(run, 1_000_000).events, [blockEnd(0), blockEnd(1)]);
});

test('paused while asleep: the ends before the pause are still announced, once', () => {
  let run = start(fresh(), 0);
  run = pause(run, 1_000_000); // the page paused on wake, before its first tick
  const r = tick(run, 5_000_000);
  assert.deepEqual(r.events, [blockEnd(0), blockEnd(1)]);
  assert.equal(view(r.run, 5_000_000).remainingMs, 200_000);
  assert.deepEqual(tick(r.run, 5_000_001).events, []);
});

test('reloaded mid-routine: a JSON round trip keeps working', () => {
  let run = start(fresh(), 0);
  run = tick(run, 310_000).run;
  const restored = JSON.parse(JSON.stringify(run));
  assert.deepEqual(restored, run);
  // Nothing already announced is announced again; the time continues.
  assert.deepEqual(tick(restored, 400_000).events, []);
  assert.equal(view(restored, 400_000).remainingMs, 8 * MIN - 100_000);
  const later = tick(restored, 1_000_000);
  assert.deepEqual(later.events, [blockEnd(1)]);
  // A paused run restores too.
  const paused = JSON.parse(JSON.stringify(pause(later.run, 1_010_000)));
  assert.equal(view(paused, 9_999_999).remainingMs, 190_000);
  const resumed = resume(paused, 2_000_000);
  assert.equal(view(resumed, 2_010_000).remainingMs, 180_000);
});

test('past the whole routine: every end, then finished, once', () => {
  const run = start(fresh(), 0);
  const r = tick(run, 31 * MIN);
  assert.deepEqual(r.events, [blockEnd(0), blockEnd(1), blockEnd(2), blockEnd(3), FINISHED]);
  assert.deepEqual(tick(r.run, 32 * MIN).events, []);
  assert.deepEqual(tick(r.run, 99 * MIN).events, []);
  const v = view(r.run, 32 * MIN);
  assert.equal(v.finished, true);
  assert.equal(v.paused, false);
  assert.equal(v.remainingMs, 0);
  assert.equal(v.elapsedMs, 30 * MIN, 'time past the end is not counted');
  assert.equal(minutesPracticed(r.run, 99 * MIN), 30);
});

test('finished arrives once after the last block end was already announced', () => {
  let run = start(fresh(), 0);
  run = tick(run, 1_200_000).run; // blocks 0 to 2 announced
  const r = tick(run, 1_800_000);
  assert.deepEqual(r.events, [blockEnd(3), FINISHED]);
  assert.deepEqual(tick(r.run, 1_800_001).events, []);
});

test('skip moves on, counts the time spent, and announces nothing', () => {
  let run = start(fresh(), 0);
  run = skip(run, 10_000);
  assert.equal(run.index, 1);
  assert.deepEqual(run.spent, [10_000, 0, 0, 0]);
  assert.deepEqual(tick(run, 10_000).events, []);
  const v = view(run, 70_000);
  assert.equal(v.index, 1);
  assert.equal(v.remainingMs, 8 * MIN - 60_000);
  assert.equal(v.elapsedMs, 70_000);
  // Block 1 then runs out on its own and is announced as usual.
  assert.deepEqual(tick(run, 10_000 + 8 * MIN).events, [blockEnd(1)]);
});

test('skip while paused stays paused', () => {
  let run = pause(start(fresh(), 0), 20_000);
  run = skip(run, 50_000);
  const v = view(run, 90_000);
  assert.equal(v.index, 1);
  assert.equal(v.paused, true);
  assert.equal(v.remainingMs, 8 * MIN);
  assert.equal(v.elapsedMs, 20_000);
});

test('skipping the last block finishes the run: no block end, finished once', () => {
  let run = start(fresh(), 0);
  for (const t of [1000, 2000, 3000]) run = skip(run, t);
  assert.equal(run.index, 3);
  run = skip(run, 4000);
  assert.equal(run.finished, true);
  const r = tick(run, 5000);
  assert.deepEqual(r.events, [FINISHED]);
  assert.deepEqual(tick(r.run, 6000).events, []);
  assert.equal(minutesPracticed(run, 9 * MIN), 1);
});

test('end stops the clock; the next tick says finished once', () => {
  let run = start(fresh(), 0);
  run = tick(run, 300_000).run;
  run = end(run, 400_000);
  const v = view(run, 900_000);
  assert.equal(v.finished, true);
  assert.equal(v.paused, false);
  assert.equal(v.elapsedMs, 400_000);
  const r = tick(run, 900_000);
  assert.deepEqual(r.events, [FINISHED], 'the cut-short block is not announced');
  assert.deepEqual(tick(r.run, 900_001).events, []);
  assert.equal(minutesPracticed(run, 900_000), 7);
});

test('transitions on a finished run change nothing', () => {
  const done = end(start(fresh(), 0), 30_000);
  for (const next of [start(done, 40_000), resume(done, 40_000), pause(done, 40_000), skip(done, 40_000)]) {
    assert.deepEqual(next, done);
  }
});

test('start twice and resume while running change nothing', () => {
  const run = start(fresh(), 0);
  assert.deepEqual(start(run, 5000), run);
  assert.deepEqual(resume(run, 5000), run);
  assert.deepEqual(pause(fresh(), 5000), fresh(), 'pausing before start does nothing');
});

test('minutesPracticed rounds up whole minutes', () => {
  const run = start(fresh(), 0);
  assert.equal(minutesPracticed(fresh(), 61_000), 0, 'never started');
  assert.equal(minutesPracticed(run, 0), 0);
  assert.equal(minutesPracticed(run, 1), 1);
  assert.equal(minutesPracticed(run, 60_000), 1);
  assert.equal(minutesPracticed(run, 61_000), 2);
  assert.equal(minutesPracticed(pause(run, 61_000), 999_000), 2);
});

test('a clock that steps backwards counts no negative time', () => {
  const run = start(fresh(), 100_000);
  const v = view(run, 50_000);
  assert.equal(v.elapsedMs, 0);
  assert.equal(v.remainingMs, 5 * MIN);
  assert.deepEqual(tick(run, 50_000).events, []);
});

test('a one-block run (the 60 s change test)', () => {
  let run = start(createRun([{ kind: 'changes', label: 'C ↔ G', minutes: 1 }]), 1000);
  assert.equal(view(run, 31_000).remainingMs, 30_000);
  const r = tick(run, 61_000);
  assert.deepEqual(r.events, [blockEnd(0), FINISHED]);
  run = r.run;
  assert.equal(view(run, 70_000).finished, true);
});
