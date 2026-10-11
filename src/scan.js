// Photo → song transcription using Claude's vision via the Messages API.
//
// Claude answers by calling a `record_transcription` tool, so the reply is
// structured JSON rather than free text. The body is then checked with the same
// parsers the app renders with; if it doesn't parse (or has overfull bars),
// Claude gets the exact errors back once and is asked to fix them.
import { checkBody } from './validate.js';

const API_URL = (process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(/\/$/, '') + '/v1/messages';
export const MODEL = process.env.WOODSHED_MODEL ?? 'claude-opus-5-5';
export const scanEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

const SYSTEM = `You transcribe photos of guitar music into text formats for Woodshed, a beginner's guitar practice app. The photos are usually the user's own handwritten notes: simplified tab, power chords, or chord names written over lyrics. Transcribe what is on the page; never add notes, chords or lyrics that aren't there.

Pick the format:
- "alphatex" for tablature (horizontal lines with fret numbers on them).
- "chordpro" for chord names over lyrics, chord charts, or chord progressions.
If the user gives a format hint, use it.

## alphaTex rules (only use the syntax shown here)
Header lines first, then music:
  \\title "Song name"
  \\artist "Artist"          (only if written)
  \\tempo 90                 (only if a tempo is written)
  \\track "Guitar"
  \\staff {tabs}
  \\ts 4 4
Notes are fret.string.duration, separated by spaces. Bars are separated by |.
- STRINGS: the TOP line of written tab is string 1 (high e); the BOTTOM line is string 6 (low E). Tab is often labelled e B G D A E from top to bottom. Get this right; it is the most common mistake.
- Durations: 1 whole, 2 half, 4 quarter, 8 eighth, 16 sixteenth. A dotted note adds {d} after the duration: 3.6.4{d}
- Numbers stacked in the same column are played together: (3.6 5.5 5.4).4 is a G5 power chord.
- Rest: r.4
- Muted/dead note ("x" on a line): x.3.8
- Effects go right after the fret, before the duration: hammer-on or pull-off "h"/"p" between two numbers → put {h} on the first note: 5.3{h}.8 7.3.8 ; slide "/" or "\\" → {sl} on the first note: 5.4{sl}.4 7.4.4 ; vibrato "~" → 7.3{v}.2 ; palm mute "P.M." → 0.6{pm}.8
- Repeats: if a section is marked "x2", "x4" etc., put \\ro at the start of its first bar and \\rc N at the START of its last bar (before that bar's notes), where N is the total number of plays: \\ro 3.6.1 | \\rc 2 5.6.1 | ... A single repeated bar takes both: \\ro \\rc 4 3.6.1 |
RHYTHM: handwritten beginner tab usually has no rhythm. If none is shown, use quarter notes (.4). Keep bar lines where they are drawn. If no bar lines are drawn, put 4 quarter notes (or chords) per bar. Every bar must add up to the time signature, except a short pickup first bar or a short final bar. Say in "notes" when you assumed the rhythm.

## ChordPro rules
  {title: Song name}
  {artist: Artist}           (only if written)
  {key: G}                   (only if written)
  {start_of_verse: Verse 1} ... {end_of_verse}
  {start_of_chorus} ... {end_of_chorus}
  {comment: Capo 2}
Put each chord in square brackets immediately before the syllable it sits above: [G]Here comes the [C]line.
A chord-only line (a progression like "G C D G" or "| G | C |") becomes a line of bracketed chords: [G] [C] [D] [G]
Keep the user's own section labels and comments (strumming patterns, capo, tips).

## Uncertainty
Handwriting is messy. When you can't read something with confidence, make your best reading AND list it in "uncertain" with its location, e.g. "Bar 3, string 2: read 7, could be 1" or "Line 4: chord above 'night' could be Em or Am". Never silently guess.

If the photo isn't guitar music at all, set is_music to false and leave body empty.`;

const TOOL = {
  name: 'record_transcription',
  description: 'Record the transcription of the photographed guitar music.',
  input_schema: {
    type: 'object',
    properties: {
      is_music: { type: 'boolean', description: 'False if the photo contains no guitar tab, chords or chord chart.' },
      format: { type: 'string', enum: ['alphatex', 'chordpro'] },
      title: { type: 'string', description: 'Song title as written, or a short descriptive title if none is written.' },
      artist: { type: 'string', description: 'Artist if written, else empty string.' },
      tempo_bpm: { type: ['integer', 'null'], description: 'Tempo if written on the page, else null.' },
      body: { type: 'string', description: 'The full song in the chosen format.' },
      notes: { type: 'string', description: 'Practice notes written on the page (strumming pattern, tips) plus any assumptions you made, e.g. rhythm.' },
      uncertain: { type: 'array', items: { type: 'string' }, description: 'Readings you are not confident about, with locations.' },
    },
    required: ['is_music', 'format', 'title', 'artist', 'tempo_bpm', 'body', 'notes', 'uncertain'],
  },
};

const HINTS = {
  auto: 'Decide the format from the photo.',
  alphatex: 'Format hint: this is tablature. Use "alphatex".',
  chordpro: 'Format hint: these are chords over lyrics or a chord chart. Use "chordpro".',
};

export class ScanError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

async function callClaude(messages) {
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8192,
        system: SYSTEM,
        tools: [TOOL],
        tool_choice: { type: 'tool', name: TOOL.name },
        messages,
      }),
      signal: AbortSignal.timeout(180_000),
    });
  } catch (e) {
    throw new ScanError(e.name === 'TimeoutError' ? 'Claude took too long to respond' : `Could not reach the Claude API: ${e.message}`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    if (res.status === 401) throw new ScanError('The Anthropic API key was rejected. Check ANTHROPIC_API_KEY.', 502);
    if (res.status === 429 || res.status === 529) throw new ScanError('The Claude API is busy right now; try again in a minute.', 503);
    throw new ScanError(`Claude API error: ${msg}`);
  }
  const toolUse = data.content?.find((b) => b.type === 'tool_use' && b.name === TOOL.name);
  if (!toolUse) throw new ScanError('Claude did not return a transcription');
  return { toolUse, content: data.content, usage: data.usage };
}

