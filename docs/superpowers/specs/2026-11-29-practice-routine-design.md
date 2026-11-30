# Practice routine, practice log, lesson notes, and a coaching MCP

Status: ready for owner approval (2026-11-29)

## 1. Why

The owner has played electric guitar for about a year and has a weekly lesson. Woodshed
today is a library of tabs and chord sheets. It doesn't help with what happens between lessons:
a daily routine, a record of what was practiced, and what the teacher assigned. This change
makes Woodshed the place for all three, and lets the owner's coaching assistant (Claude Duet,
an MCP client) read that record and add to it.

Success looks like this: the owner opens Woodshed on a phone, taps Start, and is walked through
30 minutes with a timer and metronome. The warm-up shows the teacher's current exercises.
At the end, one tap saves a log entry. After the lesson, a short form records what the
teacher worked on and assigned. Over weeks, charts show one-minute-change counts and exercise
tempos going up. Duet can answer "how did practice go this week?" and log a session the owner
describes in chat.

## 2. Goals, non-goals, anti-goals

Goals:

1. A daily routine template (default: 5 min warm-up, 8 min chord changes, 7 min strumming,
   10 min song work) with a built-in timer and metronome. The warm-up shows the current
   exercises from the latest lesson.
2. One song library that doubles as the queue: tracks, styles, a five-step status, chords
   used, and a link to the tab.
3. A practice log: date, minutes, song worked on, one-minute-changes counts per chord pair,
   tempo reached per exercise, with progress charts.
4. Lesson notes: the songs the teacher is working on with the owner, and the exercises
   assigned (each with an optional target tempo). Exercises stay current until a later lesson
   replaces them.
5. An authenticated MCP endpoint that reads the library, the recent log, and the latest lesson,
   and can append log entries.

Non-goals:

- Accounts or more than one user. Woodshed stays single-user.
- Fetching, copying, or storing tab content from Songsterr or any other site. Woodshed stores
  a link only (section 4.1.3).
- Coaching logic inside Woodshed. Duet does the coaching; Woodshed holds the record.
- Reminders, notifications, streaks, or other gamification.
- Recording audio.
- RAG or embeddings. The data is small and structured.

Anti-goals (failures even if everything else works):

- The timer drifts, stops, or loses its place when the phone screen locks or the page reloads
  in the middle of a routine.
- Saving a practice session takes more than a few taps after the routine ends.
- The migration loses or garbles anything in the live database.
- Duet, or anyone with the MCP endpoint, can edit or delete songs, lessons, or past sessions.
- Personal details (hostnames, container IDs, the teacher's name, the lesson weekday) end up
  in tracked files. The repo is public.

## 3. Constraints

- **Stack stays as is:** Node 22.5+, plain `node:http`, built-in `node:sqlite`, vanilla ES modules
  with hash routing, no build step, no CDN. No new runtime npm dependencies. Charts are
  hand-drawn SVG, like the fretboard.
- **Deploy:** Alpine LXC, OpenRC, `deploy/setup-woodshed.sh`. Re-running the installer must keep
  the database, photos and `/etc/conf.d/woodshed`, adding only missing settings.
- **Network posture (unchanged):** the app has no login. Cloudflare Access protects the public
  hostname and the LAN is trusted.
- **MCP follows the owner's existing pattern** (the Stubs app's `stubs-mcp`). It is a separate
  Python service. It uses `remote.py` copied unchanged from `SDNick484/mcp-server-shared`, with
  Cloudflare Access Managed OAuth at the edge and a JWT check in the service, and it reads the app
  over HTTP. Shared files are never hand-edited.
- **Songsterr:** its public API page is gone and its terms forbid copying content and scripting
  around Plus features. Its `ai.txt` explicitly allows linking to song pages. Woodshed only stores
  and opens links. The UI says "Open tab", not "Songsterr".
- **Privacy:** placeholders only in tracked files (`guitar.example.com`, `mcp.example.com`).
  Instance values live in `/etc/conf.d/woodshed` or the git-ignored `deploy/deploy.env`.
- **TDD:** tests first, with `node --test` for the app and `pytest` for the MCP service. Add a
  GitHub Actions workflow; CI must be green on the PR.

## 4. Design

### 4.1 One song library (decided by the owner: no separate queue)

#### 4.1.1 Song fields

Existing: `title`, `artist`, `format`, `body`, `bpm`, `notes`, `photo`, timestamps.

