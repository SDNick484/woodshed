// The user_version migration to schema v2 (spec 4.8, Review Focus 2 and 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrate, SCHEMA_VERSION } from '../src/migrate.js';
import { openDb } from '../src/db.js';
import { SEED_QUEUE, SEED_SONGS } from '../src/seed.js';
import { parseChord } from '../public/chords.js';

const V1_SQL = readFileSync(new URL('./fixtures/v1.sql', import.meta.url), 'utf8');
const V2_SQL = readFileSync(new URL('./fixtures/v2.sql', import.meta.url), 'utf8');

// The same table before the photo column existed.
const V1_NO_PHOTO_SQL = `
CREATE TABLE songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, artist TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL CHECK (format IN ('chordpro','alphatex')), body TEXT NOT NULL DEFAULT '',
  bpm INTEGER, status TEXT NOT NULL DEFAULT 'learning' CHECK (status IN ('learning','practicing','comfortable')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
INSERT INTO songs (title, format, body, status) VALUES ('Old one', 'alphatex', '0.6.4', 'practicing');
INSERT INTO songs (title, format, body, status) VALUES ('Older one', 'chordpro', '[G]x', 'comfortable');`;

function tempDir(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'woodshed-migrate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Creates `<dir>/<name>` from SQL and returns its path. */
function makeDb(dir, sql, name = 'woodshed.db') {
  const file = path.join(dir, name);
  const db = new DatabaseSync(file);
  db.exec(sql);
  db.close();
  return file;
}

const version = (db) => db.prepare('PRAGMA user_version').get().user_version;
const rows = (db, sql, ...args) => db.prepare(sql).all(...args).map((r) => ({ ...r }));
const columns = (db, table) => rows(db, `PRAGMA table_info(${table})`).map((c) => c.name);
const tagsOf = (db, id, kind) =>
  rows(db, 'SELECT tag FROM song_tags WHERE song_id = ? AND kind = ? ORDER BY tag', id, kind).map((r) => r.tag);

/** Everything in the file: schema, user_version and every row of every table. */
function snapshot(db) {
  const tables = rows(db, "SELECT name, sql FROM sqlite_master ORDER BY type, name");
  const data = {};
  for (const { name } of rows(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")) {
    data[name] = rows(db, `SELECT * FROM "${name}" ORDER BY rowid`);
  }
  return { version: version(db), tables, data };
}

test('schema version is 3', () => {
  assert.equal(SCHEMA_VERSION, 3);
});

test('new database ends at v3 with practice pieces and the seed queue', (t) => {
  const db = openDb(tempDir(t));
  t.after(() => db.close());
  assert.equal(version(db), 3);

  const practice = rows(db, "SELECT title, status, tab, sheet FROM songs WHERE artist = 'Practice' ORDER BY id");
  assert.equal(practice.length, SEED_SONGS.length);
  assert.equal(practice.length, 3);
  assert.ok(practice.every((s) => s.status === 'learning'));
  // Each seeded piece keeps its music in the part matching its old format.
  for (const [i, seed] of SEED_SONGS.entries()) {
    const [has, empty] = seed.format === 'alphatex' ? ['tab', 'sheet'] : ['sheet', 'tab'];
    assert.equal(practice[i][has], seed.body, `${seed.title} ${has}`);
    assert.equal(practice[i][empty], '', `${seed.title} ${empty}`);
  }

  const queued = rows(db, "SELECT * FROM songs WHERE status = 'queued'");
  assert.equal(queued.length, 18);
  assert.ok(queued.every((s) => s.tab === '' && s.sheet === '' && s.tab_url === null && s.tab_photo === null));

  const zombie = rows(db, "SELECT * FROM songs WHERE title = 'Zombie'");
  assert.equal(zombie.length, 1);
  assert.equal(zombie[0].artist, 'The Cranberries');
  assert.equal(zombie[0].chords, 'Em C G D');
  assert.deepEqual(tagsOf(db, zombie[0].id, 'track'), ['open chords']);
  assert.deepEqual(tagsOf(db, zombie[0].id, 'style'), ['Alternative']);

  const jones = rows(db, "SELECT id FROM songs WHERE title = 'Mr. Jones'")[0];
  assert.deepEqual(tagsOf(db, jones.id, 'track'), ['open chords', 'stretch']);
  const basket = rows(db, "SELECT notes FROM songs WHERE title = 'Basket Case'")[0];
  assert.match(basket.notes, /tuned down a half step/);

  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
});

test('seed queue matches the spec: 18 rows, three notes, chords that parse', () => {
  assert.equal(SEED_QUEUE.length, 18);
  assert.equal(SEED_QUEUE.filter((s) => s.notes).length, 3);
  for (const s of SEED_QUEUE) {
    for (const c of s.chords.split(' ').filter(Boolean)) assert.ok(parseChord(c), `${s.title}: ${c}`);
  }
});

test('v1 database maps statuses and keeps everything else', (t) => {
  const dir = tempDir(t);
  const file = makeDb(dir, V1_SQL);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  const before = rows(db, 'SELECT * FROM songs ORDER BY id');

  const result = migrate(db, { dataFile: file });
  assert.deepEqual(result, { from: 0, to: 3, backup: `${file}.pre-v3` });
  assert.equal(version(db), 3);

  const after = rows(db, 'SELECT * FROM songs WHERE id IN (1, 2, 3, 5) ORDER BY id');
  assert.deepEqual(
    after.map((s) => s.status),
    ['learning', 'learning', 'playable', 'learning']
  );
  for (const [i, old] of before.entries()) {
    const s = after[i];
    for (const k of ['id', 'title', 'artist', 'bpm', 'notes', 'created_at', 'updated_at']) {
      assert.equal(s[k], old[k], `song ${old.id} ${k}`);
    }
    // The body lands in the part its format names; an empty body in neither.
    const part = old.body === '' ? null : old.format === 'alphatex' ? 'tab' : 'sheet';
    assert.equal(s.tab, part === 'tab' ? old.body : '', `song ${old.id} tab`);
    assert.equal(s.sheet, part === 'sheet' ? old.body : '', `song ${old.id} sheet`);
    // The photo goes with the chord sheet only when there is one; otherwise with the tab.
    assert.equal(s.sheet_photo, part === 'sheet' ? old.photo : null, `song ${old.id} sheet_photo`);
    assert.equal(s.tab_photo, part === 'sheet' ? null : old.photo, `song ${old.id} tab_photo`);
    assert.equal(s.chords, '');
    assert.equal(s.tab_url, null);
  }
  assert.equal(after[1].bpm, null);
  assert.equal(after[1].tab_photo, '0f8fad5b-d9cb-469f-a165-70867728950e.jpg');
  assert.notEqual(after[0].sheet, '');
  assert.notEqual(after[1].tab, '');
  assert.equal(after[2].tab + after[2].sheet, '', 'empty body has no part');

  // Deleted ids stay retired: the seed songs come after the old sequence.
  const minSeed = db.prepare("SELECT min(id) AS id FROM songs WHERE status = 'queued'").get().id;
  assert.ok(minSeed > 7, `seed ids start at ${minSeed}`);

  // The new status rule is enforced.
  assert.throws(() => db.prepare("UPDATE songs SET status = 'practicing' WHERE id = 1").run(), /CHECK/);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
});

test('v1 database without the photo column migrates', (t) => {
  const dir = tempDir(t);
  const file = makeDb(dir, V1_NO_PHOTO_SQL);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  assert.deepEqual(migrate(db, { dataFile: file }), { from: 0, to: 3, backup: `${file}.pre-v3` });
  const old = rows(db, "SELECT title, status, tab, sheet, tab_photo FROM songs WHERE status != 'queued' ORDER BY id");
  assert.deepEqual(old, [
    { title: 'Old one', status: 'learning', tab: '0.6.4', sheet: '', tab_photo: null },
    { title: 'Older one', status: 'playable', tab: '', sheet: '[G]x', tab_photo: null },
  ]);
});

test('backup is written before migrating and never overwritten', (t) => {
  const dir = tempDir(t);
  const file = makeDb(dir, V1_SQL);
  let db = new DatabaseSync(file);
  migrate(db, { dataFile: file });
  db.close();

  // The backup is the old file, untouched.
  const backup = new DatabaseSync(`${file}.pre-v3`);
  assert.equal(version(backup), 0);
  assert.deepEqual(
    rows(backup, 'SELECT status FROM songs ORDER BY id').map((r) => r.status),
    ['learning', 'practicing', 'comfortable', 'learning']
  );
  backup.close();
  const firstBackup = readFileSync(`${file}.pre-v3`);

  // A second v1 file with the same name: the existing backup is kept, the new one gets a suffix.
  for (const f of readdirSync(dir)) if (!f.includes('.pre-v3')) rmSync(path.join(dir, f));
  makeDb(dir, V1_NO_PHOTO_SQL);
  db = new DatabaseSync(file);
  const { backup: second } = migrate(db, { dataFile: file });
  db.close();
  assert.match(path.basename(second), /^woodshed\.db\.pre-v3-\d+$/);
  assert.ok(existsSync(second));
  assert.deepEqual(readFileSync(`${file}.pre-v3`), firstBackup);
  const b2 = new DatabaseSync(second);
  assert.equal(b2.prepare('SELECT count(*) AS n FROM songs').get().n, 2);
  b2.close();
});

test('a brand-new database gets no backup', (t) => {
  const dir = tempDir(t);
  const db = new DatabaseSync(path.join(dir, 'woodshed.db'));
  t.after(() => db.close());
  assert.deepEqual(migrate(db, { dataFile: path.join(dir, 'woodshed.db') }), { from: 0, to: 3, backup: null });
  assert.deepEqual(readdirSync(dir).filter((f) => f.includes('pre-v3')), []);
});

test('seed skips songs already present, any case', (t) => {
  const dir = tempDir(t);
  const file = makeDb(dir, V1_SQL);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  migrate(db, { dataFile: file });
  const zombies = rows(db, "SELECT * FROM songs WHERE lower(title) = 'zombie'");
  assert.equal(zombies.length, 1);
  assert.equal(zombies[0].id, 5);
  assert.equal(zombies[0].title, 'zombie');
  assert.equal(zombies[0].status, 'learning');
  // The existing song keeps its own data; it gets no seed tags.
  assert.deepEqual(rows(db, 'SELECT * FROM song_tags WHERE song_id = 5'), []);
  assert.equal(db.prepare("SELECT count(*) AS n FROM songs WHERE status = 'queued'").get().n, 17);
});

test('second open is a no-op', (t) => {
  const dir = tempDir(t);
  makeDb(dir, V1_SQL);
  let db = openDb(dir);
  const count = db.prepare('SELECT count(*) AS n FROM songs').get().n;
  const tags = db.prepare('SELECT count(*) AS n FROM song_tags').get().n;
  db.close();
  const filesAfterFirst = readdirSync(dir).filter((f) => f.includes('pre-v3'));
  assert.deepEqual(filesAfterFirst, ['woodshed.db.pre-v3']);

  db = openDb(dir);
  t.after(() => db.close());
  assert.equal(version(db), 3);
  assert.equal(db.prepare('SELECT count(*) AS n FROM songs').get().n, count);
  assert.equal(db.prepare('SELECT count(*) AS n FROM song_tags').get().n, tags);
  assert.equal(db.prepare('SELECT count(*) AS n FROM routine_blocks').get().n, 4);
  assert.deepEqual(readdirSync(dir).filter((f) => f.includes('pre-v3')), filesAfterFirst);
  assert.deepEqual(migrate(db, { dataFile: path.join(dir, 'woodshed.db') }), { from: 3, to: 3, backup: null });
});

test('failed migration leaves the file unchanged', (t) => {
  for (const sql of [V1_SQL, V1_NO_PHOTO_SQL]) {
    const dir = tempDir(t);
    const file = makeDb(dir, sql);
    let db = new DatabaseSync(file);
    const before = snapshot(db);
    assert.throws(
      () => migrate(db, { dataFile: file, _failAfterSongs: true }),
      /^Error: database migration to v3 failed: .+; nothing was changed$/
    );
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    db.close();

    db = new DatabaseSync(file);
    assert.deepEqual(snapshot(db), before);
    assert.equal(version(db), 0);
    assert.ok(rows(db, 'SELECT status FROM songs').every((s) => ['learning', 'practicing', 'comfortable'].includes(s.status)));
    db.close();

    // The app's next start migrates it normally (the first backup is kept).
    db = openDb(dir);
    assert.equal(version(db), 3);
    db.close();
    assert.equal(readdirSync(dir).filter((f) => f.includes('pre-v3')).length, 2);
  }
});

test('openDb refuses a database it cannot migrate, and closes it', (t) => {
  const dir = tempDir(t);
  makeDb(dir, 'CREATE TABLE songs (id INTEGER PRIMARY KEY); PRAGMA user_version = 4;');
  assert.throws(() => openDb(dir), /schema v4.*newer than this version of Woodshed/);
  // Still at v4 and not locked: it can be opened again.
  const db = new DatabaseSync(path.join(dir, 'woodshed.db'));
  assert.equal(version(db), 4);
  db.close();
});

test('default routine is 5/8/7/10', (t) => {
  const db = openDb(tempDir(t));
  t.after(() => db.close());
  assert.deepEqual(rows(db, 'SELECT * FROM routine_blocks ORDER BY position'), [
    { position: 0, kind: 'warmup', label: 'Warm-up', minutes: 5 },
    { position: 1, kind: 'changes', label: 'Chord changes', minutes: 8 },
    { position: 2, kind: 'strumming', label: 'Strumming', minutes: 7 },
    { position: 3, kind: 'song', label: 'Song work', minutes: 10 },
  ]);
});

test('v2 foreign keys: deleting a song nulls sessions and cascades links', (t) => {
  const db = openDb(tempDir(t));
  t.after(() => db.close());
  const song = db.prepare("SELECT id FROM songs WHERE title = 'Zombie'").get().id;
  db.exec("INSERT INTO lessons (id, date) VALUES (1, '2026-11-24')");
  db.exec("INSERT INTO exercises (id, name) VALUES (1, 'Spider')");
  db.prepare('INSERT INTO lesson_songs (lesson_id, song_id, position) VALUES (1, ?, 0)').run(song);
  db.exec('INSERT INTO lesson_exercises (lesson_id, exercise_id, position) VALUES (1, 1, 0)');
  db.prepare("INSERT INTO sessions (id, date, minutes, song_id) VALUES (1, '2026-11-25', 20, ?)").run(song);
  db.exec("INSERT INTO session_tempos (session_id, exercise_id, bpm) VALUES (1, 1, 80)");

  db.prepare('DELETE FROM songs WHERE id = ?').run(song);
  assert.equal(db.prepare('SELECT song_id FROM sessions WHERE id = 1').get().song_id, null);
  assert.equal(db.prepare('SELECT count(*) AS n FROM lesson_songs').get().n, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM song_tags WHERE song_id = ?').get(song).n, 0);
  assert.throws(() => db.exec('DELETE FROM exercises WHERE id = 1'), /FOREIGN KEY/);
  assert.throws(() => db.exec("INSERT INTO exercises (name) VALUES ('spider')"), /UNIQUE/);
});

// ---- v2 -> v3: a song's tab and chord sheet become separate parts

/** A v2 database from test/fixtures/v2.sql, opened raw (not migrated). */
function loadV2(t) {
  const dir = tempDir(t);
  const file = makeDb(dir, V2_SQL);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  return { dir, file, db };
}

test('v2 database moves each body and photo to its part', (t) => {
  const { file, db } = loadV2(t);
  assert.equal(version(db), 2);
  assert.deepEqual(migrate(db, { dataFile: file }), { from: 2, to: 3, backup: `${file}.pre-v3` });
  const by = Object.fromEntries(rows(db, 'SELECT * FROM songs').map((r) => [r.title, r]));
  assert.match(by['Fixture tab'].tab, /0\.6\.4/);
  assert.equal(by['Fixture tab'].sheet, '');
  assert.equal(by['Fixture tab'].tab_photo, 'tab.jpg');
  assert.equal(by['Fixture tab'].sheet_photo, null);
  assert.equal(by['Fixture sheet'].sheet, '[G]la [C]la');
  assert.equal(by['Fixture sheet'].tab, '');
  assert.equal(by['Fixture sheet'].sheet_photo, 'sheet.jpg');
  assert.equal(by['Fixture sheet'].tab_photo, null);
  assert.equal(by['Fixture photo only'].tab_photo, 'lone.jpg'); // spec 3: no body -> tab_photo
  assert.equal(by['Fixture photo only'].tab + by['Fixture photo only'].sheet, '');
  assert.equal(by['Fixture nothing'].tab_photo, null);
  assert.equal(by['Fixture nothing'].sheet_photo, null);
  assert.deepEqual(tagsOf(db, by['Fixture tab'].id, 'track'), ['fixture']);
  // The seeded practice pieces come through with their exact text, in the right part.
  for (const seed of SEED_SONGS) {
    const [has, empty] = seed.format === 'alphatex' ? ['tab', 'sheet'] : ['sheet', 'tab'];
    assert.equal(by[seed.title][has], seed.body, seed.title);
    assert.equal(by[seed.title][empty], '', seed.title);
  }
  for (const gone of ['format', 'body', 'photo']) assert.ok(!columns(db, 'songs').includes(gone), gone);
  // The seed queue is not inserted twice.
  assert.equal(db.prepare("SELECT count(*) AS n FROM songs WHERE title = 'Zombie'").get().n, 1);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
});

test('v2 -> v3 keeps ids and the AUTOINCREMENT high-water mark', (t) => {
  const { file, db } = loadV2(t);
  const cols = 'id, title, status, chords, tab_url, created_at, updated_at';
  const before = rows(db, `SELECT ${cols} FROM songs ORDER BY id`);
  const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'songs'").get().seq;
  const maxId = db.prepare('SELECT max(id) AS id FROM songs').get().id;
  assert.ok(seq > maxId, 'the fixture deleted its last song');
  migrate(db, { dataFile: file });
  assert.deepEqual(rows(db, `SELECT ${cols} FROM songs ORDER BY id`), before);
  const id = Number(db.prepare("INSERT INTO songs (title) VALUES ('After')").run().lastInsertRowid);
  assert.ok(id > seq, `new id ${id} after the old sequence ${seq}`);
});

test('v2 -> v3 writes woodshed.db.pre-v3 first', (t) => {
  const { file, db } = loadV2(t);
  migrate(db, { dataFile: file });
  const backup = new DatabaseSync(`${file}.pre-v3`);
  assert.equal(version(backup), 2);
  assert.ok(columns(backup, 'songs').includes('body'));
  backup.close();
});

test('failed v2 -> v3 migration leaves the file unchanged', (t) => {
  const { dir, file, db } = loadV2(t);
  const before = snapshot(db);
  assert.throws(
    () => migrate(db, { dataFile: file, _failAfterSongs: true }),
    /^Error: database migration to v3 failed: .+; nothing was changed$/
  );
  assert.deepEqual(snapshot(db), before);
  assert.equal(version(db), 2);
  // The app's next start migrates it normally.
  const again = openDb(dir);
  assert.equal(version(again), 3);
  again.close();
});

test('the v2 fixture loads on the oldest supported SQLite (no unistr(), which is 3.50+)', () => {
  // engines says node >= 22.5, whose bundled SQLite predates unistr(); the installer runs these tests.
  assert.doesNotMatch(V2_SQL, /\bunistr\(/);
});
