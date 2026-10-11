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
public/         index.html, app.js, tabcheck.js (shared checks), style.css, icon, manifest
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

Environment: `PORT` (8484), `HOST` (0.0.0.0), `WOODSHED_DATA` (./data),
`ANTHROPIC_API_KEY` (enables scanning), `WOODSHED_MODEL` (claude-opus-5-5).

```sh
ANTHROPIC_API_KEY=sk-ant-... npm run dev
```

## Deploy: Alpine LXC on Proxmox + Cloudflare (guitar.nickandrade.com)

1. **Install on the LXC**

   ```sh
   apk add nodejs npm git
   adduser -S -D -H -s /sbin/nologin woodshed
   git clone https://github.com/<you>/woodshed.git /opt/woodshed
   cd /opt/woodshed && npm ci --omit=dev
   cp deploy/woodshed.openrc /etc/init.d/woodshed && chmod +x /etc/init.d/woodshed
   cp deploy/woodshed.confd  /etc/conf.d/woodshed
   chmod 600 /etc/conf.d/woodshed          # it will hold your API key
   vi /etc/conf.d/woodshed                 # set ANTHROPIC_API_KEY to enable scanning
   rc-update add woodshed default
   rc-service woodshed start
   wget -qO- http://127.0.0.1:8484/healthz      # {"ok":true}
   ```

   Data lives in `/var/lib/woodshed/` (`woodshed.db` plus `photos/`); logs in
   `/var/log/woodshed.log`, including one line per scan with its token usage.

2. **Cloudflare tunnel**: add a public hostname to your existing tunnel:
   `guitar.nickandrade.com` → `http://<lxc-ip>:8484` (or `http://localhost:8484`
   if cloudflared runs inside the same LXC).

3. **Cloudflare Access**: add a self-hosted application for
   `guitar.nickandrade.com` with an Allow policy for your email. The app has no
   login of its own, so Access is what keeps it private.

4. **Update later**

   ```sh
   cd /opt/woodshed && git pull && npm ci --omit=dev && rc-service woodshed restart
   ```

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
- [ ] **Fretboard visualizer**: chord boxes (svguitar) and a full-neck power-chord explorer
      with note-name / interval labels.
- [ ] **Chord-change trainer**: one-minute changes per chord pair, with a score history.
- [ ] **Practice log**: BPM per song over time.
- [ ] Import chords-over-words text (ChordSheetJS `ChordsOverWordsParser`).

## License

MIT for this project. alphaTab is MPL-2.0 and ChordSheetJS is GPL-2.0 (check
their repos before redistributing a bundled build); both are installed from npm, not vendored.
