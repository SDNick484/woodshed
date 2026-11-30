// Song editor (new, edit, and reviewing a scan) with live preview.
import { esc, h, debounce, api, onLeave, useStyles } from '/lib.js';
import { STATUSES, STATUS_LABELS } from '/model.js';
import { songsterrId } from '/tablink.js';
import { renderTab, renderChordPro, photoBox, describeTabError } from '/songmusic.js';
import { mergeScanDraft } from '/scanmerge.js';

/** sessionStorage key for a scan result waiting to be reviewed. */
export const SCAN_KEY = 'woodshed.scan';
/**
 * sessionStorage key for where to go after saving or discarding a scan into a song, e.g.
 * '#/practice' when it was started from the Song work block. Read once, then removed.
 */
export const SCAN_RETURN_KEY = 'woodshed.scanReturn';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const OPEN_STRING_PITCH = { 6: 4, 5: 9, 4: 2 }; // E, A, D as indices into NOTE_NAMES

const TEMPLATES = {
  tab: `\\title "New riff"
\\tempo 80
\\track "Guitar"
\\staff {tabs}
\\ts 4 4
0.6.4 3.6.4 5.6.4 3.6.4 |
(3.6 5.5 5.4).2 (5.6 7.5 7.4).2
`,
  sheet: `{title: New song}
{key: G}

{start_of_verse}
[G]Words go here and [C]chords sit above
[D]Wherever they [G]change
{end_of_verse}
`,
};

function powerChordName(rootString, fret) {
  const pitch = (OPEN_STRING_PITCH[rootString] + fret) % 12;
  return `${NOTE_NAMES[pitch]}5`;
}

/**
 * @param {HTMLElement} view
 * @param {number|null} id   existing song, or null for a new one
 * @param {object} [scan]    result from /api/scan: { draft, photo, uncertain, warnings, errors, repaired }
 * @param {{ part?: 'tab'|'sheet' }} [opts]  which part to open on
 */
