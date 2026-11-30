// /api/coach/summary: one call for the assistant (spec 4.6). The library without bodies,
// sessions from the last 14 days, the latest lesson, current exercises, and the best change
// count per pair and best tempo per exercise. Read-only; the MCP service (mcp/) is its client.
import { sendJson } from '../http.js';
import { SongStore } from '../store/songs.js';
import { LessonStore } from '../store/lessons.js';
import { SessionStore, addDays, localToday } from '../store/sessions.js';

export const RECENT_DAYS = 14;
const MAX_SESSIONS = 500; // SessionStore's own cap

/**
 * A function giving today's date as YYYY-MM-DD in `zone` (an IANA name such as
 * 'America/Los_Angeles'), or in the server's own zone when `zone` is empty. An unknown zone
 * is reported once and falls back to the server's zone, so a typo in conf.d can't take the
 * summary down.
 * @param {string | undefined} zone
 * @returns {() => string}
 */
export function todayIn(zone) {
  const name = (zone ?? '').trim();
  if (!name) return localToday;
  let fmt;
  try {
    // Build YYYY-MM-DD from the parts, never from a locale's pattern: Alpine's nodejs has
    // only en-US ICU data, so a locale such as en-CA would quietly format as MM/DD/YYYY.
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: name, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    console.warn(`WOODSHED_TZ: unknown time zone ${JSON.stringify(name)}; using the server's own`);
    return localToday;
  }
  return () => {
    const p = Object.fromEntries(fmt.formatToParts(new Date()).map(({ type, value }) => [type, value]));
    return `${p.year}-${p.month}-${p.day}`;
  };
}

/** The summary's song shape: what an assistant needs, never the chart body. */
const songItem = ({ id, title, artist, status, tracks, styles, chords, tab_url, notes }) => ({
  id,
  title,
  artist,
  status,
  tracks,
  styles,
  chords,
  tab_url,
  notes,
});

/**
 * @param {import('../router.js').Router} router
 * @param {{ db: import('node:sqlite').DatabaseSync, photos: import('../photos.js').PhotoStore, env: object }} deps
 */
export function register(router, { db, env }) {
  const songs = new SongStore(db);
  const lessons = new LessonStore(db);
  const sessions = new SessionStore(db);
  const today = todayIn(env.WOODSHED_TZ);

  router.add('GET', '/api/coach/summary', ({ res }) => {
    const day = today();
    return sendJson(res, 200, {
      generated_at: new Date().toISOString(),
      today: day,
      songs: songs.list().map(songItem),
      recent_sessions: sessions.list({ since: addDays(day, -(RECENT_DAYS - 1)), limit: MAX_SESSIONS }),
      latest_lesson: lessons.latest(),
      current_exercises: lessons.currentExercises(),
      best_changes: sessions.bestChanges(),
      best_tempos: sessions.bestTempos(),
    });
  });
}
