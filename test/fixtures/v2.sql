-- A schema v2 database made by Woodshed at v2 (openDb on an empty dir), plus fixture songs
-- for the v3 migration: a tab, a sheet, a photo with no body, nothing, and a deleted last song
-- (so sqlite_sequence is above max(id)).
PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE IF NOT EXISTS "songs" (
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
INSERT INTO songs VALUES(1,'Power chord drill: G5 A5 C5 D5','Practice','learning','alphatex','\title "Power chord drill"' || char(10) || '\tempo 70' || char(10) || '\track "Guitar"' || char(10) || '\staff {tabs}' || char(10) || '\ts 4 4' || char(10) || '(3.6 5.5 5.4).4 (3.6 5.5 5.4).4 (3.6 5.5 5.4).4 (3.6 5.5 5.4).4 |' || char(10) || '(5.6 7.5 7.4).4 (5.6 7.5 7.4).4 (5.6 7.5 7.4).4 (5.6 7.5 7.4).4 |' || char(10) || '(3.5 5.4 5.3).4 (3.5 5.4 5.3).4 (3.5 5.4 5.3).4 (3.5 5.4 5.3).4 |' || char(10) || '(5.5 7.4 7.3).4 (5.5 7.4 7.3).4 (5.5 7.4 7.3).2' || char(10) || '',70,'One movable shape: root on the E or A string, then two frets up on the next two strings.' || char(10) || 'G5 and A5 have the root on the low E string; C5 and D5 move the same shape to the A string.','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(2,'G - C - D strumming','Practice','learning','chordpro','{title: G - C - D strumming}' || char(10) || '{key: G}' || char(10) || '{tempo: 72}' || char(10) || '' || char(10) || '{start_of_verse: Pattern A}' || char(10) || '[G]Down down up [C]down down up' || char(10) || '[D]Down up down [G]up down up' || char(10) || '{end_of_verse}' || char(10) || '' || char(10) || '{start_of_chorus: Pattern B}' || char(10) || '[Em]Slow [C]change, [G]land it [D]clean' || char(10) || '{end_of_chorus}' || char(10) || '',72,'Pattern: down, down-up, up-down-up. Keep the strumming hand moving even on the missed strums.','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(3,'Open E minor riff','Practice','learning','alphatex','\title "Open E minor riff"' || char(10) || '\tempo 80' || char(10) || '\track "Guitar"' || char(10) || '\staff {tabs}' || char(10) || '\ts 4 4' || char(10) || '0.6.8 0.6.8 3.6.8 0.6.8 2.5.8 0.6.8 3.6.8 2.6.8 |' || char(10) || '0.6.8 0.6.8 3.6.8 0.6.8 5.6.8 3.6.8 2.6.8 0.6.8 |' || char(10) || '0.6.8 0.6.8 3.6.8 0.6.8 2.5.8 0.6.8 3.6.8 2.6.8 |' || char(10) || '(0.6 2.5 2.4).2 (0.6 2.5 2.4).2' || char(10) || '',80,'Single-note riff on the low strings. Alternate picking: down, up, down, up.','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(4,'Fake Plastic Trees','Radiohead','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(5,'Zombie','The Cranberries','queued',NULL,'',NULL,'','Em C G D',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(6,'Black','Pearl Jam','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(7,'Basket Case','Green Day','queued',NULL,'',NULL,'Original is tuned down a half step; chords are named by the shapes in standard tuning.','E5 B5 C#5 G#5 A5',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(8,'Lightning Crashes','Live','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(9,'Glycerine','Bush','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(10,'Teenage Dirtbag','Wheatus','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(11,'Self Esteem','The Offspring','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(12,'Nothing Compares 2 U (Chris Cornell version)','Chris Cornell','queued',NULL,'',NULL,'Chris Cornell''s acoustic version.','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(13,'Ho Hey','The Lumineers','queued',NULL,'',NULL,'','C F G Am',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(14,'Smells Like Teen Spirit','Nirvana','queued',NULL,'',NULL,'','F5 Bb5 Ab5 Db5',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(15,'Where Is My Mind','Pixies','queued',NULL,'',NULL,'','E5 C#5 G#5 A5',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(16,'Come As You Are (riff)','Nirvana','queued',NULL,'',NULL,'Single-note riff. Original is tuned down a whole step.','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(17,'Wicked Game','Chris Isaak','queued',NULL,'',NULL,'','Bm A E',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(18,'The General','Dispatch','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(19,'Mr. Jones','Counting Crows','queued',NULL,'',NULL,'','Am F Dm G C',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(20,'The Story','Brandi Carlile','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(21,'Just Breathe','Pearl Jam','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(22,'Fixture tab','','queued','alphatex','\title "T"' || char(10) || '0.6.4 |',NULL,'','',NULL,'tab.jpg','2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(23,'Fixture sheet','','queued','chordpro','[G]la [C]la',NULL,'','',NULL,'sheet.jpg','2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(24,'Fixture photo only','','queued',NULL,'',NULL,'','',NULL,'lone.jpg','2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
INSERT INTO songs VALUES(25,'Fixture nothing','','queued',NULL,'',NULL,'','',NULL,NULL,'2026-11-30T07:55:37Z','2026-11-30T07:55:37Z');
CREATE TABLE song_tags (
  song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('track','style')),
  tag TEXT NOT NULL COLLATE NOCASE,
  PRIMARY KEY (song_id, kind, tag)
);
INSERT INTO song_tags VALUES(4,'track','open chords');
INSERT INTO song_tags VALUES(4,'style','Alternative');
INSERT INTO song_tags VALUES(5,'track','open chords');
INSERT INTO song_tags VALUES(5,'style','Alternative');
INSERT INTO song_tags VALUES(6,'track','open chords');
INSERT INTO song_tags VALUES(6,'style','Alternative');
INSERT INTO song_tags VALUES(7,'track','power chords');
INSERT INTO song_tags VALUES(7,'style','Alternative');
INSERT INTO song_tags VALUES(8,'style','Alternative');
INSERT INTO song_tags VALUES(9,'style','Alternative');
INSERT INTO song_tags VALUES(10,'track','power chords');
INSERT INTO song_tags VALUES(10,'style','Alternative');
INSERT INTO song_tags VALUES(11,'track','power chords');
INSERT INTO song_tags VALUES(11,'style','Alternative');
INSERT INTO song_tags VALUES(12,'track','open chords');
INSERT INTO song_tags VALUES(12,'style','Seattle rock');
INSERT INTO song_tags VALUES(13,'track','open chords');
INSERT INTO song_tags VALUES(13,'style','Americana/folk');
INSERT INTO song_tags VALUES(14,'track','power chords');
INSERT INTO song_tags VALUES(14,'style','Seattle rock');
INSERT INTO song_tags VALUES(15,'track','power chords');
INSERT INTO song_tags VALUES(16,'track','power chords');
INSERT INTO song_tags VALUES(16,'style','Seattle rock');
INSERT INTO song_tags VALUES(17,'track','stretch');
INSERT INTO song_tags VALUES(18,'style','Americana/folk');
INSERT INTO song_tags VALUES(19,'track','open chords');
INSERT INTO song_tags VALUES(19,'track','stretch');
INSERT INTO song_tags VALUES(19,'style','jangle rock');
INSERT INTO song_tags VALUES(20,'track','fingerpicking');
INSERT INTO song_tags VALUES(20,'style','Americana/folk');
INSERT INTO song_tags VALUES(21,'track','fingerpicking');
INSERT INTO song_tags VALUES(21,'style','Seattle rock');
INSERT INTO song_tags VALUES(22,'track','fixture');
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
);
INSERT INTO routine_blocks VALUES(0,'warmup','Warm-up',5);
INSERT INTO routine_blocks VALUES(1,'changes','Chord changes',8);
INSERT INTO routine_blocks VALUES(2,'strumming','Strumming',7);
INSERT INTO routine_blocks VALUES(3,'song','Song work',10);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('songs',26);
CREATE INDEX sessions_date ON sessions(date);
COMMIT;
PRAGMA user_version = 2;
