// Pure helpers behind the Practice page (#/practice). No DOM, and only relative imports of
// other DOM-free modules, so Node tests load it and the browser does too.
//
// A "practice" is what the page saves to localStorage['woodshed.routine'] after every change:
//   { v: 1, run, song_id, changes: [{ chord_a, chord_b, count }], reached: { [exercise_id]: bpm },
//     test }
// where `run` is a routine.js Run and `test` is a running one-minute change test (or null).
// Everything in it is plain JSON, so a reload or a locked phone picks up where it was.
import { createRun, start, tick, view, minutesPracticed } from './routine.js';
import { pairKey, BLOCK_KINDS, STATUS_ORDER, songParts } from './model.js';
import { parseChord, shapesFor } from './chords.js';
import { chordBoxSvg } from './fretboard.js';

export const RUN_KEY = 'woodshed.routine';
export const STRUM_KEY = 'woodshed.strum';
export const FALLBACK_BPM = 60;
export const COUNT_IN_MS = 3000;
const PRACTICE_VERSION = 1;

export const KIND_LABELS = { warmup: 'Warm-up', changes: 'Chord changes', strumming: 'Strumming', song: 'Song work' };
const KIND_MINUTES = { warmup: 5, changes: 8, strumming: 7, song: 10 };

/** The owner's 5/8/7/10, as the migration seeds it. */
export const DEFAULT_BLOCKS = BLOCK_KINDS.map((kind) => ({ kind, label: KIND_LABELS[kind], minutes: KIND_MINUTES[kind] }));

// ------------------------------------------------------------------ storage
// Every access is wrapped: storage can be missing, or throw on any call (private mode,
// blocked site data, a full quota). The page then works, it just doesn't remember.

