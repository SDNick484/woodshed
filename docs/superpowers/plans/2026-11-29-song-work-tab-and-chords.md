# Song work: tab and chord sheet per song, shown in the routine. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A song holds a tab, a chord sheet, both or neither, and the Practice page's Song work block plays the picked song in place.

**Architecture:** Schema v3 splits `format`/`body`/`photo` into `tab`, `sheet`, `tab_photo`, `sheet_photo`. One new front-end module, `public/songmusic.js`, owns "show this song's music" (Tab / Chords switch, chord strip, tab player or chord sheet, teardown) and is used by both the song page and the Song work block. Scanning gains a "into this song" path that merges the draft into one part.

**Tech Stack:** Node 22.5+ (`node:http`, `node:sqlite`, `node --test`), vanilla ES modules with no build step, alphaTab, ChordSheetJS.

**Spec:** `docs/superpowers/specs/2026-11-29-song-work-tab-and-chords-design.md` (read it first; this plan argues from it).

## Global Constraints

- No new runtime or dev dependencies. No build step.
- Tab is always the first part: switch label order **Tab**, **Chords**; a song with both opens on Tab.
- Exact copy: "No tab or chord sheet in Woodshed yet." · "Scan a page" · "Add one" · "Open tab" / "Find tab" · "This replaces the song's current tab" / "This replaces the song's current chord sheet" · "From the scanned tab:" / "From the scanned chord sheet:" · "Original photo".
- Backup file: `woodshed.db.pre-v3`, never overwriting an existing one (the existing `backupName` does this once `SCHEMA_VERSION` is 3).
- The server never refuses a tab or sheet for not parsing. Parse errors and bar warnings are editor-only, per part.
- A part's photo is never deleted except with its song or when a new scan replaces that part's photo.
- Nothing in the Song work block may call routine.js or change `practice.run`.
- Commits: `Nick Andrade <SDNick484@users.noreply.github.com>`, with the session's Co-Authored-By and Claude-Session trailers. No en or em dashes in PR text.

## Review Focus

1. **A phone still running the old front end** saves a song with `format`/`body` after the server is updated. Expect a 400 naming the new fields, never a silent drop of the edit. (Task 2 test.)
2. **The routine auto-advances or ends while the tab is playing.** Expect the sound to stop and the player to be destroyed. (Task 6 browser check.)
3. **The saved routine points at a song that was deleted.** Expect the Song work block to show the picker with nothing picked, no error. (Task 6 code step and browser check.)
4. **A tab that doesn't parse** in the Song work block. Expect the same readable error box the song page shows, not a blank area. (Task 3: `mountMusic` owns the error box; Task 6 browser check.)
5. **Clearing a part in the editor** that came from a scan. Expect the text gone and the photo still shown under "Add one" on the song page. (Task 2 test for the API half; Task 3 for the display.)

---

### Task 1: Schema v3 migration

**Files:**
- Create: `test/fixtures/v2.sql`
- Modify: `src/migrate.js` (header comment, `SCHEMA_VERSION`, new `V3_SONGS`, `toV3`, `migrate`), `README.md` ("Upgrading" section)
- Test: `test/migrate.test.js`

**Interfaces:**
- Produces: `songs` columns `tab TEXT NOT NULL DEFAULT ''`, `sheet TEXT NOT NULL DEFAULT ''`, `tab_photo TEXT`, `sheet_photo TEXT`; no `format`, `body` or `photo`. Every other column as in v2. `SCHEMA_VERSION === 3`.

- [ ] **Step 1: Build the v2 fixture from the current code, before changing anything**

On this branch as it is (schema v2), create a v2 database with the app's own `openDb`, add the fixture rows with the `sqlite3` CLI, and dump it:

