// Guitar chord theory and fingerings. Pure functions, shared by the browser and
// the test suite (test/chords.test.js checks every shape's notes).
//
// Shapes list strings from low E (6th) to high e (1st), the same left-to-right
// order you read a chord box in:
//   frets:   -1 = muted (x), 0 = open, n = fret n
//   fingers: 0 = none, 1 index, 2 middle, 3 ring, 4 pinky
//   barre:   { fret, from, to } with string numbers, e.g. F = { fret: 1, from: 6, to: 1 }

export const STRING_NUMBERS = [6, 5, 4, 3, 2, 1];
export const OPEN_MIDI = { 6: 40, 5: 45, 4: 50, 3: 55, 2: 59, 1: 64 }; // E2 A2 D3 G3 B3 E4

const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const ROOTS = SHARP_NAMES;

export const INTERVAL_LABELS = ['R', 'b2', '2', 'b3', '3', '4', 'b5', '5', '#5', '6', 'b7', '7'];

export const pitchClass = (midi) => ((midi % 12) + 12) % 12;
export const noteName = (pc, flats = false) => (flats ? FLAT_NAMES : SHARP_NAMES)[pitchClass(pc)];
export const midiAt = (string, fret) => OPEN_MIDI[string] + fret;

// Semitone formulas, plus the tones a shape must contain to count as that chord.
export const QUALITIES = {
  maj: { label: '', name: 'major', formula: [0, 4, 7], required: [0, 4] },
  m: { label: 'm', name: 'minor', formula: [0, 3, 7], required: [0, 3] },
  '7': { label: '7', name: 'dominant 7th', formula: [0, 4, 7, 10], required: [0, 4, 10] },
  m7: { label: 'm7', name: 'minor 7th', formula: [0, 3, 7, 10], required: [0, 3, 10] },
  maj7: { label: 'maj7', name: 'major 7th', formula: [0, 4, 7, 11], required: [0, 4, 11] },
  sus2: { label: 'sus2', name: 'suspended 2nd', formula: [0, 2, 7], required: [0, 2] },
  sus4: { label: 'sus4', name: 'suspended 4th', formula: [0, 5, 7], required: [0, 5] },
  '5': { label: '5', name: 'power chord', formula: [0, 7], required: [0, 7] },
  add9: { label: 'add9', name: 'add 9', formula: [0, 2, 4, 7], required: [0, 2, 4] },
};

const QUALITY_ALIASES = {
  '': 'maj', maj: 'maj', M: 'maj', major: 'maj',
  m: 'm', min: 'm', '-': 'm', minor: 'm',
  '7': '7', dom7: '7',
  m7: 'm7', min7: 'm7', '-7': 'm7',
  maj7: 'maj7', M7: 'maj7', 'Δ': 'maj7', 'Δ7': 'maj7',
  sus2: 'sus2', sus4: 'sus4', sus: 'sus4',
  '5': '5',
  add9: 'add9', add2: 'add9',
};

/**
 * Parses "F#m7", "Bb", "G/B", "Cadd9". Returns null for anything it doesn't know.
 * { root: 'F#', pc: 6, quality: 'm7', bass: null, flats: false, name: 'F#m7' }
 */
