-- A schema v1 database as Woodshed wrote it before user_version migrations:
-- the songs table from the old openDb, the photo column added by its ALTER TABLE,
-- user_version left at 0, and rows in every old status.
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
ALTER TABLE songs ADD COLUMN photo TEXT;

INSERT INTO songs (id, title, artist, format, body, bpm, status, notes, created_at, updated_at, photo) VALUES
  (1, 'Learning song', 'Band A', 'chordpro', '[G]One [C]two', 80, 'learning', 'keep it slow',
      '2025-01-02T03:04:05Z', '2025-01-03T03:04:05Z', NULL),
  (2, 'Practicing riff', 'Band B', 'alphatex', '\title "Riff"
0.6.4 3.6.4 |', NULL, 'practicing', '',
      '2025-02-02T03:04:05Z', '2025-02-03T03:04:05Z', '0f8fad5b-d9cb-469f-a165-70867728950e.jpg'),
  (3, 'Comfortable sheet', '', 'chordpro', '', 96, 'comfortable', 'no body yet',
      '2025-03-02T03:04:05Z', '2025-03-03T03:04:05Z', NULL),
  (5, 'zombie', 'the cranberries', 'chordpro', '[Em]Another head hangs', 84, 'learning', 'mine',
      '2025-04-02T03:04:05Z', '2025-04-03T03:04:05Z', NULL);
-- Songs 6 and 7 were deleted; their ids must not be handed out again.
UPDATE sqlite_sequence SET seq = 7 WHERE name = 'songs';