```bash
D=$(mktemp -d)
node --experimental-sqlite --disable-warning=ExperimentalWarning \
  -e "import('./src/db.js').then((m) => m.openDb('$D').close())"
sqlite3 "$D/woodshed.db" <<'SQL'
INSERT INTO songs (title, format, body, photo) VALUES
  ('Fixture tab', 'alphatex', '\title "T"' || char(10) || '0.6.4 |', 'tab.jpg'),
  ('Fixture sheet', 'chordpro', '[G]la [C]la', 'sheet.jpg'),
  ('Fixture photo only', NULL, '', 'lone.jpg'),
  ('Fixture nothing', NULL, '', NULL);
INSERT INTO song_tags (song_id, kind, tag) SELECT id, 'track', 'fixture' FROM songs WHERE title = 'Fixture tab';
SQL
{ sqlite3 "$D/woodshed.db" .dump; echo 'PRAGMA user_version = 2;'; } > test/fixtures/v2.sql
```

To exercise the AUTOINCREMENT high-water mark, also delete one of the seeded queue songs before dumping (`DELETE FROM songs WHERE title = 'The General';`), so `sqlite_sequence` is higher than `max(id)`. Add a two-line header comment to the file (what it is, how it was made). Check `grep -c "Fixture" test/fixtures/v2.sql` prints 4 or more and that the dump keeps the `sqlite_sequence` row for `songs`.

- [ ] **Step 2: Write the failing tests** in `test/migrate.test.js`

Change `schema version is 2` to expect 3 and `new database ends at v2…` to `…ends at v3…` (it now also asserts the seeded practice pieces: the two alphaTex pieces have `tab` set and `sheet === ''`, the ChordPro piece the other way round). Add, with a helper `loadV2(dir)` that writes `V2_SQL` into a fresh file the same way the v1 tests load `V1_SQL`:

```js
test('v2 database moves each body and photo to its part', (t) => {
  // load v2.sql, migrate({ dataFile })
  const by = Object.fromEntries(rows(db, 'SELECT * FROM songs').map((r) => [r.title, r]));
  assert.match(by['Fixture tab'].tab, /0\.6\.4/);
  assert.equal(by['Fixture tab'].sheet, '');
  assert.equal(by['Fixture tab'].tab_photo, 'tab.jpg');
  assert.equal(by['Fixture tab'].sheet_photo, null);
  assert.equal(by['Fixture sheet'].sheet, '[G]la [C]la');
  assert.equal(by['Fixture sheet'].sheet_photo, 'sheet.jpg');
  assert.equal(by['Fixture photo only'].tab_photo, 'lone.jpg');   // spec 3: no body -> tab_photo
  assert.equal(by['Fixture nothing'].tab_photo, null);
  assert.deepEqual(tagsOf(db, by['Fixture tab'].id, 'track'), ['fixture']);
  assert.ok(!columns(db, 'songs').includes('body'));
});
test('v2 -> v3 keeps ids and the AUTOINCREMENT high-water mark', …);   // ids equal before/after; next insert id > old seq
test('v2 -> v3 writes woodshed.db.pre-v3 first', …);                  // backup exists and still has user_version 2
test('failed v2 -> v3 migration leaves the file unchanged', …);       // reuse the snapshot() pattern with a failing hook
```

The failure test needs a hook like v2's `_failAfterSongs`; reuse that option name for the v3 step.

- [ ] **Step 3: Run them and see them fail**

Run: `node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/migrate.test.js`
Expected: FAIL (`SCHEMA_VERSION` is 2; no `tab` column).

- [ ] **Step 4: Implement**

In `src/migrate.js`: `SCHEMA_VERSION = 3`; a `V3_SONGS` SQL string that creates `songs_v3`, copies rows with
`tab = CASE WHEN format = 'alphatex' THEN body ELSE '' END`, `sheet = CASE WHEN format = 'chordpro' THEN body ELSE '' END`,
`tab_photo = CASE WHEN format = 'chordpro' THEN NULL ELSE photo END`, `sheet_photo = CASE WHEN format = 'chordpro' THEN photo END`,
then drops `songs` and renames. Move the sqlite_sequence save/restore out of `toV2` into a helper `rebuildSongs(db, sql)` used by both steps. `migrate()` runs the v1 path and `toV2` only when `from < 2`, then `toV3` when `from < 3`, all in the existing single transaction. Update the header comment's version list (`3  a song's tab and chord sheet are separate parts`).

In `README.md`, under "Upgrading", add a short "v3" paragraph: what moves where, `woodshed.db.pre-v3`, rollback is the same as v2 with the `.pre-v3` file.

- [ ] **Step 5: Run the migration tests, then the whole suite**

Run: `node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/migrate.test.js` → PASS.
Run: `npm test` → migration tests pass; failures in `songs.test.js` and any test reading `format`/`body` are expected until Task 2. Note them, do not fix them here.

- [ ] **Step 6: Commit** (`Schema v3: a song's tab and chord sheet are separate parts`)