export function parseChord(name) {
  const m = String(name ?? '').trim().match(/^([A-G])([#b♯♭]?)([^/]*)(?:\/([A-G][#b♯♭]?))?$/);
  if (!m) return null;
  const acc = m[2].replace('♯', '#').replace('♭', 'b');
  const quality = QUALITY_ALIASES[m[3]];
  if (!quality) return null;
  const pc = pitchClass(LETTER_PC[m[1]] + (acc === '#' ? 1 : acc === 'b' ? -1 : 0));
  const root = m[1] + acc;
  return {
    root,
    pc,
    quality,
    bass: m[4] ?? null,
    flats: acc === 'b',
    name: root + QUALITIES[quality].label,
  };
}

// ------------------------------------------------------------------ open shapes

const x = -1;
const OPEN = {
  C: { frets: [x, 3, 2, 0, 1, 0], fingers: [0, 3, 2, 0, 1, 0] },
  C7: { frets: [x, 3, 2, 3, 1, 0], fingers: [0, 3, 2, 4, 1, 0] },
  Cmaj7: { frets: [x, 3, 2, 0, 0, 0], fingers: [0, 3, 2, 0, 0, 0] },
  Cadd9: { frets: [x, 3, 2, 0, 3, 3], fingers: [0, 2, 1, 0, 3, 4] },
  D: { frets: [x, x, 0, 2, 3, 2], fingers: [0, 0, 0, 1, 3, 2] },
  Dm: { frets: [x, x, 0, 2, 3, 1], fingers: [0, 0, 0, 2, 3, 1] },
  D7: { frets: [x, x, 0, 2, 1, 2], fingers: [0, 0, 0, 2, 1, 3] },
  Dm7: { frets: [x, x, 0, 2, 1, 1], fingers: [0, 0, 0, 2, 1, 1] },
  Dsus2: { frets: [x, x, 0, 2, 3, 0], fingers: [0, 0, 0, 1, 3, 0] },
  Dsus4: { frets: [x, x, 0, 2, 3, 3], fingers: [0, 0, 0, 1, 3, 4] },
  E: { frets: [0, 2, 2, 1, 0, 0], fingers: [0, 2, 3, 1, 0, 0] },
  Em: { frets: [0, 2, 2, 0, 0, 0], fingers: [0, 2, 3, 0, 0, 0] },
  E7: { frets: [0, 2, 0, 1, 0, 0], fingers: [0, 2, 0, 1, 0, 0] },
  Em7: { frets: [0, 2, 2, 0, 3, 0], fingers: [0, 1, 2, 0, 3, 0] },
  Emaj7: { frets: [0, 2, 1, 1, 0, 0], fingers: [0, 3, 1, 2, 0, 0] },
  Esus4: { frets: [0, 2, 2, 2, 0, 0], fingers: [0, 2, 3, 4, 0, 0] },
  F: { frets: [1, 3, 3, 2, 1, 1], fingers: [1, 3, 4, 2, 1, 1], barre: { fret: 1, from: 6, to: 1 } },
  Fmaj7: { frets: [x, x, 3, 2, 1, 0], fingers: [0, 0, 3, 2, 1, 0] },
  G: { frets: [3, 2, 0, 0, 0, 3], fingers: [2, 1, 0, 0, 0, 3] },
  G7: { frets: [3, 2, 0, 0, 0, 1], fingers: [3, 2, 0, 0, 0, 1] },
  Gmaj7: { frets: [3, 2, 0, 0, 0, 2], fingers: [3, 2, 0, 0, 0, 1] },
  A: { frets: [x, 0, 2, 2, 2, 0], fingers: [0, 0, 1, 2, 3, 0] },
  Am: { frets: [x, 0, 2, 2, 1, 0], fingers: [0, 0, 2, 3, 1, 0] },
  A7: { frets: [x, 0, 2, 0, 2, 0], fingers: [0, 0, 2, 0, 3, 0] },
  Am7: { frets: [x, 0, 2, 0, 1, 0], fingers: [0, 0, 2, 0, 1, 0] },
  Amaj7: { frets: [x, 0, 2, 1, 2, 0], fingers: [0, 0, 2, 1, 3, 0] },
  Asus2: { frets: [x, 0, 2, 2, 0, 0], fingers: [0, 0, 1, 2, 0, 0] },
  Asus4: { frets: [x, 0, 2, 2, 3, 0], fingers: [0, 0, 1, 2, 3, 0] },
  B7: { frets: [x, 2, 1, 2, 0, 2], fingers: [0, 2, 1, 3, 0, 4] },
  Bm: { frets: [x, 2, 4, 4, 3, 2], fingers: [0, 1, 3, 4, 2, 1], barre: { fret: 2, from: 5, to: 1 } },
};

// ------------------------------------------------------------------ movable shapes
// Offsets from the root fret r; null = muted. `barre` means the index finger
// lays across from the root string to the high e.

const E_SHAPE = {
  maj: { off: [0, 2, 2, 1, 0, 0], fingers: [1, 3, 4, 2, 1, 1], barre: true },
  m: { off: [0, 2, 2, 0, 0, 0], fingers: [1, 3, 4, 1, 1, 1], barre: true },
  '7': { off: [0, 2, 0, 1, 0, 0], fingers: [1, 3, 1, 2, 1, 1], barre: true },
  m7: { off: [0, 2, 0, 0, 0, 0], fingers: [1, 3, 1, 1, 1, 1], barre: true },
  maj7: { off: [0, null, 1, 1, 0, null], fingers: [2, 0, 3, 4, 1, 0] },
  sus4: { off: [0, 2, 2, 2, 0, 0], fingers: [1, 2, 3, 4, 1, 1], barre: true },
  '5': { off: [0, 2, 2, null, null, null], fingers: [1, 3, 4, 0, 0, 0] },
};

const A_SHAPE = {
  maj: { off: [null, 0, 2, 2, 2, 0], fingers: [0, 1, 3, 3, 3, 1], barre: true },
  m: { off: [null, 0, 2, 2, 1, 0], fingers: [0, 1, 3, 4, 2, 1], barre: true },
  '7': { off: [null, 0, 2, 0, 2, 0], fingers: [0, 1, 3, 1, 4, 1], barre: true },
  m7: { off: [null, 0, 2, 0, 1, 0], fingers: [0, 1, 3, 1, 2, 1], barre: true },
  maj7: { off: [null, 0, 2, 1, 2, 0], fingers: [0, 1, 3, 2, 4, 1], barre: true },
  sus2: { off: [null, 0, 2, 2, 0, 0], fingers: [0, 1, 3, 4, 1, 1], barre: true },
  sus4: { off: [null, 0, 2, 2, 3, 0], fingers: [0, 1, 2, 3, 4, 1], barre: true },
  '5': { off: [null, 0, 2, 2, null, null], fingers: [0, 1, 3, 4, 0, 0] },
};

/** Fret of a pitch class on a string (0–11). */
export const rootFret = (string, pc) => pitchClass(pc - pitchClass(OPEN_MIDI[string]));

function fromTemplate(tpl, rootString, r) {
  const frets = tpl.off.map((o) => (o === null ? -1 : r + o));
  let fingers = [...tpl.fingers];
  let barre = null;
  if (r === 0) {
    // At the nut the "barre" is just open strings; renumber the fretted fingers 1, 2, 3…
    const order = frets
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => f > 0)
      .sort((a, b) => a.f - b.f || b.i - a.i);
    fingers = frets.map(() => 0);
    order.forEach(({ i }, n) => (fingers[i] = n + 1));
  } else if (tpl.barre) {
    barre = { fret: r, from: rootString, to: 1 };
  }
  return { frets, fingers, barre };
}

/** A power chord (root, fifth, octave) with its root on the 6th, 5th or 4th string. */
export function powerChord(pc, rootString = 6) {
  const r = rootFret(rootString, pc);
  const frets = STRING_NUMBERS.map(() => -1);
  const fingers = STRING_NUMBERS.map(() => 0);
  const i = STRING_NUMBERS.indexOf(rootString);
  // The 5th and octave sit two frets up on the next two strings, except that the
  // B string is tuned a third (not a fourth) above G, so it needs one fret more.
  const next = [rootString - 1, rootString - 2];
  const up = next.map((s) => (s === 2 ? 3 : 2));
  frets[i] = r;
  frets[i + 1] = r + up[0];
  frets[i + 2] = r + up[1];
  fingers[i] = r === 0 ? 0 : 1;
  fingers[i + 1] = r === 0 ? 1 : 3;
  fingers[i + 2] = r === 0 ? 2 : 4;
  return { frets, fingers, barre: null, rootString, rootFret: r };
}

/**
 * Every shape we know for a chord name, most beginner-friendly first:
 * the open shape (if there is one), then the barre shapes up the neck.
 * Each: { name, kind: 'open'|'E-shape'|'A-shape'|'power', frets, fingers, barre, rootString }
 */
export function shapesFor(chordName) {
  const c = typeof chordName === 'string' ? parseChord(chordName) : chordName;
  if (!c) return [];
  const out = [];
  const key = noteName(c.pc) + QUALITIES[c.quality].label;
  const flatKey = noteName(c.pc, true) + QUALITIES[c.quality].label;
  const open = OPEN[key] ?? OPEN[flatKey];
  if (open) out.push({ name: c.name, kind: 'open', rootString: lowestRootString(open.frets, c.pc), ...open, barre: open.barre ?? null });

  if (c.quality === '5') {
    for (const s of [6, 5]) out.push({ name: c.name, kind: 'power', ...powerChord(c.pc, s) });
  } else {
    for (const [kind, table, s] of [['E-shape', E_SHAPE, 6], ['A-shape', A_SHAPE, 5]]) {
      const tpl = table[c.quality];
      if (!tpl) continue;
      const r = rootFret(s, c.pc);
      if (r === 0 && open) continue; // the real open fingering already covers it
      const shape = fromTemplate(tpl, s, r);
      if (open && sameFrets(open.frets, shape.frets)) continue;
      out.push({ name: c.name, kind: r === 0 ? 'open' : kind, rootString: s, ...shape });
    }
  }
  // Open shapes first, then lower on the neck first.
  const isOpen = (s) => (s.kind === 'open' ? 0 : 1);
  return out.sort((a, b) => isOpen(a) - isOpen(b) || lowFret(a) - lowFret(b));
}

/** The single shape to show for a chord name, or null if we don't know one. */
export const shapeFor = (name) => shapesFor(name)[0] ?? null;

const sameFrets = (a, b) => a.every((f, i) => f === b[i]);
const lowFret = (shape) => Math.min(...shape.frets.filter((f) => f > 0), 99);
function lowestRootString(frets, pc) {
  for (let i = 0; i < 6; i++) {
    const f = frets[i];
    if (f >= 0 && pitchClass(OPEN_MIDI[STRING_NUMBERS[i]] + f) === pc) return STRING_NUMBERS[i];
  }
  return null;
}

/** Sounding notes of a shape, low to high: [{ string, fret, midi, pc }] */
export function shapeNotes(shape) {
  return shape.frets
    .map((fret, i) => ({ string: STRING_NUMBERS[i], fret }))
    .filter((n) => n.fret >= 0)
    .map((n) => ({ ...n, midi: midiAt(n.string, n.fret), pc: pitchClass(midiAt(n.string, n.fret)) }));
}

/** Lowest fret to draw in a chord box (1 means draw the nut). */
export function boxBaseFret(shape) {
  const fretted = shape.frets.filter((f) => f > 0);
  if (!fretted.length || Math.max(...fretted) <= 4) return 1;
  return Math.min(...fretted);
}

/** The shape written as alphaTex, e.g. "(3.6 5.5 5.4)". */
export function shapeToTex(shape) {
  const parts = shape.frets.map((f, i) => (f >= 0 ? `${f}.${STRING_NUMBERS[i]}` : null)).filter(Boolean);
  return parts.length === 1 ? parts[0] : `(${parts.join(' ')})`;
}

/** Chord names grouped for the library page. */
export const LIBRARY = [
  { title: 'Major', chords: ['C', 'D', 'E', 'F', 'G', 'A'] },
  { title: 'Minor', chords: ['Am', 'Dm', 'Em', 'Bm'] },
  { title: '7th', chords: ['A7', 'B7', 'C7', 'D7', 'E7', 'G7'] },
  { title: 'Minor 7th & major 7th', chords: ['Am7', 'Dm7', 'Em7', 'Cmaj7', 'Fmaj7', 'Gmaj7', 'Amaj7', 'Emaj7'] },
  { title: 'Sus & add', chords: ['Dsus2', 'Dsus4', 'Asus2', 'Asus4', 'Esus4', 'Cadd9'] },
];

// ------------------------------------------------------------------ transposing

// Keys conventionally written with flats. Everything else (including F#/Gb) uses sharps.
const FLAT_MAJOR_KEYS = new Set([5, 10, 3, 8, 1]); // F Bb Eb Ab Db
const FLAT_MINOR_KEYS = new Set([2, 7, 0, 5, 10, 3]); // Dm Gm Cm Fm Bbm Ebm

/** Whether a key is normally spelled with flats. */
export const keyPrefersFlats = (pc, minor = false) => (minor ? FLAT_MINOR_KEYS : FLAT_MAJOR_KEYS).has(pitchClass(pc));

/**
 * Transposes one chord symbol, keeping its suffix and slash bass:
 * transposeChordName('F#m7/A', 2, false) → 'G#m7/B'. Never produces Cb, Fb, E# or B#.
 * Anything that isn't a chord (N.C., rhythm marks) comes back unchanged.
 */
export function transposeChordName(name, semitones, flats = false) {
  const m = String(name).match(/^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/);
  if (!m) return name;
  const move = (letter, acc) => noteName(LETTER_PC[letter] + (acc === '#' ? 1 : acc === 'b' ? -1 : 0) + semitones, flats);
  return move(m[1], m[2]) + m[3] + (m[4] ? `/${move(m[4], m[5])}` : '');
}

/** Works out sharps vs flats for a song moved by `semitones`, from its key (or first chord). */
export function spellingForTranspose(keyOrFirstChord, semitones) {
  const k = parseChord(keyOrFirstChord);
  if (!k) return semitones < 0; // no clue: flats when going down, sharps going up
  return keyPrefersFlats(k.pc + semitones, k.quality === 'm' || k.quality === 'm7');
}
