// Pure helpers behind the Practice page (public/practicelogic.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_KEY,
  STRUM_KEY,
  DEFAULT_BLOCKS,
  FALLBACK_BPM,
  readJson,
  writeJson,
  removeKey,
  newPractice,
  restorePractice,
  fmtClock,
  isPauseKey,
  totalMinutes,
  songPairs,
  pairSuggestions,
  lastBest,
  songGroups,
  exerciseBpm,
  reviewInitial,
  startChangeTest,
  changeTestStep,
  moveBlock,
  addBlock,
  removeBlock,
  missingKinds,
  pairDiagrams,
  songWorkLayout,
} from '../public/practicelogic.js';
import { start, tick, end, skip } from '../public/routine.js';

const MIN = 60_000;

/** A Storage-like object backed by a Map. */
function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    map: m,
  };
}

/** A Storage whose every call throws, like Safari private mode or blocked site data. */
const throwingStorage = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
  removeItem() {
    throw new Error('SecurityError');
  },
};

test('storage keys match the spec', () => {
  assert.equal(RUN_KEY, 'woodshed.routine');
  assert.equal(STRUM_KEY, 'woodshed.strum');
});

test('storage helpers round-trip JSON and never throw', () => {
  const s = memoryStorage();
  assert.equal(writeJson(s, 'k', { a: 1 }), true);
  assert.deepEqual(readJson(s, 'k'), { a: 1 });
  assert.equal(removeKey(s, 'k'), true);
  assert.equal(readJson(s, 'k'), null);

  s.setItem('bad', '{not json');
  assert.equal(readJson(s, 'bad'), null);

  for (const st of [throwingStorage, null, undefined]) {
    assert.equal(readJson(st, 'k'), null);
    assert.equal(writeJson(st, 'k', { a: 1 }), false);
    assert.equal(removeKey(st, 'k'), false);
  }
});

test('a practice survives JSON and a reload mid-block keeps its time', () => {
  const s = memoryStorage();
  const p = newPractice(DEFAULT_BLOCKS);
  p.run = start(p.run, 0);
  p.changes.push({ chord_a: 'G', chord_b: 'C', count: 31 });
  p.reached[4] = 72;
  writeJson(s, RUN_KEY, p);

  const back = restorePractice(readJson(s, RUN_KEY));
  assert.deepEqual(back, p);
  // 7 minutes in: block 1 (8 min) with 6 minutes left, and block 0's end announced once.
  const { run, events } = tick(back.run, 7 * MIN);
  assert.deepEqual(events, [{ type: 'block-end', index: 0 }]);
  assert.equal(run.index, 1);
});

test('restorePractice refuses anything that is not a saved practice', () => {
  const good = newPractice(DEFAULT_BLOCKS);
  for (const bad of [
    null,
    'x',
    [],
    {},
    { ...good, v: 2 },
    { ...good, run: null },
    { ...good, run: { ...good.run, blocks: [] } },
    { ...good, run: { ...good.run, index: 9 } },
    { ...good, run: { ...good.run, spent: [0] } },
    { ...good, run: { ...good.run, runningSince: 'now' } },
    { ...good, run: { ...good.run, blocks: [{ kind: 'warmup', label: 'W', minutes: -1 }, ...good.run.blocks.slice(1)] } },
  ]) {
    assert.equal(restorePractice(bad), null, JSON.stringify(bad));
  }
});

test('restorePractice drops bad extras but keeps the run', () => {
  const p = newPractice(DEFAULT_BLOCKS);
  const back = restorePractice({
    ...p,
    song_id: 'seven',
    changes: [{ chord_a: 'G', chord_b: 'C', count: 30 }, { chord_a: 'G' }, 'junk'],
    reached: { 3: 80, 4: 'fast', x: 90 },
    test: { chord_a: 'G' },
  });
  assert.deepEqual(back.run, p.run);
  assert.equal(back.song_id, null);
  assert.deepEqual(back.changes, [{ chord_a: 'G', chord_b: 'C', count: 30 }]);
  assert.deepEqual(back.reached, { 3: 80 });
  assert.equal(back.test, null);
});