---

### Task 2: Songs API and store

**Files:**
- Modify: `src/store/songs.js`, `src/routes/songs.js`, `public/views/library.js:101`, `README.md` (API section)
- Test: `test/songs.test.js` (and any other test still sending `format`/`body`, e.g. lessons or coach fixtures)

**Interfaces:**
- Consumes: Task 1 columns.
- Produces: song JSON `{ id, title, artist, status, tracks, styles, chords, tab_url, tab, sheet, tab_photo, sheet_photo, bpm, notes, created_at, updated_at }`. List items: the same without `tab` and `sheet`, plus `has_tab`, `has_sheet`, `has_photo` (either photo). `validateSong` returns `tab`, `sheet`, `tab_photo`, `sheet_photo` as `undefined` when left out.

- [ ] **Step 1: Write the failing tests** (replace the two format tests)

```js
test('create with tab only, sheet only, both and neither', …);       // has_tab / has_sheet in the list match
test('PUT without sheet keeps it; PUT with sheet "" clears it', …);
test('clearing a part keeps its photo', …);                          // PUT { tab: '' } leaves tab_photo as it was
test('a tab that does not parse is still saved', async () => {
  const r = await app.request('POST', '/api/songs', { title: 'WIP', tab: '\\title "x"\n(((' });
  assert.equal(r.status, 201);
  assert.equal(r.json.tab, '\\title "x"\n(((');
});
test('the old format/body fields get a 400 naming tab and sheet', async () => {
  const r = await app.request('POST', '/api/songs', { title: 'Old client', format: 'alphatex', body: '0.6.4' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /tab.*sheet/);
});
test('a new scan photo replaces only that part\'s photo', …);        // put a pending photo via app.photos; old file removed after save
test('deleting a song removes both photos', …);
```

- [ ] **Step 2: Run, see them fail.** `node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/songs.test.js` → FAIL.

- [ ] **Step 3: Implement**

- `validateSong`: drop `FORMATS`/`format`/`body`/`photo`. If `'format' in input || 'body' in input`, return `{ error: 'format and body were replaced by tab and sheet; reload the page' }`. `tab` and `sheet`: `undefined` when absent, else the string (whitespace-only becomes `''`). `tab_photo` / `sheet_photo`: same rules `photo` has today.
- `SongStore`: columns and `#shape` per the interface; `list()` selects `tab != '' AS has_tab, sheet != '' AS has_sheet` and `has_photo = tab_photo IS NOT NULL OR sheet_photo IS NOT NULL`.
- Routes: on `PUT`, every `undefined` among `tracks, styles, chords, tab_url, tab, sheet` keeps the existing value; on `POST`, `tab`/`sheet` default to `''`. `resolvePhoto` runs once per part. After the update succeeds, remove each part's old photo file only if that part's photo changed to a different name. `DELETE` removes both photos.
- `library.js:101`: one `<span class="tag">` per part present, `tab` then `chords`.
- README API section: the song shape, the list fields, and the 400 for `format`/`body`.

- [ ] **Step 4: Run `npm test`.** Expected: all pass. Front-end pages that still use `format`/`body` (song page, editor, scan) are fixed in Tasks 3 to 5.

- [ ] **Step 5: Commit** (`Songs API: tab, sheet and a photo per part`)

---

### Task 3: Shared music module and the song page

**Files:**
- Create: `public/songmusic.js`
- Modify: `public/model.js` (add `songParts`), `public/views/song.js`, `public/views/edit.js` (import path only), `public/views/library.css` or `public/style.css` (switch styles)
- Test: `test/model.test.js`

