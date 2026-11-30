// Song queries. Takes the DatabaseSync from openDb.
// (Interim: the v1 store moved here unchanged apart from the statuses; the next
// commit adds tags, chords and tab links.)
export const FORMATS = ['chordpro', 'alphatex'];
export const STATUSES = ['queued', 'bring_to_lesson', 'learning', 'playable', 'mastered'];

const LIST_COLS = 'id, title, artist, format, bpm, status, photo IS NOT NULL AS has_photo, updated_at';

export class SongStore {
  constructor(db) {
    this.db = db;
  }

  list(q = '') {
    if (q.trim()) {
      const like = `%${q.trim()}%`;
      return this.db
        .prepare(
          `SELECT ${LIST_COLS} FROM songs
           WHERE title LIKE ? OR artist LIKE ? OR notes LIKE ?
           ORDER BY updated_at DESC, id`
        )
        .all(like, like, like);
    }
    return this.db.prepare(`SELECT ${LIST_COLS} FROM songs ORDER BY updated_at DESC, id`).all();
  }

  get(id) {
    return this.db.prepare('SELECT * FROM songs WHERE id = ?').get(id) ?? null;
  }

  create(song) {
    const r = this.db
      .prepare(
        'INSERT INTO songs (title, artist, format, body, bpm, status, notes, photo) VALUES (?,?,?,?,?,?,?,?)'
      )
      .run(song.title, song.artist, song.format, song.body, song.bpm, song.status, song.notes, song.photo ?? null);
    return this.get(Number(r.lastInsertRowid));
  }

  update(id, song) {
    const r = this.db
      .prepare(
        `UPDATE songs SET title=?, artist=?, format=?, body=?, bpm=?, status=?, notes=?, photo=?,
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
         WHERE id = ?`
      )
      .run(song.title, song.artist, song.format, song.body, song.bpm, song.status, song.notes, song.photo ?? null, id);
    return r.changes ? this.get(id) : null;
  }

  remove(id) {
    return this.db.prepare('DELETE FROM songs WHERE id = ?').run(id).changes > 0;
  }
}

// Validates and normalizes a song payload. Returns { song } or { error }.
export function validateSong(input) {
  if (!input || typeof input !== 'object') return { error: 'Body must be a JSON object' };
  const title = String(input.title ?? '').trim();
  if (!title) return { error: 'title is required' };
  const format = String(input.format ?? '');
  if (!FORMATS.includes(format)) return { error: `format must be one of ${FORMATS.join(', ')}` };
  const status = String(input.status ?? 'queued');
  if (!STATUSES.includes(status)) return { error: `status must be one of ${STATUSES.join(', ')}` };
  let bpm = null;
  if (input.bpm !== undefined && input.bpm !== null && input.bpm !== '') {
    bpm = Number.parseInt(input.bpm, 10);
    if (!Number.isFinite(bpm) || bpm < 20 || bpm > 300) return { error: 'bpm must be 20-300' };
  }
  return {
    song: {
      title: title.slice(0, 200),
      artist: String(input.artist ?? '').trim().slice(0, 200),
      format,
      body: String(input.body ?? ''),
      bpm,
      status,
      notes: String(input.notes ?? ''),
      // undefined = leave as is (on update); null = no photo; string = photo filename
      photo: input.photo === undefined ? undefined : input.photo === null || input.photo === '' ? null : String(input.photo),
    },
  };
}