test('fmtClock rounds up to whole seconds', () => {
  assert.equal(fmtClock(0), '0:00');
  assert.equal(fmtClock(1), '0:01');
  assert.equal(fmtClock(59_001), '1:00');
  assert.equal(fmtClock(5 * MIN), '5:00');
  assert.equal(fmtClock(5 * MIN - 1000), '4:59');
  assert.equal(fmtClock(-5), '0:00');
  assert.equal(fmtClock(65 * MIN), '65:00');
});

test('the default template is 5/8/7/10, 30 minutes', () => {
  assert.deepEqual(
    DEFAULT_BLOCKS.map((b) => [b.kind, b.label, b.minutes]),
    [
      ['warmup', 'Warm-up', 5],
      ['changes', 'Chord changes', 8],
      ['strumming', 'Strumming', 7],
      ['song', 'Song work', 10],
    ]
  );
  assert.equal(totalMinutes(DEFAULT_BLOCKS), 30);
});

test('songPairs: adjacent pairs, each once, no chord with itself, non-chords skipped', () => {
  assert.deepEqual(songPairs(['G', 'C', 'D', 'G', 'C', 'C', 'Em']), [
    ['G', 'C'],
    ['C', 'D'],
    ['D', 'G'],
    ['C', 'Em'],
  ]);
  assert.deepEqual(songPairs(['G', 'N.C.', 'C']), [['G', 'C']]); // a non-chord is left out of the list
  assert.deepEqual(songPairs([]), []);
});

const progressPairs = [
  { pair: 'C|G', label: 'C ↔ G', points: [{ date: '2026-11-20', best: 34 }, { date: '2026-11-27', best: 31 }] },
  { pair: 'A|E', label: 'A ↔ E', points: [{ date: '2026-11-10', best: 22 }] },
];

test('lastBest is the most recent day, in either order', () => {
  assert.deepEqual(lastBest(progressPairs, 'G', 'C'), { best: 31, date: '2026-11-27' });
  assert.deepEqual(lastBest(progressPairs, 'C', 'G'), { best: 31, date: '2026-11-27' });
  assert.equal(lastBest(progressPairs, 'D', 'G'), null);
  assert.equal(lastBest([], 'D', 'G'), null);
});

test('pairSuggestions: learning songs first, then logged pairs, deduplicated by pairKey', () => {
  const songs = [
    { id: 1, title: 'Queued one', status: 'queued', chords: ['F', 'Bb'] },
    { id: 2, title: 'Learning one', status: 'learning', chords: ['G', 'C', 'D'] },
    { id: 3, title: 'Learning two', status: 'learning', chords: ['D', 'C'] },
  ];
  const out = pairSuggestions(songs, progressPairs);
  assert.deepEqual(
    out.map((p) => [p.key, p.chord_a, p.chord_b, p.last?.best ?? null]),
    [
      ['C|G', 'G', 'C', 31],
      ['C|D', 'C', 'D', null],
      ['A|E', 'A', 'E', 22],
    ]
  );
  assert.deepEqual(out[1].songs, ['Learning one', 'Learning two']);
  assert.equal(out[0].label, 'G ↔ C');
  assert.deepEqual(out[2].songs, []);
  assert.deepEqual(pairSuggestions([], []), []);
});

test('songGroups: Learning, then Bring to lesson, then the rest', () => {
  const songs = [
    { id: 1, title: 'b', status: 'mastered' },
    { id: 2, title: 'a', status: 'queued' },
    { id: 3, title: 'Zed', status: 'learning' },
    { id: 4, title: 'alpha', status: 'learning' },
    { id: 5, title: 'c', status: 'bring_to_lesson' },
    { id: 6, title: 'd', status: 'playable' },
  ];
  assert.deepEqual(
    songGroups(songs).map((g) => [g.label, g.songs.map((s) => s.id)]),
    [
      ['Learning', [4, 3]],
      ['Bring to lesson', [5]],
      ['Other songs', [2, 6, 1]],
    ]
  );
  assert.deepEqual(songGroups([]), []);
});

test('exerciseBpm: the target, else the best, else 60', () => {
  assert.equal(exerciseBpm({ target_bpm: 70, best_bpm: 90 }), 70);
  assert.equal(exerciseBpm({ target_bpm: null, best_bpm: 90 }), 90);
  assert.equal(exerciseBpm({ target_bpm: null, best_bpm: null }), FALLBACK_BPM);
  assert.equal(FALLBACK_BPM, 60);
});

