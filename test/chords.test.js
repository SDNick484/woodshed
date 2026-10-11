// Checks every chord shape against music theory, so a typo in a fingering can't
// teach the wrong chord. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseChord, shapesFor, shapeFor, shapeNotes, powerChord, shapeToTex, boxBaseFret,
  QUALITIES, ROOTS, LIBRARY, STRING_NUMBERS, pitchClass,
} from '../public/chords.js';

const QUALITY_KEYS = Object.keys(QUALITIES);

/** Asserts a shape plays exactly the chord's tones, with every required tone present. */
function assertShapeIsChord(shape, chord, label) {
  const { formula, required } = QUALITIES[chord.quality];
  const notes = shapeNotes(shape);
  assert.ok(notes.length >= 2, `${label}: fewer than 2 strings sounding`);
  const intervals = new Set(notes.map((n) => pitchClass(n.pc - chord.pc)));
  for (const iv of intervals) {
    assert.ok(formula.includes(iv), `${label} (${shape.kind} ${fmt(shape)}): plays interval ${iv}, not in ${chord.quality} formula ${formula}`);
  }
  for (const iv of required) {
    assert.ok(intervals.has(iv), `${label} (${shape.kind} ${fmt(shape)}): missing required interval ${iv}`);
  }
  // The lowest sounding note should be the root, or the chord sounds inverted.
  assert.equal(notes[0].pc, chord.pc, `${label} (${shape.kind} ${fmt(shape)}): bass note isn't the root`);
}

/** Asserts a fingering is physically sensible. */
function assertPlayable(shape, label) {
  const fretted = shape.frets.filter((f) => f > 0);
  if (fretted.length) {
    const span = Math.max(...fretted) - Math.min(...fretted);
    assert.ok(span <= 3, `${label}: stretch of ${span} frets`);
  }
  shape.frets.forEach((f, i) => {
    if (f > 0) assert.ok(shape.fingers[i] >= 1 && shape.fingers[i] <= 4, `${label}: fretted string ${STRING_NUMBERS[i]} has no finger`);
    if (f <= 0) assert.equal(shape.fingers[i], 0, `${label}: open/muted string ${STRING_NUMBERS[i]} has a finger`);
  });
  if (shape.barre) {
    const { fret, from, to } = shape.barre;
    for (let s = from; s >= to; s--) {
      const f = shape.frets[STRING_NUMBERS.indexOf(s)];
      assert.ok(f === -1 || f >= fret, `${label}: string ${s} is behind the barre`);
    }
  }
  // Muted strings should be at the edges of the shape, not in the middle where you can't avoid hitting them.
  const playing = shape.frets.map((f) => f >= 0);
  const first = playing.indexOf(true);
  const last = playing.lastIndexOf(true);
  // Exception: E-shape maj7 mutes the A string, which is muted with the root finger.
  if (shape.kind !== 'E-shape') {
    for (let i = first; i <= last; i++) assert.ok(playing[i], `${label}: muted string ${STRING_NUMBERS[i]} inside the shape`);
  }
}

const fmt = (shape) => shape.frets.map((f) => (f < 0 ? 'x' : f)).join('');

test('parses chord names', () => {
  assert.deepEqual(
    ['C', 'F#m7', 'Bb', 'Ebmaj7', 'G/B', 'Asus', 'D5', 'Cadd9', 'Am', 'C#m', 'Gm', 'H', 'Cdim', ''].map((n) => {
      const c = parseChord(n);
      return c ? `${c.name}:${c.pc}:${c.quality}${c.bass ? '/' + c.bass : ''}` : null;
    }),
    ['C:0:maj', 'F#m7:6:m7', 'Bb:10:maj', 'Ebmaj7:3:maj7', 'G:7:maj/B', 'Asus4:9:sus4', 'D5:2:5', 'Cadd9:0:add9', 'Am:9:m', 'C#m:1:m', 'Gm:7:m', null, null, null]
  );
});

test('every library chord has a correct open-position shape', () => {
  for (const group of LIBRARY) {
    for (const name of group.chords) {
      const chord = parseChord(name);
      const shape = shapeFor(name);
      assert.ok(shape, `${name}: no shape`);
      assert.ok(boxBaseFret(shape) === 1, `${name}: library chords should fit at the nut`);
      assertShapeIsChord(shape, chord, name);
      assertPlayable(shape, name);
    }
  }
});