**Interfaces:**
- Consumes: Task 2 song JSON.
- Produces:
  - `songParts(song): Array<'tab'|'sheet'>` in `public/model.js`: tab first. Works on a full song (non-blank `tab`/`sheet`) and a list item (`has_tab`/`has_sheet`).
  - `public/songmusic.js` exports `renderTab`, `renderChordPro`, `describeTabError`, `photoBox` (moved verbatim from `views/song.js`) and
    `mountMusic(container: HTMLElement, song: object, opts?: { compact?: boolean }): { destroy(): void }`.
    It renders, in order: the **Tab / Chords** switch (only when both parts exist), the chord strip (`songChordStrip`: rendered sheet chords while Chords shows, else `song.chords`; hidden when empty), the controls row, an error box (`.render-error`), the paper, then the showing part's `photoBox`. Tab controls are the song page's (Play/Stop, Speed, Metronome, Count-in, Loop, + Notation); with `compact`, only Play, Stop, Speed, Loop and Count-in. Sheet controls: transpose, plus the click metronome unless `compact`. Switching parts destroys the tab player and stops any metronome first. `destroy()` stops playback, destroys alphaTab, stops the metronome and the cursor-follow timer; calling it twice is harmless. A song with no parts renders nothing (callers show the empty state).

- [ ] **Step 1: Write the failing test** in `test/model.test.js`

```js
test('songParts: tab first, blank parts ignored, list items too', () => {
  assert.deepEqual(songParts({ tab: '0.6.4', sheet: '[G]x' }), ['tab', 'sheet']);
  assert.deepEqual(songParts({ tab: '  ', sheet: '[G]x' }), ['sheet']);
  assert.deepEqual(songParts({ tab: '', sheet: '' }), []);
  assert.deepEqual(songParts({ has_tab: true, has_sheet: false }), ['tab']);
});
```

- [ ] **Step 2: Run, see it fail.** `node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/model.test.js` → FAIL (`songParts` not exported).

- [ ] **Step 3: Implement `songParts`; run the test → PASS.**

- [ ] **Step 4: Create `songmusic.js` and rebuild the song page on it**

Move the four helpers, keep `views/song.js` re-exporting nothing (update `edit.js` to import from `/songmusic.js`). The tab player's setup and cursor-follow move from `songView` into `mountMusic`. `songView` keeps the header, status buttons, tab link and notes, then either `mountMusic(...)` (registering `onLeave(() => music.destroy())`) or, with no parts: "No tab or chord sheet in Woodshed yet." with **Add one** (edit link) and **Scan a page** (`#/song/:id/scan`, hidden when `/api/config` says `scan: false`), followed by any `tab_photo`/`sheet_photo` via `photoBox` (spec 4.2: orphan photos show here). **Scan a page** also shows next to Open/Find tab when the song has music. The status buttons keep sending `{ ...song, status }`.

- [ ] **Step 5: Check in a browser** (`npm run dev` with a scratch `WOODSHED_DATA`; headless Chrome over CDP as before, or the Chrome extension): a seeded tab piece plays; the G - C - D sheet transposes; a song with both (create one via the API) opens on Tab and flips to Chords with the chord strip following; no console errors.

- [ ] **Step 6: `npm test`, then commit** (`Song page: Tab / Chords switch on a shared music module`)

---

### Task 4: Editor with two parts

**Files:**
- Modify: `public/views/edit.js`, `public/views/library.css` (if the switch needs styles there)

**Interfaces:**
- Consumes: Task 2 API, Task 3 `renderTab`/`renderChordPro`/`photoBox` from `/songmusic.js`.
- Produces: form fields `tab`, `sheet`, and hidden `tab_photo` / `sheet_photo` only when a new scan photo must be saved. The editor accepts an optional starting part: `editView(view, id, scan = null, { part } = {})`.

- [ ] **Step 1: Implement**

Replace the Format select and single Music textarea inside "Tab or chord sheet" with a **Tab / Chords** switch over two textareas (`#tab` name `tab`, `#sheet` name `sheet`); only the selected one is visible, both are always submitted. The switch opens on `part` if given, else Tab if it has text, else Chords if it has text, else Tab. Preview, "Start from a template", the power-chord helper (Tab only), cheat sheets, parse errors and bar warnings all follow the selected part, using today's code paths keyed by part instead of `format.value`. The `<details>` opens when either part has text. The preview pane's `photoBox` shows the selected part's photo.

