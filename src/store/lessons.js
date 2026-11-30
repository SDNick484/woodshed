// Lessons, their songs and exercises, and the "current exercises" (spec 4.2).
// Takes the DatabaseSync from openDb.
//
// Lesson JSON: { id, date, notes, songs: [{ id, title, artist, status }],
//                exercises: [{ id, name, details, target_bpm }], created_at, updated_at }
// Current exercise: { id, name, details, target_bpm, best_bpm, best_date }
// Exercise list item: { id, name, details, current }
//
// Input: { date, notes, songs: [{ song_id } | { title, artist }],
//          exercises: [({ exercise_id } | { name, details? }) & { target_bpm? }] }
import { httpError, isDate } from '../http.js';
import { SongStore, validateSong } from './songs.js';

const MAX_NAME_LENGTH = 100;

/** Local calendar date n days from now, as YYYY-MM-DD. No time zone conversion. */
function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export class LessonStore {
  /** @param {import('node:sqlite').DatabaseSync} db */
  constructor(db) {
    this.db = db;
    this.songs = new SongStore(db);
  }

  /** All lessons, newest first. */
  list() {
    const rows = this.db.prepare('SELECT * FROM lessons ORDER BY date DESC, id DESC').all();
    return this.#shapeAll(rows);
  }

  get(id) {
    const row = this.db.prepare('SELECT * FROM lessons WHERE id = ?').get(id);
    return row ? this.#shapeAll([row])[0] : null;
  }

  /** The lesson with the latest date, or null. */
  latest() {
    const row = this.db.prepare('SELECT * FROM lessons ORDER BY date DESC, id DESC LIMIT 1').get();
    return row ? this.#shapeAll([row])[0] : null;
  }

  /** The latest lesson's exercises, in order, each with the best tempo logged for it so far. */
  currentExercises() {
    const lesson = this.db.prepare('SELECT id FROM lessons ORDER BY date DESC, id DESC LIMIT 1').get();
    if (!lesson) return [];
    const best = this.db.prepare(
      `SELECT t.bpm, s.date FROM session_tempos t JOIN sessions s ON s.id = t.session_id
       WHERE t.exercise_id = ? ORDER BY t.bpm DESC, s.date ASC, s.id ASC LIMIT 1`
    );
    return this.#exercisesOf([lesson.id]).get(lesson.id)?.map((e) => {
      const b = best.get(e.id);
      return { ...e, best_bpm: b?.bpm ?? null, best_date: b?.date ?? null };
    }) ?? [];
  }

  /** Every exercise by name, flagged when the latest lesson has it. */
  exercises() {
    const current = new Set(this.currentExercises().map((e) => e.id));
    return this.db
      .prepare('SELECT id, name, details FROM exercises ORDER BY name COLLATE NOCASE, id')
      .all()
      .map((e) => ({ ...e, current: current.has(e.id) }));
  }

  /** Throws httpError(400|409) for bad input. Songs in the lesson that are queued or bring_to_lesson become learning. */
  create(input) {
    const plan = this.#plan(input, null);
    return this.#save(plan, null);
  }

  /** Replaces the lesson. Songs and exercises left out of the input keep what the lesson has. Null when there is no such lesson. */
  update(id, input) {
    const existing = this.get(id);
    if (!existing) return null;
    const plan = this.#plan(input, existing);
    return this.#save(plan, existing);
  }

  /** Deletes a lesson. Its exercises and songs stay in the library. */
  remove(id) {
    return this.db.prepare('DELETE FROM lessons WHERE id = ?').run(id).changes > 0;
  }

  // Checks the whole payload and resolves it to ids, without writing anything.
  #plan(input, existing) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'Body must be a JSON object');

    const date = input.date === undefined && existing ? existing.date : input.date;
    if (!isDate(date)) throw httpError(400, 'date must be a real date like 2026-03-31');
    if (date > localDate(1)) throw httpError(400, 'date can be at most tomorrow');
    const clash = this.db.prepare('SELECT id FROM lessons WHERE date = ?').get(date);
    if (clash && clash.id !== existing?.id) throw httpError(409, `a lesson already exists on ${date}`);

    if (input.notes !== undefined && input.notes !== null && typeof input.notes !== 'string') throw httpError(400, 'notes must be text');
    const notes = input.notes === undefined ? (existing?.notes ?? '') : (input.notes ?? '');

    return {
      date,
      notes,
      songs: input.songs === undefined && existing
        ? existing.songs.map((s) => ({ id: s.id }))
        : this.#planSongs(input.songs ?? []),
      exercises: input.exercises === undefined && existing
        ? existing.exercises.map((e) => ({ id: e.id, target_bpm: e.target_bpm }))
        : this.#planExercises(input.exercises ?? []),
    };
  }

  #planSongs(list) {
    if (!Array.isArray(list)) throw httpError(400, 'songs must be a list');
    const out = [];
    const seen = new Set();
    const byId = this.db.prepare('SELECT id FROM songs WHERE id = ?');
    const byTitle = this.db.prepare('SELECT id FROM songs WHERE title = ? COLLATE NOCASE AND artist = ? COLLATE NOCASE ORDER BY id LIMIT 1');
    for (const item of list) {
      if (!item || typeof item !== 'object') throw httpError(400, 'each song needs a song_id, or a title and artist');
      let entry;
      if (item.song_id !== undefined) {
        if (!Number.isSafeInteger(item.song_id) || !byId.get(item.song_id)) throw httpError(400, `song ${item.song_id} not found`);
        entry = { id: item.song_id };
      } else {
        const { song, error } = validateSong({ title: item.title, artist: item.artist, status: 'learning' });
        if (error) throw httpError(400, `songs: ${error}`);
        // A title and artist already in the library is that song, not a second copy.
        const match = byTitle.get(song.title, song.artist);
        entry = match ? { id: match.id } : { create: song };
      }
      const key = entry.id ?? `new:${entry.create.title.toLowerCase()}|${entry.create.artist.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    return out;
  }

  #planExercises(list) {
    if (!Array.isArray(list)) throw httpError(400, 'exercises must be a list');
    const out = [];
    const seen = new Set();
    const byId = this.db.prepare('SELECT id FROM exercises WHERE id = ?');
    const byName = this.db.prepare('SELECT id FROM exercises WHERE name = ?'); // column is COLLATE NOCASE
    for (const item of list) {
      if (!item || typeof item !== 'object') throw httpError(400, 'each exercise needs an exercise_id or a name');
      let target_bpm = null;
      if (item.target_bpm !== undefined && item.target_bpm !== null && item.target_bpm !== '') {
        target_bpm = Number(item.target_bpm);
        if (!Number.isInteger(target_bpm) || target_bpm < 20 || target_bpm > 300) throw httpError(400, 'target_bpm must be 20-300');
      }
      if (item.details !== undefined && item.details !== null && typeof item.details !== 'string') throw httpError(400, 'details must be text');
      let entry;
      if (item.exercise_id !== undefined) {
        if (!Number.isSafeInteger(item.exercise_id) || !byId.get(item.exercise_id)) throw httpError(400, `exercise ${item.exercise_id} not found`);
        entry = { id: item.exercise_id, target_bpm };
      } else {
        const name = typeof item.name === 'string' ? item.name.trim().replace(/\s+/g, ' ') : '';
        if (!name) throw httpError(400, 'each exercise needs an exercise_id or a name');
        if (name.length > MAX_NAME_LENGTH) throw httpError(400, `exercise name must be at most ${MAX_NAME_LENGTH} characters`);
        const found = byName.get(name);
        entry = { id: found?.id, name, target_bpm };
      }
      // Blank details never wipe what an exercise already has.
      if (typeof item.details === 'string' && item.details.trim() && item.exercise_id === undefined) entry.details = item.details.trim();
      const key = entry.id ?? `new:${entry.name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(entry);
    }
    return out;
  }

  #save(plan, existing) {
    // SongStore.create runs its own transaction, so inline songs are made first and
    // removed again if the rest of the save fails.
    const made = [];
    try {
      const songIds = plan.songs.map((s) => {
        if (s.id !== undefined) return s.id;
        const song = this.songs.create(s.create);
        made.push(song.id);
        return song.id;
      });
      return this.#tx(() => {
        let id = existing?.id;
        if (existing) {
          this.db
            .prepare(`UPDATE lessons SET date = ?, notes = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`)
            .run(plan.date, plan.notes, id);
          this.db.prepare('DELETE FROM lesson_songs WHERE lesson_id = ?').run(id);
          this.db.prepare('DELETE FROM lesson_exercises WHERE lesson_id = ?').run(id);
        } else {
          id = Number(this.db.prepare('INSERT INTO lessons (date, notes) VALUES (?, ?)').run(plan.date, plan.notes).lastInsertRowid);
        }

        const addSong = this.db.prepare('INSERT INTO lesson_songs (lesson_id, song_id, position) VALUES (?, ?, ?)');
        const status = this.db.prepare('SELECT status FROM songs WHERE id = ?');
        songIds.forEach((songId, i) => {
          addSong.run(id, songId, i);
          const { status: s } = status.get(songId);
          if (s === 'queued' || s === 'bring_to_lesson') this.songs.setStatus(songId, 'learning');
        });

        const addExercise = this.db.prepare('INSERT INTO lesson_exercises (lesson_id, exercise_id, target_bpm, position) VALUES (?, ?, ?, ?)');
        const newExercise = this.db.prepare('INSERT INTO exercises (name, details) VALUES (?, ?)');
        const setDetails = this.db.prepare('UPDATE exercises SET details = ? WHERE id = ?');
        plan.exercises.forEach((e, i) => {
          let exId = e.id;
          if (exId === undefined) exId = Number(newExercise.run(e.name, e.details ?? '').lastInsertRowid);
          else if (e.details !== undefined) setDetails.run(e.details, exId);
          addExercise.run(id, exId, e.target_bpm, i);
        });
        return this.get(id);
      });
    } catch (e) {
      const del = this.db.prepare('DELETE FROM songs WHERE id = ?');
      for (const id of made) del.run(id);
      throw e;
    }
  }

  #exercisesOf(lessonIds) {
    const map = new Map(lessonIds.map((id) => [id, []]));
    if (!lessonIds.length) return map;
    const rows = this.db
      .prepare(
        `SELECT le.lesson_id, e.id, e.name, e.details, le.target_bpm
         FROM lesson_exercises le JOIN exercises e ON e.id = le.exercise_id
         WHERE le.lesson_id IN (${lessonIds.map(() => '?').join(',')})
         ORDER BY le.lesson_id, le.position`
      )
      .all(...lessonIds);
    for (const { lesson_id, ...e } of rows) map.get(lesson_id).push(e);
    return map;
  }

  #shapeAll(rows) {
    const ids = rows.map((r) => r.id);
    const songs = new Map(ids.map((id) => [id, []]));
    if (ids.length) {
      const songRows = this.db
        .prepare(
          `SELECT ls.lesson_id, s.id, s.title, s.artist, s.status
           FROM lesson_songs ls JOIN songs s ON s.id = ls.song_id
           WHERE ls.lesson_id IN (${ids.map(() => '?').join(',')})
           ORDER BY ls.lesson_id, ls.position`
        )
        .all(...ids);
      for (const { lesson_id, ...s } of songRows) songs.get(lesson_id).push(s);
    }
    const exercises = this.#exercisesOf(ids);
    return rows.map((r) => ({
      id: r.id,
      date: r.date,
      notes: r.notes,
      songs: songs.get(r.id),
      exercises: exercises.get(r.id),
      created_at: r.created_at,
      updated_at: r.updated_at,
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