test('every shape for every root and quality plays the right notes', () => {
  let count = 0;
  for (const root of ROOTS) {
    for (const q of QUALITY_KEYS) {
      const name = root + QUALITIES[q].label;
      const chord = parseChord(name);
      for (const shape of shapesFor(chord)) {
        assertShapeIsChord(shape, chord, name);
        assertPlayable(shape, name);
        count++;
      }
    }
  }
  assert.ok(count > 150, `only ${count} shapes checked`);
});

test('every root has a shape for the common qualities', () => {
  for (const root of ROOTS) {
    for (const q of ['maj', 'm', '7', 'm7', 'maj7', 'sus4', '5']) {
      assert.ok(shapeFor(root + QUALITIES[q].label), `no shape for ${root}${QUALITIES[q].label}`);
    }
  }
});

test('flat and sharp spellings give the same shape', () => {
  for (const [a, b] of [['Bb', 'A#'], ['Ebm', 'D#m'], ['Gb7', 'F#7'], ['Abmaj7', 'G#maj7'], ['Db', 'C#']]) {
    assert.deepEqual(shapeFor(a).frets, shapeFor(b).frets, `${a} vs ${b}`);
  }
});

test('power chords: textbook frets and tab', () => {
  // G5 on the low E: 3-5-5. C5 on the A string: 3-5-5. D5 on the D string: 0-2-3 (B string is tuned differently).
  assert.equal(shapeToTex(powerChord(7, 6)), '(3.6 5.5 5.4)');
  assert.equal(shapeToTex(powerChord(0, 5)), '(3.5 5.4 5.3)');
  assert.equal(shapeToTex(powerChord(2, 4)), '(0.4 2.3 3.2)');
  assert.equal(shapeToTex(powerChord(4, 6)), '(0.6 2.5 2.4)'); // open E5
  for (let pc = 0; pc < 12; pc++) {
    for (const s of [6, 5, 4]) {
      const shape = { kind: 'power', ...powerChord(pc, s) };
      const notes = shapeNotes(shape);
      assert.deepEqual(notes.map((n) => pitchClass(n.pc - pc)), [0, 7, 0], `power ${pc} on ${s}`);
      assert.equal(notes[2].midi - notes[0].midi, 12, 'octave on top');
    }
  }
});

test('familiar shapes come out as expected', () => {
  const expect = {
    C: 'x32010', G: '320003', D: 'xx0232', Am: 'x02210', Em: '022000', F: '133211', Bm: 'x24432',
    'F#m': '244222', Bb: 'x13331', Cm: 'x35543', B: 'x24442', 'G#': '466544',
  };
  for (const [name, frets] of Object.entries(expect)) assert.equal(fmt(shapeFor(name)), frets, name);
});

test('transposing respells chords the way the new key is written', async () => {
  const { transposeChordName, spellingForTranspose } = await import('../public/chords.js');
  const move = (chords, key, n) => {
    const flats = spellingForTranspose(key, n);
    return chords.map((c) => transposeChordName(c, n, flats)).join(' ');
  };
  const gcd = ['G', 'C', 'D', 'Em', 'F#m', 'Bb'];
  assert.equal(move(gcd, 'G', 1), 'Ab Db Eb Fm Gm B'); // Ab major uses flats
  assert.equal(move(gcd, 'G', 2), 'A D E F#m G#m C'); // A major uses sharps
  assert.equal(move(gcd, 'G', -2), 'F Bb C Dm Em Ab'); // F major uses flats
  assert.equal(move(gcd, 'G', -1), 'F# B C# D#m Fm A'); // F# major: sharps, and never E#m
  assert.equal(move(['Am', 'Dm', 'E7'], 'Am', 5), 'Dm Gm A7'); // D minor uses flats (none needed here)
  assert.equal(move(['Am', 'G/B', 'C'], 'Am', 1), 'Bbm Ab/C Db'); // Bb minor: flats, slash bass follows
  assert.equal(transposeChordName('N.C.', 3, false), 'N.C.');
  assert.equal(transposeChordName('Cadd9', 12, false), 'Cadd9');
  for (let n = -11; n <= 11; n++) {
    for (const flats of [true, false]) {
      const out = transposeChordName('E', n, flats) + transposeChordName('B', n, flats) + transposeChordName('F', n, flats) + transposeChordName('C', n, flats);
      assert.ok(!/Cb|Fb|E#|B#/.test(out), `odd spelling at ${n}: ${out}`);
    }
  }
});
