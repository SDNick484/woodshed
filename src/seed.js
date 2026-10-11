// Starter content inserted on first run so the library isn't empty.
// All original practice material (no copyrighted songs).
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