export async function editView(view, id, scan = null, { part: startPart } = {}) {
  view.className = 'wide';
  const [loaded, tags] = await Promise.all([
    id ? api(`/songs/${id}`) : null,
    api('/tags').catch(() => ({ tracks: [], styles: [] })), // suggestions only; the editor works without them
    useStyles('/views/library.css'),
  ]);
  // A scan goes into one part of the song: an existing one, or a new one named after the draft.
  const merged = scan
    ? mergeScanDraft(
        loaded ?? {
          title: scan.draft.title, artist: scan.draft.artist, status: scan.draft.status,
          tab: '', sheet: '', notes: '', bpm: null, tab_photo: null, sheet_photo: null,
        },
        scan.draft,
        scan.photo
      )
    : null;
  const song = merged?.song ?? loaded ?? { title: '', artist: '', tab: '', sheet: '', bpm: 80, status: 'queued', notes: '' };
  const hasMusic = Boolean(song.tab?.trim() || song.sheet?.trim());
  // Open on the scanned part, or the part asked for, else the tab if it has text, else the
  // chord sheet if it has text.
  let part = merged?.part ?? startPart ?? (song.tab?.trim() ? 'tab' : song.sheet?.trim() ? 'sheet' : 'tab');
  // Where a scan into a song returns to (the Song work block sets it); only honoured for that case.
  let returnTo = null;
  if (scan && id) returnTo = sessionStorage.getItem(SCAN_RETURN_KEY);
  sessionStorage.removeItem(SCAN_RETURN_KEY);
  const cancelHref = returnTo ?? (id ? `#/song/${id}` : scan ? '#/scan' : '#/');
  document.title = `${id ? 'Edit' : scan ? 'Review scan' : 'New'} · Woodshed`;

  const reviewItems = scan ? [...scan.errors, ...scan.uncertain] : [];
  const review = scan
    ? `<div class="scan-review">
        <strong>Check this against your photo before saving.</strong>
        ${reviewItems.length
          ? `<p>Claude wasn't sure about:</p><ul>${reviewItems.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>`
          : '<p>Claude was confident about everything, but handwriting is tricky, so give it a once-over.</p>'}
        ${scan.repaired ? '<p class="muted">The first attempt had a formatting problem; Claude fixed it on a second pass.</p>' : ''}
        ${merged.replaces ? `<p><strong>This replaces the song's current ${part === 'tab' ? 'tab' : 'chord sheet'}.</strong></p>` : ''}
      </div>`
    : '';

  const el = h(`
    <section class="editor${scan ? ' reviewing' : ''}">
      ${review}
      <form id="form" novalidate>
        ${scan?.photo ? `<input type="hidden" name="${part}_photo" value="${esc(scan.photo)}">` : ''}
        <div class="fields">
          <div class="full"><label for="title">Title</label><input type="text" id="title" name="title" required value="${esc(song.title)}"></div>
          <div><label for="artist">Artist</label><input type="text" id="artist" name="artist" value="${esc(song.artist)}"></div>
          <div><label for="bpm">Target BPM</label><input type="number" id="bpm" name="bpm" min="20" max="300" value="${esc(song.bpm ?? '')}"></div>
          <div><label for="status">Status</label>
            <select id="status" name="status">
              ${STATUSES.map((s) => `<option value="${s}"${song.status === s ? ' selected' : ''}>${STATUS_LABELS[s]}</option>`).join('')}
            </select></div>
          <div class="full"><label for="tracks">Tracks</label>
            <input type="text" id="tracks" name="tracks" list="track-options" autocomplete="off" placeholder="power chords, open chords" value="${esc((song.tracks ?? []).join(', '))}">
            <datalist id="track-options">${tags.tracks.map((t) => `<option value="${esc(t)}"></option>`).join('')}</datalist>
            <p class="hint">Separate with commas. Suggestions: ${esc(tags.tracks.join(', ') || 'none yet')}.</p></div>
          <div class="full"><label for="styles">Styles</label>
            <input type="text" id="styles" name="styles" list="style-options" autocomplete="off" placeholder="Seattle rock, jangle rock" value="${esc((song.styles ?? []).join(', '))}">
            <datalist id="style-options">${tags.styles.map((t) => `<option value="${esc(t)}"></option>`).join('')}</datalist>
            <p class="hint">Separate with commas. Suggestions: ${esc(tags.styles.join(', ') || 'none yet')}.</p></div>
          <div class="full"><label for="chords">Chords used</label>
            <input type="text" id="chords" name="chords" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="G C D Em" value="${esc((song.chords ?? []).join(' '))}">
            <p class="hint">Separate with spaces or commas.</p></div>
          <div class="full"><label for="tab_url">Tab link</label>
            <input type="text" id="tab_url" name="tab_url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://www.songsterr.com/a/wsa/…-tab-s123" value="${esc(song.tab_url ?? '')}">
            <p class="hint" id="tab-hint"></p></div>
          <details class="sheet-box" id="sheet-box"${hasMusic ? ' open' : ''}>
            <summary>Tab and chord sheet</summary>
            <div class="fields">
              <div class="part-switch" role="group" aria-label="Edit">
                <button type="button" class="btn" data-edit-part="tab">Tab</button>
                <button type="button" class="btn" data-edit-part="sheet">Chords</button>
              </div>
              <div id="template-slot" style="align-self:end"><button type="button" class="btn" id="use-template">Start from a template</button></div>
              <div class="full" id="helper-slot"></div>
              <div class="full" data-part-field="tab"><label for="tab">Tab (alphaTex)</label><textarea class="body" id="tab" name="tab" spellcheck="false" autocapitalize="off" autocomplete="off">${esc(song.tab ?? '')}</textarea></div>
              <div class="full" data-part-field="sheet"><label for="sheet">Chord sheet (ChordPro)</label><textarea class="body" id="sheet" name="sheet" spellcheck="false" autocapitalize="off" autocomplete="off">${esc(song.sheet ?? '')}</textarea></div>
              <div class="full" id="cheat-slot"></div>
            </div>
          </details>
          <div class="full"><label for="notes">Practice notes</label><textarea id="notes" name="notes" rows="3" style="font-family:var(--sans)">${esc(song.notes)}</textarea></div>
        </div>
        <p class="form-error" id="form-err" hidden></p>
        <div class="inline-confirm" id="confirm" role="alert" hidden></div>
        <div class="form-actions">
          <div style="display:flex;gap:8px">
            <button type="submit" class="btn btn-accent">Save</button>
            <a class="btn" href="${esc(cancelHref)}" id="cancel">${scan ? 'Discard' : 'Cancel'}</a>
          </div>
          ${id && !scan ? '<button type="button" class="btn btn-danger" id="delete">Delete</button>' : ''}
        </div>
      </form>
      <div class="preview-pane">
        <div id="photo-slot"></div>
        <label>Preview</label>
        <div class="render-error" id="err" hidden></div>
        <div class="render-warn" id="warn" hidden></div>
        <div class="paper"><div id="preview"></div></div>
      </div>
    </section>`);
  view.replaceChildren(el);

  const form = el.querySelector('#form');
  const areas = { tab: el.querySelector('#tab'), sheet: el.querySelector('#sheet') };
  let body = areas[part]; // the textarea of the part being edited
  const preview = el.querySelector('#preview');
  const err = el.querySelector('#err');
  const showErr = (m) => {
    err.textContent = m;
    err.hidden = !m;
  };
  const warn = el.querySelector('#warn');
  const showWarnings = (list) => {
    warn.textContent = list.join('\n');
    warn.hidden = !list.length;
  };

  let dirty = Boolean(scan); // a scan is unsaved work from the start
  const beforeUnload = (e) => {
    if (dirty) e.preventDefault();
  };
  window.addEventListener('beforeunload', beforeUnload);
  onLeave(() => window.removeEventListener('beforeunload', beforeUnload));
  form.addEventListener('input', () => (dirty = true));

  // In-page confirmation (no window.confirm). Resolves true on the danger button, false on
  // "Keep editing" or Escape; asking again settles the earlier question as false.
  let settle = null;
  const askConfirm = (message, label, keep = 'Keep editing') =>
    new Promise((resolve) => {
      settle?.(false);
      const bar = el.querySelector('#confirm');
      bar.innerHTML =
        '<span class="msg"></span><span class="btns"><button type="button" class="btn btn-danger" data-yes></button><button type="button" class="btn" data-no></button></span>';
      bar.querySelector('.msg').textContent = message;
      const yes = bar.querySelector('[data-yes]');
      const no = bar.querySelector('[data-no]');
      yes.textContent = label;
      no.textContent = keep;
      const done = (ok) => {
        settle = null;
        bar.hidden = true;
        bar.replaceChildren();
        bar.onkeydown = null;
        resolve(ok);
      };
      settle = done;
      yes.onclick = () => done(true);
      no.onclick = () => done(false);
      bar.onkeydown = (e) => {
        if (e.key === 'Escape') done(false);
      };
      bar.hidden = false;
      no.focus({ preventScroll: true });
      bar.scrollIntoView({ block: 'nearest' });
    });

  el.querySelector('#cancel').addEventListener('click', async (e) => {
    if (!dirty) return;
    e.preventDefault();
    const href = e.currentTarget.getAttribute('href');
    if (await askConfirm('Discard your changes?', 'Discard')) {
      dirty = false;
      location.hash = href;
    }
  });

  // --- tab link hint
  const tabUrl = el.querySelector('#tab_url');
  const tabHint = el.querySelector('#tab-hint');
  const paintTabHint = () => {
    const v = tabUrl.value.trim();
    const sid = songsterrId(v);
    tabHint.className = v && sid === null ? 'hint warn' : 'hint';
    tabHint.textContent = !v
      ? 'Optional. Without one, the song page offers a Find tab search.'
      : sid !== null
        ? `Song page recognised (id ${sid}). "Open tab" will use it.`
        : 'Not a song page link of the usual shape (…/a/wsa/…-tab-s123), but it will still open as typed.';
  };
  tabUrl.addEventListener('input', paintTabHint);
  paintTabHint();

  // --- live preview
  let at = null;
  const useTemplate = el.querySelector('#use-template');
  const refresh = () => {
    useTemplate.hidden = Boolean(body.value.trim());
    // A part can be empty: there is nothing to preview.
    if (!body.value.trim()) {
      at?.destroy();
      at = null;
      preview.className = '';
      preview.replaceChildren();
      showErr('');
      showWarnings([]);
      return;
    }
    if (part === 'tab') {
      preview.className = '';
      if (!at) {
        preview.innerHTML = '';
        at = renderTab(preview, body.value, { onError: showErr, onRendered: () => showErr(''), onWarnings: showWarnings });
      } else {
        showErr('');
        showWarnings([]); // refilled by scoreLoaded if the new text parses
        try {
          at.tex(body.value);
        } catch (e) {
          showErr(describeTabError(e));
        }
      }
    } else {
      if (at) {
        at.destroy();
        at = null;
      }
      preview.className = 'chord-sheet';
      showWarnings([]);
      try {
        renderChordPro(preview, body.value);
        showErr('');
      } catch (e) {
        showErr(e.message);
      }
    }
  };
  for (const a of Object.values(areas)) a.addEventListener('input', debounce(refresh, 400));
  useTemplate.addEventListener('click', () => {
    body.value = TEMPLATES[part];
    dirty = true;
    refresh();
    body.focus();
  });

  // --- part-specific helper + cheat sheet
  const paintHelpers = () => {
    const helperSlot = el.querySelector('#helper-slot');
    const cheatSlot = el.querySelector('#cheat-slot');
    if (part === 'tab') {
      helperSlot.innerHTML = `
        <div class="helper">
          <div class="title">Power chord helper: pick the root, then insert at the cursor</div>
          <div><label for="pc-string">Root string</label>
            <select id="pc-string"><option value="6">Low E (6th)</option><option value="5">A (5th)</option><option value="4">D (4th)</option></select></div>
          <div><label for="pc-fret">Fret</label><input type="number" id="pc-fret" min="0" max="15" value="3"></div>
          <div><label for="pc-dur">Length</label>
            <select id="pc-dur"><option value="1">Whole</option><option value="2">Half</option><option value="4" selected>Quarter</option><option value="8">Eighth</option></select></div>
          <div><label for="pc-count">Times</label><input type="number" id="pc-count" min="1" max="8" value="4"></div>
          <button type="button" class="btn btn-accent" id="pc-insert">Insert G5</button>
        </div>`;
      cheatSlot.innerHTML = `
        <details class="cheatsheet"><summary>alphaTex cheat sheet</summary>
          <p><code>fret.string.duration</code> is one note. Strings are numbered 1 (high e) to 6 (low E).
          Duration: <code>1</code> whole, <code>2</code> half, <code>4</code> quarter, <code>8</code> eighth.</p>
          <pre>3.6.4          → 3rd fret, low E, quarter note
