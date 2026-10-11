# Woodshed

**A self-hosted web app for learning guitar.** Keep the tabs and chord sheets you're
learning in one place, play them back slowly with a moving cursor, and track
which songs you're still learning versus comfortable with.

> *Woodshedding*: musician slang for going off alone to practice until you've
> got it down.

## What's in v0.1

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
- Works on a phone (installable as a home-screen app) and on a laptop.

Three original practice pieces are seeded on first run so the library isn't empty.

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
| Server     | Plain `node:http`, ~160 lines | No framework to keep up to date |
| Storage    | Built-in `node:sqlite` | No native modules to compile on Alpine/musl |
| Front end  | Vanilla ES modules, hash routing | No build step; edit and refresh |
| Rendering  | alphaTab + ChordSheetJS, served from `node_modules` | Fully offline; nothing loads from a CDN |

Two runtime dependencies total. Song bodies are stored as plain text, so the
database is trivially exportable.

```
src/server.js   HTTP server: /api/songs CRUD, static files, /healthz
src/db.js       Schema, queries, validation
src/seed.js     First-run practice pieces
public/         index.html, app.js, style.css, icon, manifest
deploy/         OpenRC service + conf.d for an Alpine LXC
```

### API

```
GET    /api/songs?q=power     list (id, title, artist, format, bpm, status, updated_at)
GET    /api/songs/:id         full song
POST   /api/songs             { title, artist, format: "alphatex"|"chordpro", body, bpm, status, notes }
PUT    /api/songs/:id         same shape
DELETE /api/songs/:id
```

## Run locally

Requires Node 22.5 or newer.

```sh
npm install
npm run dev          # http://localhost:8484, restarts on file changes
```

Environment: `PORT` (8484), `HOST` (0.0.0.0), `WOODSHED_DATA` (./data).

## Deploy: Alpine LXC on Proxmox + Cloudflare (guitar.nickandrade.com)

1. **Install on the LXC**

   ```sh
   apk add nodejs npm git
   adduser -S -D -H -s /sbin/nologin woodshed
   git clone https://github.com/<you>/woodshed.git /opt/woodshed
   cd /opt/woodshed && npm ci --omit=dev
   cp deploy/woodshed.openrc /etc/init.d/woodshed && chmod +x /etc/init.d/woodshed
   cp deploy/woodshed.confd  /etc/conf.d/woodshed
   rc-update add woodshed default
   rc-service woodshed start
   wget -qO- http://127.0.0.1:8484/healthz      # {"ok":true}
   ```

   Data lives in `/var/lib/woodshed/woodshed.db`; logs in `/var/log/woodshed.log`.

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

SQLite in WAL mode; take a consistent copy while it's running with:

```sh
sqlite3 /var/lib/woodshed/woodshed.db ".backup '/path/to/woodshed-$(date +%F).db'"
```

### Docker (alternative)

```sh
docker compose up -d --build     # data in the woodshed-data volume
```

## Roadmap

- [ ] **Scan in handwritten tabs**: photo → Claude vision → alphaTex/ChordPro draft,
      shown side by side with the photo for correction before saving.
- [ ] **Fretboard visualizer**: chord boxes (svguitar) and a full-neck power-chord explorer
      with note-name / interval labels.
- [ ] **Chord-change trainer**: one-minute changes per chord pair, with a score history.
- [ ] **Practice log**: BPM per song over time.
- [ ] Import chords-over-words text (ChordSheetJS `ChordsOverWordsParser`).

## License

MIT for this project. alphaTab is MPL-2.0 and ChordSheetJS is GPL-2.0 (check
their repos before redistributing a bundled build); both are installed from npm, not vendored.
