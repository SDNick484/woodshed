// Schema migrations, tracked with PRAGMA user_version (spec 4.8).
//
//   0  no songs table: a brand-new database
//   0  with a songs table: the schema from before user_version (v1, with or without `photo`)
//   1  that same v1 schema
//   2  statuses, tags, tab links, lessons, exercises, sessions and the routine
//
// Every pending step runs in ONE transaction, so a failure leaves the file exactly as
// it was. Before an existing database is changed, a copy is written next to it with
// VACUUM INTO (woodshed.db.pre-v2); an existing backup is never overwritten.
import { existsSync } from 'node:fs';
import { SEED_SONGS, SEED_QUEUE, DEFAULT_ROUTINE } from './seed.js';

export const SCHEMA_VERSION = 2;

// The schema Woodshed created before user_version existed, used to start a new database
// so that every database walks the same path to v2.
const V1_SCHEMA = `
CREATE TABLE songs (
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
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  photo       TEXT
);`;

const V2_SONGS = `
CREATE TABLE songs_v2 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','bring_to_lesson','learning','playable','mastered')),
  format TEXT CHECK (format IN ('chordpro','alphatex')),
  body TEXT NOT NULL DEFAULT '',
  bpm INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  chords TEXT NOT NULL DEFAULT '',
  tab_url TEXT,
  photo TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
INSERT INTO songs_v2 (id, title, artist, status, format, body, bpm, notes, photo, created_at, updated_at)
  SELECT id, title, artist,
         CASE status WHEN 'comfortable' THEN 'playable' ELSE 'learning' END,
         CASE WHEN trim(body, ' ' || char(9, 10, 13)) = '' THEN NULL ELSE format END,
         body, bpm, notes, photo, created_at, updated_at
  FROM songs;
DROP TABLE songs;
ALTER TABLE songs_v2 RENAME TO songs;`;

const V2_TABLES = `
CREATE TABLE song_tags (
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('track','style')),
  tag TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (song_id, kind, tag)
);
CREATE TABLE exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE TABLE lessons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE TABLE lesson_songs (
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  PRIMARY KEY (lesson_id, song_id)
);
CREATE TABLE lesson_exercises (
  lesson_id INTEGER NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
  target_bpm INTEGER CHECK (target_bpm IS NULL OR target_bpm BETWEEN 20 AND 300),
  position INTEGER NOT NULL,
  PRIMARY KEY (lesson_id, exercise_id)
);
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 600),
  song_id INTEGER REFERENCES songs(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('routine','manual','mcp')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX sessions_date ON sessions(date);
CREATE TABLE session_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  chord_a TEXT NOT NULL, chord_b TEXT NOT NULL,
  count INTEGER NOT NULL CHECK (count BETWEEN 0 AND 300)
);
CREATE TABLE session_tempos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
  bpm INTEGER NOT NULL CHECK (bpm BETWEEN 20 AND 300)
);
CREATE TABLE routine_blocks (
  position INTEGER PRIMARY KEY,
  kind TEXT NOT NULL UNIQUE CHECK (kind IN ('warmup','changes','strumming','song')),
  label TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 60)
);`;

const userVersion = (db) => db.prepare('PRAGMA user_version').get().user_version;
const hasTable = (db, name) =>
  Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
const columns = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

/** Picks a backup name that doesn't exist yet: <file>.pre-v2, else <file>.pre-v2-<unix ms>. */
function backupName(dataFile) {
  const base = `${dataFile}.pre-v${SCHEMA_VERSION}`;
  if (!existsSync(base)) return base;
  for (let ms = Date.now(); ; ms++) {
    if (!existsSync(`${base}-${ms}`)) return `${base}-${ms}`;
  }
}

