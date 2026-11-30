# Woodshed

**A self-hosted web app for learning guitar.** Keep the tabs and chord sheets you're
learning in one place, play them back slowly with a moving cursor, and track
which songs you're still learning versus comfortable with.

> *Woodshedding*: musician slang for going off alone to practice until you've
> got it down.

## Features

- **Song library** with search and a status per song: learning → practicing → comfortable.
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
- Works on a phone (installable as a home-screen app) and on a laptop.

Three original practice pieces are seeded on first run so the library isn't empty.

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
   then save. The original photo stays attached to the song.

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
src/server.js   HTTP server: songs CRUD, scan, photos, static files, /healthz
src/db.js       Schema, migrations, queries, validation
src/scan.js     Claude prompt, tool schema, validate-and-repair loop
src/validate.js Server-side parse checks for alphaTex and ChordPro
src/photos.js   Photo storage (pending uploads → saved with a song)
src/seed.js     First-run practice pieces
public/         index.html, app.js, style.css, icon, manifest
public/chords.js     Chord theory: name parsing, open/barre/power shapes, transposing
public/fretboard.js  SVG neck and chord-box drawing
public/fretpage.js   Fretboard page (chords, power chords, notes quiz)
public/pluck.js      Plucked-string strum sound (Karplus-Strong, Web Audio)
public/tabcheck.js   alphaTex checks shared by the editor and the server
test/           node --test suite: every chord shape is checked against music theory
deploy/         OpenRC service + conf.d for an Alpine LXC
```

### API

```
GET    /api/songs?q=power     list (id, title, artist, format, bpm, status, has_photo, updated_at)
GET    /api/songs/:id         full song
POST   /api/songs             { title, artist, format: "alphatex"|"chordpro", body, bpm, status, notes, photo? }
PUT    /api/songs/:id         same shape; omit photo to keep it, null to remove it
DELETE /api/songs/:id         also deletes its photo
POST   /api/scan              { image: base64 JPEG/PNG/WebP, hint: "auto"|"alphatex"|"chordpro" }
                              → { draft, photo, uncertain[], errors[], warnings[], repaired, model, usage }
GET    /api/photos/:name      original photo
GET    /api/config            { scan: bool, model }
```

## Run locally

Requires Node 22.5 or newer.

```sh
npm install
npm run dev          # http://localhost:8484, restarts on file changes
```

Run the tests with `npm test`. They verify every chord fingering
(about 200 shapes) plays the right notes with the root in the bass, plus transposed
spellings.

Environment: `PORT` (8484), `HOST` (0.0.0.0), `WOODSHED_DATA` (./data),
`ANTHROPIC_API_KEY` (enables scanning), `WOODSHED_MODEL` (claude-opus-5-5).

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
   photos and config, refuses to overwrite local edits in `/opt/woodshed`, and restarts
   the service.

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
- [ ] **Chord-change trainer**: one-minute changes per chord pair, with a score history.
- [ ] **Practice log**: BPM per song over time.
- [ ] Import chords-over-words text (ChordSheetJS `ChordsOverWordsParser`).

## License

MIT for this project. alphaTab is MPL-2.0 and ChordSheetJS is GPL-2.0 (check
their repos before redistributing a bundled build); both are installed from npm, not vendored.
