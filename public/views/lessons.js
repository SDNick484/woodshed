// Lesson notes: the list (#/lessons), and the form for a new lesson (#/lessons/new)
// or an existing one (#/lessons/<id>/edit).
import { esc, h, api, useStyles } from '/lib.js';
import { STATUS_LABELS, defaultLessonDate } from '/model.js';

/** The browser's local date as YYYY-MM-DD. */
function localToday() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 2026-03-31 -> "Tue, Mar 31, 2026", with no time zone involved. */
function prettyDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
    weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
  });
}

export default async function lessonsView(view, rest = '') {
  view.className = '';
  await useStyles('/views/lessons.css');
  const edit = rest.match(/^\/(\d+)\/edit$/);
  if (rest === '' || rest === '/') return listPage(view);
  if (rest === '/new') return formPage(view, null);
  if (edit) return formPage(view, Number(edit[1]));
  view.innerHTML = '<p class="empty">Page not found. <a href="#/lessons">Back to lessons</a></p>';
}

async function listPage(view) {
  document.title = 'Lessons · Woodshed';
  const [lessons, latest, bring] = await Promise.all([
    api('/lessons'),
    api('/lessons/latest'),
    api('/songs?status=bring_to_lesson'),
  ]);

  const bringBox = `
    <div class="lesson-box">
      <h2>Bring to lesson</h2>
      ${bring.length
        ? `<ul class="plain">${bring
            .map((s) => `<li><a href="#/song/${s.id}">${esc(s.title)}</a>${s.artist ? ` <span class="muted">${esc(s.artist)}</span>` : ''}</li>`)
            .join('')}</ul>`
        : '<p class="muted">Nothing marked. Set a song to "Bring to lesson" to see it here.</p>'}
    </div>`;

  const cur = latest.current_exercises;
  const currentBox = `
    <div class="lesson-box">
      <h2>Current exercises</h2>
      ${cur.length
        ? `<ul class="plain">${cur
            .map(
              (e) => `<li><b>${esc(e.name)}</b>${e.target_bpm ? ` <span class="chip">target ${e.target_bpm}</span>` : ''}${
                e.best_bpm ? ` <span class="muted">best ${e.best_bpm} on ${esc(e.best_date)}</span>` : ''
              }${e.details ? `<div class="muted">${esc(e.details)}</div>` : ''}</li>`
            )
            .join('')}</ul>`
        : '<p class="muted">None yet. The latest lesson\'s exercises show up here.</p>'}
    </div>`;

  const items = lessons.length
    ? lessons
        .map(
          (l) => `
      <li class="lesson-card">
        <div class="lesson-card-head">
          <h3>${esc(prettyDate(l.date))}</h3>
          <a class="btn" href="#/lessons/${l.id}/edit" aria-label="Edit lesson on ${esc(l.date)}">Edit</a>
        </div>
        ${l.songs.length ? `<div class="lesson-line"><span class="lbl">Songs</span> ${l.songs.map((s) => `<a href="#/song/${s.id}">${esc(s.title)}</a>`).join(', ')}</div>` : ''}
        ${l.exercises.length ? `<div class="lesson-line"><span class="lbl">Exercises</span> ${l.exercises.map((e) => esc(e.name)).join(', ')}</div>` : ''}
        ${l.notes ? `<div class="lesson-notes">${esc(l.notes)}</div>` : ''}
      </li>`
        )
        .join('')
    : '<li class="empty">No lessons yet. Tap <b>New lesson</b> after your next one.</li>';

  view.replaceChildren(
    h(`<section class="lessons">
      <div class="song-head">
        <div><h1>Lessons</h1><div class="sub">Notes from your lessons.</div></div>
        <div class="actions"><a class="btn btn-accent" href="#/lessons/new">New lesson</a></div>
      </div>
      <div class="lesson-boxes">${bringBox}${currentBox}</div>
      <ul class="lesson-list">${items}</ul>
    </section>`)
  );
}

