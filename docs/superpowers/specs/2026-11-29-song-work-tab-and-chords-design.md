# Song work: the song on the Practice page, with a tab, a chord sheet, or both

Status: ready for owner approval (2026-11-29)

## 1. Why

The daily routine ends with a Song work block (10 minutes by default). Today that block is a
song picker plus **Open tab** / **Find tab** and **Song page** buttons: to actually play the song,
the owner leaves the routine for another page. The owner wants to pick the song and play it from
the block itself: see the tab or the chords right there, under the timer.

The owner also wants a song to hold **a tab, a chord sheet, or both**, with the tab as the one
that matters most. A typical case: a riff written out as tab, plus chords over the lyrics for the
rest of the song. Woodshed stores only one of the two per song today (`format` + `body`).

Success: the owner taps Start, reaches Song work, picks a song, and plays it from that screen. A
song with a tab opens on the tab player; a song with both flips to its chord sheet in one tap.
Scanning a handwritten page adds it to the song it belongs to instead of creating a duplicate.

## 2. Goals, non-goals, anti-goals

Goals:

1. A song can have a tab (alphaTex), a chord sheet (ChordPro), both, or neither.
2. The Song work block shows the picked song's music in place, as in section 4.
3. The song page shows both the same way (tab first, a Tab / Chords switch).
4. The editor edits either or both.
5. A scan can be added to an existing song, filling its tab or its chord sheet.
6. Existing databases migrate once, with a backup first, and nothing is lost.

Non-goals:

- Several tabs or several chord sheets per song.
- Fetching tabs from tab sites. Woodshed still never fetches the tab link.
- Changes to the MCP service or the coach summary: neither returns the chart bodies today, and
  their song shape doesn't change.
- Multi-page scans (still on the roadmap).

Anti-goals (a failure even if it works):

- Losing or silently changing any existing tab, chord sheet or photo in the migration.
- A tab that keeps playing after the owner leaves the Song work block, the routine ends, or the
  page changes.
- Anything in the Song work block that stops, pauses or resets the routine timer.
- A Song work block that is slower to use than today's for a song with no music: the picker
  and the tab link stay where they are.

## 3. Data model (schema v3)

Decided with the owner: one song, two optional parts.

| Column | Meaning |
|--------|---------|
| `tab` TEXT NOT NULL DEFAULT '' | alphaTex, or empty |
| `sheet` TEXT NOT NULL DEFAULT '' | ChordPro, or empty |
| `tab_photo` TEXT | the scanned photo the tab came from, or NULL |
| `sheet_photo` TEXT | the scanned photo the chord sheet came from, or NULL |

They replace `format`, `body` and `photo`. Everything else on a song (`bpm`, `chords`, `tab_url`,
`notes`, tags, status) is unchanged. `bpm` stays per song and applies to tab playback, as today.

Migration v2 -> v3, in the same style as v1 -> v2 (`src/migrate.js`): `VACUUM INTO
woodshed.db.pre-v3` first (never overwriting an existing backup), one transaction, rebuild the
`songs` table keeping ids and the AUTOINCREMENT high-water mark, `PRAGMA foreign_key_check`,
then `user_version = 3`. Rows move like this:

- `format = 'alphatex'`: `body` -> `tab`, `photo` -> `tab_photo`.
- `format = 'chordpro'`: `body` -> `sheet`, `photo` -> `sheet_photo`.
- No body (format NULL) but a photo: `photo` -> `tab_photo`. *(Builder's call: the tab is the
  owner's preferred part; this case should not exist in practice.)*

A fresh database walks the same path (v1 seed -> v2 -> v3), as today. The seeded practice pieces
end up with the part matching their old format. A failed migration leaves the database exactly as
it was and the service does not start, as with v2. The README's upgrade section gets a v3 entry.

## 4. What the owner sees

### 4.1 Song work block (`#/practice`)

Under the song picker, for the picked song:

| The song has | The block shows |
|--------------|-----------------|
| tab and chord sheet | a **Tab / Chords** switch, opening on **Tab**; chord diagrams; the selected part |
| tab only | chord diagrams (if any); the tab player |
| chord sheet only | chord diagrams; the chord sheet |
| neither | chord diagrams (if any); "No tab or chord sheet in Woodshed yet."; **Find tab** (or **Open tab** when a link is saved), **Scan a page**, **Add one** |

- **Tab player:** the song page's player (`renderTab` with `player: true`): Play / Stop, speed
  25-125%, count-in, loop, moving cursor. Notation toggle and the player's own metronome are
  optional here *(builder's call: keep the controls the song page has if they fit on a phone,
  otherwise Play, Stop, Speed, Loop and Count-in)*.
- **Chord sheet:** `renderChordPro` with the transpose buttons. The block's existing click
  metronome is not added here *(builder's call; the routine already has metronomes in other
  blocks)*.
- **Chord diagrams:** a row of chord boxes above the music, as on the song page
  (`songChordStrip`): the chords the rendered sheet uses when the Chords part is showing,
  otherwise the song's "Chords used". None to show: no row.
- **Song page** and **Open tab** / **Find tab** stay available for a song that has music, as
  today (a compact row under the picker).
- **Lifecycle:** playback stops and the player is destroyed when the owner switches block tabs,
  the routine auto-advances, ends or is discarded, another song is picked, or the page is left.
  The routine timer is never touched by the player.
- The selected song is already saved with the routine run (`practice.song_id`), so a reload
  resumes on it. The Tab / Chords choice is not saved *(builder's call)*; a reload opens on Tab.

### 4.2 Song page (`#/song/:id`)

Same rule: a **Tab / Chords** switch when the song has both, opening on Tab; one part shows
alone; neither shows today's "Add one" message. Transpose, speed, notation and the chord strip
work as today for the part that is showing. Each part's original photo shows under that part
("Original photo"), when there is one. A photo whose part is empty (the migration's no-body
case, or a part cleared in the editor) is kept, not deleted, and shows under the "Add one"
message instead *(builder's call: never lose an original)*. It is deleted only with the song or
when a new scan replaces that part's photo.

### 4.3 Library

The tag that says `tab` or `chords` today shows `tab`, `chords`, or both.

### 4.4 Editor (`#/song/:id/edit`, `#/new`)

The format dropdown and the single Music box are replaced by two sections, **Tab (alphaTex)** and
**Chord sheet (ChordPro)**, each with its own text box, live preview, cheat sheet and readable
parse errors as today. Either may be left empty. The power chord helper inserts into the Tab box.
*(Builder's call: two sections switched with the same Tab / Chords control, rather than both
stacked, to keep the page short on a phone.)*

### 4.5 Scanning into a song

- **Scan a page** on the Song work block and on the song page opens the scan screen for that
  song (`#/song/:id/scan`). It shows for every song, with or without music (in the Song work
  block's compact row when the song has music), so a tab-only song can get its chord sheet from
  the routine *(builder's call)*. Like the top-bar Scan button, it is hidden when no API key is
  set. The existing new-song Scan button is unchanged.
- The scan itself (`POST /api/scan`) is unchanged: it returns a draft in one format.
- The review screen is the editor with the draft placed in the part matching the draft's format
  (alphaTex -> Tab, ChordPro -> Chord sheet) and the photo kept for that part. The song's other
  part, title, artist, tags and status are left as they are; the draft's title and artist are
  not applied to an existing song.
- The draft's notes are added after the song's existing notes, under a line "From the scanned
  tab:" or "From the scanned chord sheet:", and its tempo fills `bpm` only when the song has none.
  Both are visible in the editor before saving *(builder's call: never overwrite what the owner
  wrote, and keep the scan's rhythm caveats)*.
- If that part already has content, the review screen says so above the editor ("This replaces
  the song's current tab") and saving replaces it. Discard leaves the song unchanged.
- Returning from a scan started in the Song work block brings the owner back to `#/practice`;
  the timer has kept running.

## 5. API

`GET /api/songs/:id` and `POST` / `PUT /api/songs[/:id]` replace `format`, `body` and `photo`
with `tab`, `sheet`, `tab_photo` and `sheet_photo`. On `PUT`, an omitted field keeps its value
(as `photo`, `tracks` etc. do today). Parsing stays as it is today *(builder's call)*: the server
does not refuse a tab or chord sheet that doesn't parse, so a broken tab can be saved as work in
progress and a scan with leftover errors can still be saved. The editor shows parse errors and
bar-length warnings per part, as it does for the single body now. `GET /api/songs` (the list)
replaces `format` / `has_body` / `has_photo` with `has_tab`, `has_sheet`, `has_photo` (either
photo). The README's API section is updated to match. There is one client (the app), so the old
fields are not kept for compatibility.

Deleting a song deletes both photos. Replacing a part's photo deletes the old file once the save
succeeds.

## 6. Tests

- Migration: a v2 fixture with an alphaTex song, a ChordPro song, a song with no body, and a
  photo on each kind; after migrating, every body and photo is in the right column, ids and
  tags are unchanged, `pre-v3` exists, and a forced failure leaves the v2 file untouched.
- Songs API: create and update with tab only, sheet only, both, neither; a bad tab and a bad
  sheet each rejected with the part named; `PUT` without `sheet` keeps it.
- Practice helpers: whatever pure logic decides what the Song work block shows (the table in
  4.1) gets unit tests alongside `test/practice.test.js`.
- A browser check of the Song work block at phone width: a song with both, the switch, playback
  stopping when the block changes, and a song with neither.

## 7. Left to the builder

- Markup, CSS and file layout, following the existing views (`public/views/*`).
- Whether the tab player's setup is shared between the song page and the Song work block as one
  module (likely, since both now need the same switch and lifecycle).
- The calls marked *builder's call* above.
