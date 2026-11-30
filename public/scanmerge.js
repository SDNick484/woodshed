// Puts a scan draft into a song (spec 4.5). DOM-free, so Node tests load it too.
//
// The draft fills one part: an alphaTex draft the tab, a ChordPro draft the chord sheet. The
// song's other part, title, artist, tags and status stay as they are. Notes are added, never
// overwritten, and the scan's tempo only fills a song that has none.

const NOTES_HEADER = { tab: 'From the scanned tab:', sheet: 'From the scanned chord sheet:' };

/**
 * @param {object} song   the song being added to (a blank one for a new song)
 * @param {{ format: string, body: string, notes?: string, bpm?: number|null }} draft  from /api/scan
 * @param {string|null} photo  the scan's pending photo
 * @returns {{ song: object, part: 'tab'|'sheet', replaces: boolean }}  a copy of the song;
 *   `replaces` is true when that part already had music
 */
export function mergeScanDraft(song, draft, photo) {
  const part = draft.format === 'alphatex' ? 'tab' : 'sheet';
  const replaces = String(song[part] ?? '').trim() !== '';
  const next = { ...song, [part]: draft.body };
  if (photo) next[`${part}_photo`] = photo;

  const mine = String(song.notes ?? '').trim();
  const scanned = String(draft.notes ?? '').trim();
  if (scanned) next.notes = mine ? `${mine}\n\n${NOTES_HEADER[part]}\n${scanned}` : scanned;
  else next.notes = song.notes ?? '';

  next.bpm = song.bpm ?? draft.bpm ?? null;
  return { song: next, part, replaces };
}
