// Starter content. SEED_SONGS are inserted when a brand-new database is created, so the
// library is never empty; they are original practice material (no copyrighted songs).
export const SEED_SONGS = [
  {
    title: 'Power chord drill: G5 A5 C5 D5',
    artist: 'Practice',
    format: 'alphatex',
    bpm: 70,
    status: 'learning',
    notes:
      'One movable shape: root on the E or A string, then two frets up on the next two strings.\n' +
      'G5 and A5 have the root on the low E string; C5 and D5 move the same shape to the A string.',
    body: `\\title "Power chord drill"
\\tempo 70
\\track "Guitar"
\\staff {tabs}
\\ts 4 4
(3.6 5.5 5.4).4 (3.6 5.5 5.4).4 (3.6 5.5 5.4).4 (3.6 5.5 5.4).4 |
(5.6 7.5 7.4).4 (5.6 7.5 7.4).4 (5.6 7.5 7.4).4 (5.6 7.5 7.4).4 |
(3.5 5.4 5.3).4 (3.5 5.4 5.3).4 (3.5 5.4 5.3).4 (3.5 5.4 5.3).4 |
(5.5 7.4 7.3).4 (5.5 7.4 7.3).4 (5.5 7.4 7.3).2
`,
  },
  {
    title: 'G - C - D strumming',
    artist: 'Practice',
    format: 'chordpro',
    bpm: 72,
    status: 'learning',
    notes: 'Pattern: down, down-up, up-down-up. Keep the strumming hand moving even on the missed strums.',
    body: `{title: G - C - D strumming}
{key: G}
{tempo: 72}

{start_of_verse: Pattern A}
[G]Down down up [C]down down up
[D]Down up down [G]up down up
{end_of_verse}

{start_of_chorus: Pattern B}
[Em]Slow [C]change, [G]land it [D]clean
{end_of_chorus}
`,
  },
  {
    title: 'Open E minor riff',
    artist: 'Practice',
    format: 'alphatex',
    bpm: 80,
    status: 'learning',
    notes: 'Single-note riff on the low strings. Alternate picking: down, up, down, up.',
    body: `\\title "Open E minor riff"
\\tempo 80
\\track "Guitar"
\\staff {tabs}
\\ts 4 4
0.6.8 0.6.8 3.6.8 0.6.8 2.5.8 0.6.8 3.6.8 2.6.8 |
0.6.8 0.6.8 3.6.8 0.6.8 5.6.8 3.6.8 2.6.8 0.6.8 |
0.6.8 0.6.8 3.6.8 0.6.8 2.5.8 0.6.8 3.6.8 2.6.8 |
(0.6 2.5 2.4).2 (0.6 2.5 2.4).2
`,
  },
];

// The song queue the v2 migration inserts once, on new and existing databases
// alike (spec 4.1.5). A row is skipped when a song with the same title and artist,
// ignoring case, already exists. A blank chords field means "not sure yet".
const q = (title, artist, tracks, styles, chords = '', notes = '') => ({ title, artist, tracks, styles, chords, notes });
export const SEED_QUEUE = [
  q('Fake Plastic Trees', 'Radiohead', ['open chords'], ['Alternative']),
  q('Zombie', 'The Cranberries', ['open chords'], ['Alternative'], 'Em C G D'),
  q('Black', 'Pearl Jam', ['open chords'], ['Alternative']),
  q('Basket Case', 'Green Day', ['power chords'], ['Alternative'], 'E5 B5 C#5 G#5 A5',
    'Original is tuned down a half step; chords are named by the shapes in standard tuning.'),
  q('Lightning Crashes', 'Live', [], ['Alternative']),
  q('Glycerine', 'Bush', [], ['Alternative']),
  q('Teenage Dirtbag', 'Wheatus', ['power chords'], ['Alternative']),
  q('Self Esteem', 'The Offspring', ['power chords'], ['Alternative']),
  q('Nothing Compares 2 U (Chris Cornell version)', 'Chris Cornell', ['open chords'], ['Seattle rock'], '',
    "Chris Cornell's acoustic version."),
  q('Ho Hey', 'The Lumineers', ['open chords'], ['Americana/folk'], 'C F G Am'),
  q('Smells Like Teen Spirit', 'Nirvana', ['power chords'], ['Seattle rock'], 'F5 Bb5 Ab5 Db5'),
  q('Where Is My Mind', 'Pixies', ['power chords'], [], 'E5 C#5 G#5 A5'),
  q('Come As You Are (riff)', 'Nirvana', ['power chords'], ['Seattle rock'], '',
    'Single-note riff. Original is tuned down a whole step.'),
  q('Wicked Game', 'Chris Isaak', ['stretch'], [], 'Bm A E'),
  q('The General', 'Dispatch', [], ['Americana/folk']),
  q('Mr. Jones', 'Counting Crows', ['open chords', 'stretch'], ['jangle rock'], 'Am F Dm G C'),
  q('The Story', 'Brandi Carlile', ['fingerpicking'], ['Americana/folk']),
  q('Just Breathe', 'Pearl Jam', ['fingerpicking'], ['Seattle rock']),
];

// The routine template the v2 migration starts with (position order).
export const DEFAULT_ROUTINE = [
  { kind: 'warmup', label: 'Warm-up', minutes: 5 },
  { kind: 'changes', label: 'Chord changes', minutes: 8 },
  { kind: 'strumming', label: 'Strumming', minutes: 7 },
  { kind: 'song', label: 'Song work', minutes: 10 },
];