test('reviewInitial prefills from the run', () => {
  const p = newPractice(DEFAULT_BLOCKS);
  p.run = start(p.run, 0);
  p.run = skip(p.run, 61_000); // 61 s of warm-up
  p.run = skip(p.run, 61_000 + 30_000); // 30 s of changes
  p.run = end(p.run, 61_000 + 30_000 + 10_000); // 10 s of strumming
  p.song_id = 7;
  p.changes = [
    { chord_a: 'G', chord_b: 'C', count: 31 },
    { chord_a: 'D', chord_b: 'A', count: 28 },
  ];
  p.reached = { 4: 72, 9: 80 };
  const exercises = [
    { id: 9, name: 'Spider' },
    { id: 4, name: 'Scale' },
  ];
  const init = reviewInitial(p, { now: 999_999, today: '2026-11-29', exercises, strumPattern: ' D DU UDU ' });
  assert.deepEqual(init, {
    date: '2026-11-29',
    minutes: 2,
    song_id: 7,
    notes: 'Strumming: D DU UDU',
    source: 'routine',
    changes: [
      { chord_a: 'G', chord_b: 'C', count: 31 },
      { chord_a: 'D', chord_b: 'A', count: 28 },
    ],
    tempos: [
      { exercise_id: 9, name: 'Spider', bpm: 80 },
      { exercise_id: 4, name: 'Scale', bpm: 72 },
    ],
  });
});

test('reviewInitial: no strumming time or no pattern means no note', () => {
  const p = newPractice(DEFAULT_BLOCKS);
  p.run = end(start(p.run, 0), 1000);
  const init = reviewInitial(p, { now: 1000, today: '2026-11-29', exercises: [], strumPattern: 'D DU' });
  assert.equal(init.notes, '');
  assert.equal(init.minutes, 1);
  assert.equal(init.song_id, null);
  assert.deepEqual(init.tempos, []);
});

test('change test: 3-2-1 count-in, then 60 s, then done once', () => {
  let t = startChangeTest('G', 'C', 0);
  let s = changeTestStep(t, 0);
  assert.equal(s.phase, 'countin');
  assert.equal(s.secondsLeft, 3);
  assert.equal(changeTestStep(t, 2100).secondsLeft, 1);

  s = changeTestStep(t, 3000);
  assert.equal(s.phase, 'timing');
  assert.equal(s.secondsLeft, 60);
  t = s.test;
  s = changeTestStep(t, 33_000);
  assert.equal(s.secondsLeft, 30);
  assert.equal(s.ended, false);
  t = s.test;

  // Asleep past the end: done, reported once.
  s = changeTestStep(t, 70_000);
  assert.equal(s.phase, 'done');
  assert.equal(s.ended, true);
  assert.equal(s.secondsLeft, 0);
  s = changeTestStep(s.test, 71_000);
  assert.equal(s.phase, 'done');
  assert.equal(s.ended, false);

  // The test is plain JSON, so it survives a reload.
  const again = changeTestStep(JSON.parse(JSON.stringify(changeTestStep(startChangeTest('G', 'C', 0), 4000).test)), 30_000);
  assert.equal(again.secondsLeft, 33);
  assert.deepEqual([again.test.chord_a, again.test.chord_b], ['G', 'C']);
});

test('settings helpers: move, add a missing kind, remove', () => {
  const blocks = DEFAULT_BLOCKS.map((b) => ({ ...b }));
  assert.deepEqual(moveBlock(blocks, 3, -1).map((b) => b.kind), ['warmup', 'changes', 'song', 'strumming']);
  assert.deepEqual(moveBlock(blocks, 0, -1).map((b) => b.kind), ['warmup', 'changes', 'strumming', 'song']);
  assert.deepEqual(moveBlock(blocks, 3, 1).map((b) => b.kind), ['warmup', 'changes', 'strumming', 'song']);
  assert.deepEqual(blocks.map((b) => b.kind), ['warmup', 'changes', 'strumming', 'song'], 'not mutated');

  const fewer = removeBlock(blocks, 1);
  assert.deepEqual(fewer.map((b) => b.kind), ['warmup', 'strumming', 'song']);
  assert.deepEqual(missingKinds(fewer), ['changes']);
  assert.deepEqual(missingKinds(blocks), []);
  assert.deepEqual(addBlock(fewer, 'changes').at(-1), { kind: 'changes', label: 'Chord changes', minutes: 8 });
  assert.deepEqual(addBlock(blocks, 'changes'), blocks, 'a kind already there is not added again');
  assert.deepEqual(removeBlock([blocks[0]], 0), [blocks[0]], 'the last block stays');
});

