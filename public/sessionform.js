// The practice session form, shared by the Log page and the routine's review screen.
//
//   sessionForm(container, { initial, songs, exercises, onSave, onCancel })
//
// `initial` is a partial POST /api/sessions body: { date, minutes, song_id, notes, source,
// changes: [{ chord_a, chord_b, count }], tempos: [{ exercise_id, bpm }] }. Save calls
// `onSave(payload)` with that same shape (`source` only when `initial` had one). If onSave
// returns a promise that rejects, the message is shown in the form and Save is re-enabled.
// `songs` is [{ id, title, artist }] and `exercises` is [{ id, name }].
// Returns the form element. It loads its own styles, so any page can use it.
import { esc, h, useStyles } from '/lib.js';

let uid = 0;

/** Today's local date as YYYY-MM-DD (never through UTC). */
export function localDate(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const intOrNull = (text) => (/^\s*-?\d+\s*$/.test(text) ? Number(text) : null);

export function sessionForm(container, { initial = {}, songs = [], exercises = [], onSave, onCancel } = {}) {
  useStyles('/views/log.css');
  const id = `sf${++uid}`;
  const init = { date: localDate(), minutes: '', song_id: null, notes: '', changes: [], tempos: [], ...initial };

  const songOptions = [
    `<option value="">No song</option>`,
    ...songs.map((s) => `<option value="${s.id}"${s.id === init.song_id ? ' selected' : ''}>${esc(s.title)}${s.artist ? ` · ${esc(s.artist)}` : ''}</option>`),
  ].join('');

  const form = h(`
    <form class="sf" novalidate>
      <div class="sf-grid">
        <div><label for="${id}-date">Date</label><input id="${id}-date" name="date" type="date" value="${esc(init.date)}" required></div>
        <div><label for="${id}-min">Minutes</label><input id="${id}-min" name="minutes" type="number" inputmode="numeric" min="1" max="600" step="1" value="${esc(init.minutes)}" required></div>
        <div class="sf-full"><label for="${id}-song">Song</label><select id="${id}-song" name="song">${songOptions}</select></div>
      </div>

      <fieldset class="sf-set">
        <legend>One-minute changes</legend>
        <div class="sf-rows" data-rows="changes"></div>
        <button type="button" class="btn sf-add" data-add="changes">+ Add pair</button>
      </fieldset>

      <fieldset class="sf-set">
        <legend>Tempos reached</legend>
        <div class="sf-rows" data-rows="tempos"></div>
        <button type="button" class="btn sf-add" data-add="tempos">+ Add tempo</button>
        <p class="sf-hint" hidden>No exercises yet. Add some in a lesson, then log tempos here.</p>
      </fieldset>

      <div><label for="${id}-notes">Notes</label><textarea id="${id}-notes" name="notes" rows="3"></textarea></div>

      <p class="form-error" role="alert" hidden></p>
      <div class="form-actions">
        <button type="button" class="btn" data-cancel ${onCancel ? '' : 'hidden'}>Cancel</button>
        <button type="submit" class="btn btn-accent">Save</button>
      </div>
    </form>`);
  form.querySelector('textarea').value = init.notes ?? '';

  const error = form.querySelector('.form-error');
  const showError = (msg) => {
    error.textContent = msg;
    error.hidden = !msg;
  };

  const changeRow = (c = {}) =>
    h(`<div class="sf-row sf-change">
      <input type="text" data-f="a" aria-label="Chord A" placeholder="G" value="${esc(c.chord_a ?? '')}" autocapitalize="characters" autocomplete="off" spellcheck="false">
      <span class="sf-sep" aria-hidden="true">↔</span>
      <input type="text" data-f="b" aria-label="Chord B" placeholder="C" value="${esc(c.chord_b ?? '')}" autocapitalize="characters" autocomplete="off" spellcheck="false">
      <input type="number" data-f="n" aria-label="Changes in one minute" placeholder="count" inputmode="numeric" min="0" max="300" step="1" value="${esc(c.count ?? '')}">
      <button type="button" class="btn sf-x" aria-label="Remove this pair">×</button>
    </div>`);

  // An exercise that was logged but is no longer in the list still shows up, so editing never drops it.
  const known = new Map(exercises.map((e) => [e.id, e.name]));
  for (const t of init.tempos) if (!known.has(t.exercise_id)) known.set(t.exercise_id, t.name ?? `Exercise ${t.exercise_id}`);
  const tempoRow = (t = {}) =>
    h(`<div class="sf-row sf-tempo">
      <select data-f="e" aria-label="Exercise">
        ${t.exercise_id ? '' : '<option value="">Exercise…</option>'}
        ${[...known].map(([eid, name]) => `<option value="${eid}"${eid === t.exercise_id ? ' selected' : ''}>${esc(name)}</option>`).join('')}
      </select>
      <input type="number" data-f="bpm" aria-label="Tempo in bpm" placeholder="bpm" inputmode="numeric" min="20" max="300" step="1" value="${esc(t.bpm ?? '')}">
      <button type="button" class="btn sf-x" aria-label="Remove this tempo">×</button>
    </div>`);

  const rows = { changes: form.querySelector('[data-rows=changes]'), tempos: form.querySelector('[data-rows=tempos]') };
  const make = { changes: changeRow, tempos: tempoRow };
  const addRow = (kind, data) => rows[kind].append(make[kind](data));
  for (const c of init.changes) addRow('changes', c);
  for (const t of init.tempos) addRow('tempos', t);

  if (!known.size) {
    form.querySelector('[data-add=tempos]').hidden = true;
    form.querySelector('.sf-hint').hidden = false;
  }

  form.addEventListener('click', (e) => {
    const add = e.target.closest('[data-add]');
    if (add) {
      addRow(add.dataset.add);
      rows[add.dataset.add].lastElementChild.querySelector('input, select').focus();
    }
    if (e.target.closest('.sf-x')) e.target.closest('.sf-row').remove();
    if (e.target.closest('[data-cancel]')) onCancel?.();
  });

  /** Reads the form into a POST body. Throws an Error naming what to fix. */
  function collect() {
    const date = form.elements.date.value;
    if (!date) throw new Error('date: pick a date');
    const minutes = intOrNull(form.elements.minutes.value);
    if (minutes === null) throw new Error('minutes: enter a whole number of minutes');
    const changes = [];
    [...rows.changes.children].forEach((row, i) => {
      const a = row.querySelector('[data-f=a]').value.trim();
      const b = row.querySelector('[data-f=b]').value.trim();
      const n = row.querySelector('[data-f=n]').value.trim();
      if (!a && !b && !n) return; // an untouched row
      if (!a || !b) throw new Error(`changes[${i}]: enter both chords`);
      const count = intOrNull(n);
      if (count === null) throw new Error(`changes[${i}].count: enter a whole number`);
      changes.push({ chord_a: a, chord_b: b, count });
    });
    const tempos = [];
    [...rows.tempos.children].forEach((row, i) => {
      const e = row.querySelector('[data-f=e]').value;
      const v = row.querySelector('[data-f=bpm]').value.trim();
      if (!e && !v) return;
      if (!e) throw new Error(`tempos[${i}].exercise_id: choose an exercise`);
      const bpm = intOrNull(v);
      if (bpm === null) throw new Error(`tempos[${i}].bpm: enter a whole number`);
      tempos.push({ exercise_id: Number(e), bpm });
    });
    const payload = {
      date,
      minutes,
      song_id: form.elements.song.value ? Number(form.elements.song.value) : null,
      notes: form.elements.notes.value.trim(),
      changes,
      tempos,
    };
    if (init.source) payload.source = init.source;
    return payload;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    let payload;
    try {
      payload = collect();
    } catch (err) {
      showError(err.message);
      return;
    }
    const save = form.querySelector('[type=submit]');
    save.disabled = true;
    try {
      await onSave?.(payload);
    } catch (err) {
      showError(err.message);
    } finally {
      save.disabled = false;
    }
  });

  container.replaceChildren(form);
  return form;
}
