// The screen keeper behind the Metronome tab (public/keepawake.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKeepAwake } from '../public/keepawake.js';

test('the screen stays on while anyone holds it, and apply runs only on a change', () => {
  const calls = [];
  const k = createKeepAwake((on) => calls.push(on));
  k.hold('metronome'); k.hold('run'); k.hold('run');
  k.release('metronome');
  assert.equal(k.isOn(), true);
  k.release('run'); k.release('run');
  assert.deepEqual(calls, [true, false]);
});

test('releasing something that was never held changes nothing', () => {
  const calls = [];
  const k = createKeepAwake((on) => calls.push(on));
  k.release('run');
  assert.equal(k.isOn(), false);
  assert.deepEqual(calls, []);
});

test('a failure to change the screen setting does not reach the caller', () => {
  const k = createKeepAwake(() => {
    throw new Error('no window');
  });
  k.hold('metronome');
  assert.equal(k.isOn(), true);
  k.release('metronome');
  assert.equal(k.isOn(), false);
});
