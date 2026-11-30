// The routine template API (spec 4.3.1, 4.6).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.js';

let app;
beforeEach(async () => {
  app = await startApp();
});
afterEach(() => app.close());

const req = (m, p, b) => app.request(m, p, b);

const DEFAULT = [
  { kind: 'warmup', label: 'Warm-up', minutes: 5 },
  { kind: 'changes', label: 'Chord changes', minutes: 8 },
  { kind: 'strumming', label: 'Strumming', minutes: 7 },
  { kind: 'song', label: 'Song work', minutes: 10 },
];

test('the default routine is 5/8/7/10', async () => {
  const r = await req('GET', '/api/routine');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { blocks: DEFAULT });
});

test('PUT reorders and changes minutes; GET returns the new order', async () => {
  const blocks = [
    { kind: 'song', label: 'Song work', minutes: 12 },
    { kind: 'warmup', label: 'Spider walk', minutes: 3 },
    { kind: 'changes', label: 'Chord changes', minutes: 6 },
  ];
  const put = await req('PUT', '/api/routine', { blocks });
  assert.equal(put.status, 200);
  assert.deepEqual(put.json, { blocks });
  assert.deepEqual((await req('GET', '/api/routine')).json, { blocks });

  // Putting the default back restores it, strumming included.
  assert.equal((await req('PUT', '/api/routine', { blocks: DEFAULT })).status, 200);
  assert.deepEqual((await req('GET', '/api/routine')).json, { blocks: DEFAULT });
});

test('labels are trimmed', async () => {
  const r = await req('PUT', '/api/routine', { blocks: [{ kind: 'warmup', label: '  Warm-up  ', minutes: 1 }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.blocks, [{ kind: 'warmup', label: 'Warm-up', minutes: 1 }]);
});

async function refused(body, pattern) {
  const before = (await req('GET', '/api/routine')).json;
  const r = await req('PUT', '/api/routine', body);
  assert.equal(r.status, 400, JSON.stringify(r.json));
  assert.match(r.json.error, pattern);
  assert.deepEqual((await req('GET', '/api/routine')).json, before, 'nothing is stored');
}

test('a duplicate kind is 400', () =>
  refused(
    { blocks: [{ kind: 'warmup', label: 'A', minutes: 5 }, { kind: 'warmup', label: 'B', minutes: 5 }] },
    /blocks\[1\]\.kind/
  ));

test('minutes: 0 is 400', () => refused({ blocks: [{ kind: 'warmup', label: 'Warm-up', minutes: 0 }] }, /blocks\[0\]\.minutes/));

test('zero blocks is 400', () => refused({ blocks: [] }, /blocks/));

test('other bad input is 400 and names the field', async () => {
  await refused({}, /blocks/);
  await refused({ blocks: 'warmup' }, /blocks/);
  await refused({ blocks: [...DEFAULT, { kind: 'warmup', label: 'Again', minutes: 1 }] }, /at most 4/);
  await refused({ blocks: [{ kind: 'scales', label: 'Scales', minutes: 5 }] }, /blocks\[0\]\.kind/);
  await refused({ blocks: [{ kind: 'warmup', label: '   ', minutes: 5 }] }, /blocks\[0\]\.label/);
  await refused({ blocks: [{ kind: 'warmup', label: 'x'.repeat(41), minutes: 5 }] }, /blocks\[0\]\.label/);
  await refused({ blocks: [{ kind: 'warmup', label: 'Warm-up', minutes: 61 }] }, /blocks\[0\]\.minutes/);
  await refused({ blocks: [{ kind: 'warmup', label: 'Warm-up', minutes: 2.5 }] }, /blocks\[0\]\.minutes/);
  await refused({ blocks: [null] }, /blocks\[0\]/);
});