Changes:

| Field | Change |
|---|---|
| `status` | Becomes `queued`, `bring_to_lesson`, `learning`, `playable`, `mastered` (shown as "Queued", "Bring to lesson", "Learning", "Playable", "Mastered"). New songs default to `queued`. |
| `format`, `body` | Optional. A song can exist with no tab or chord sheet in Woodshed. `format` is NULL when `body` is empty. |
| `tab_url` | New, optional. An `https://` URL to the tab (often Songsterr). |
| `chords` | New, optional. Chords used, as a list ("Em C G D", "F5 Bb5"). Each must parse with `parseChord` from `public/chords.js`; unknown names are rejected with a message naming them. |
| tracks | New tag list (several allowed). Starting values: open chords, power chords, fingerpicking, stretch. |
| styles | New tag list (several allowed, may be empty). Starting values: Seattle rock, Americana/folk, jangle rock, Alternative. |

Tags are free text: the UI suggests every tag already in use plus the starting values, and new
ones can be typed. Tags are trimmed and compared case-insensitively, keeping the first spelling
used.

#### 4.1.2 Library and song pages

- The library gets filters for status, track and style, and sorts by status (Learning, Bring to
  lesson, Queued, Playable, Mastered) and then title. *Builder's call:* chips, selects, or
  grouping.
- The song page shows status, tags, chords used (with chord diagrams, reusing `songChordStrip`
  from `public/fretpage.js`), "Open tab" when `tab_url` is set, and the existing tab or chord
  sheet player when there is a body.
- The editor gains the new fields. Choosing a format and writing a body becomes optional.

#### 4.1.3 Tab links

- If `tab_url` is a Songsterr song page (`https://www.songsterr.com/a/wsa/<slug>-tab-s<id>`),
  the song page shows "Open tab". It is a plain link, which opens the Songsterr app on a phone that
  has it.
- When a song has no `tab_url`, a "Find tab" link opens Songsterr's own site search for
  "<artist> <title>". *Builder's call:* confirm the current search URL format by hand when
  implementing. If there is no stable search URL, link to a web search scoped to songsterr.com.
- Woodshed never fetches Songsterr pages or calls Songsterr endpoints.

#### 4.1.4 Status mapping for existing songs

`learning` → `learning`, `practicing` → `learning`, `comfortable` → `playable` (confirmed by the
owner). The old value survives only in the `woodshed.db.pre-v2` backup.

#### 4.1.5 Seed queue

Inserted once by the v2 migration, on new and existing databases alike. A song is skipped if
one with the same title and artist (case-insensitive) already exists. All start as `queued`
with no `tab_url`. A blank chord field means "not sure"; the owner fills it in. The owner chose
the songs and tagged the Alternative ones and Fake Plastic Trees's track. Rows marked † are my
guesses, which the owner saw and didn't correct. ‡ means my guess after the owner's last
message, editable in the app.

| Title | Artist | Tracks | Styles | Chords |
|---|---|---|---|---|
| Fake Plastic Trees | Radiohead | open chords | Alternative | |
| Zombie | The Cranberries | open chords ‡ | Alternative | Em C G D ‡ |
| Black | Pearl Jam | open chords ‡ | Alternative | |
| Basket Case | Green Day | power chords ‡ | Alternative | E5 B5 C#5 G#5 A5 ‡ |
| Lightning Crashes | Live | | Alternative | |
| Glycerine | Bush | | Alternative | |
| Teenage Dirtbag | Wheatus | power chords ‡ | Alternative ‡ | |
| Self Esteem | The Offspring | power chords ‡ | Alternative ‡ | |
| Nothing Compares 2 U (Chris Cornell version) | Chris Cornell | open chords ‡ | Seattle rock ‡ | |
| Ho Hey | The Lumineers | open chords † | Americana/folk † | C F G Am † |
| Smells Like Teen Spirit | Nirvana | power chords † | Seattle rock † | F5 Bb5 Ab5 Db5 † |
| Where Is My Mind | Pixies | power chords † | | E5 C#5 G#5 A5 † |
| Come As You Are (riff) | Nirvana | power chords † | Seattle rock † | |
| Wicked Game | Chris Isaak | stretch † | | Bm A E † |
| The General | Dispatch | | Americana/folk † | |
| Mr. Jones | Counting Crows | open chords, stretch † | jangle rock † | Am F Dm G C † |
| The Story | Brandi Carlile | fingerpicking † | Americana/folk † | |
| Just Breathe | Pearl Jam | fingerpicking † | Seattle rock † | |

