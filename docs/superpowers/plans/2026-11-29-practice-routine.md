# Practice Routine, Log, Lessons and Coaching MCP: Implementation Plan

> **For agentic workers:** this plan runs through the issue-queue skill. Each `## Issue` below
> becomes one `Prompt:` GitHub issue, run to its own PR with green CI. Inside an issue, use
> superpowers:executing-plans (or subagent-driven-development) task by task. Steps use checkbox
> (`- [ ]`) syntax for tracking.

**Goal:** Turn Woodshed into the owner's practice notebook: one song library that is also the
queue, lesson notes, a timed daily routine, a practice log with charts, and an MCP service so
Claude Duet can read the record and log sessions.

**Architecture:**
- The Node app keeps plain `node:http` plus `node:sqlite` and vanilla ES modules.
- Wave 1 lays the shared ground, so later issues mostly add new files:
  - one v2 migration
  - a tiny route table
  - per-area route and store modules
  - per-page view modules loaded by convention
- The MCP service is a separate Python package under `mcp/`, like Stubs' `stubs-mcp`, using
  `mcp-server-shared`'s `remote.py`.

**Tech Stack:** Node 22.5+ (`node:sqlite`, `node --test`), vanilla JS, SVG, Web Audio,
Python 3.11+ (`mcp>=2.3,<3`, `pyjwt[crypto]`, `uvicorn`, `pytest`), OpenRC on Alpine, GitHub
Actions.

**Spec:** `docs/superpowers/specs/2026-11-29-practice-routine-design.md` (read it first; section
numbers below refer to it).

## Global Constraints

- No new runtime npm dependencies. No CDN. No build step.
- Node floor 22.5; every `node` command that can touch `node:sqlite` passes
  `--experimental-sqlite --disable-warning=ExperimentalWarning`.
- Tracked files use placeholders only: `guitar.example.com`, `mcp.example.com`, `<ctid>`.
  - Never the owner's hostnames, container IDs, teacher's name, or lesson weekday.
  - Before each commit, grep the staged diff against the owner's global privacy list (real
    hostnames, LAN prefixes, container IDs, family names).
- Statuses: `queued`, `bring_to_lesson`, `learning`, `playable`, `mastered`. Labels: "Queued",
  "Bring to lesson", "Learning", "Playable", "Mastered".
- Starting tracks: `open chords`, `power chords`, `fingerpicking`, `stretch`. Starting styles:
  `Seattle rock`, `Americana/folk`, `jangle rock`, `Alternative`.
- Ranges: BPM 20–300 (stored values); metronome 30–250; minutes per session 1–600; block
  minutes 1–60; change count 0–300.
- Dates are local `YYYY-MM-DD` strings. The server never converts them through a time zone.
- UI copy says "Open tab" and "Find tab", never "Songsterr". Woodshed never fetches Songsterr.
- Installer re-runs never overwrite `/etc/conf.d/woodshed` values, the database, or photos. They
  only append missing settings.
- No API keys on the app's API (spec 4.6). The MCP service has no edit or delete tools.
- Commit identity `Nick Andrade <SDNick484@users.noreply.github.com>`. PR text uses the Oxford
  comma and no en or em dashes.

## Review Focus

1. **Phone asleep longer than a block, or the page reloaded mid-routine.** The timer catches up to
   the right block and second, and announces each block end once, not repeatedly. Owned by
   Issue D (`tick` catch-up test).
2. **Live database with every old status, null `bpm`, photos, songs with no body; the app
   restarted after migrating; a migration that throws halfway.** Statuses map per spec 4.1.4.
   A second start is a no-op. A failure leaves the file exactly as it was. Owned by Issue A
   (migration tests).
3. **Same name in another case.** "seattle rock" vs "Seattle rock", exercise "Spider" vs "spider",
   a seed song already in the library, a second lesson on a date that has one. Owned by Issue A
   (tag and seed tests) and Issue C (exercise and date tests).
4. **Deleting something other records point at.** Deleting a song that sessions and lessons
   reference keeps the session. Deleting the latest lesson makes the previous lesson's exercises
   current again. Owned by Issues C and E.
5. **Loose input from Duet.** A title in another case or a partial title; an exercise that isn't
   current; a malformed or future date; `minutes: 0`. Each is refused with a message that says
   what would work (suggestions), and nothing is stored. Owned by Issue G.

---

## Shared interfaces (fixed in Issue A, used by every later issue)

**Back end**
- `src/app.js`:
  - `createApp({ dataDir, env = process.env }) -> { handler(req, res), db, close() }`.
  - `handler` serves `/healthz`, `/api/*` through the route table, and static files.
- `src/router.js`:
  - `class Router { add(method, pattern, fn); async handle(req, res, url) -> boolean }`.
  - `pattern` is like `/api/lessons/:id`. `:id` params must be positive integers or the router
    answers 400 `Bad id`.
  - `fn(ctx)` gets `{ req, res, url, params, query: URLSearchParams, body: () => Promise<object> }`.
  - A path that matches with a different method gets 405.
- `src/http.js`: `sendJson(res, status, body)`, `readJson(req, limit = 1_000_000)`,
  `httpError(status, message) -> Error` (thrown; `createApp` turns it into `{ error }`), and
  `isDate(s) -> boolean` (real calendar date in `YYYY-MM-DD`).
- `src/routes/<area>.js`: each exports `register(router, deps)`, where
  `deps = { db, photos, env }`. Areas: `songs.js` (songs, tags, config, scan, photos), `lessons.js`,
  `sessions.js` (sessions and progress), `routine.js`, `coach.js`. Issue A creates
  `lessons.js`, `sessions.js`, `routine.js` and `coach.js` with empty `register` bodies, and
  `app.js` registers all five. Later issues fill their own file and never edit `app.js`.
- `src/migrate.js`: `SCHEMA_VERSION = 2`; `migrate(db, { dataFile }) -> { from, to, backup }`.
- `src/db.js`: `openDb(dataDir) -> DatabaseSync` (opened, `foreign_keys = ON`, WAL, migrated).
- Stores live in `src/store/<area>.js` and take the `DatabaseSync` in their constructor.

