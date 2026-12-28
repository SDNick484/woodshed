# Woodshed

**A self-hosted web app for learning guitar.** Keep the songs you want to learn, the
tabs and chord sheets you're learning, and where each one stands in one place, and
play them back slowly with a moving cursor.

> *Woodshedding*: musician slang for going off alone to practice until you've
> got it down.

## Features

- **Song library** with search and a status per song: Queued, Bring to lesson, Learning,
  Playable or Mastered. A song can be just a title on the queue, or have a tab, a chord
  sheet, or both (a riff in tab plus chords over the lyrics, say); with both, a **Tab /
  Chords** switch picks one, opening on the tab. Songs also carry tracks and styles (free-text tags, filterable), the
  chords they use, and an `https://` link to a tab elsewhere.
- **Tabs in [alphaTex](https://alphatab.net/docs/alphatex/introduction)**, rendered by
  [alphaTab](https://alphatab.net) with playback, a moving cursor, speed control
  (25–125%), metronome, count-in and loop. Tab-only by default; one tap adds standard notation.
- **Chord sheets in [ChordPro](https://www.chordpro.org/chordpro/chordpro-introduction/)**,
  rendered by [ChordSheetJS](https://github.com/martijnversluis/ChordSheetJS) with transpose
  and a simple click metronome.
- **Editor** with live preview, readable parse errors ("Line 3, col 13: …"), cheat sheets,
  and a **power chord helper**: pick a root string and fret, and it inserts the shape
  (e.g. A string, fret 5 → `(5.5 7.4 7.3).4` = D5).
- **Scan your handwritten pages** (see below): photo in, editable tab or chord sheet out.
- **Fretboard**:
  - *Chords*: 30 beginner chords as diagrams, plus any chord you type (F#m, Bb7, Dsus4…).
    The full-neck view labels each dot by finger, note name or interval (R, 3, 5, b7),
    shows other places to play it (open, E-shape and A-shape barres), and strums it so
    you can check your ear.
  - *Power chords*: pick a root and a string (or tap the neck), see the shape and where
    else the same chord lives, and copy it as alphaTex.
  - *Find the notes*: every G on the neck, or a quiz ("fret 7 on the A string?").
- **Chord diagrams on song pages** for every chord in a chord sheet. They follow the
  transpose buttons, spelled for the new key (Ab, not G#).
- **Tab links**: a song with a saved link shows **Open tab**; one without shows **Find tab**,
  a search for the title and artist. Woodshed never fetches the tab site itself.
- **Lessons**: notes per lesson date, the songs to work on (saving a lesson moves queued
  songs to Learning) and exercises with target tempos. The latest lesson's exercises are the
  current ones.
- **Daily practice routine** (`#/practice`): a timed routine of up to four blocks (warm-up,
  chord changes, strumming, song work; 5/8/7/10 minutes by default, editable). A chime and
  auto-advance at each block end, a metronome with tap tempo, one-minute chord-change tests
  with last time's count, the two chords' diagrams, and a prefilled log entry at the end.
  **Song work** shows the picked song right in the block: its tab player or chord sheet and
  its chord diagrams, or **Find tab**, **Scan a page** and **Add one** when it has neither.
  Playback stops when the block changes or the routine ends. The timer runs on the wall
  clock and is saved in the browser, so a locked phone or a reload resumes at the right block
  and second; the screen stays on where Wake Lock is available.
- **Metronome** (`#/metronome`) on its own tab: 30 to 240 bpm with step buttons, a slider
  and tap tempo; 2 to 7 beats in a bar; 1 to 4 clicks per beat (eighths, triplets,
  sixteenths); and a tap on any beat makes it normal, accented or muted. Watch it as a
  ring, bars or a swinging ball. Settings are kept in the browser. It keeps going while you
  open other pages, with a small pill in the corner to get back to it or stop it; it stops
  when the song or practice page starts its own metronome, or when the page is hidden. The
  screen stays on while it runs, where Wake Lock is available.
- **Practice log** (`#/log`): sessions with minutes, song, chord-change counts and tempos,
  plus charts for minutes per week, one-minute changes per chord pair and tempo per exercise
  against its target.
- Works on a phone (installable as a home-screen app) and on a laptop.

Three original practice pieces are seeded on first run so the library isn't empty,
plus a starter queue of songs to learn (titles, tags and chords only, no tabs).

## Scanning handwritten tabs and chord sheets

Tap **Scan**, say whether the page is tab or chords (or "not sure"), and take a photo.

1. The phone shrinks the photo to 2576 px on the long edge (Claude's full-detail
   size) and uploads it.
2. Claude reads it and answers through a forced tool call, so the result is
   structured: format, title, body, practice notes, and a list of readings it
   **wasn't sure about** ("Bar 3, string 2: read 7, could be 1").
3. The server parses the result with the same libraries the app renders with. If
   it doesn't parse, or a bar has too many beats, Claude gets the exact errors
   back and fixes them once.
4. You review it next to the photo, with live preview and bar-length warnings,
   then save. The original photo stays attached to that tab or chord sheet.

**Scan a page** on a song's page (or in the routine's Song work block) adds the scan to
that song instead of making a new one: a tab fills its tab, chords fill its chord sheet,
and the rest of the song stays as it is. The scan's notes go after yours, under "From the
scanned tab:", its tempo is used only if the song has none, and the review warns you when
it would replace a tab or chord sheet the song already has.

Beginner tab usually has no rhythm written down, so Claude defaults to quarter
notes and says so in the practice notes.

**Setup:** put an Anthropic API key in `ANTHROPIC_API_KEY`. Without one the Scan
button stays hidden and everything else works. The model defaults to
`claude-opus-5-5`; set `WOODSHED_MODEL` (e.g. `claude-sonnet-5-5`) to change it.
A typical scan is about 3–5k input tokens and well under 1k output tokens.

### alphaTex in 30 seconds

```
\title "Power chord drill"
\tempo 70
\staff {tabs}
(3.6 5.5 5.4).4 (5.6 7.5 7.4).4 |   ← G5 then A5, quarter notes
0.6.8 3.6.8 2.5.8 r.8               ← single notes: fret.string.duration, r = rest
```

Strings are numbered 1 (high e) to 6 (low E). Durations: 1 whole, 2 half, 4 quarter, 8 eighth.

## Architecture

| Piece      | Choice | Why |
|------------|--------|-----|
| Server     | Plain `node:http` | No framework to keep up to date |
| Storage    | Built-in `node:sqlite` | No native modules to compile on Alpine/musl |
| Front end  | Vanilla ES modules, hash routing | No build step; edit and refresh |
| Rendering  | alphaTab + ChordSheetJS, served from `node_modules` | Fully offline; nothing loads from a CDN |
| Scanning   | Claude Messages API via `fetch` | No SDK dependency; only used when you scan |

Two runtime dependencies total. Song bodies are stored as plain text, so the
database is trivially exportable.

```
src/server.js   Entry point: reads the environment, listens, handles signals
src/app.js      createApp(): /healthz, the /api route table, static files
src/router.js   Tiny route table (`/api/songs/:id`, 405s, `Bad id`)
src/http.js     sendJson, readJson, httpError, isDate
src/gzip.js     gzip for static files: compressed once, kept in memory
src/routes/     One module per API area (songs, lessons, sessions, routine, coach)
src/store/      Queries per area (songs.js: SongStore and validateSong)
src/db.js       Opens the database (WAL, foreign keys) and migrates it
src/migrate.js  user_version migrations, backup before migrating
src/scan.js     Claude prompt, tool schema, validate-and-repair loop
src/validate.js Server-side parse checks for alphaTex and ChordPro
src/photos.js   Photo storage (pending uploads → saved with a song)
src/seed.js     Practice pieces, the starter song queue, the default routine
public/         index.html, style.css, icon, manifest
public/app.js        Hash router: explicit routes, then /views/<name>.js by convention
public/views/        One module per page (library, song, edit, scan, practice, log, lessons, metronome)
public/lib.js        DOM and fetch helpers shared by the views
public/model.js      Statuses, tags, lesson-day and chord-pair helpers (browser and server)
public/metronome.js  Metronome (accents, tap tempo) for chord sheets and the routine
public/metrosettings.js  Metronome tab: settings and click timing (pure)
public/metroplayer.js    Metronome tab: the app's one player, kept across pages
public/metroviews.js     Metronome tab: ring, bars and swing drawings
public/keepawake.js      Screen Wake Lock, held while the Metronome tab's player runs
public/routine.js    Routine timer: a pure wall-clock state machine with catch-up
public/practicelogic.js  Practice page helpers: saved run, pair suggestions, review prefill
public/sessionform.js    Practice session form shared by the log and the routine
public/charts.js     SVG chart helpers for the log (scales, ticks, line and bar charts)
public/tablink.js    Open tab / Find tab link helpers
public/chords.js     Chord theory: name parsing, open/barre/power shapes, transposing
public/fretboard.js  SVG neck and chord-box drawing
public/fretpage.js   Fretboard page (chords, power chords, notes quiz)
public/pluck.js      Plucked-string strum sound (Karplus-Strong, Web Audio)
public/tabcheck.js   alphaTex checks shared by the editor and the server
test/           node --test suite: chord shapes against music theory, the migration,
                the router and the songs API
deploy/         OpenRC service + conf.d for an Alpine LXC
```

### API

```
GET    /api/songs?q=&status=&track=&style=
                              list: songs without tab and sheet, plus has_tab, has_sheet and has_photo
GET    /api/songs/:id         full song: { id, title, artist, status, tracks[], styles[], chords[],
                                tab_url, tab, sheet, tab_photo, sheet_photo, bpm, notes,
                                created_at, updated_at }
                              tab is alphaTex and sheet ChordPro; either or both may be empty
POST   /api/songs             { title, artist?, status?, tracks?, styles?, chords?, tab_url?,
                                tab?, sheet?, tab_photo?, sheet_photo?, bpm?, notes? }
                              status: queued (default) | bring_to_lesson | learning | playable | mastered
                              chords must be names Woodshed knows; a tab or sheet that doesn't
                              parse is still saved. format or body (the pre-v3 fields) is a 400
PUT    /api/songs/:id         same shape; omit tab, sheet, a photo, tracks, styles, chords or
                                tab_url to keep it. A replaced photo's file is deleted; clearing
                                a part keeps its photo
DELETE /api/songs/:id         also deletes its photos and tags
GET    /api/tags              { tracks[], styles[] }: the starting values plus every tag in use
POST   /api/scan              { image: base64 JPEG/PNG/WebP, hint: "auto"|"alphatex"|"chordpro" }
                              → { draft, photo, uncertain[], errors[], warnings[], repaired, model, usage }
GET    /api/photos/:name      original photo
GET    /api/config            { scan: bool, model, lessonDay: 0-6 | null }
GET    /api/lessons           newest first: { id, date, notes, songs[], exercises[], created_at, updated_at }
GET    /api/lessons/latest    { lesson | null, current_exercises: [{ id, name, details, target_bpm,
                                best_bpm, best_date }] }
POST   /api/lessons           { date, notes?, songs: [{ song_id } | { title, artist }],
                                exercises: [({ exercise_id } | { name, details? }) & { target_bpm? }] }
GET    /api/lessons/:id       one lesson
PUT    /api/lessons/:id       same shape; omitted fields keep their values
DELETE /api/lessons/:id       its songs and exercises stay
GET    /api/exercises         [{ id, name, details, current }]
GET    /api/sessions?since=&until=&limit=
                              newest first (limit 50, at most 500): { id, date, minutes, song, notes,
                                source, changes: [{ chord_a, chord_b, count, pair }],
                                tempos: [{ exercise_id, name, bpm }], created_at }
POST   /api/sessions          { date, minutes, song_id?, notes?, source?: routine | manual | mcp,
                                changes?: [{ chord_a, chord_b, count }], tempos?: [{ exercise_id, bpm }] }
GET    /api/sessions/:id      one session
PUT    /api/sessions/:id      same shape; replaces its changes and tempos
DELETE /api/sessions/:id
GET    /api/progress?weeks=12 { weeks: [{ week_start, minutes }], pairs: [{ pair, label, points }],
                                exercises: [{ id, name, target_bpm, points }] }
GET    /api/routine           { blocks: [{ kind, label, minutes }] } in order
PUT    /api/routine           same shape: 1-4 blocks, each kind (warmup, changes, strumming, song)
                                at most once, label 1-40 characters, minutes 1-60
GET    /api/coach/summary     one call for an assistant: { generated_at, today, songs[] (no body),
                                recent_sessions[] (last 14 days), latest_lesson, current_exercises[],
                                best_changes[], best_tempos[] }
```

## Run locally

Requires Node 22.5 or newer.

```sh
npm install
npm run dev          # http://localhost:8484, restarts on file changes
```

Run the tests with `npm test`. They verify every chord fingering
(about 200 shapes) plays the right notes with the root in the bass, plus transposed
spellings, the database migration, and the API. CI runs them on Node 22 and 24.

Environment: `PORT` (8484), `HOST` (0.0.0.0), `WOODSHED_DATA` (./data),
`ANTHROPIC_API_KEY` (enables scanning), `WOODSHED_MODEL` (claude-opus-5-5),
`WOODSHED_LESSON_DAY` (your lesson weekday, e.g. `tue`; empty means lesson dates default
to today).

```sh
ANTHROPIC_API_KEY=sk-ant-... npm run dev
```

## Deploy: Alpine LXC on Proxmox + Cloudflare

The steps use `guitar.example.com` as the public hostname. Keep your own instance's
values (hostname, container ID, port) in `deploy/deploy.env`, which git ignores: copy
[`deploy/deploy.env.example`](deploy/deploy.env.example) and fill it in.

1. **Install on the LXC**: from a root shell inside it (on the Proxmox host, `pct enter <ctid>`):

   ```sh
   wget -qO- https://raw.githubusercontent.com/SDNick484/woodshed/main/deploy/setup-woodshed.sh \
     | WOODSHED_PUBLIC_HOST=guitar.example.com ANTHROPIC_API_KEY=sk-ant-... sh
   ```

   Both settings are optional. `WOODSHED_PUBLIC_HOST` is saved to `/etc/conf.d/woodshed`
   and only used to print the Cloudflare steps for your hostname; the API key enables
   photo scanning.

   [`deploy/setup-woodshed.sh`](deploy/setup-woodshed.sh) installs git/Node from apk
   (needs Node 22.5+, i.e. Alpine 3.21+; it won't replace a system Node other apps use),
   creates a `woodshed` system user, clones to `/opt/woodshed`, runs the self-tests,
   installs the OpenRC service and `/etc/conf.d/woodshed` (mode 600), checks the port is
   free, starts it, and waits for `/healthz`. Set `WOODSHED_PORT` if 8484 is taken.

   Data lives in `/var/lib/woodshed/` (`woodshed.db` plus `photos/`); logs in
   `/var/log/woodshed.log`, including one line per scan with its token usage.

2. **Cloudflare tunnel**: add a public hostname to your existing tunnel:
   `guitar.example.com` → `http://<lxc-ip>:8484` (or `http://localhost:8484`
   if cloudflared runs inside the same LXC).

3. **Cloudflare Access**: add a self-hosted application for
   `guitar.example.com` with an Allow policy for your email. The app has no
   login of its own, so Access is what keeps it private.

4. **Update later**: run the same `wget … | sh` command again. It keeps your database,
   photos and config (only appending settings your `/etc/conf.d/woodshed` doesn't have
   yet), refuses to overwrite local edits in `/opt/woodshed`, and restarts the service.

5. **Claude (optional)**: the installer also sets up `woodshed-mcp`, an MCP service that
   lets Claude read the practice record and log sessions. It stays off until configured:
   see [`docs/mcp-setup.md`](docs/mcp-setup.md).

### Release mode (ha-deploy)

[ha-deploy](https://github.com/SDNick484/ha-deploy) can deploy every green merge to `main`
instead of re-running the installer by hand. What it needs from this repo
([its contract](https://github.com/SDNick484/ha-deploy/blob/main/docs/contract.md)):

- [`deploy/app.toml`](deploy/app.toml): the manifest. Service `woodshed`, run as user
  `woodshed`, data in `/var/lib/woodshed` (snapshotted before each deploy and put back after a
  failed one), and the same apk packages as the installer.
- [`deploy/build.sh`](deploy/build.sh): builds a release unprivileged: `src/`, `public/`,
  `package.json`, and `npm ci --omit=dev`, plus what the installer reads from the running code
  (`mcp/`, woodshed-mcp's init script, and the settings template).
- [`deploy/woodshed.openrc`](deploy/woodshed.openrc): runs from `/opt/woodshed/current` when it
  exists, else from the plain install in `/opt/woodshed`.
- `/healthz`: `{"ok": true, "status": "ok", "commit": "<sha>"}`, on every address with no login.
  `commit` is the first line of `COMMIT` beside `src/`, read on every request (ha-deploy writes
  it into each release; the installer writes it after a plain install).

Once `/opt/woodshed/current` exists the installer leaves `/opt/woodshed`, `/etc/init.d/woodshed`,
and the running service alone. Run it again after adopting, and whenever you want woodshed-mcp
updated: it still adds new settings to `/etc/conf.d/woodshed`, and rebuilds woodshed-mcp (its
venv, `COMMIT`, and init script) from the release that is running. A deploy restarts only
`woodshed`; woodshed-mcp keeps running its installed copy.

The registry line on the deploy host:

```
woodshed name="Woodshed" mode=release repo=SDNick484/woodshed user=woodshed checks="release" src=/srv/<group>/woodshed dest=/opt/woodshed service=woodshed health=http://127.0.0.1:8484/healthz
```

The CI job `release` runs [`deploy/rehearse.sh`](deploy/rehearse.sh) in Alpine: the plain
install, then a real adopt, a deploy, and a rollback of a commit that cannot start, with the
pinned ha-deploy. `test/release.test.js` keeps the manifest, the build, and the installer in step.

### Upgrading to the practice-notebook schema (v2)

The first start after this update migrates the database once:

- Statuses map as `learning` → Learning, `practicing` → Learning, `comfortable` → Playable.
- New tables for tags, lessons, exercises, practice sessions and the routine are added,
  and the starter song queue is inserted (skipping songs you already have).
- Before changing anything it writes a copy of the old database to
  `/var/lib/woodshed/woodshed.db.pre-v2`. An existing backup is never overwritten; a
  later one gets a `.pre-v2-<timestamp>` name.
- The migration runs in one transaction. If it fails, the database is left exactly as
  it was, the service logs `woodshed: database migration to v2 failed: …` to
  `/var/log/woodshed.log`, and it does not start.

Snapshot the container before you update (on the Proxmox host,
`pct snapshot <ctid> pre-woodshed-v2`). To roll back, restore the snapshot. Without
one, put the backup back and re-run the installer with `WOODSHED_REF` set to the
previous tag or branch:

```sh
rc-service woodshed stop
cd /var/lib/woodshed && rm -f woodshed.db-wal woodshed.db-shm
cp woodshed.db.pre-v2 woodshed.db && chown woodshed:woodshed woodshed.db
```

### Upgrading to separate tab and chord sheet parts (v3)

The first start after this update migrates the database once more. A song's music used to be
one body in one format; now a song has a tab, a chord sheet, both or neither, each with its own
original photo:

- An alphaTex body becomes the song's tab and its photo the tab's photo.
- A ChordPro body becomes the song's chord sheet and its photo the chord sheet's photo.
- A photo on a song with no body is kept as the tab's photo.

It works exactly like the v2 step: a copy of the old database is written to
`/var/lib/woodshed/woodshed.db.pre-v3` first (an existing backup is never overwritten), the
migration runs in one transaction, and a failure leaves the database as it was and keeps the
service from starting. To roll back, follow the v2 steps above with `woodshed.db.pre-v3`.

### Backups

SQLite in WAL mode; take a consistent copy while it's running, plus the photos:

```sh
sqlite3 /var/lib/woodshed/woodshed.db ".backup '/path/to/woodshed-$(date +%F).db'"
tar -C /var/lib/woodshed -czf /path/to/woodshed-photos-$(date +%F).tgz photos --exclude=photos/pending
```

### Docker (alternative)

```sh
echo 'ANTHROPIC_API_KEY=sk-ant-...' > .env
docker compose up -d --build     # data in the woodshed-data volume
```

## Roadmap

- [x] **Scan in handwritten tabs**: photo → Claude vision → alphaTex/ChordPro draft,
      shown side by side with the photo for correction before saving.
- [ ] Multi-page scans (several photos → one song).
- [x] **Fretboard visualizer**: chord diagrams, full-neck views with finger/note/interval
      labels, power-chord explorer, note-finding quiz.
- [x] **Chord-change trainer**: one-minute changes per chord pair, with a score history.
- [x] **Practice log**: BPM per song over time.
- [ ] Import chords-over-words text (ChordSheetJS `ChordsOverWordsParser`).

## License

MIT for this project. alphaTab is MPL-2.0 and ChordSheetJS is GPL-2.0 (check
their repos before redistributing a bundled build); both are installed from npm, not vendored.
