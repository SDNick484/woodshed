// Woodshed's shared model: constants and small pure helpers used by both the
// browser and the server. No DOM and no Node APIs in here.

export const STATUSES = ['queued', 'bring_to_lesson', 'learning', 'playable', 'mastered'];

export const STATUS_LABELS = {
  queued: 'Queued',
  bring_to_lesson: 'Bring to lesson',
  learning: 'Learning',
  playable: 'Playable',
  mastered: 'Mastered',
};

/** Library sort order: what you're working on first. */
export const STATUS_ORDER = ['learning', 'bring_to_lesson', 'queued', 'playable', 'mastered'];

export const DEFAULT_TRACKS = ['open chords', 'power chords', 'fingerpicking', 'stretch'];
export const DEFAULT_STYLES = ['Seattle rock', 'Americana/folk', 'jangle rock', 'Alternative'];

export const BLOCK_KINDS = ['warmup', 'changes', 'strumming', 'song'];

/** A chord pair's key, the same in either order: pairKey('G', 'C') === 'C|G'. */
export function pairKey(a, b) {
  return [String(a), String(b)].sort((x, y) => x.localeCompare(y)).join('|');
}

/** 'C|G' -> 'C ↔ G' */
export function pairLabel(key) {
  return String(key).split('|').join(' ↔ ');
}

/**
 * The most recent `lessonDay` weekday (0 = Sunday … 6 = Saturday) on or before `today`
 * ('YYYY-MM-DD'), or `today` when lessonDay is null. Pure date arithmetic, no time zone.
 */
export function defaultLessonDate(today, lessonDay) {
  if (lessonDay === null || lessonDay === undefined) return today;
  const [y, m, d] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() - lessonDay + 7) % 7));
  return date.toISOString().slice(0, 10);
}

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * 'tue', 'Tues', 'Tuesday' or '2' -> 2. Any case; a name needs at least its first
 * three letters. null for empty or unknown text.
 */
export function parseLessonDay(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/^[0-6]$/.test(s)) return Number(s);
  if (s.length < 3) return null;
  const i = DAY_NAMES.findIndex((name) => name.startsWith(s));
  return i === -1 ? null : i;
}

/** 'Em, C  G' -> ['Em', 'C', 'G']. Also takes an array of such strings. */
export function splitChords(text) {
  const s = Array.isArray(text) ? text.join(' ') : String(text ?? '');
  return s.split(/[\s,]+/).filter(Boolean);
}

/**
 * The music a song has, tab first: ['tab', 'sheet'], one of them, or [].
 * Takes a full song (non-blank `tab` / `sheet`) or a list item (`has_tab` / `has_sheet`).
 */
export function songParts(song) {
  const has = (part) => (typeof song?.[part] === 'string' ? song[part].trim() !== '' : Boolean(song?.[`has_${part}`]));
  return ['tab', 'sheet'].filter(has);
}

/**
 * Original photos whose part has no music (a scanned tab later cleared, say): kept, so they
 * are shown on their own. [{ part: 'tab'|'sheet', name }], tab first.
 */
export function orphanPhotos(song) {
  return ['tab', 'sheet']
    .filter((part) => song?.[`${part}_photo`] && String(song[part] ?? '').trim() === '')
    .map((part) => ({ part, name: song[`${part}_photo`] }));
}