Notes to seed: Basket Case "Original is tuned down a half step; chords are named by the shapes
in standard tuning." Come As You Are "Single-note riff. Original is tuned down a whole step."
Nothing Compares 2 U "Chris Cornell's acoustic version."

Three seed practice pieces already exist for brand-new databases. They stay and map to `learning`.

### 4.2 Lesson notes

#### 4.2.1 Model

- **Exercise:** a stable identity (`name`, `details`), so tempo history follows it across lessons.
  Names are unique, case-insensitive.
- **Lesson:** `date` (one lesson per date), `notes`, a list of songs (library songs), and a list of
  exercises, each with an optional `target_bpm` (20–300) for that lesson.
- **Current exercises** are the exercise list of the latest lesson by date. "Stays until replaced"
  falls out of the form (4.2.2): a new lesson starts with the current list kept.
- Target tempos belong to the lesson, so the teacher can raise 60 to 70 without making a new
  exercise.

#### 4.2.2 Lesson form (`#/lessons/new`, `#/lessons/:id/edit`)

- **Date** defaults to the most recent lesson weekday on or before today when
  `WOODSHED_LESSON_DAY` is set in conf.d (e.g. `tue`), else today. The weekday is never in
  tracked files.
- **Songs:** pick from the library, or add a new one inline (title and artist; created as
  `learning`). Songs in the "Bring to lesson" status are offered first.
  - *My call:* saving a lesson moves any of its songs that are `queued` or `bring_to_lesson` to
    `learning`. Nothing else changes status automatically.
- **Exercises:** pre-filled with the current exercises (for a new lesson), each with Keep/Remove
  and an editable target tempo. Add by typing a name: it matches an existing exercise (including
  ones no longer current) or creates a new one.
- **Notes:** free text.
- Lessons list (`#/lessons`): newest first, plus a "Bring to lesson" box listing those songs, for
  getting ready. Older lessons can be edited and deleted. Current exercises are always worked out
  again from the latest lesson.

### 4.3 Practice routine (`#/practice`)

#### 4.3.1 Template

A stored list of blocks: `kind` (`warmup`, `changes`, `strumming`, `song`), `label`, `minutes`
(1–60), in order. The default is the owner's 5/8/7/10. A small settings view edits labels,
minutes and order. Each kind appears at most once.

#### 4.3.2 Timer

- A pure state machine in `public/routine.js` (no DOM, tested under `node --test`). It works from
  wall-clock timestamps (`Date.now()`), not from counting ticks.
- State: block index, accumulated elapsed per block, start time of the running stretch, paused
  or not. It is saved to localStorage on every change and restored on load, so a reload or
  screen lock resumes at the right second.
- Controls: Start, Pause/Resume, Skip block, End early. When a block runs out: a chime (Web
  Audio), then auto-advance to the next block. *My call:* auto-advance, not waiting for a tap.
- Screen Wake Lock while running, re-acquired on `visibilitychange`. Where Wake Lock isn't
  available the timer is still correct; it only depends on wall-clock time.

#### 4.3.3 Blocks

- **Warm-up:** each current exercise with details, target tempo and the best tempo logged so
  far. Tapping one loads its target into the metronome. A "Reached" field per exercise records
  today's tempo.
- **Chord changes:** pick a chord pair. Suggestions come from adjacent chords in songs with
  status `learning`, plus pairs already in the log. Free entry is allowed. A 60-second sub-timer
  with a 3-2-1 count-in, then the owner enters the count. Several pairs per block. Shows last
  time's count for that pair.
- **Strumming:** the metronome and a free-text pattern field. *My call:* the field remembers its
  last value.
- **Song work:** pick a song (Learning and Bring to lesson first), with "Open tab" and a link to
  the song page.

#### 4.3.4 Finish

A review screen, pre-filled from the run:

- minutes: actual time spent in blocks, rounded up
- the song
- the change counts and tempos
- notes

It is all editable. One Save button creates the session. Discard asks for confirmation. A finished
or discarded run clears the saved timer state.

### 4.4 Metronome

`public/metronome.js` replaces the class in `public/app.js` (the chord-sheet page moves to it).
It keeps the existing look-ahead scheduling on the Web Audio clock, and adds:

- accent on beat 1, with beats per bar settable (default 4)
- BPM 30–250
- tap tempo
- start and stop without clicks

The scheduling maths (when the next beat is due) sits in a pure function that tests can call.

### 4.5 Practice log (`#/log`)

#### 4.5.1 Model

- **Session:** `date` (local `YYYY-MM-DD`), `minutes` (1–600), optional song, `notes`,
  `source` (`routine`, `manual`, `mcp`), `created_at`. Several sessions per day are allowed. If
  the song is deleted, the session keeps everything else.
- **Change counts:** `chord_a`, `chord_b` (both must parse as chords), `count` (0–300). A pair is
  the same pair in either order: *my call* is to store it as entered and group it in charts by the
  pair sorted alphabetically.
- **Tempos:** exercise and `bpm` (20–300).

#### 4.5.2 Page

- A list of sessions, newest first, with edit and delete, plus a manual "Log practice" form with the
  same fields as the routine's review screen.
- Charts, hand-drawn SVG:
  1. Minutes per week, last 12 weeks (bars).
  2. One-minute changes over time, one line per chord pair (best count per day). The
     pair can be picked when there are many.
  3. Tempo over time per exercise (best per day), with the exercise's current target as a
     dashed line.
- The axis and scale maths lives in `public/charts.js` as pure functions with tests. Colors come
  from CSS variables so they work in light and dark.

### 4.6 REST API (app)

New and changed routes under `/api`, same JSON and error style as today:

| Route | Purpose |
|---|---|
| `GET /api/songs?q=&status=&track=&style=` | List, with the new fields and tags. |
| `POST/PUT /api/songs[/:id]` | Accept the new fields; `format`/`body` optional. |
| `GET /api/tags` | `{ tracks: [...], styles: [...] }`: tags in use plus the starting values. |
| `GET/POST /api/lessons`, `GET/PUT/DELETE /api/lessons/:id` | Lessons with songs and exercises. |
| `GET /api/lessons/latest` | Latest lesson plus current exercises (with best logged tempo each). |
| `GET /api/exercises` | All exercises, flag for current. |
| `GET/POST /api/sessions`, `GET/PUT/DELETE /api/sessions/:id` | Sessions; list takes `since`, `until`, `limit`. |
| `GET/PUT /api/routine` | The template. |
| `GET /api/progress?weeks=12` | Aggregates the charts need. |
| `GET /api/coach/summary` | One call for the assistant: library (without bodies), sessions from the last 14 days, latest lesson, current exercises, best change count per pair and best tempo per exercise. |
| `GET /api/config` | Adds `lessonDay` (or null). |

`POST /api/sessions` accepts songs by id and exercises by id. Name lookups are the MCP service's
job.

No keys on the app's API. Every route on it is already open to the LAN and to anyone through
Access. A key on a few routes wouldn't limit a compromised client that can reach the rest. What
limits Duet is the MCP tool list (4.7). This is *my call*, and it matches the app's current posture.

### 4.7 MCP service (`woodshed-mcp`)

Decided by the owner: MCP for Claude Duet. *My call:* a sidecar like `stubs-mcp`, not an endpoint
inside the Node app, so the Access JWT checking is the shared, reviewed `remote.py` rather than
a new Node implementation.

#### 4.7.1 Layout

A Python package under `mcp/` in this repo:

- `mcp/src/woodshed_mcp/server.py`: tools.
- `mcp/src/woodshed_mcp/http.py`: Streamable HTTP entry point, mirroring Stubs' `mcp_http.py`.
- `mcp/src/woodshed_mcp/` also holds the copies from `mcp-server-shared`: `remote.py`, `tools.py`,
  `lookup.py` and `logsafe.py`, plus their template tests.
- `mcp/shared.lock`, `mcp/pyproject.toml`, `mcp/requirements.txt` (pinned), `mcp/tests/`.

Copies come from the shared repo's sync script, placed at `mcp/scripts/sync_shared.py`. It uses
its own parent directory as the root, so it syncs into `mcp/`. Pin the latest shared `main`
(`6f34e07` at the time of writing), not Stubs' older hand copy. That version has tiers (4.7.3).

#### 4.7.2 Tools