**Shared model (importable by browser and Node)**
- `public/model.js`:
  - `STATUSES`, `STATUS_LABELS`, `STATUS_ORDER` (library sort order: `learning`,
    `bring_to_lesson`, `queued`, `playable`, `mastered`)
  - `DEFAULT_TRACKS`, `DEFAULT_STYLES`
  - `BLOCK_KINDS = ['warmup','changes','strumming','song']`
  - `pairKey(a, b) -> string`: the two chord names sorted with `localeCompare` and joined
    with `|`
  - `pairLabel(key) -> string` (`"C ↔ G"`)
  - `defaultLessonDate(today, lessonDay) -> string`: `lessonDay` is 0–6 (Sunday 0) or null. The
    most recent such weekday on or before `today`; `today` when null.
  - `parseLessonDay(text) -> number|null`: accepts `sun`…`sat`, full names, `0`–`6`, any case;
    null for empty or unknown.
  - `splitChords(text) -> string[]`: split on spaces or commas, empties dropped.

**Front end**
- `public/lib.js`: `esc`, `h`, `debounce`, `api`, `relTime`, `onLeave`, `runTeardown()`,
  `useStyles(href)`. `useStyles` adds a `<link rel="stylesheet">` once per href.
- `public/app.js` keeps only the router:
  - explicit routes for the existing pages (`/`, `/new`, `/scan`, `/scan/review`, `/fretboard…`,
    `/song/:id`, `/song/:id/edit`)
  - then a convention: for a hash `/<name>[/rest]` where `name` matches `^[a-z]+$`, it does
    `import('/views/<name>.js')` and calls `default(view, rest)`, with `rest` like `''`,
    `'/new'`, `'/12/edit'`
  - a failed import shows "Page not found"
- Each new page is `public/views/<name>.js`, plus `public/views/<name>.css` loaded with
  `useStyles`. Issue A creates placeholder `practice.js`, `log.js` and `lessons.js` (each renders
  "Coming soon") and adds Practice, Log and Lessons to the top nav. The issue that builds a page
  replaces its placeholder file.
- `public/metronome.js` (moved out of `app.js` in Issue A, unchanged API):
  `class Metronome { start(bpm); stop(); get running }`.

### v2 schema (Issue A creates all of it; nobody else migrates)

```sql
CREATE TABLE songs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  artist TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued','bring_to_lesson','learning','playable','mastered')),
  format TEXT CHECK (format IN ('chordpro','alphatex')),      -- NULL when body is ''
  body TEXT NOT NULL DEFAULT '',
  bpm INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  chords TEXT NOT NULL DEFAULT '',                             -- space-separated
  tab_url TEXT,
  photo TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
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
);
```

Default routine rows: `(0,'warmup','Warm-up',5)`, `(1,'changes','Chord changes',8)`,
`(2,'strumming','Strumming',7)`, `(3,'song','Song work',10)`.

---

## Issue A (wave 1): Foundation: CI, server split, v2 migration, songs API, view modules

Depends on: nothing. Spec: 4.1.1, 4.1.4, 4.1.5, 4.6 (songs, tags, config), 4.8, 4.9.

### Task A1: CI and test runner

**Files:** Create `.github/workflows/test.yml`. Modify `package.json` (`test` script).

- [ ] **Step 1:** Set `"test"` to
  `node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/*.test.js`.
- [ ] **Step 2:** Add the workflow:
  - Triggers: `push` to main, `pull_request`, `workflow_dispatch`. Permissions `contents: read`.
  - One job, `node`: matrix `node-version: ['22.x', '24.x']`, steps `npm ci` then `npm test`.
  - Pin actions to commit SHAs with a version comment, as the sibling MCP repos do. Resolve them
    with `gh api repos/actions/checkout/git/ref/tags/<tag>` and the same for `setup-node`.
- [ ] **Step 3:** Run `npm test`. Expected: `ℹ pass 8`, `ℹ fail 0`.
- [ ] **Step 4:** Commit `Add CI: npm test on Node 22 and 24`.

### Task A2: `createApp`, router and HTTP helpers

**Files:**
- Create `src/app.js`, `src/router.js`, `src/http.js`, and `src/routes/{songs,lessons,sessions,routine,coach}.js`.
- Modify `src/server.js` so it only reads env, calls `createApp`, listens, and handles signals.
- Tests: create `test/helpers.js` and `test/router.test.js`.

**Interfaces:** Produces `createApp`, `Router`, `sendJson`, `readJson`, `httpError`, `isDate` (see
Shared interfaces) and `test/helpers.js`:
- `startApp(opts?) -> { url, dataDir, request(method, path, body?) -> { status, json }, close() }`
- It uses a fresh `mkdtemp` data dir and listens on port 0.

- [ ] **Step 1: Write failing tests** in `test/router.test.js`:
  - `router: matches :id and passes params` checks that `GET /api/x/7` gives `params.id === 7`.
  - `router: non-numeric id is 400` checks `/api/x/abc` gives status 400 and `{ error: 'Bad id' }`.
  - `router: wrong method is 405`.
  - `router: unknown path returns false` (`handle` resolves `false`).
  - `isDate` accepts `2026-11-27` and rejects `2026-02-30`, `2026-1-5` and `''`.
  - `app: /healthz is ok`, using `startApp`.
  - `app: existing songs API still works` covers POST, GET, PUT and DELETE of a chordpro song,
    with today's payload shape.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement.
  - Move today's `handleApi` song, scan, photo and config branches into
    `src/routes/songs.js` as router entries, with the same behaviour.
  - `createApp` builds the router, calls each area's `register`, and keeps static serving and
    the error-to-JSON handling from `server.js`.
  - `close()` closes the database.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `Split server into createApp, a route table and helpers`.

### Task A3: `user_version` migrations and the v2 schema

**Files:** Create `src/migrate.js`, `test/migrate.test.js`, `test/fixtures/v1.sql` (today's DDL
plus rows). Modify `src/db.js` (`openDb` only opens, sets pragmas, calls `migrate`; the store
moves out), `src/seed.js` (add `SEED_QUEUE`, `DEFAULT_ROUTINE`).

**Interfaces:**
- Consumes: nothing.
- Produces: `migrate(db, { dataFile })`, `SCHEMA_VERSION`, `openDb(dataDir)`, plus
  `SEED_QUEUE: Array<{ title, artist, tracks: string[], styles: string[], chords: string, notes: string }>`
  (the 18 rows and three notes of spec 4.1.5, exactly).

The migration algorithm, since the tests don't decide it:

1. If `user_version` is 0 and there is no `songs` table, it is a new database. Create today's v1
   schema, insert today's `SEED_SONGS`, and set `user_version = 1`.
2. If `user_version` is 0 and `songs` exists, set it to 1, adding the `photo` column if it is
   missing.
