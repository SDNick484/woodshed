// SQLite storage using Node's built-in node:sqlite (Node >= 22.5; started with --experimental-sqlite for older 22.x), so there
// are no native modules to compile on Alpine/musl.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { SEED_SONGS } from './seed.js';

export const FORMATS = ['chordpro', 'alphatex'];
export const STATUSES = ['learning', 'practicing', 'comfortable'];

export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'woodshed.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS songs (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT    NOT NULL,
      artist      TEXT    NOT NULL DEFAULT '',
      format      TEXT    NOT NULL CHECK (format IN ('chordpro','alphatex')),
      body        TEXT    NOT NULL DEFAULT '',
      bpm         INTEGER,
      status      TEXT    NOT NULL DEFAULT 'learning'
                          CHECK (status IN ('learning','practicing','comfortable')),
      notes       TEXT    NOT NULL DEFAULT '',
      created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
      updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
    );
  `);

  // Migrations for databases created by earlier versions.
  const cols = db.prepare('PRAGMA table_info(songs)').all().map((c) => c.name);
  if (!cols.includes('photo')) db.exec('ALTER TABLE songs ADD COLUMN photo TEXT');

  const { n } = db.prepare('SELECT COUNT(*) AS n FROM songs').get();
  if (n === 0) {
    const ins = db.prepare(
      'INSERT INTO songs (title, artist, format, body, bpm, status, notes) VALUES (?,?,?,?,?,?,?)'
    );
    for (const s of SEED_SONGS) {
      ins.run(s.title, s.artist, s.format, s.body, s.bpm, s.status, s.notes);
    }
  }
  return new SongStore(db);
}

const LIST_COLS = 'id, title, artist, format, bpm, status, photo IS NOT NULL AS has_photo, updated_at';

class SongStore {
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
  const status = String(input.status ?? 'learning');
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