function seedQueue(db) {
  const exists = db.prepare('SELECT 1 FROM songs WHERE lower(title) = lower(?) AND lower(artist) = lower(?)');
  const insert = db.prepare("INSERT INTO songs (title, artist, status, chords, notes) VALUES (?, ?, 'queued', ?, ?)");
  const tag = db.prepare('INSERT INTO song_tags (song_id, kind, tag) VALUES (?, ?, ?)');
  for (const s of SEED_QUEUE) {
    if (exists.get(s.title, s.artist)) continue;
    const id = Number(insert.run(s.title, s.artist, s.chords, s.notes).lastInsertRowid);
    for (const t of s.tracks) tag.run(id, 'track', t);
    for (const t of s.styles) tag.run(id, 'style', t);
  }
}

/** v1 -> v2. Runs inside the caller's transaction with foreign keys off. */
function toV2(db, { _failAfterSongs }) {
  // Keep AUTOINCREMENT's high-water mark: rebuilding the table would otherwise hand
  // out the ids of deleted songs again.
  const oldSeq = hasTable(db, 'sqlite_sequence')
    ? (db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'songs'").get()?.seq ?? 0)
    : 0;
  db.exec(V2_SONGS);
  if (oldSeq > 0) {
    db.exec("DELETE FROM sqlite_sequence WHERE name = 'songs'");
    db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('songs', max(?, (SELECT coalesce(max(id), 0) FROM songs)))").run(oldSeq);
  }
  db.exec(V2_TABLES);
  const block = db.prepare('INSERT INTO routine_blocks (position, kind, label, minutes) VALUES (?, ?, ?, ?)');
  DEFAULT_ROUTINE.forEach((b, i) => block.run(i, b.kind, b.label, b.minutes));
  if (_failAfterSongs) throw new Error('test hook: failing after the songs table was rebuilt');
  seedQueue(db);
}

/**
 * Brings `db` to SCHEMA_VERSION.
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {{ dataFile?: string, _failAfterSongs?: boolean }} [opts]  dataFile: where to put the backup
 *   (no backup without it); _failAfterSongs: test hook that throws partway through.
 * @returns {{ from: number, to: number, backup: string|null }}
 */
export function migrate(db, { dataFile, _failAfterSongs = false } = {}) {
  const from = userVersion(db);
  if (from === SCHEMA_VERSION) return { from, to: from, backup: null };
  if (from > SCHEMA_VERSION) {
    throw new Error(
      `the database is schema v${from}, newer than this version of Woodshed (v${SCHEMA_VERSION}); ` +
        'update Woodshed or restore the backup'
    );
  }
  const fail = (cause) =>
    new Error(`database migration to v${SCHEMA_VERSION} failed: ${cause.message}; nothing was changed`, { cause });

  const isNew = from === 0 && !hasTable(db, 'songs');
  let backup = null;
  if (!isNew && dataFile) {
    backup = backupName(dataFile);
    try {
      db.prepare('VACUUM INTO ?').run(backup);
    } catch (e) {
      throw fail(new Error(`could not write the backup ${backup}: ${e.message}`));
    }
  }

  // foreign_keys can't change inside a transaction, so switch it off around it.
  db.exec('PRAGMA foreign_keys = OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (isNew) {
        db.exec(V1_SCHEMA);
        const ins = db.prepare(
          'INSERT INTO songs (title, artist, format, body, bpm, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        for (const s of SEED_SONGS) ins.run(s.title, s.artist, s.format, s.body, s.bpm, s.status, s.notes);
      } else if (from === 0 && !columns(db, 'songs').includes('photo')) {
        db.exec('ALTER TABLE songs ADD COLUMN photo TEXT');
      }
      toV2(db, { _failAfterSongs });
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      const broken = db.prepare('PRAGMA foreign_key_check').all();
      if (broken.length) {
        throw new Error(`foreign key check found ${broken.length} bad row(s), first in ${broken[0].table}`);
      }
      db.exec('COMMIT');
    } catch (e) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* BEGIN itself failed: nothing to roll back */
      }
      throw fail(e);
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON');
  }
  return { from, to: SCHEMA_VERSION, backup };
}