| Tool | Level | Returns |
|---|---|---|
| `get_songs(status?, track?, style?)` | read | Songs with id, title, artist, status, tracks, styles, chords, tab_url, notes. |
| `get_recent_practice(days=14)` | read | Sessions in the window with songs, change counts and tempos, plus totals (minutes, sessions, days practiced) and best per pair and per exercise. |
| `get_latest_lesson()` | read | Date, notes, songs, current exercises with target and best logged tempo. |
| `log_practice(minutes, date?, song?, changes?, tempos?, notes?)` | `log` | The created session. |

`log_practice` rules:

- `song` takes an id or a title. An unknown or ambiguous title is refused with suggestions
  (shared `lookup`).
- `tempos` take an exercise id or name, among current exercises only.
- `date` defaults to today in `WOODSHED_TZ` (default: the system zone).
- The session's source is `mcp`.

There is no tool that edits or deletes anything.

#### 4.7.3 Write levels

`WOODSHED_MCP_WRITES` is `none` (default; also any unknown value, logged) or `log`. At `none`,
`log_practice` isn't registered.

The shared `remote.py` requires an `@tier` on every tool. The four read tools are `read`, and
`log_practice` is `everyday`. A person signed in through Access may use every tier. An Access
service token is refused unless its client ID is in `MCP_ALLOWED_SERVICE_TOKENS`, and it may use
only `MCP_AUTOMATION_TIERS` (default `read,power-off`).

The owner adds connectors on claude.ai as HTTP connectors, which sign in through Access as a
person, and that is how Duet wrote to Stubs. That is the default path and needs no extra settings.
`docs/mcp-setup.md` also shows how to admit a service token for logging
(`MCP_ALLOWED_SERVICE_TOKENS=<client id>`, `MCP_AUTOMATION_TIERS=read,everyday`) in case Duet
ever connects that way. The installer adds both keys empty.

#### 4.7.4 Service and settings

- `woodshed-mcp` system user (own group, no shell, no home, no read access to
  `/var/lib/woodshed`).
- Venv at `/opt/woodshed-mcp/venv`; OpenRC `/etc/init.d/woodshed-mcp`; log at
  `/var/log/woodshed-mcp.log`.
- It reads the app at `WOODSHED_URL` (empty means `http://127.0.0.1:<PORT>`).

The installer adds these settings to `/etc/conf.d/woodshed` without overwriting any:

- `WOODSHED_MCP_WRITES`, `WOODSHED_URL`, `WOODSHED_TZ`, `WOODSHED_LESSON_DAY`
- `MCP_HTTP_BIND` (127.0.0.1), `MCP_HTTP_PORT` (8485, checked free before start),
  `MCP_HTTP_PATH` (`/woodshed/mcp`)
- `MCP_PUBLIC_HOSTS`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `MCP_ALLOWED_EMAILS`,
  `MCP_ALLOWED_SERVICE_TOKENS`, `MCP_AUTOMATION_TIERS`

The installer starts `woodshed-mcp` only once it is configured, and treats a pip failure as a
warning that skips the service.

#### 4.7.5 Docs

`docs/mcp-setup.md` in the style of Stubs' doc. It covers:

- the tools
- the settings
- the tunnel route (`mcp.example.com`, path `^/woodshed/`, to `http://127.0.0.1:8485`)
- the existing Access application with Managed OAuth
- the anonymous-call check (`curl` expecting 401 at the edge and 403 at the origin)
- adding the connector in Claude
- rollback

### 4.8 Storage and migration