Until Task 5, the new-song scan review screen is broken (it still reads `draft.format`/`draft.body`); Task 5 fixes it.

- [ ] **Step 2: Browser check:** new song with only a tab saves and the song page shows Tab; edit it, add a chord sheet, save, song page shows the switch; clear the tab, save, the song page shows only Chords; a broken tab shows the error in the editor and still saves.

- [ ] **Step 3: `npm test`, then commit** (`Editor: edit a song's tab and chord sheet separately`)

---

### Task 5: Scan into an existing song

**Files:**
- Create: `public/scanmerge.js`
- Modify: `public/app.js` (two routes), `public/views/scan.js`, `public/views/edit.js`
- Test: `test/scanmerge.test.js`

**Interfaces:**
- Consumes: Task 4 `editView(view, id, scan, { part })`.
- Produces:
  - `mergeScanDraft(song, draft, photo): { song, part: 'tab'|'sheet', replaces: boolean }` (DOM-free). `part` from `draft.format` (`alphatex` → `tab`, else `sheet`). The returned song is a copy with `[part] = draft.body`, `[part + '_photo'] = photo`, `notes`: unchanged when the draft's notes are blank; the draft's notes alone when the song's are blank (a new song); otherwise the song's notes, a blank line, `From the scanned tab:` or `From the scanned chord sheet:` on its own line, then the draft's notes, and `bpm` = existing `bpm ?? draft.bpm`. Title, artist, tags, status and the other part are untouched. `replaces` is true when the song's `[part]` was non-blank.
  - Routes `#/song/:id/scan` → `scanView(view, { songId })` and `#/song/:id/scan/review` → `scanReviewView(view, { songId })`.
  - `SCAN_RETURN_KEY = 'woodshed.scanReturn'` exported from `edit.js`: a hash to go to after saving or discarding a scan, set by the Song work block (Task 6).

- [ ] **Step 1: Write the failing tests** in `test/scanmerge.test.js`

```js
const song = { title: 'Zombie', artist: 'X', tab: '', sheet: '[Em]a', notes: 'mine', bpm: null, tab_photo: null, sheet_photo: 's.jpg' };
test('a tab draft fills the tab and leaves the sheet alone', () => {
  const r = mergeScanDraft(song, { format: 'alphatex', body: '0.6.4', notes: 'assumed quarter notes', bpm: 70, title: 'Other' }, 'p.jpg');
  assert.equal(r.part, 'tab'); assert.equal(r.replaces, false);
  assert.equal(r.song.tab, '0.6.4'); assert.equal(r.song.sheet, '[Em]a'); assert.equal(r.song.title, 'Zombie');
  assert.equal(r.song.tab_photo, 'p.jpg'); assert.equal(r.song.sheet_photo, 's.jpg');
  assert.equal(r.song.notes, 'mine\n\nFrom the scanned tab:\nassumed quarter notes');
  assert.equal(r.song.bpm, 70);
});
test('a chord sheet draft over an existing sheet says it replaces it', …);   // part 'sheet', replaces true, notes header "From the scanned chord sheet:"
test('bpm already set is kept', …);
test('blank draft notes leave the notes unchanged', …);
test('a song with no notes gets the draft notes without a header', …);
```

- [ ] **Step 2: Run, see them fail** (`node --experimental-sqlite --disable-warning=ExperimentalWarning --test test/scanmerge.test.js`). **Step 3: implement `mergeScanDraft`; run → PASS.**

- [ ] **Step 4: Wire the flow**

`scanView(view, { songId } = {})`: same screen, with the song's title in the heading when `songId` is set; after a scan it stores the result as today and goes to `#/song/:id/scan/review` (or `#/scan/review` without a song). A new-song scan goes through the same function: `mergeScanDraft({ title: draft.title, artist: draft.artist, status: draft.status, tab: '', sheet: '', notes: '', bpm: null, tab_photo: null, sheet_photo: null }, draft, photo)`, so the editor no longer reads `draft.format`/`draft.body` directly. `scanReviewView(view, { songId } = {})` calls `editView(view, songId ?? null, result, { part })`. In `editView`, when both `id` and `scan` are set: load the song, apply `mergeScanDraft`, open on its `part`, show the scan review box, and when `replaces` show "This replaces the song's current tab" (or "chord sheet") at the top of it; include the hidden `${part}_photo` field. Save is a `PUT`. After saving or discarding, go to `sessionStorage[SCAN_RETURN_KEY]` if set (and remove it), else `#/song/:id`; a new-song scan keeps today's behavior.