// ---- chord diagrams for the pair being practised

const figures = (html) => html.match(/<figure[\s\S]*?<\/figure>/g) ?? [];

test('pairDiagrams draws one chord box per chord, named, with the root marked', () => {
  const figs = figures(pairDiagrams('G', 'C'));
  assert.equal(figs.length, 2);
  assert.match(figs[0], /<figcaption>G<\/figcaption>/);
  assert.match(figs[1], /<figcaption>C<\/figcaption>/);
  for (const f of figs) {
    assert.match(f, /<svg class="chord-box"/);
    assert.match(f, /class="cb-dot root"/);
  }
});

test('pairDiagrams uses the open shape first', () => {
  // Open G: 3 2 0 0 0 3, so the low E dot sits on fret 3 and there is no "fr" label.
  const [g] = figures(pairDiagrams('G', 'C'));
  assert.doesNotMatch(g, /cb-base/);
  assert.equal((g.match(/class="cb-open"/g) ?? []).length, 3);
});

test('pairDiagrams leaves out a chord it does not know', () => {
  const figs = figures(pairDiagrams('G', 'Hx'));
  assert.equal(figs.length, 1);
  assert.match(figs[0], /<figcaption>G<\/figcaption>/);
});

test('pairDiagrams is empty while both boxes are blank or unknown', () => {
  assert.equal(pairDiagrams('', ''), '');
  assert.equal(pairDiagrams('  ', 'nope'), '');
});

test('pairDiagrams trims what was typed', () => {
  assert.match(pairDiagrams(' Em ', ''), /<figcaption>Em<\/figcaption>/);
});

// ---- what the Song work block shows for the picked song (spec 4.1)

test('songWorkLayout: no song picked shows nothing', () => {
  assert.equal(songWorkLayout(null), null);
});

test('songWorkLayout: every picked song keeps Song page and the tab link under the picker', () => {
  // The spec's anti-goal: a song with no music must not be slower to use than before.
  for (const song of [{ id: 1, has_tab: false, has_sheet: false }, { id: 2, has_tab: true, has_sheet: false }]) {
    assert.deepEqual(songWorkLayout(song).links, ['song', 'tab'], `song ${song.id}`);
  }
});

test('songWorkLayout: Scan a page joins the row only when scanning is set up', () => {
  assert.deepEqual(songWorkLayout({ id: 1, has_tab: true }, { canScan: true }).links, ['song', 'tab', 'scan']);
});

test('songWorkLayout: music when the song has a part; otherwise the empty state offers Add one', () => {
  assert.deepEqual(songWorkLayout({ id: 1, has_sheet: true }), { links: ['song', 'tab'], music: true, empty: null });
  assert.deepEqual(songWorkLayout({ id: 1, has_tab: false, has_sheet: false }), { links: ['song', 'tab'], music: false, empty: ['add'] });
});

test('isPauseKey: a bare Space pauses, unless typing, repeating, or on a keyboard-focused button', () => {
  assert.equal(isPauseKey(' ', {}, { tag: 'BODY' }), true);
  assert.equal(isPauseKey(' ', {}, {}), true);
  assert.equal(isPauseKey('Enter', {}, { tag: 'BODY' }), false);
  assert.equal(isPauseKey(' ', { repeat: true }, { tag: 'BODY' }), false);
  for (const mod of ['ctrl', 'alt', 'meta', 'shift']) assert.equal(isPauseKey(' ', { [mod]: true }, { tag: 'BODY' }), false);
  for (const tag of ['INPUT', 'textarea', 'SELECT']) assert.equal(isPauseKey(' ', {}, { tag }), false);
  assert.equal(isPauseKey(' ', {}, { tag: 'DIV', editable: true }), false);
  assert.equal(isPauseKey(' ', {}, { tag: 'BUTTON', focusVisible: true }), false);
  assert.equal(isPauseKey(' ', {}, { tag: 'A', focusVisible: true }), false);
  // Clicked with a mouse: the button keeps focus but it is not keyboard focus.
  assert.equal(isPauseKey(' ', {}, { tag: 'BUTTON', focusVisible: false }), true);
});