- Move migrations to `PRAGMA user_version`. A database with a `songs` table and version 0 is
  treated as version 1 (today's schema, with or without `photo`).
- v2 does all of 4.1 to 4.5 in one transaction:
  - It rebuilds `songs` to change the status check and make `format` nullable, mapping statuses
    as in 4.1.4.
  - It adds the `song_tags`, `exercises`, `lessons`, `lesson_songs`, `lesson_exercises`,
    `sessions`, `session_changes`, `session_tempos` and `routine_blocks` tables.
  - It seeds the routine and the queue.
- Before migrating, it writes `woodshed.db.pre-v2` next to the database with `VACUUM INTO`. A
  failed migration rolls back and the app refuses to start with a clear log line.
- Foreign keys are on. Deleting a song nulls `sessions.song_id` and removes it from
  `lesson_songs`. Deleting a lesson removes its links. Exercises are never deleted by cascade.
- *Builder's call:* how to split `db.js`. One store module per area is a reasonable start.

### 4.9 Server structure, tests, CI

- Split `src/server.js` so the request handler is built by a function (`createApp({ dataDir })`)
  and listening happens only in the entry point. Tests start it on port 0 with a temp data dir.
- Tests come first for:
  - the migration (from a v1 fixture with rows in every old status, and with and without `photo`)
  - seeding running once only
  - each route's validation and happy path
  - current-exercise derivation
  - status bump on lesson save
  - the coach summary
  - the pure front-end modules (`routine.js`, `metronome.js` maths, `charts.js` scales,
    lesson-date default)
- The MCP service gets `pytest` with a fake Woodshed (httpx mock transport or a stub server),
  covering both write levels, lookups with suggestions, and the shared template tests.
- Add `.github/workflows/test.yml`: `npm ci && npm test` on Node 22 and 24, and `pytest` for `mcp/`
  on Python 3.12.
- Each PR that adds or changes a page gets a manual browser pass at phone width. For the routine:
  start, lock and unlock, reload mid-block, finish, save.

### 4.10 Delivery (decided by the owner: issue-queue)

The work ships as `Prompt:` issues, each run to its own PR with green CI, in three waves. The owner
merges a wave before the next starts. Merging doesn't deploy; the owner re-runs the installer.

| Wave | Issue | Depends on |
|---|---|---|
| 1 | **Foundation:** CI workflow; `createApp` split; `user_version` migrations; the whole v2 schema (one migration, all of 4.8) with status mapping and seeds; songs and tags API changes; split `public/app.js` so each page is its own module and the router only maps routes | none |
| 2 | **Library UI:** new song fields, filters, tab links (4.1.2, 4.1.3) | 1 |
| 2 | **Lessons:** API and pages (4.2) | 1 |
| 2 | **Practice log:** API, page, charts, `/api/progress` (4.5) | 1 |
| 2 | **Metronome and timer modules:** `public/metronome.js` (the chord-sheet page moves to it) and `public/routine.js`, pure and tested, no new page (4.3.2, 4.4) | 1 |
| 3 | **Routine page:** template settings, blocks, review and save (4.3) | Lessons, Practice log, Metronome and timer |
| 3 | **MCP service:** `/api/coach/summary`, `woodshed-mcp`, installer changes, `docs/mcp-setup.md` (4.6, 4.7) | Lessons, Practice log |

Because v2 lands whole in wave 1, the live database migrates once and `woodshed.db.pre-v2` is
taken on that deploy. Later waves add no migrations unless a review finds a schema mistake. In
that case the fix is a v3 migration, never an edit to v2 after it has deployed.

### 4.11 Deploy notes (for the owner's instance; not in tracked files)

- Snapshot the container before the first deploy of v2.
- Re-run the installer.
- Fill in the MCP settings in conf.d and add the tunnel route.
- Connect Duet to `https://<mcp host>/woodshed/mcp`.
- Set `WOODSHED_MCP_WRITES=log` when ready for Duet to log sessions.

## 5. Decided by the owner

- One library, not a separate queue.
- MCP endpoint for Claude Duet, consistent with Stubs.
- The seed song list, Alternative tags, and open chords for Fake Plastic Trees.
- Repo stays generic; instance values outside tracked files.
- Songsterr is used in lessons; links only, since there is no usable public API.
- Delivery through issue-queue in waves (4.10).
- Status mapping: `practicing` → `learning`, `comfortable` → `playable`.
- Duet connects as a claude.ai HTTP connector signed in through Access; service tokens are
  documented but off.

## 6. My calls (check these)

- Tracks and styles are free-text tags with starting values; several per song.
- Seed rows marked ‡ in 4.1.5.
- Saving a lesson moves its queued or bring-to-lesson songs to learning.
- The routine auto-advances between blocks with a chime.
- Chord pairs are the same in either order.
- No API keys on the app; the MCP tool list is the limit.
- The MCP service is a Python sidecar like Stubs', not code inside the Node app.
- Default MCP port 8485 and path `/woodshed/mcp`.
- "Open tab" / "Find tab" labels, never "Songsterr".

## 7. Left to the builder

- Visual design of the new pages, within the existing style (`public/style.css`), phone first.
- How the library filters look.
- Module split of `db.js` and the front end.
- Exact chart styling, within the dataviz guidance and light/dark CSS variables.
- The Songsterr search URL format (check by hand).