- [ ] **Step 5: Browser check with scanning stubbed**

Without an API key `/api/scan` is off, so put a fake result in `sessionStorage['woodshed.scan']` shaped like `transcribe()`'s return in `src/scan.js`: `{ draft: { title, artist, format, body, bpm, status, notes }, photo: null, uncertain: [], errors: [], warnings: [], repaired: false }` and open `#/song/<id>/scan/review`. Confirm the merge, the replace warning, that saving a tab into a sheet-only song gives a song with both, and Discard leaves the song unchanged.

- [ ] **Step 6: `npm test`, then commit** (`Scan a page into an existing song's tab or chord sheet`)

---

### Task 6: Song work block

**Files:**
- Modify: `public/views/practice.js` (`songHtml`, `songLinks`, the `song` change handler, `paintPanel`, `paintReview`, `paintIdle`, the `onLeave` block), `public/views/practice.css`

**Interfaces:**
- Consumes: `songParts` (Task 3), `mountMusic` (Task 3), `SCAN_RETURN_KEY` (Task 5), the list's `has_tab`/`has_sheet` (Task 2), `GET /api/songs/:id`, `/api/config` `scan`.

- [ ] **Step 1: Implement**

Keep one module-level `music` handle (`{ destroy }` or null) and a `stopMusic()` that destroys it and sets it null. Call `stopMusic()` at the top of `paintPanel`, `paintReview` and `paintIdle`, in the `onLeave` block, and before mounting a new song. Under the picker, the block gets a `.pr-music` container:

- No song picked: nothing.
- Song picked, `songParts(listItem)` empty: chord strip from the list item's `chords` (if any), "No tab or chord sheet in Woodshed yet.", then **Open tab**/**Find tab**, **Scan a page** (hidden without scanning) and **Add one** (`#/song/:id/edit`).
- Song with music: a compact row (**Song page**, **Open tab**/**Find tab**, **Scan a page**), then `music = mountMusic(container, await api('/songs/' + id), { compact: true })`. Ignore the result if the picked song changed while fetching.
- **Scan a page** links set `sessionStorage[SCAN_RETURN_KEY] = '#/practice'` on click.
- If `practice.song_id` is not in the song list (deleted song), treat it as no pick: clear `practice.song_id`, save, show the picker unpicked.

Keep the existing "The timer keeps running while you are away." hint on the row.

- [ ] **Step 2: Browser check at phone width (400 px)**, headless Chrome over CDP or the Chrome extension, with a scratch data dir:
  1. Start the routine, open Song work, pick a seeded tab piece: player renders, Play works.
  2. Press Play, then tap the Warm-up tab: playback stops (check `document.querySelector('.at-cursor-bar')` stops moving and no audio context is running), and coming back re-mounts it stopped.
  3. With a 1-minute Song work block, let it end while playing: playback stops when the review screen shows.
  4. A song with both parts: opens on Tab, flips to Chords with the chord strip.
  5. Delete the picked song through the API, reload: picker shows nothing picked, no console errors.
  6. A song whose tab doesn't parse (save one via the API): the error box shows the parse message.
  7. Zombie (no music): chord strip, the empty message and the three buttons.
  Save the screenshots to the scratchpad.

- [ ] **Step 3: `npm test`, then commit** (`Practice: Song work shows the song's tab or chord sheet`)

---

### Task 7: Finish

- [ ] **Step 1:** Update README "Features": a song has a tab, a chord sheet or both; Song work shows it; scanning into an existing song. Check `git grep -n "format\b\|\.body\b\|has_body" public src` returns nothing that still means the old fields.
- [ ] **Step 2:** `npm test` → all pass. Run the owner's privacy grep (from their global instructions) over `git diff origin/main...`.
- [ ] **Step 3:** Push and open one PR (no en or em dashes; Oxford comma), wait for CI green.