(3.6 5.5 5.4).4 → G5 power chord, quarter note
r.4            → quarter rest
|              → bar line</pre>
          <p>Header lines like <code>\\title</code> and <code>\\tempo</code> go at the top;
          <code>\\staff {tabs}</code> keeps it to tab only (no standard notation).</p>
        </details>`;
      const str = helperSlot.querySelector('#pc-string');
      const fret = helperSlot.querySelector('#pc-fret');
      const btn = helperSlot.querySelector('#pc-insert');
      const label = () => {
        const f = Math.max(0, Number(fret.value) || 0);
        btn.textContent = `Insert ${powerChordName(Number(str.value), f)}  (${f}-${f + 2}-${f + 2})`;
      };
      str.addEventListener('change', label);
      fret.addEventListener('input', label);
      label();
      btn.addEventListener('click', () => {
        const s = Number(str.value);
        const f = Math.max(0, Number(fret.value) || 0);
        const dur = helperSlot.querySelector('#pc-dur').value;
        const n = Math.min(8, Math.max(1, Number(helperSlot.querySelector('#pc-count').value) || 1));
        const chord = `(${f}.${s} ${f + 2}.${s - 1} ${f + 2}.${s - 2}).${dur}`;
        const snippet = Array(n).fill(chord).join(' ') + ' ';
        const { selectionStart: a, selectionEnd: b } = body;
        body.setRangeText(snippet, a, b, 'end');
        body.focus();
        dirty = true;
        refresh();
      });
    } else {
      helperSlot.innerHTML = '';
      cheatSlot.innerHTML = `
        <details class="cheatsheet"><summary>ChordPro cheat sheet</summary>
          <p>Put chords in square brackets right before the syllable where they change.</p>
          <pre>{title: Song name}
{key: G}
{start_of_verse}
[G]Words with [C]chords inline
{end_of_verse}
{start_of_chorus} … {end_of_chorus}
{comment: Capo 2}</pre>
        </details>`;
    }
  };

  // --- Tab / Chords switch: both textareas are always submitted; one is shown.
  const photoSlot = el.querySelector('#photo-slot');
  const showPart = (next) => {
    part = next;
    body = areas[part];
    el.querySelectorAll('[data-edit-part]').forEach((b) => {
      const on = b.dataset.editPart === part;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    el.querySelectorAll('[data-part-field]').forEach((f) => (f.hidden = f.dataset.partField !== part));
    // A photo just scanned is still pending; show it from the scan until it is saved.
    photoSlot.innerHTML = photoBox(song[`${part}_photo`], { open: Boolean(scan) });
    paintHelpers();
    refresh();
  };
  el.querySelectorAll('[data-edit-part]').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.dataset.editPart !== part) showPart(b.dataset.editPart);
    })
  );

  // --- save / delete
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const tagList = (text) => text.split(',').map((t) => t.trim()).filter(Boolean);
    data.tracks = tagList(data.tracks);
    data.styles = tagList(data.styles);
    const formErr = el.querySelector('#form-err');
    formErr.hidden = true;
    try {
      const saved = id
        ? await api(`/songs/${id}`, { method: 'PUT', body: data })
        : await api('/songs', { method: 'POST', body: data });
      dirty = false;
      if (scan) sessionStorage.removeItem(SCAN_KEY);
      location.hash = returnTo ?? `#/song/${saved.id}`;
    } catch (ex) {
      formErr.textContent = ex.message;
      formErr.hidden = false;
      formErr.scrollIntoView({ block: 'nearest' });
    }
  });
  el.querySelector('#delete')?.addEventListener('click', async () => {
    if (!(await askConfirm(`Delete “${song.title}”? This can't be undone.`, 'Delete', 'Cancel'))) return;
    try {
      await api(`/songs/${id}`, { method: 'DELETE' });
    } catch (ex) {
      const formErr = el.querySelector('#form-err');
      formErr.textContent = ex.message;
      formErr.hidden = false;
      return;
    }
    dirty = false;
    location.hash = '#/';
  });

  showPart(part);
  if (!id && !scan) el.querySelector('#title').focus({ preventScroll: true });
}
