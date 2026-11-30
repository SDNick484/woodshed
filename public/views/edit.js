// Song editor (new, edit, and reviewing a scan) with live preview.
import { esc, h, debounce, api, onLeave } from '/lib.js';
import { STATUSES, STATUS_LABELS } from '/model.js';
import { renderTab, renderChordPro, photoBox, describeTabError } from '/views/song.js';

/** sessionStorage key for a scan result waiting to be reviewed. */
export const SCAN_KEY = 'woodshed.scan';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const OPEN_STRING_PITCH = { 6: 4, 5: 9, 4: 2 }; // E, A, D as indices into NOTE_NAMES

const TEMPLATES = {
  alphatex: `\\title "New riff"
\\tempo 80
\\track "Guitar"
\\staff {tabs}
\\ts 4 4
0.6.4 3.6.4 5.6.4 3.6.4 |
(3.6 5.5 5.4).2 (5.6 7.5 7.4).2
`,
  chordpro: `{title: New song}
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
 */
export async function editView(view, id, scan = null) {
  view.className = 'wide';
  const song = id
    ? await api(`/songs/${id}`)
    : scan
      ? { ...scan.draft, photo: scan.photo }
      : { title: '', artist: '', format: 'alphatex', body: TEMPLATES.alphatex, bpm: 80, status: 'queued', notes: '' };
  document.title = `${id ? 'Edit' : scan ? 'Review scan' : 'New'} · Woodshed`;

  const reviewItems = scan ? [...scan.errors, ...scan.uncertain] : [];
  const review = scan
    ? `<div class="scan-review">
        <strong>Check this against your photo before saving.</strong>
        ${reviewItems.length
          ? `<p>Claude wasn't sure about:</p><ul>${reviewItems.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>`
          : '<p>Claude was confident about everything, but handwriting is tricky, so give it a once-over.</p>'}
        ${scan.repaired ? '<p class="muted">The first attempt had a formatting problem; Claude fixed it on a second pass.</p>' : ''}
      </div>`
    : '';

  const el = h(`
    <section class="editor${scan ? ' reviewing' : ''}">
      ${review}
      <form id="form" novalidate>
        ${song.photo && !id ? `<input type="hidden" name="photo" value="${esc(song.photo)}">` : ''}
        <div class="fields">
          <div class="full"><label for="title">Title</label><input type="text" id="title" name="title" required value="${esc(song.title)}"></div>
          <div><label for="artist">Artist</label><input type="text" id="artist" name="artist" value="${esc(song.artist)}"></div>
          <div><label for="bpm">Target BPM</label><input type="number" id="bpm" name="bpm" min="20" max="300" value="${esc(song.bpm ?? '')}"></div>
          <div><label for="format">Format</label>
            <select id="format" name="format">
              <option value="alphatex"${song.format === 'alphatex' ? ' selected' : ''}>Tab (alphaTex)</option>
              <option value="chordpro"${song.format === 'chordpro' ? ' selected' : ''}>Chord sheet (ChordPro)</option>
            </select></div>
          <div><label for="status">Status</label>
            <select id="status" name="status">
              ${STATUSES.map((s) => `<option value="${s}"${song.status === s ? ' selected' : ''}>${STATUS_LABELS[s]}</option>`).join('')}
            </select></div>
          <div class="full" id="helper-slot"></div>
          <div class="full"><label for="body">Music</label><textarea class="body" id="body" name="body" spellcheck="false" autocapitalize="off" autocomplete="off">${esc(song.body)}</textarea></div>
          <div class="full" id="cheat-slot"></div>
          <div class="full"><label for="notes">Practice notes</label><textarea id="notes" name="notes" rows="3" style="font-family:var(--sans)">${esc(song.notes)}</textarea></div>
        </div>
        <p class="form-error" id="form-err" hidden></p>
        <div class="form-actions">
          <div style="display:flex;gap:8px">
            <button type="submit" class="btn btn-accent">Save</button>
            <a class="btn" href="${id ? `#/song/${id}` : scan ? '#/scan' : '#/'}" id="cancel">${scan ? 'Discard' : 'Cancel'}</a>
          </div>
          ${id ? '<button type="button" class="btn btn-danger" id="delete">Delete</button>' : ''}
        </div>
      </form>
      <div class="preview-pane">
        ${photoBox(song.photo, { open: Boolean(scan) })}
        <label>Preview</label>
        <div class="render-error" id="err" hidden></div>
        <div class="render-warn" id="warn" hidden></div>
        <div class="paper"><div id="preview"></div></div>
      </div>
    </section>`);
  view.replaceChildren(el);

  const form = el.querySelector('#form');
  const body = el.querySelector('#body');
  const format = el.querySelector('#format');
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
  el.querySelector('#cancel').addEventListener('click', (e) => {
    if (dirty && !confirm('Discard your changes?')) e.preventDefault();
  });

  // --- live preview
  let at = null;
  const refresh = () => {
    // A song can have no tab or chord sheet: the format is ignored and there is nothing to preview.
    if (!body.value.trim()) {
      at?.destroy();
      at = null;
      preview.className = '';
      preview.replaceChildren();
      showErr('');
      showWarnings([]);
      return;
    }
    if (format.value === 'alphatex') {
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
  body.addEventListener('input', debounce(refresh, 400));

  // --- format-specific helper + cheat sheet
  const paintHelpers = () => {
    const helperSlot = el.querySelector('#helper-slot');
    const cheatSlot = el.querySelector('#cheat-slot');
    if (format.value === 'alphatex') {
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

  format.addEventListener('change', () => {
    const other = format.value === 'alphatex' ? 'chordpro' : 'alphatex';
    if (!body.value.trim() || body.value === TEMPLATES[other]) body.value = TEMPLATES[format.value];
    paintHelpers();
    refresh();
  });

  // --- save / delete
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const formErr = el.querySelector('#form-err');
    try {
      const saved = id
        ? await api(`/songs/${id}`, { method: 'PUT', body: data })
        : await api('/songs', { method: 'POST', body: data });
      dirty = false;
      if (scan) sessionStorage.removeItem(SCAN_KEY);
      location.hash = `#/song/${saved.id}`;
    } catch (ex) {
      formErr.textContent = ex.message;
      formErr.hidden = false;
    }
  });
  el.querySelector('#delete')?.addEventListener('click', async () => {
    if (!confirm(`Delete “${song.title}”? This can't be undone.`)) return;
    await api(`/songs/${id}`, { method: 'DELETE' });
    dirty = false;
    location.hash = '#/';
  });

  paintHelpers();
  refresh();
  if (!id && !scan) el.querySelector('#title').focus({ preventScroll: true });
}
