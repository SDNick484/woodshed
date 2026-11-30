// Library page: search, status chips, track and style filters, sorted by status then title.
import { esc, h, debounce, api, relTime, useStyles } from '/lib.js';
import { STATUSES, STATUS_LABELS, STATUS_ORDER } from '/model.js';

const KEYS = { q: 'woodshed.q', status: 'woodshed.filter', track: 'woodshed.track', style: 'woodshed.style' };

const read = (key) => {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};
const write = (key, value) => {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    /* private mode: the filter just won't survive a reload */
  }
};

const rank = (status) => {
  const i = STATUS_ORDER.indexOf(status);
  return i === -1 ? STATUS_ORDER.length : i;
};

/** Library order: Learning, Bring to lesson, Queued, Playable, Mastered; then title. */
const sortSongs = (songs) =>
  [...songs].sort(
    (a, b) =>
      rank(a.status) - rank(b.status) ||
      a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) ||
      a.id - b.id
  );

const options = (all, values, selected) =>
  `<option value="">${all}</option>` +
  values.map((v) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(v)}</option>`).join('');

export default async function libraryView(view) {
  view.className = '';
  await useStyles('/views/library.css');
  const tags = await api('/tags').catch(() => ({ tracks: [], styles: [] }));
  const el = h(`
    <section>
      <div class="toolbar">
        <input type="search" placeholder="Search songs, artists, notes…" aria-label="Search" id="q">
        <div class="filters" role="group" aria-label="Filter by status">
          <button class="btn on" data-filter="">All</button>
          ${STATUSES.map((s) => `<button class="btn" data-filter="${s}">${STATUS_LABELS[s]}</button>`).join('')}
        </div>
        <div class="tag-filters">
          <select id="track" aria-label="Filter by track"></select>
          <select id="style" aria-label="Filter by style"></select>
        </div>
      </div>
      <ul class="song-list" id="list"></ul>
    </section>`);
  view.replaceChildren(el);

  let songs = [];
  let filter = read(KEYS.status);
  if (!STATUSES.includes(filter)) filter = ''; // e.g. a status from before v2
  let track = read(KEYS.track);
  let style = read(KEYS.style);
  // A saved tag that no song uses any more would hide everything with no way to see why.
  if (!tags.tracks.includes(track)) track = '';
  if (!tags.styles.includes(style)) style = '';

  const list = el.querySelector('#list');
  const q = el.querySelector('#q');
  const trackSel = el.querySelector('#track');
  const styleSel = el.querySelector('#style');
  q.value = read(KEYS.q);
  trackSel.innerHTML = options('All tracks', tags.tracks, track);
  styleSel.innerHTML = options('All styles', tags.styles, style);

  const has = (list, tag) => list.some((t) => t.toLowerCase() === tag.toLowerCase());

  const paint = () => {
    el.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('on', b.dataset.filter === filter));
    const shown = sortSongs(
      songs.filter(
        (s) => (!filter || s.status === filter) && (!track || has(s.tracks, track)) && (!style || has(s.styles, style))
      )
    );
    if (!shown.length) {
      list.innerHTML = `<li class="empty">${
        songs.length ? 'Nothing matches those filters.' : 'No songs yet. Tap <b>+ New</b> to add one.'
      }</li>`;
      return;
    }
    list.innerHTML = shown
      .map(
        (s) => `
      <li><a href="#/song/${s.id}" data-status="${s.status}">
        <span class="song-title">${esc(s.title)}</span>
        <span class="song-meta">${esc(s.artist || '—')}${s.bpm ? ` · ${s.bpm} bpm` : ''} · ${relTime(s.updated_at)}</span>
        <span class="song-tags">
          <span class="tag status-${s.status}">${esc(STATUS_LABELS[s.status] ?? s.status)}</span>
          ${s.has_tab ? '<span class="tag">tab</span>' : ''}${s.has_sheet ? '<span class="tag">chords</span>' : ''}
        </span>
        ${
          s.tracks.length || s.styles.length
            ? `<span class="song-labels">${[
                ...s.tracks.map((t) => `<span class="tag track">${esc(t)}</span>`),
                ...s.styles.map((t) => `<span class="tag style">${esc(t)}</span>`),
              ].join('')}</span>`
            : ''
        }
      </a></li>`
      )
      .join('');
  };

  const load = async () => {
    write(KEYS.q, q.value);
    songs = await api(`/songs?q=${encodeURIComponent(q.value)}`);
    paint();
  };

  q.addEventListener('input', debounce(load, 200));
  el.querySelectorAll('[data-filter]').forEach((b) =>
    b.addEventListener('click', () => {
      filter = b.dataset.filter;
      write(KEYS.status, filter);
      paint();
    })
  );
  trackSel.addEventListener('change', () => {
    track = trackSel.value;
    write(KEYS.track, track);
    paint();
  });
  styleSel.addEventListener('change', () => {
    style = styleSel.value;
    write(KEYS.style, style);
    paint();
  });
  await load();
}