async function formPage(view, id) {
  document.title = `${id ? 'Edit lesson' : 'New lesson'} · Woodshed`;
  const [config, library, allExercises, latest, lesson] = await Promise.all([
    api('/config'),
    api('/songs'),
    api('/exercises'),
    id ? null : api('/lessons/latest'),
    id ? api(`/lessons/${id}`) : null,
  ]);

  // Form state. Songs: { id } for a library song, { title, artist } for a new one.
  // Exercises: { id, name, details } or { name }, plus target and keep.
  const songs = (lesson?.songs ?? []).map((s) => ({ id: s.id, title: s.title, artist: s.artist, status: s.status }));
  const exercises = (lesson?.exercises ?? latest?.current_exercises ?? []).map((e) => ({
    id: e.id, name: e.name, details: e.details, target: e.target_bpm ?? '', keep: true,
  }));
  const date = lesson?.date ?? defaultLessonDate(localToday(), config.lessonDay);

  const el = h(`
    <section class="lessons lesson-form">
      <div class="song-head"><div><h1>${id ? 'Edit lesson' : 'New lesson'}</h1></div></div>
      <form id="form" novalidate>
        <div class="field"><label for="date">Date</label><input type="date" id="date" value="${esc(date)}" required></div>

        <fieldset>
          <legend>Songs</legend>
          <ul class="plain rows" id="songs"></ul>
          <input type="search" id="song-q" placeholder="Search the library" aria-label="Search the library" autocomplete="off">
          <ul class="plain picks" id="song-picks"></ul>
          <details id="new-song">
            <summary>Add new song</summary>
            <div class="inline-add">
              <input type="text" id="new-title" placeholder="Title" aria-label="New song title">
              <input type="text" id="new-artist" placeholder="Artist" aria-label="New song artist">
              <button type="button" class="btn" id="add-new-song">Add</button>
            </div>
            <p class="muted">New songs start as "Learning".</p>
          </details>
        </fieldset>

        <fieldset>
          <legend>Exercises</legend>
          <ul class="plain rows" id="exercises"></ul>
          <div class="inline-add">
            <input type="text" id="ex-name" list="ex-list" placeholder="Add an exercise by name" aria-label="Exercise name" autocomplete="off">
            <datalist id="ex-list">${allExercises.map((e) => `<option value="${esc(e.name)}"></option>`).join('')}</datalist>
            <button type="button" class="btn" id="add-ex">Add</button>
          </div>
        </fieldset>

        <div class="field"><label for="notes">Notes</label><textarea id="notes" rows="5" style="font-family:var(--sans)">${esc(lesson?.notes ?? '')}</textarea></div>

        <p class="form-error" id="err" role="alert" hidden></p>
        <div class="form-actions">
          <div class="btn-row">
            <button type="submit" class="btn btn-accent" id="save">Save</button>
            <a class="btn" href="#/lessons">Cancel</a>
          </div>
          ${id ? '<div id="delete-slot"><button type="button" class="btn btn-danger" id="delete">Delete</button></div>' : ''}
        </div>
      </form>
    </section>`);
  view.replaceChildren(el);

  const $ = (sel) => el.querySelector(sel);
  const err = $('#err');
  const showErr = (m) => {
    err.textContent = m;
    err.hidden = !m;
  };

  // --- songs
  const songRows = $('#songs');
  const picks = $('#song-picks');
  const songQ = $('#song-q');
  const chosen = (s) => songs.some((x) => (s.id !== undefined ? x.id === s.id : x.title.toLowerCase() === s.title.toLowerCase() && x.artist.toLowerCase() === s.artist.toLowerCase()));

  const paintSongs = () => {
    songRows.innerHTML = songs.length
      ? songs
          .map(
            (s, i) => `<li class="row"><span class="grow"><b>${esc(s.title)}</b>${s.artist ? ` <span class="muted">${esc(s.artist)}</span>` : ''}
              ${s.id === undefined ? '<span class="tag">new</span>' : `<span class="tag status-${s.status}">${esc(STATUS_LABELS[s.status] ?? s.status)}</span>`}</span>
              <button type="button" class="btn" data-drop-song="${i}" aria-label="Remove ${esc(s.title)}">Remove</button></li>`
          )
          .join('')
      : '<li class="muted">No songs yet.</li>';
  };
  const paintPicks = () => {
    const q = songQ.value.trim().toLowerCase();
    const rank = (s) => (s.status === 'bring_to_lesson' ? 0 : 1);
    const hits = library
      .filter((s) => !chosen({ id: s.id }))
      .filter((s) => !q ? s.status === 'bring_to_lesson' : `${s.title} ${s.artist}`.toLowerCase().includes(q))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, 8);
    picks.innerHTML = hits
      .map(
        (s) => `<li><button type="button" class="pick" data-pick="${s.id}">
          <span><b>${esc(s.title)}</b>${s.artist ? ` <span class="muted">${esc(s.artist)}</span>` : ''}</span>
          <span class="tag status-${s.status}">${esc(STATUS_LABELS[s.status] ?? s.status)}</span></button></li>`
      )
      .join('');
  };
  songQ.addEventListener('input', paintPicks);
  picks.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const s = library.find((x) => x.id === Number(b.dataset.pick));
    songs.push({ id: s.id, title: s.title, artist: s.artist, status: s.status });
    paintSongs();
    paintPicks();
  });
  songRows.addEventListener('click', (e) => {
    const b = e.target.closest('[data-drop-song]');
    if (!b) return;
    songs.splice(Number(b.dataset.dropSong), 1);
    paintSongs();
    paintPicks();
  });
  $('#add-new-song').addEventListener('click', () => {
    const title = $('#new-title').value.trim();
    const artist = $('#new-artist').value.trim();
    if (!title) return void $('#new-title').focus();
    const existing = library.find((s) => s.title.toLowerCase() === title.toLowerCase() && s.artist.toLowerCase() === artist.toLowerCase());
    const entry = existing ? { id: existing.id, title: existing.title, artist: existing.artist, status: existing.status } : { title, artist };
    if (!chosen(entry)) songs.push(entry);
    $('#new-title').value = '';
    $('#new-artist').value = '';
    paintSongs();
    paintPicks();
  });

  // --- exercises
  const exRows = $('#exercises');
  const paintExercises = () => {
    exRows.innerHTML = exercises.length
      ? exercises
          .map(
            (x, i) => `<li class="row${x.keep ? '' : ' dropped'}">
              <span class="grow"><b>${esc(x.name)}</b>${x.details ? `<span class="muted block">${esc(x.details)}</span>` : ''}${x.id === undefined ? ' <span class="tag">new</span>' : ''}</span>
              <label class="keep"><input type="checkbox" data-keep="${i}"${x.keep ? ' checked' : ''}> Keep</label>
              <label class="target">Target bpm
                <input type="number" min="20" max="300" inputmode="numeric" data-target="${i}" value="${esc(x.target)}"${x.keep ? '' : ' disabled'}></label>
              <button type="button" class="btn" data-drop-ex="${i}" aria-label="Remove ${esc(x.name)}">Remove</button>
            </li>`
          )
          .join('')
      : '<li class="muted">No exercises.</li>';
  };
  exRows.addEventListener('change', (e) => {
    const k = e.target.closest('[data-keep]');
    if (k) {
      exercises[Number(k.dataset.keep)].keep = k.checked;
      paintExercises();
    }
  });
  exRows.addEventListener('input', (e) => {
    const t = e.target.closest('[data-target]');
    if (t) exercises[Number(t.dataset.target)].target = t.value; // no repaint: it would drop focus
  });
  exRows.addEventListener('click', (e) => {
    const b = e.target.closest('[data-drop-ex]');
    if (!b) return;
    exercises.splice(Number(b.dataset.dropEx), 1);
    paintExercises();
  });
  const addExercise = () => {
    const name = $('#ex-name').value.trim().replace(/\s+/g, ' ');
    if (!name) return;
    const known = allExercises.find((x) => x.name.toLowerCase() === name.toLowerCase());
    const same = exercises.find((x) => x.name.toLowerCase() === (known?.name ?? name).toLowerCase());
    if (same) same.keep = true;
    else exercises.push(known ? { id: known.id, name: known.name, details: known.details, target: '', keep: true } : { name, target: '', keep: true });
    $('#ex-name').value = '';
    paintExercises();
  };
  $('#add-ex').addEventListener('click', addExercise);
  $('#ex-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addExercise();
    }
  });
  songQ.addEventListener('keydown', (e) => e.key === 'Enter' && e.preventDefault());

  // --- save and delete
  $('#form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showErr('');
    const save = $('#save');
    save.disabled = true;
    const payload = {
      date: $('#date').value,
      notes: $('#notes').value,
      songs: songs.map((s) => (s.id !== undefined ? { song_id: s.id } : { title: s.title, artist: s.artist })),
      exercises: exercises
        .filter((x) => x.keep)
        .map((x) => ({ ...(x.id !== undefined ? { exercise_id: x.id } : { name: x.name }), target_bpm: x.target === '' ? null : Number(x.target) })),
    };
    try {
      await api(id ? `/lessons/${id}` : '/lessons', { method: id ? 'PUT' : 'POST', body: payload });
      location.hash = '#/lessons';
    } catch (ex) {
      showErr(ex.message);
      save.disabled = false;
    }
  });

  const slot = $('#delete-slot');
  if (slot) {
    const idle = slot.innerHTML;
    slot.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'delete') {
        slot.innerHTML = `<span class="confirm" role="alertdialog" aria-label="Confirm delete">Delete this lesson?
          <button type="button" class="btn btn-danger" id="confirm-delete">Yes, delete</button>
          <button type="button" class="btn" id="cancel-delete">Keep it</button></span>`;
        slot.querySelector('#cancel-delete').focus();
      } else if (b.id === 'cancel-delete') {
        slot.innerHTML = idle;
      } else if (b.id === 'confirm-delete') {
        b.disabled = true;
        try {
          await api(`/lessons/${id}`, { method: 'DELETE' });
          location.hash = '#/lessons';
        } catch (ex) {
          showErr(ex.message);
          slot.innerHTML = idle;
        }
      }
    });
  }

  paintSongs();
  paintPicks();
  paintExercises();
}
