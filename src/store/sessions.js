// Practice sessions and progress aggregates. Takes the DatabaseSync from openDb.
//
// Session JSON: { id, date, minutes, song: { id, title, artist } | null, notes, source,
//                 changes: [{ chord_a, chord_b, count, pair }],
//                 tempos: [{ exercise_id, name, bpm }], created_at }
//
// Validation errors are thrown as httpError(400, message) and name the field,
// e.g. `changes[1].chord_b: not a chord`.
import { httpError, isDate } from '../http.js';
import { parseChord } from '../../public/chords.js';
import { pairKey, pairLabel } from '../../public/model.js';

export const SOURCES = ['routine', 'manual', 'mcp'];
const MAX_NOTES = 5000;
const MAX_ROWS = 100;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

const pad = (n) => String(n).padStart(2, '0');
const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const parse = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/** Adds whole days to a 'YYYY-MM-DD' string. Pure calendar arithmetic, no time zone. */
export function addDays(date, n) {
  const d = parse(date);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

/** The Monday on or before a date. */
export function weekStart(date) {
  const d = parse(date);
  return addDays(date, -((d.getUTCDay() + 6) % 7));
}

/** The server's local calendar date. */
export function localToday() {
  const n = new Date();
  return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`;
}

const isInt = (v) => Number.isInteger(v);

export class SessionStore {
  /**
   * @param {import('node:sqlite').DatabaseSync} db
   * @param {{ today?: () => string }} [opts]  the local date, for the "no later than tomorrow" rule
   */
  constructor(db, { today = localToday } = {}) {
    this.db = db;
    this.today = today;
  }

  /** @param {{ since?: string, until?: string, limit?: number }} [filters] */
  list({ since, until, limit = DEFAULT_LIMIT } = {}) {
    for (const [name, v] of [['since', since], ['until', until]]) {
      if (v !== undefined && v !== '' && !isDate(v)) throw httpError(400, `${name}: must be a date like 2026-01-31`);
    }
    if (!Number.isInteger(limit) || limit < 1) throw httpError(400, 'limit: must be a positive whole number');
    const where = [];
    const args = [];
    if (since) (where.push('s.date >= ?'), args.push(since));
    if (until) (where.push('s.date <= ?'), args.push(until));
    const rows = this.db
      .prepare(
        `SELECT s.*, g.title AS song_title, g.artist AS song_artist
         FROM sessions s LEFT JOIN songs g ON g.id = s.song_id
         ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY s.date DESC, s.id DESC LIMIT ?`
      )
      .all(...args, Math.min(limit, MAX_LIMIT));
    return this.#shapeAll(rows);
  }

  get(id) {
    const row = this.db
      .prepare(
        `SELECT s.*, g.title AS song_title, g.artist AS song_artist
         FROM sessions s LEFT JOIN songs g ON g.id = s.song_id WHERE s.id = ?`
      )
      .get(id);
    return row ? this.#shapeAll([row])[0] : null;
  }

  create(input) {
    const s = this.#validate(input);
    return this.#tx(() => {
      const r = this.db
        .prepare('INSERT INTO sessions (date, minutes, song_id, notes, source) VALUES (?, ?, ?, ?, ?)')
        .run(s.date, s.minutes, s.song_id, s.notes, s.source);
      const id = Number(r.lastInsertRowid);
      this.#writeRows(id, s);
      return this.get(id);
    });
  }

  /** Replaces the session, including its change and tempo rows. Null when there is no such session. */
  update(id, input) {
    const s = this.#validate(input);
    return this.#tx(() => {
      const r = this.db
        .prepare('UPDATE sessions SET date = ?, minutes = ?, song_id = ?, notes = ?, source = ? WHERE id = ?')
        .run(s.date, s.minutes, s.song_id, s.notes, s.source, id);
      if (!r.changes) return null;
      this.db.prepare('DELETE FROM session_changes WHERE session_id = ?').run(id);
      this.db.prepare('DELETE FROM session_tempos WHERE session_id = ?').run(id);
      this.#writeRows(id, s);
      return this.get(id);
    });
  }

  remove(id) {
    return this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id).changes > 0;
  }

  /**
   * Chart data for the last `weeks` weeks (Monday starts, the current week last).
   * @param {number} [weeks]
   * @param {string} [today]  'YYYY-MM-DD'
   */
  progress(weeks = 12, today = this.today()) {
    const first = addDays(weekStart(today), -7 * (weeks - 1));

    const minutesByDate = this.db
      .prepare('SELECT date, SUM(minutes) AS minutes FROM sessions WHERE date >= ? GROUP BY date')
      .all(first);
    const weekList = [];
    for (let i = 0; i < weeks; i++) weekList.push({ week_start: addDays(first, 7 * i), minutes: 0 });
    const byWeek = new Map(weekList.map((w) => [w.week_start, w]));
    for (const { date, minutes } of minutesByDate) {
      const w = byWeek.get(weekStart(date));
      if (w) w.minutes += Number(minutes);
    }

    // Best count per pair per day. A pair is the same in either order.
    const pairs = new Map();
    const changeRows = this.db
      .prepare(
        `SELECT s.date, c.chord_a, c.chord_b, c.count FROM session_changes c
         JOIN sessions s ON s.id = c.session_id WHERE s.date >= ? ORDER BY s.date, c.id`
      )
      .all(first);
    for (const r of changeRows) {
      const key = pairKey(r.chord_a, r.chord_b);
      if (!pairs.has(key)) pairs.set(key, new Map());
      const days = pairs.get(key);
      days.set(r.date, Math.max(days.get(r.date) ?? 0, r.count));
    }

    const target = this.#targets();
    const exercises = new Map();
    const tempoRows = this.db
      .prepare(
        `SELECT s.date, t.exercise_id, e.name, t.bpm FROM session_tempos t
         JOIN sessions s ON s.id = t.session_id JOIN exercises e ON e.id = t.exercise_id
         WHERE s.date >= ? ORDER BY s.date, t.id`
      )
      .all(first);
    for (const r of tempoRows) {
      if (!exercises.has(r.exercise_id)) exercises.set(r.exercise_id, { name: r.name, days: new Map() });
      const days = exercises.get(r.exercise_id).days;
      days.set(r.date, Math.max(days.get(r.date) ?? 0, r.bpm));
    }

    const points = (days) => [...days].map(([date, best]) => ({ date, best })).sort((a, b) => a.date.localeCompare(b.date));
    const latest = (pts) => pts[pts.length - 1].date;
    // Most recently practised first, so a page can default to the first few.
    const recentFirst = (a, b) => latest(b.points).localeCompare(latest(a.points));

    return {
      weeks: weekList,
      pairs: [...pairs]
        .map(([pair, days]) => ({ pair, label: pairLabel(pair), points: points(days) }))
        .sort((a, b) => recentFirst(a, b) || a.pair.localeCompare(b.pair)),
      exercises: [...exercises]
        .map(([id, e]) => ({ id, name: e.name, target_bpm: target.get(id) ?? null, points: points(e.days) }))
        .sort((a, b) => recentFirst(a, b) || a.name.localeCompare(b.name)),
    };
  }

  /** The highest count ever logged per pair, with the (earliest) date it was reached. */
  bestChanges() {
    const best = new Map();
    const rows = this.db
      .prepare(
        `SELECT s.date, c.chord_a, c.chord_b, c.count FROM session_changes c
         JOIN sessions s ON s.id = c.session_id ORDER BY s.date, c.id`
      )
      .all();
    for (const r of rows) {
      const key = pairKey(r.chord_a, r.chord_b);
      if (!best.has(key) || r.count > best.get(key).best) best.set(key, { pair: key, label: pairLabel(key), best: r.count, date: r.date });
    }
    return [...best.values()].sort((a, b) => a.pair.localeCompare(b.pair));
  }

  /** The highest bpm ever logged per exercise, with the (earliest) date it was reached. */
  bestTempos() {
    const best = new Map();
    const rows = this.db
      .prepare(
        `SELECT s.date, t.exercise_id, e.name, t.bpm FROM session_tempos t
         JOIN sessions s ON s.id = t.session_id JOIN exercises e ON e.id = t.exercise_id
         ORDER BY s.date, t.id`
      )
      .all();
    for (const r of rows) {
      const cur = best.get(r.exercise_id);
      if (!cur || r.bpm > cur.best) best.set(r.exercise_id, { exercise_id: r.exercise_id, name: r.name, best: r.bpm, date: r.date });
    }
    return [...best.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** exercise_id -> target_bpm for the latest lesson's exercises that have a target. */
  #targets() {
    const rows = this.db
      .prepare(
        `SELECT exercise_id, target_bpm FROM lesson_exercises
         WHERE lesson_id = (SELECT id FROM lessons ORDER BY date DESC, id DESC LIMIT 1)
           AND target_bpm IS NOT NULL`
      )
      .all();
    return new Map(rows.map((r) => [r.exercise_id, r.target_bpm]));
  }

  #validate(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'Body must be a JSON object');
    const bad = (msg) => httpError(400, msg);

    if (!isDate(input.date)) throw bad('date: must be a real date like 2026-01-31');
    if (input.date > addDays(this.today(), 1)) throw bad('date: cannot be later than tomorrow');
    if (!isInt(input.minutes) || input.minutes < 1 || input.minutes > 600) throw bad('minutes: must be a whole number from 1 to 600');

    let songId = null;
    if (input.song_id !== undefined && input.song_id !== null) {
      if (!isInt(input.song_id) || !this.db.prepare('SELECT 1 FROM songs WHERE id = ?').get(input.song_id)) {
        throw bad('song_id: no such song');
      }
      songId = input.song_id;
    }

    if (input.notes !== undefined && input.notes !== null && typeof input.notes !== 'string') throw bad('notes: must be text');
    const notes = String(input.notes ?? '').trim();
    if (notes.length > MAX_NOTES) throw bad(`notes: at most ${MAX_NOTES} characters`);

    const source = input.source ?? 'manual';
    if (!SOURCES.includes(source)) throw bad(`source: must be one of ${SOURCES.join(', ')}`);

    const rawChanges = input.changes ?? [];
    const rawTempos = input.tempos ?? [];
    if (!Array.isArray(rawChanges)) throw bad('changes: must be a list');
    if (!Array.isArray(rawTempos)) throw bad('tempos: must be a list');
    if (rawChanges.length > MAX_ROWS) throw bad(`changes: at most ${MAX_ROWS} rows`);
    if (rawTempos.length > MAX_ROWS) throw bad(`tempos: at most ${MAX_ROWS} rows`);

    const changes = rawChanges.map((c, i) => {
      if (!c || typeof c !== 'object') throw bad(`changes[${i}]: must be an object`);
      const chord = (field) => {
        const p = typeof c[field] === 'string' ? parseChord(c[field]) : null;
        if (!p) throw bad(`changes[${i}].${field}: not a chord`);
        return c[field].trim(); // stored as entered
      };
      const chord_a = chord('chord_a');
      const chord_b = chord('chord_b');
      if (!isInt(c.count) || c.count < 0 || c.count > 300) throw bad(`changes[${i}].count: must be a whole number from 0 to 300`);
      return { chord_a, chord_b, count: c.count };
    });

    const exists = this.db.prepare('SELECT 1 FROM exercises WHERE id = ?');
    const tempos = rawTempos.map((t, i) => {
      if (!t || typeof t !== 'object') throw bad(`tempos[${i}]: must be an object`);
      if (!isInt(t.exercise_id) || !exists.get(t.exercise_id)) throw bad(`tempos[${i}].exercise_id: no such exercise`);
      if (!isInt(t.bpm) || t.bpm < 20 || t.bpm > 300) throw bad(`tempos[${i}].bpm: must be a whole number from 20 to 300`);
      return { exercise_id: t.exercise_id, bpm: t.bpm };
    });

    return { date: input.date, minutes: input.minutes, song_id: songId, notes, source, changes, tempos };
  }

  #writeRows(id, s) {
    const c = this.db.prepare('INSERT INTO session_changes (session_id, chord_a, chord_b, count) VALUES (?, ?, ?, ?)');
    for (const r of s.changes) c.run(id, r.chord_a, r.chord_b, r.count);
    const t = this.db.prepare('INSERT INTO session_tempos (session_id, exercise_id, bpm) VALUES (?, ?, ?)');
    for (const r of s.tempos) t.run(id, r.exercise_id, r.bpm);
  }

  #shapeAll(rows) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const marks = ids.map(() => '?').join(',');
    const changes = new Map();
    for (const r of this.db
      .prepare(`SELECT session_id, chord_a, chord_b, count FROM session_changes WHERE session_id IN (${marks}) ORDER BY id`)
      .all(...ids)) {
      if (!changes.has(r.session_id)) changes.set(r.session_id, []);
      changes.get(r.session_id).push({ chord_a: r.chord_a, chord_b: r.chord_b, count: r.count, pair: pairKey(r.chord_a, r.chord_b) });
    }
    const tempos = new Map();
    for (const r of this.db
      .prepare(
        `SELECT t.session_id, t.exercise_id, e.name, t.bpm FROM session_tempos t
         JOIN exercises e ON e.id = t.exercise_id WHERE t.session_id IN (${marks}) ORDER BY t.id`
      )
      .all(...ids)) {
      if (!tempos.has(r.session_id)) tempos.set(r.session_id, []);
      tempos.get(r.session_id).push({ exercise_id: r.exercise_id, name: r.name, bpm: r.bpm });
    }
    return rows.map((r) => ({
      id: r.id,
      date: r.date,
      minutes: r.minutes,
      song: r.song_id === null ? null : { id: r.song_id, title: r.song_title, artist: r.song_artist },
      notes: r.notes,
      source: r.source,
      changes: changes.get(r.id) ?? [],
      tempos: tempos.get(r.id) ?? [],
      created_at: r.created_at,
    }));
  }

  #tx(fn) {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}