/** The parsed JSON at `key`, or null when it is missing, unreadable or not JSON. */
export function readJson(storage, key) {
  try {
    const text = storage?.getItem(key);
    return text == null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** Stores `value` as JSON. False when storage is unavailable. */
export function writeJson(storage, key, value) {
  try {
    if (!storage) return false;
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeKey(storage, key) {
  try {
    if (!storage) return false;
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ the saved practice

export function newPractice(blocks) {
  return { v: PRACTICE_VERSION, run: createRun(blocks), song_id: null, changes: [], reached: {}, test: null };
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isMs = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isCount = (x) => Number.isInteger(x) && x >= 0 && x <= 300;
const isBpm = (x) => Number.isInteger(x) && x >= 20 && x <= 300;

function validRun(run) {
  if (!isObj(run) || !Array.isArray(run.blocks) || run.blocks.length === 0) return false;
  const n = run.blocks.length;
  return (
    run.blocks.every((b) => isObj(b) && typeof b.label === 'string' && typeof b.minutes === 'number' && b.minutes > 0 && Number.isFinite(b.minutes)) &&
    Number.isInteger(run.index) && run.index >= 0 && run.index < n &&
    Array.isArray(run.spent) && run.spent.length === n && run.spent.every(isMs) &&
    (run.runningSince === null || isMs(run.runningSince)) &&
    typeof run.started === 'boolean' && typeof run.finished === 'boolean' &&
    Number.isInteger(run.announced) && run.announced >= -1 && run.announced <= n
  );
}

function validTest(t) {
  return isObj(t) && typeof t.chord_a === 'string' && typeof t.chord_b === 'string' && isMs(t.countInUntil) && (t.run === null || validRun(t.run));
}

/**
 * The saved practice, checked. Null when the run itself is unusable (the page then starts
 * fresh); bad extras are dropped one by one so a reload never loses the timer.
 */
export function restorePractice(value) {
  if (!isObj(value) || value.v !== PRACTICE_VERSION || !validRun(value.run)) return null;
  const reached = {};
  if (isObj(value.reached)) {
    for (const [id, bpm] of Object.entries(value.reached)) if (/^\d+$/.test(id) && isBpm(bpm)) reached[id] = bpm;
  }
  return {
    v: PRACTICE_VERSION,
    run: value.run,
    song_id: Number.isSafeInteger(value.song_id) && value.song_id > 0 ? value.song_id : null,
    changes: Array.isArray(value.changes)
      ? value.changes
          .filter((c) => isObj(c) && typeof c.chord_a === 'string' && typeof c.chord_b === 'string' && isCount(c.count))
          .map(({ chord_a, chord_b, count }) => ({ chord_a, chord_b, count }))
      : [],
    reached,
    test: validTest(value.test) ? value.test : null,
  };
}

// ------------------------------------------------------------------ display

/** 'm:ss', rounded up to the whole second so a block never shows 0:00 before it ends. */
export function fmtClock(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const totalMinutes = (blocks) => blocks.reduce((n, b) => n + b.minutes, 0);

// ------------------------------------------------------------------ chord changes

/** Adjacent chord pairs in a song's chord list, each pair once, skipping a chord next to itself and non-chords. */
export function songPairs(chords) {
  const out = [];
  const seen = new Set();
  const list = (chords ?? []).filter((c) => parseChord(c));
  for (let i = 1; i < list.length; i++) {
    const [a, b] = [list[i - 1], list[i]];
    if (a === b) continue;
    const key = pairKey(a, b);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([a, b]);
  }
  return out;
}

const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * Chord boxes for the pair typed in the chord-changes block: one <figure> per chord
 * Woodshed knows, in its first (most beginner-friendly) shape. Unknown or blank chords
 * are left out, so a half-typed pair shows what it can.
 */
export function pairDiagrams(a, b) {
  return [a, b]
    .map((text) => {
      const name = String(text ?? '').trim();
      const chord = name && parseChord(name);
      const shape = chord && shapesFor(chord)[0];
      if (!shape) return '';
      return `<figure><figcaption>${escHtml(name)}</figcaption>${chordBoxSvg(shape, { title: name, rootPc: chord.pc, size: 0.8 })}</figure>`;
    })
    .join('');
}

/** The best count on the most recent day this pair (either order) was logged, from /api/progress pairs. */
export function lastBest(progressPairs, a, b) {
  const key = pairKey(String(a).trim(), String(b).trim());
  const p = (progressPairs ?? []).find((x) => x.pair === key);
  const pt = p?.points?.at(-1);
  return pt ? { best: pt.best, date: pt.date } : null;
}

/**
 * Chord-pair suggestions for the changes block: adjacent pairs in each `learning` song, then
 * pairs already in the log (most recent first), deduplicated by pairKey.
 * Each is { key, label, chord_a, chord_b, songs: [titles], last: { best, date } | null }.
 */
export function pairSuggestions(songs, progressPairs) {
  const out = new Map();
  for (const song of songs ?? []) {
    if (song.status !== 'learning') continue;
    for (const [a, b] of songPairs(song.chords)) {
      const key = pairKey(a, b);
      if (!out.has(key)) out.set(key, { key, label: `${a} ↔ ${b}`, chord_a: a, chord_b: b, songs: [], last: lastBest(progressPairs, a, b) });
      out.get(key).songs.push(song.title);
    }
  }
  for (const p of progressPairs ?? []) {
    if (out.has(p.pair)) continue;
    const [a, b] = p.pair.split('|');
    out.set(p.pair, { key: p.pair, label: p.label, chord_a: a, chord_b: b, songs: [], last: lastBest(progressPairs, a, b) });
  }
  return [...out.values()];
}

// A one-minute change test: a 3-2-1 count-in, then a second routine Run with one 1-minute block.
// { chord_a, chord_b, countInUntil, run }: plain JSON, saved with the practice.

export function startChangeTest(chord_a, chord_b, now) {
  return { chord_a, chord_b, countInUntil: now + COUNT_IN_MS, run: null };
}

/**
 * Brings a change test up to `now`: { test, phase: 'countin' | 'timing' | 'done', secondsLeft, ended },
 * where `ended` is true only on the step that saw the minute run out.
 */
export function changeTestStep(test, now) {
  if (!test.run) {
    if (now < test.countInUntil) {
      return { test, phase: 'countin', secondsLeft: Math.ceil((test.countInUntil - now) / 1000), ended: false };
    }
    // The minute starts exactly when the count-in ends, however late this step runs.
    test = { ...test, run: start(createRun([{ kind: 'changes', label: 'One minute', minutes: 1 }]), test.countInUntil) };
  }
  const { run, events } = tick(test.run, now);
  const v = view(run, now);
  return {
    test: { ...test, run },
    phase: run.finished ? 'done' : 'timing',
    secondsLeft: Math.ceil(v.remainingMs / 1000),
    ended: events.some((e) => e.type === 'finished'),
  };
}

// ------------------------------------------------------------------ songs and exercises

const byTitle = (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id - b.id;

/** Songs for the song-work select: Learning, then Bring to lesson, then the rest (library order). Empty groups are left out. */
export function songGroups(songs) {
  const rank = (s) => STATUS_ORDER.indexOf(s.status);
  const groups = [
    { label: 'Learning', songs: songs.filter((s) => s.status === 'learning') },
    { label: 'Bring to lesson', songs: songs.filter((s) => s.status === 'bring_to_lesson') },
    { label: 'Other songs', songs: songs.filter((s) => s.status !== 'learning' && s.status !== 'bring_to_lesson') },
  ];
  for (const g of groups) g.songs = [...g.songs].sort((a, b) => rank(a) - rank(b) || byTitle(a, b));
  return groups.filter((g) => g.songs.length);
}

/** The tempo "Use" loads into the metronome: the target, else the best logged, else 60. */
export function exerciseBpm(ex) {
  return ex.target_bpm ?? ex.best_bpm ?? FALLBACK_BPM;
}

// ------------------------------------------------------------------ the review screen

/**
 * sessionForm's `initial` for a finished (or ended) practice: today's date, the minutes spent
 * in blocks, the song, the change rows and the tempos reached (in exercise order), with
 * source 'routine'. The strumming pattern goes in the notes when the strumming block was played.
 */
export function reviewInitial(practice, { now, today, exercises = [], strumPattern = '' }) {
  const { run } = practice;
  const order = new Map(exercises.map((e, i) => [e.id, i]));
  const names = new Map(exercises.map((e) => [e.id, e.name]));
  const tempos = Object.entries(practice.reached)
    .map(([id, bpm]) => ({ exercise_id: Number(id), bpm }))
    .filter((t) => isBpm(t.bpm))
    .sort((a, b) => (order.get(a.exercise_id) ?? Infinity) - (order.get(b.exercise_id) ?? Infinity) || a.exercise_id - b.exercise_id)
    .map((t) => (names.has(t.exercise_id) ? { exercise_id: t.exercise_id, name: names.get(t.exercise_id), bpm: t.bpm } : t));
  const strumIndex = run.blocks.findIndex((b) => b.kind === 'strumming');
  const pattern = String(strumPattern ?? '').trim();
  const strummed = strumIndex !== -1 && run.spent[strumIndex] > 0 && pattern;
  return {
    date: today,
    minutes: minutesPracticed(run, now),
    song_id: practice.song_id ?? null,
    notes: strummed ? `Strumming: ${pattern}` : '',
    source: 'routine',
    changes: practice.changes.map(({ chord_a, chord_b, count }) => ({ chord_a, chord_b, count })),
    tempos,
  };
}

// ------------------------------------------------------------------ the settings editor

/** A copy with block i moved by delta (-1 up, +1 down); unchanged at either end. */
export function moveBlock(blocks, i, delta) {
  const out = blocks.map((b) => ({ ...b }));
  const j = i + delta;
  if (i < 0 || i >= out.length || j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

export const missingKinds = (blocks) => BLOCK_KINDS.filter((k) => !blocks.some((b) => b.kind === k));

/** A copy with a block of `kind` appended at its default label and minutes, unless the kind is there already. */
export function addBlock(blocks, kind) {
  const out = blocks.map((b) => ({ ...b }));
  if (!BLOCK_KINDS.includes(kind) || out.some((b) => b.kind === kind)) return out;
  out.push({ kind, label: KIND_LABELS[kind], minutes: KIND_MINUTES[kind] });
  return out;
}

/** A copy without block i. A routine keeps at least one block. */
export function removeBlock(blocks, i) {
  const out = blocks.map((b) => ({ ...b }));
  if (out.length <= 1) return out;
  out.splice(i, 1);
  return out;
}

/**
 * What the Song work block shows for the picked song (spec 4.1), or null with none picked.
 * links: the row under the picker, kept for every song so a song with no music is no slower
 * to use than before ('song' = Song page, 'tab' = Open tab / Find tab, 'scan' = Scan a page).
 * music: whether to mount the song's tab or chord sheet. empty: the empty state's buttons.
 * @param {object|null} song  a list item (has_tab / has_sheet) or a full song
 * @param {{ canScan?: boolean }} [opts]
 */
export function songWorkLayout(song, { canScan = false } = {}) {
  if (!song) return null;
  const music = songParts(song).length > 0;
  return { links: ['song', 'tab', ...(canScan ? ['scan'] : [])], music, empty: music ? null : ['add'] };
}

// ------------------------------------------------------------------ keyboard

const TYPING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);
const ACTIVATABLE_TAGS = new Set(['BUTTON', 'A', 'SUMMARY']);

/**
 * Whether a key press should pause or resume the routine timer: a bare Space, not a held-down
 * repeat, and not while the person is typing or has keyboard focus on something Space already
 * activates (a button they tabbed to). `target` is the plain facts about the focused element:
 * { tag, editable, focusVisible }. After a mouse click on a button, focusVisible is false, so
 * Space still pauses instead of repeating that button.
 */
export function isPauseKey(key, { repeat = false, ctrl = false, alt = false, meta = false, shift = false } = {}, target = {}) {
  if (key !== ' ' || repeat || ctrl || alt || meta || shift) return false;
  const tag = String(target.tag ?? '').toUpperCase();
  if (target.editable || TYPING_TAGS.has(tag)) return false;
  if (ACTIVATABLE_TAGS.has(tag) && target.focusVisible) return false;
  return true;
}