3. Going from 1 to 2 on a database that had songs before step 1:
   - Run `VACUUM INTO '<dataFile>.pre-v2'`. If that file exists, use `.pre-v2-<unix ms>`; never
     overwrite a backup.
4. Then the v2 body:
   - `PRAGMA foreign_keys = OFF` (it can't change inside a transaction), then `BEGIN`.
   - Create `songs_v2`. Copy rows, mapping status with
     `CASE status WHEN 'comfortable' THEN 'playable' ELSE 'learning' END`, and set `format` to
     NULL where `body = ''`.
   - Drop the old table and rename the new one.
   - Create the other tables and insert the default routine.
   - Insert `SEED_QUEUE`, skipping a row whose `lower(title)` and `lower(artist)` match an
     existing song, and insert its tags.
   - Set `user_version = 2`, run `PRAGMA foreign_key_check` (any row means `ROLLBACK` and throw),
     `COMMIT`, then `PRAGMA foreign_keys = ON`.
5. On any throw: `ROLLBACK` and rethrow with the message
   `database migration to v2 failed: <cause>; nothing was changed`.

- [ ] **Step 1: Write failing tests** in `test/migrate.test.js`:
  - `new database ends at v2 with practice pieces and the seed queue`:
    - `user_version` is 2.
    - There are 3 songs with status `learning` and artist `Practice`.
    - 18 songs are `queued`, and "Zombie" has chords `Em C G D`, track `open chords` and style
      `Alternative`.
  - `v1 database maps statuses and keeps everything else`. Load `v1.sql`, with rows in
    `learning`, `practicing` and `comfortable`, one with `photo`, one with null `bpm`, and one with
    `body ''`. Then:
    - statuses become `learning`, `learning` and `playable`
    - photo, bpm, notes, title and timestamps are unchanged
    - the `body ''` row has `format` NULL
  - `v1 database without the photo column migrates`.
  - `backup is written before migrating and never overwritten`: `woodshed.db.pre-v2` exists
    after the first migration, and a second v1 file in the same directory gets a `.pre-v2-…`
    name.
  - `seed skips songs already present, any case`: a v1 row `zombie` / `the cranberries` leaves
    exactly one Zombie.
  - `second open is a no-op`: the song count and `user_version` are the same after reopening.
  - `failed migration leaves the file unchanged`:
    - Make the seed insert throw, for example by passing a test hook
      `migrate(db, { dataFile, _failAfterSongs: true })`.
    - Afterwards `user_version` is 1 and the old `songs` table and statuses are intact.
  - `default routine is 5/8/7/10`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement `migrate`, `openDb` and the seed data.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5:** In `server.js`, catch an `openDb` error, log `woodshed: <message>` to stderr, and
  exit 1.
- [ ] **Step 6:** Commit `Migrate to schema v2 with user_version, a backup and the seed queue`.

### Task A4: Songs store and API with the new fields

**Files:** Create `src/store/songs.js` (`SongStore`, `validateSong`), `public/model.js`,
`test/songs.test.js`, `test/model.test.js`. Modify `src/routes/songs.js`.

**Interfaces:**
- Consumes: `openDb` and the Router.
- Produces:
  - Song JSON: `{ id, title, artist, status, tracks: string[], styles: string[], chords: string[], tab_url, format, body, bpm, notes, photo, created_at, updated_at }`.
  - The list item is the same without `body`, plus `has_body` and `has_photo`.
  - `GET /api/songs?q=&status=&track=&style=`. Tag filters match case-insensitively.
  - `GET /api/tags -> { tracks, styles }`: the defaults plus tags in use, deduplicated
    case-insensitively, keeping the stored spelling and sorted.
  - `GET /api/config` adds `lessonDay`, from `parseLessonDay(env.WOODSHED_LESSON_DAY)`.
  - `SongStore`: `list(filters)`, `get(id)`, `create(song)`, `update(id, song)`, `remove(id)`,
    `setStatus(id, status)`, `tags()`.

`validateSong(input, { knownTags })` rules:

| Field | Rule |
|---|---|
| `title` | Required. |
| `status` | One of `STATUSES`; default `queued`. |
| `format` | Required when `body` is non-blank; forced to null when `body` is blank. |
| `tab_url` | Empty means null. Otherwise it must parse with `new URL`, use `https:`, and be at most 2000 characters. |
| `chords` | A string or an array. Run through `splitChords`; at most 24. Each must give non-null `parseChord` from `public/chords.js`. The error names the bad chords: `chords not recognised: Hm, X7`. |
| `tracks`, `styles` | Arrays of strings, trimmed, empties dropped, at most 10 each, at most 40 characters each. A tag matching a `knownTags` entry case-insensitively takes that entry's spelling. |
| `bpm`, `notes`, `photo` | As today. |

- [ ] **Step 1: Write failing tests**:
  - in `test/model.test.js`:
    - `pairKey` is order-free (`pairKey('G','C') === pairKey('C','G') === 'C|G'`)
    - `pairLabel('C|G') === 'C ↔ G'`
    - `defaultLessonDate('2026-11-29', 2) === '2026-11-24'` and
      `defaultLessonDate('2026-11-24', 2) === '2026-11-24'`, plus null gives today
    - `parseLessonDay` handles `'tue'`, `'Tuesday'`, `'2'`, `''` and `'xyz'`
    - `splitChords('Em, C  G')` gives `['Em','C','G']`
  - in `test/songs.test.js` (through `startApp`):
    - create without a body gives `format: null`
    - a body without a format is 400
    - `chords: 'Em Hm'` is 400 naming `Hm`
    - an `http://` `tab_url` is 400
    - tags reuse existing spelling (`'seattle rock'` is stored as `'Seattle rock'`)
    - filters by `status`, `track` and `style`
    - `/api/tags` includes defaults and new tags
    - `/api/config.lessonDay` is 2 with `WOODSHED_LESSON_DAY=tue` and null when unset
    - deleting a song removes its tags
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5:** Commit `Songs carry status, tracks, styles, chords and a tab link`.

### Task A5: Front-end split, view convention, placeholders, minimal editor support

**Files:**
- Create:
  - `public/lib.js`
  - `public/metronome.js` (the `Metronome` class moved unchanged)
  - `public/views/library.js`, `song.js`, `edit.js`, `scan.js`, cut from `app.js`
  - `public/views/practice.js`, `log.js`, `lessons.js` (placeholders)
- Modify `public/app.js` (router only) and `public/index.html` (nav: Practice, Log, Lessons, then
  the existing buttons).

- [ ] **Step 1:** Move code without changing behaviour.
  - The library's status filter buttons use `STATUSES` and `STATUS_LABELS` from `model.js`.
  - The status `<select>` in the editor does the same.
  - The editor lets you save with no format and an empty body.
  - The full UI for the new fields is Issue B.
- [ ] **Step 2:** Run `npm test`. Expected: PASS.
- [ ] **Step 3:** Manual check with `npm run dev`:
  - the library, a song, the editor, the fretboard and the scan page all load
  - Practice, Log and Lessons show "Coming soon"
  - `#/nosuch` shows "Page not found"
  - the browser console has no errors
- [ ] **Step 4:** Commit `Split the front end into view modules loaded by route`.

### Task A6: Installer and service settings for the lesson day

**Files:** Modify `deploy/woodshed.confd`, `deploy/woodshed.openrc` (`start_pre` exports
`WOODSHED_LESSON_DAY` when set), and `deploy/setup-woodshed.sh`.

- [ ] **Step 1:** Add an `add_setting CONF KEY DEFAULT COMMENT` shell function to the installer.
  - It appends `# COMMENT` and `KEY=DEFAULT` only when no line starts with `KEY=`.
  - Use it for `WOODSHED_LESSON_DAY` (empty; comment `Lesson weekday, e.g. tue; empty = today`).
- [ ] **Step 2:** Run `sh -n deploy/setup-woodshed.sh` and `shellcheck -s sh deploy/setup-woodshed.sh`.
  Expected: no output.
- [ ] **Step 3:** Update the README:
  - Statuses become the new five.
  - Mention the migration backup (`woodshed.db.pre-v2`) and snapshotting the container first.
- [ ] **Step 4:** Commit `Add the lesson-day setting; installer appends missing settings`.

---

## Issue B (wave 2): Library and song pages for the new fields

Depends on: A. Spec: 4.1.2, 4.1.3. Files: `public/views/library.js`, `song.js`, `edit.js`,
`public/views/library.css`, `public/tablink.js`, `test/tablink.test.js`.

### Task B1: Tab-link helpers

**Interfaces:** Produces, in `public/tablink.js`:
- `songsterrId(url) -> number|null`: `https://www.songsterr.com/a/wsa/<slug>-tab-s<id>`, with an
  optional query or fragment.
- `findTabUrl(title, artist) -> string`.

- [ ] **Step 1:** Confirm Songsterr's search URL by hand in a browser (search "Zombie
  Cranberries" on songsterr.com and copy the URL shape). Record it in a comment.
  - If no stable search URL exists, use `https://duckduckgo.com/?q=site%3Asongsterr.com+<artist>+<title>`.
- [ ] **Step 2: Failing tests:**
  - `songsterrId` returns 27 for
    `https://www.songsterr.com/a/wsa/led-zeppelin-stairway-to-heaven-tab-s27`
  - it returns null for `https://example.com/x-s27` and for an artist page `…-tabs-a25`
  - `findTabUrl('Zombie','The Cranberries')` URL-encodes both, matching the recorded shape
- [ ] **Step 3:** Implement; run `npm test` (PASS); commit `Add tab-link helpers`.

### Task B2: Library filters and sort; song page; editor fields

- [ ] **Step 1: Library.**
  - Search stays as it is.
  - Status filter: All plus five chips.
  - Track and style filters: selects populated from `/api/tags`.
  - Filters are kept in `sessionStorage`. Sort by `STATUS_ORDER`, then title.
  - Each row shows the status label, tracks and styles as tags, and "tab" / "chords" only when
    `has_body`.
- [ ] **Step 2: Song page.**
  - Show the status, tags, and chords used through `songChordStrip(song.chords)`.
  - Show "Open tab" (`target="_blank" rel="noopener"`) when `tab_url` is set, else a "Find tab"
    link from `findTabUrl`.
  - Show the player only when there is a body.
  - Show quick status buttons (`PUT` with the full song).
- [ ] **Step 3: Editor.**
  - Fields: status select, tracks and styles as text inputs with `<datalist>` suggestions from
    `/api/tags` (comma-separated), chords, and tab link.
  - Format and body are optional, behind a "Tab or chord sheet" `<details>` that is open when a
    body exists.
  - Server validation errors show inline.
- [ ] **Step 4:** Manual check at 390 px width:
  - filter by "power chords"
  - open a seed song and add a Songsterr link, then "Open tab" opens it
  - a song without a link shows "Find tab"
  - a song with a body still plays
  - no console errors
- [ ] **Step 5:** Run `npm test` (PASS). Commit `Library filters, tags, chords and tab links`.

---

## Issue C (wave 2): Lessons

Depends on: A. Spec: 4.2, plus 4.6 (lessons and exercises routes). Files: `src/store/lessons.js`,
`src/routes/lessons.js`, `test/lessons.test.js`, `public/views/lessons.js`,
`public/views/lessons.css`.

### Task C1: Lessons store and API

**Interfaces:**
- Consumes: `SongStore.setStatus` and `SongStore.create`.
- Produces:
  - `POST/PUT /api/lessons[/:id]`. The body is
    `{ date, notes, songs: Array<{ song_id } | { title, artist }>, exercises: Array<({ exercise_id } | { name, details? }) & { target_bpm? }> }`.
  - Lesson JSON: `{ id, date, notes, songs: [{ id, title, artist, status }], exercises: [{ id, name, details, target_bpm }], created_at, updated_at }`.
  - `GET /api/lessons` returns all, newest first.
  - `GET /api/lessons/latest` returns `{ lesson: Lesson|null, current_exercises: [{ id, name, details, target_bpm, best_bpm, best_date }] }`.
  - `GET /api/exercises` returns `[{ id, name, details, current }]`.
  - `LessonStore`: `list()`, `get(id)`, `latest()`, `currentExercises()`, `create(input)`,
    `update(id, input)`, `remove(id)`, `exercises()`.

Rules:
- `date` must pass `isDate` and be no later than tomorrow.
- A duplicate date is 409: `a lesson already exists on <date>`.
- An exercise `name` matches an existing exercise case-insensitively (and updates `details` when
  given), or creates one.
- Songs given by `{ title, artist }` are created as `learning`.
- On create and update, songs in `queued` or `bring_to_lesson` become `learning`.
- `best_bpm` and `best_date` come from the maximum `session_tempos.bpm` for that exercise. They
  are null until Issue E logs tempos; the query works on an empty table.

- [ ] **Step 1: Failing tests:**
  - create a lesson with two songs and two exercises (one with target 60)
  - `latest` returns it and `current_exercises` lists both, in order
  - a later lesson keeping one exercise at target 70 and dropping the other: current is that one,
    at 70
  - deleting the later lesson makes the first lesson's exercises current again
  - a `'spider'` exercise reuses `'Spider'`
  - a duplicate date gives 409
  - `2026-02-30` gives 400
  - a song in `queued` becomes `learning`; a `playable` song stays `playable`
  - an inline `{ title: 'New One' }` creates a `learning` song
  - deleting a song in a lesson removes it from the lesson only
  - `GET /api/exercises` marks `current`
- [ ] **Step 2:** Run `npm test` (FAIL). **Step 3:** Implement. **Step 4:** `npm test` (PASS).
- [ ] **Step 5:** Commit `Lessons API: songs, exercises, current exercises`.

### Task C2: Lessons pages

Routes `#/lessons`, `#/lessons/new` and `#/lessons/<id>/edit`, all in `public/views/lessons.js`.

- [ ] **Step 1: List page.**
  - A "Bring to lesson" box: songs with that status, each linking to its page.
  - The current exercises with their targets.
  - Lessons newest first (date, songs, exercise names), each with Edit.
- [ ] **Step 2: Form.**
  - The date defaults to `defaultLessonDate(today, config.lessonDay)`, with `today` from the
    browser's local date.
  - Songs: search the library, with "Bring to lesson" songs first, plus "Add new song" (title and
    artist).
  - Exercises: a new lesson is prefilled from `current_exercises`, each with Keep and Remove and a
    target field. Add by name with a `<datalist>` of all exercises.
  - Notes, then Save. Edit mode has Delete (with confirmation, using an in-page confirm, never
    `window.confirm`).
- [ ] **Step 3:** Manual check at 390 px: create the first lesson, create a second that changes
  one target and drops one exercise, check current exercises on the list page, then delete the
  second lesson.
- [ ] **Step 4:** Commit `Lesson notes pages`.

---

## Issue D (wave 2): Metronome and routine timer modules

Depends on: A. Spec: 4.3.2, 4.4. Files: `public/metronome.js`, `public/routine.js`,
`test/metronome.test.js`, `test/routine.test.js`. The song page keeps calling
`new Metronome().start(bpm)` and `stop()`, so `views/song.js` is not touched.

### Task D1: Metronome

**Interfaces:**
- `clampBpm(n) -> number`: 30–250, rounded.
- `beatTimes({ start, bpm, fromBeat, until, beatsPerBar }) -> Array<{ time, beat, accent }>`:
  - beat `k` falls at `start + k * 60 / bpm`
  - `accent` is true when `k % beatsPerBar === 0`
  - it returns beats from `fromBeat` with `time < until`
- `class TapTempo { tap(ms) -> number|null }`: the average of the last 4 intervals, reset after a
  2 s gap, null until 2 taps.
- `class Metronome { start(bpm, { beatsPerBar = 4 } = {}); setBpm(bpm); stop(); get running; get bpm; onBeat }`.
  - `setBpm` while running takes effect from the next beat, without restarting.
  - Each click has a 5 ms gain ramp in and out, so there are no clicks on start or stop.
  - `onBeat(beat, accent)` is called as each beat is scheduled.

- [ ] **Step 1: Failing tests:**
  - `beatTimes` at 120 bpm from 0 until 2.01 gives 5 beats at 0, 0.5, 1, 1.5 and 2, with accents
    at beats 0 and 4
  - `beatsPerBar: 3` puts the accent on beat 3
  - `clampBpm(10) === 30`, `clampBpm(400) === 250`, `clampBpm(99.6) === 100`
  - `TapTempo`: taps at 0, 500, 1000 and 1500 ms give 120; a 2500 ms gap resets and returns null
- [ ] **Step 2:** FAIL. **Step 3:** Implement. The scheduler uses `beatTimes` with a 100 ms look
  ahead on a 25 ms interval, as today. **Step 4:** PASS. **Step 5:** Commit
  `Metronome: accents, tap tempo, live tempo changes`.

### Task D2: Routine timer state machine

**Interfaces:** Every function is pure, and every state is a plain, JSON-safe object.
- `createRun(blocks) -> Run`, where `blocks` is `[{ kind, label, minutes }]`.
- `start(run, now)`, `pause(run, now)`, `resume(run, now)`, `skip(run, now)` and `end(run, now)`
  each return a new `Run`.
- `tick(run, now) -> { run, events: Array<{ type: 'block-end', index } | { type: 'finished' }> }`.
  - Catch-up: if several blocks ran out while asleep, emit one `block-end` per block, in order.
  - Remaining time carries into the next block.
  - Once finished, further ticks emit nothing.
- `view(run, now) -> { index, block, remainingMs, elapsedMs, totalMs, paused, finished }`.
- `minutesPracticed(run, now) -> number`: the sum of time spent in blocks, rounded up to whole
  minutes, 0 if never started.
- The `Run` holds `blocks`, `index`, `spent` (ms per block), `runningSince` (ms or null),
  `finished`, and `announced` (the index of the last block end already emitted).

- [ ] **Step 1: Failing tests** (5/8/7/10 blocks, times in ms):
  - start at 0, then `view` at 60 000 gives index 0 and remaining 240 000
  - pause at 60 000 and resume at 600 000: `view` at 660 000 gives remaining 180 000
  - `tick` at 300 000 emits `block-end 0` once; a second `tick` at 300 500 emits nothing
  - asleep: start at 0, `tick` at 1 000 000 (16.6 min) emits block-end 0 and block-end 1 in order,
    and `view` gives index 2 with remaining 7×60 000 − (1 000 000 − 780 000) = 200 000
  - `tick` past 30 minutes emits `finished` once
  - `skip` at 10 000 moves to index 1, counts 10 000 ms spent, and emits nothing
  - `minutesPracticed` after 61 s is 2
  - `JSON.parse(JSON.stringify(run))` round-trips and keeps working
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit
  `Routine timer: wall-clock state machine with catch-up`.

---

## Issue E (wave 2): Practice log, progress, charts

Depends on: A. Spec: 4.5, plus 4.6 (sessions and progress routes). Files: `src/store/sessions.js`,
`src/routes/sessions.js`, `test/sessions.test.js`, `public/charts.js`, `test/charts.test.js`,
`public/views/log.js`, `public/views/log.css`, `public/sessionform.js`.

### Task E1: Sessions store and API

**Interfaces:**
- Produces:
  - `POST /api/sessions` takes
    `{ date, minutes, song_id?, notes?, source?, changes?: [{ chord_a, chord_b, count }], tempos?: [{ exercise_id, bpm }] }`.
    `source` defaults to `manual`, and `mcp` is accepted.
  - `PUT /api/sessions/:id` takes the same shape and replaces the changes and tempos.
  - `GET /api/sessions?since=&until=&limit=`: `limit` defaults to 50, capped at 500. Newest
    first, by date then id.
  - Session JSON: `{ id, date, minutes, song: { id, title, artist } | null, notes, source, changes: [{ chord_a, chord_b, count, pair }], tempos: [{ exercise_id, name, bpm }], created_at }`.
  - `GET /api/progress?weeks=12` returns
    `{ weeks: [{ week_start, minutes }], pairs: [{ pair, label, points: [{ date, best }] }], exercises: [{ id, name, target_bpm, points: [{ date, best }] }] }`.
    - Weeks start on Monday and run oldest to newest, including weeks with zero minutes.
    - `target_bpm` comes from the current exercises; null when not current. `SessionStore` works
      this out in its own SQL (the latest lesson's `lesson_exercises`), not through
      `LessonStore`, because Issue C runs in parallel.
  - `SessionStore`: `list(filters)`, `get(id)`, `create(input)`, `update(id, input)`,
    `remove(id)`, `progress(weeks, today)`, `bestChanges()`, `bestTempos()`.
- Validation:
  - `date` passes `isDate` and is no later than tomorrow.
  - `minutes` is 1–600.
  - `song_id` must exist.
  - Chords must parse with `parseChord`; `count` is 0–300; `exercise_id` must exist; `bpm` is
    20–300.
  - Each error names the field (e.g. `changes[1].chord_b: not a chord`).

- [ ] **Step 1: Failing tests:**
  - create with changes and tempos round-trips
  - `minutes: 0` is 400
  - `date: '2026-13-01'` is 400
  - an unknown `song_id` is 400
  - deleting the song keeps the session with `song: null`
  - `since` and `until` filter, and `limit` caps
  - progress groups G→C and C→G under `C|G` with the best per day
  - progress weeks are Monday starts with zeros filled
  - exercise points use the best per day
  - `target_bpm` comes from the latest lesson (insert the lesson and its exercises with SQL in the
    test)
  - `bestChanges` and `bestTempos` return a max per pair or exercise, with its date
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit
  `Practice log API and progress aggregates`.

### Task E2: Chart helpers

Read the `dataviz` skill before this task.

**Interfaces:** In `public/charts.js`:
- `niceTicks(min, max, count = 5) -> number[]`
- `scaleLinear([d0, d1], [r0, r1]) -> (v) => number`
- `scaleDates(dates: string[], [r0, r1]) -> (date) => number`
- `lineChartSvg({ series: [{ label, points: [{ date, value }] }], target?, width, height }) -> string`
- `barChartSvg({ bars: [{ label, value }], width, height }) -> string`

Colors are CSS variables (`--chart-1`…`--chart-6`, `--chart-target`), defined for light and dark in
`log.css`.

- [ ] **Step 1: Failing tests:**
  - `niceTicks(0, 47)` is `[0, 10, 20, 30, 40, 50]`
  - `niceTicks(60, 60)` doesn't divide by zero and contains 60
  - `scaleLinear([0,10],[0,100])(5) === 50`
  - `scaleDates` puts the first and last dates at the range ends and a single date at the middle
  - `lineChartSvg` with one point renders a `<circle>`
  - a target renders a dashed line (`stroke-dasharray`)
  - label text is escaped (`<script>` never appears raw)
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit
  `SVG chart helpers`.

### Task E3: Log page and shared session form

**Interfaces:** Produces `public/sessionform.js`:
`sessionForm(container, { initial, songs, exercises, onSave, onCancel })`.
- It renders date, minutes, song select, notes, change rows (chord A, chord B, count, add and
  remove) and tempo rows (exercise select, bpm).
- On Save it calls `onSave(payload)` with the `POST /api/sessions` shape.
- Issue F reuses it for the routine's review screen.

- [ ] **Step 1:** `#/log` contains:
  - the three charts from `/api/progress`
  - a chord-pair picker when there are more than 6 pairs, defaulting to the 6 most recent
  - the sessions list with edit and delete (in-page confirm)
  - "Log practice", which opens `sessionForm` with today's local date
- [ ] **Step 2:** Manual check at 390 px, in light and dark mode: log two sessions on different
  days with changes and tempos, see the charts update, edit one, delete one.
- [ ] **Step 3:** Run `npm test` (PASS). Commit `Practice log page with progress charts`.

---

## Issue F (wave 3): Routine page

Depends on: C, D, E. Spec: 4.3. Files: `src/store/routine.js`, `src/routes/routine.js`,
`test/routine-api.test.js`, `public/views/practice.js`, `public/views/practice.css`, README.

### Task F1: Routine template API

**Interfaces:**
- `GET /api/routine` returns `{ blocks: [{ kind, label, minutes }] }` in position order.
- `PUT /api/routine` takes the same shape and replaces all rows in one transaction.
  - 1–4 blocks, `kind` in `BLOCK_KINDS` with each kind at most once, `label` 1–40 characters,
    `minutes` 1–60.

- [ ] **Step 1: Failing tests:**
  - the default is 5/8/7/10 with labels Warm-up, Chord changes, Strumming and Song work
  - PUT reorders and changes minutes, and GET returns the new order
  - a duplicate kind is 400
  - `minutes: 0` is 400
  - zero blocks is 400
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit
  `Routine template API`.

### Task F2: Practice page

**Consumes:**
- `createRun`, `start`, `pause`, `resume`, `skip`, `end`, `tick`, `view`, `minutesPracticed` (D2)
- `Metronome`, `TapTempo`, `clampBpm` (D1)
- `sessionForm` (E3)
- `/api/routine`, `/api/lessons/latest`, `/api/songs`, `/api/sessions` and
  `bestChanges` data through `/api/progress`

Page behaviour:

- **Not started:** shows the template (blocks and total), a Start button, and "Edit routine",
  which goes to `#/practice/settings` (label, minutes and order editor; PUT `/api/routine`).
- **Running:**
  - A large countdown for the current block, with a progress bar for the whole routine.
  - Buttons: Pause/Resume, Skip, End.
  - A 250 ms `requestAnimationFrame` or interval calls `tick`. On each `block-end` event, play a
    short chime (two Web Audio tones) and show the next block.
- **Run state** is saved to `localStorage['woodshed.routine']` after every transition and restored
  on load. Wrap every access in try/catch; the page works without storage.
- **Wake Lock:** `navigator.wakeLock.request('screen')` on start and on `visibilitychange` back to
  visible, released on pause, end and leave. Feature-detected.
- **Warm-up:**
  - Each current exercise shows its details, target and `best_bpm`.
  - Tapping "Use" sets the metronome to the target (or best, or 60).
  - A "Reached" number per exercise.
- **Chord changes:**
  - Pair suggestions: adjacent chord pairs within each `learning` song's `chords`, plus pairs from
    `/api/progress`, deduplicated by `pairKey`, then free entry.
  - "Start 60 s" runs a 3-2-1 count-in, then a 60 s countdown (a second `createRun` with one
    1-minute block), then asks for the count.
  - Shows last time's best for the pair.
  - Rows add up.
- **Strumming:** the metronome (BPM field, −5/+5 buttons, Tap) and a pattern text field, remembered
  in `localStorage['woodshed.strum']`.
- **Song work:** a song select with Learning, then Bring to lesson, then the rest. It shows "Open
  tab" or "Find tab" and links to the song page.
- **Finished or End:**
  - `sessionForm` is prefilled: `date` is today's local date, `minutes` is `minutesPracticed`,
    and the song, change rows and tempo rows come from the run.
  - Save POSTs with `source: 'routine'`, clears the saved run, and goes to `#/log`.
  - Discard (in-page confirm) clears the saved run.

- [ ] **Step 1:** Build the page.
- [ ] **Step 2: Manual check** on a phone-width window (390 px), and on a real phone through
  `npm run dev` on the LAN if possible:
  - set the routine to 1/1/1/1 minutes in settings, then start
  - lock the screen for 90 s and unlock: it is in the right block with one chime per passed block
  - reload mid-block: the time continues
  - run a 60 s change test and enter a count
  - set an exercise tempo
  - finish, review the prefilled form, and save
  - the session appears in the log with its changes and tempos
  - no console errors
  - restore the template to 5/8/7/10 afterwards
- [ ] **Step 3:** Update `README.md`:
  - Features: library statuses and tags, tab links, lessons, routine, log and charts.
  - API table: the new routes.
  - Roadmap: tick "Chord-change trainer" and "Practice log".
  - Architecture: the file list.
- [ ] **Step 4:** Run `npm test` (PASS). Commit `Daily practice routine page`.

---

## Issue G (wave 3): Coach summary and the `woodshed-mcp` service

Depends on: C, E. Spec: 4.6 (coach summary), 4.7. Files:
- App: `src/routes/coach.js`, `test/coach.test.js`.
- MCP package:
  - `mcp/pyproject.toml`, `mcp/shared.lock`, `mcp/scripts/sync_shared.py`, `mcp/README.md`
  - `mcp/src/woodshed_mcp/{__init__.py,client.py,server.py,http.py}`, plus the synced
    `remote.py`, `tools.py`, `lookup.py` and `logsafe.py`
  - `mcp/tests/test_server.py`, `mcp/tests/test_http.py`, plus the synced template tests
- Deploy: `deploy/woodshed-mcp.openrc`, `deploy/setup-woodshed.sh`, `deploy/woodshed.confd`.
- Docs and CI: `docs/mcp-setup.md`, `.github/workflows/test.yml`, README.

### Task G1: `GET /api/coach/summary`

**Interfaces:** Returns
`{ generated_at, today, songs: [list items with tracks, styles, chords, tab_url, notes], recent_sessions: [Session JSON, last 14 days], latest_lesson: Lesson|null, current_exercises, best_changes: [{ pair, label, best, date }], best_tempos: [{ exercise_id, name, best, date }] }`.
- `today` is the server's local date, using `WOODSHED_TZ` when set (`Intl.DateTimeFormat` with
  `timeZone`).

- [ ] **Step 1: Failing tests:**
  - with one lesson and three sessions (one 20 days old), `recent_sessions` has 2
  - `songs` items have no `body`
  - `best_changes` groups pairs in either order
  - `today` respects `WOODSHED_TZ=Pacific/Kiritimati` (a date ahead of UTC most of the day; assert
    it equals `Intl` formatting for that zone, not a hard-coded date)
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit
  `Coach summary endpoint`.

### Task G2: MCP package scaffold and shared sync

- [ ] **Step 1:** Write `mcp/pyproject.toml`, modelled on `mcp-server-webos`:
  - Name `woodshed-mcp`, not published; package `woodshed_mcp`; `requires-python >=3.11`.
  - Dependencies: `mcp>=2.3,<3`, `pyjwt[crypto]>=2.10`, `uvicorn>=0.31`, `tzdata`.
  - Dev extras: `pytest>=8`, `anyio>=4`, `ruff>=0.6`, `httpx2`.
  - Ruff and pytest config as in the siblings.
- [ ] **Step 2:** Copy `scripts/sync_shared.py` from `mcp-server-shared` into `mcp/scripts/`.
  - Write `mcp/shared.lock` with `package = "woodshed_mcp"` and
    `exclude = ["tasks", "ratelimit", "registry"]`.
  - Run `cd mcp && python scripts/sync_shared.py --update`.
  - Expected: `src/woodshed_mcp/{remote,tools,lookup,logsafe}.py` and their tests are written, and
    the lock is pinned to shared `main`.
- [ ] **Step 3:** Run `cd mcp && pip install -e '.[dev]' && pytest`. Expected: the synced shared
  tests pass.
- [ ] **Step 4:** Commit `Scaffold woodshed-mcp with mcp-server-shared modules`.

### Task G3: Client and tools

**Interfaces:**
- `client.py`: `class WoodshedError(Exception)` carrying `status` and `message`, and
  `class WoodshedClient(base_url: str, timeout: float = 15)` with
  `get(path, params=None) -> Any` and `post(path, body) -> Any`.
  - It uses `urllib.request`, called through `anyio.to_thread` from tools.
  - It raises `WoodshedError` with the app's `{error}` text.
- `server.py`:
  - `LEVELS = ("none", "log")`
  - `write_level(env) -> str`: blank or unknown gives `"none"`, with a log line for unknown
  - `woodshed_url(env) -> str`: `WOODSHED_URL`, or `http://127.0.0.1:<PORT or 8484>`
  - `today_in(tz: str | None) -> str`
  - `build_server(writes: str, client: WoodshedClient, tz: str | None) -> MCPServer`
- Tools: each is decorated with `@tier`, and `trim_tools(mcp)` is called after the last one.

| Tool | Tier | Calls |
|---|---|---|
| `get_songs(status: str \| None = None, track: str \| None = None, style: str \| None = None)` | `read` | `/api/songs` with filters, mapped to the summary song shape |
| `get_recent_practice(days: int = 14)` | `read` | `/api/sessions?since=`, plus totals `{ minutes, sessions, days_practiced }`, `best_changes` and `best_tempos` from `/api/coach/summary` |
| `get_latest_lesson()` | `read` | `/api/lessons/latest` |
| `log_practice(minutes: int, date: str \| None = None, song: str \| int \| None = None, changes: list[Change] \| None = None, tempos: list[Tempo] \| None = None, notes: str = "")` | `everyday`; registered only at `log` | `POST /api/sessions` with `source: "mcp"` |

- `Change` is `{ chord_a, chord_b, count }`. `Tempo` is `{ exercise: str | int, bpm: int }`.
- Song lookup by title:
  - An exact case-insensitive title match wins.
  - Otherwise, one title containing the text is accepted.
  - More than one, or none, raises `ToolError` with `unknown_with_suggestions` text.
- Exercise lookup works the same way, among `current_exercises` only.
- Before posting, reject a `date` that fails a `YYYY-MM-DD` real-date check or is later than
  tomorrow in `WOODSHED_TZ`, and `minutes` outside 1–600. Nothing is posted.
- Tool descriptions state what is logged and that nothing can be edited or deleted.

- [ ] **Step 1: Failing tests** in `mcp/tests/test_server.py`, against a fake app (a stub
  `WoodshedClient` recording calls):
  - `none` registers 3 tools; `log` registers 4
  - an unknown level is `none`
  - `log_practice(song="zombie")` posts `song_id` of "Zombie"
  - `song="the"` with two matches raises an error listing both
  - `song="Zombi"` with no exact or contains match raises an error with "Zombie" suggested
  - a tempo for a non-current exercise is refused
  - `date="2026-02-30"` is refused and `minutes=0` is refused, with no POST recorded in either case
  - a missing `date` uses `today_in(tz)`
  - `source` is `mcp`
  - each tool has the tier listed above (`tier_of`)
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS (`pytest`, `ruff check`,
  `ruff format --check`). **Step 5:** Commit `woodshed-mcp tools`.

### Task G4: HTTP entry point

**Interfaces:**
- `http.py`: `DEFAULT_PORT = 8485`, `DEFAULT_PATH = "/woodshed/mcp"`.
- `build_http_app(env, verifier=None)` mirrors Stubs' `mcp_http.build_http_app`. Its health check
  is Woodshed's `/healthz` (HTTP 200 within 2 s).
- `main(argv=None, env=None) -> int` returns 2 with a one-line stderr message when
  `remote.http_config` raises `ConfigError`. It logs
  `woodshed-mcp starting: <path> on <bind>:<port> (<level>)`.

- [ ] **Step 1: Failing tests** in `mcp/tests/test_http.py`, with an injected verifier as the
  shared template tests do:
  - a request without an assertion gives 403
  - a person JWT calling `log_practice` at level `log` reaches the fake app
  - a service-token JWT not in `MCP_ALLOWED_SERVICE_TOKENS` gives 403
  - an admitted token with default tiers is refused `log_practice` and allowed `get_songs`
  - `/healthz` follows the fake app's health
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit
  `woodshed-mcp HTTP entry behind Cloudflare Access`.

### Task G5: Service, installer, docs, CI

- [ ] **Step 1:** Write `deploy/woodshed-mcp.openrc`:
  - `command=/opt/woodshed-mcp/venv/bin/python`,
    `command_args="-m woodshed_mcp.http"`, `command_user=woodshed-mcp:woodshed-mcp`.
  - Log to `/var/log/woodshed-mcp.log`.
  - `start_pre` sources `/etc/conf.d/woodshed` and exports only `PORT`, `WOODSHED_URL`,
    `WOODSHED_TZ`, `WOODSHED_MCP_WRITES`, `MCP_HTTP_*`, `MCP_PUBLIC_HOSTS`, `CF_ACCESS_*`,
    `MCP_ALLOWED_*` and `MCP_AUTOMATION_TIERS`. It never exports `ANTHROPIC_API_KEY`.
  - `depend() { need net; after woodshed; }`.
- [ ] **Step 2:** Extend `setup-woodshed.sh`:
  - Use `add_setting` for each key in spec 4.7.4, with defaults `WOODSHED_MCP_WRITES=none`,
    `MCP_HTTP_BIND=127.0.0.1`, `MCP_HTTP_PORT=8485`, `MCP_HTTP_PATH=/woodshed/mcp`, the rest
    empty, and `MCP_AUTOMATION_TIERS` left out unless set (absent means the shared default).
  - Create the `woodshed-mcp` user and group with no home and no shell.
  - Build the venv with `apk add py3-pip`, `python3 -m venv /opt/woodshed-mcp/venv`, and
    `pip install /opt/woodshed/mcp`.
    - On failure, print a warning and skip the MCP service. The app install continues.
  - Install the init script.
  - Start the service and add it to the default runlevel only when `MCP_PUBLIC_HOSTS` and
    `CF_ACCESS_AUD` are non-empty and the port is free. Otherwise print what to set.
  - `sh -n` and `shellcheck` are clean.
- [ ] **Step 3:** Write `docs/mcp-setup.md`, following the section list of Stubs'
  `docs/mcp-setup.md` and spec 4.7.5:
  - tools
  - write levels
  - settings table
  - turning it on
  - tunnel route `mcp.example.com`, path `^/woodshed/`, to `http://127.0.0.1:8485`
  - Access with Managed OAuth
  - the anonymous `curl` check (expect 401 at the edge, 403 at the origin)
  - connecting a claude.ai HTTP connector
  - optional service token (`MCP_ALLOWED_SERVICE_TOKENS`, `MCP_AUTOMATION_TIERS=read,everyday`)
  - rollback

  Add a README line linking it.
- [ ] **Step 4:** Add a `python` job to `.github/workflows/test.yml`:
  - Matrix 3.11 and 3.12; `working-directory: mcp`.
  - Steps: `pip install -e '.[dev]'`, `ruff check .`, `ruff format --check .`, `pytest`, and
    `python scripts/sync_shared.py --check`.
- [ ] **Step 5:** Run `npm test`, `cd mcp && pytest`, and the shell checks. Expected: all pass.
  Commit `woodshed-mcp service, installer support and setup guide`.