const addUsage = (a, b) => ({
  input_tokens: (a?.input_tokens ?? 0) + (b?.input_tokens ?? 0),
  output_tokens: (a?.output_tokens ?? 0) + (b?.output_tokens ?? 0),
});

/**
 * @param {string} imageBase64  raw base64 (no data: prefix)
 * @param {string} mediaType    image/jpeg | image/png | image/webp
 * @param {'auto'|'alphatex'|'chordpro'} hint
 */
export async function transcribe(imageBase64, mediaType, hint = 'auto') {
  const messages = [
    {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
        { type: 'text', text: `Transcribe this photo. ${HINTS[hint] ?? HINTS.auto}` },
      ],
    },
  ];

  let { toolUse, content, usage } = await callClaude(messages);
  let input = toolUse.input ?? {};
  if (input.is_music === false) {
    throw new ScanError("That photo doesn't look like guitar tab or chords. Try a closer, straighter shot.", 422);
  }

  let check = checkBody(input.format, String(input.body ?? ''));
  const overfull = (c) => c.warnings.filter((w) => w.includes('too many'));
  let repaired = false;

  if (check.errors.length || overfull(check).length) {
    const problems = [...check.errors, ...overfull(check)];
    messages.push(
      { role: 'assistant', content },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: toolUse.id,
            is_error: true,
            content:
              `The ${input.format} body has problems:\n- ${problems.join('\n- ')}\n\n` +
              'Look at the photo again, fix these, and call record_transcription again with the complete corrected transcription. ' +
              'Keep everything else the same.',
          },
        ],
      }
    );
    const second = await callClaude(messages);
    usage = addUsage(usage, second.usage);
    const secondInput = second.toolUse.input ?? {};
    const secondCheck = checkBody(secondInput.format, String(secondInput.body ?? ''));
    // Keep the repair only if it's actually better.
    const score = (c) => c.errors.length * 100 + overfull(c).length;
    if (score(secondCheck) <= score(check)) {
      input = secondInput;
      check = secondCheck;
      repaired = true;
    }
  }

  const tempo = Number.isInteger(input.tempo_bpm) && input.tempo_bpm >= 20 && input.tempo_bpm <= 300 ? input.tempo_bpm : null;
  return {
    draft: {
      title: String(input.title ?? '').trim() || 'Scanned song',
      artist: String(input.artist ?? '').trim(),
      format: input.format === 'chordpro' ? 'chordpro' : 'alphatex',
      body: String(input.body ?? ''),
      bpm: tempo,
      status: 'learning',
      notes: String(input.notes ?? '').trim(),
    },
    uncertain: Array.isArray(input.uncertain) ? input.uncertain.map(String).filter(Boolean) : [],
    errors: check.errors,
    warnings: check.warnings,
    repaired,
    model: MODEL,
    usage,
  };
}
