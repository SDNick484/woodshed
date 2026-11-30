// Library page: search and status filters.
import { esc, h, debounce, api, relTime } from '/lib.js';
import { STATUSES, STATUS_LABELS } from '/model.js';

export default async function libraryView(view) {
  view.className = '';
  const el = h(`
    <section>
      <div class="toolbar">
        <input type="search" placeholder="Search songs, artists, notes…" aria-label="Search" id="q">
        <div class="filters" role="group" aria-label="Filter by status">
          <button class="btn on" data-filter="">All</button>
          ${STATUSES.map((s) => `<button class="btn" data-filter="${s}">${STATUS_LABELS[s]}</button>`).join('')}
        </div>
      </div>
      <ul class="song-list" id="list"></ul>
    </section>`);
  view.replaceChildren(el);

  let songs = [];
  let filter = sessionStorage.getItem('woodshed.filter') ?? '';
  if (!STATUSES.includes(filter)) filter = ''; // e.g. a status from before v2
  const list = el.querySelector('#list');
  const q = el.querySelector('#q');
  q.value = sessionStorage.getItem('woodshed.q') ?? '';

  const paint = () => {
    el.querySelectorAll('[data-filter]').forEach((b) => b.classList.toggle('on', b.dataset.filter === filter));
    const shown = filter ? songs.filter((s) => s.status === filter) : songs;
    if (!shown.length) {
      list.innerHTML = `<li class="empty">${songs.length ? 'Nothing with that status yet.' : 'No songs yet. Tap <b>+ New</b> to add one.'}</li>`;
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
          ${s.has_body ? `<span class="tag">${s.format === 'alphatex' ? 'tab' : 'chords'}</span>` : ''}
        </span>
      </a></li>`
      )
      .join('');
  };

  const load = async () => {
    sessionStorage.setItem('woodshed.q', q.value);
    songs = await api(`/songs?q=${encodeURIComponent(q.value)}`);
    paint();
  };

  q.addEventListener('input', debounce(load, 200));
  el.querySelectorAll('[data-filter]').forEach((b) =>
    b.addEventListener('click', () => {
      filter = b.dataset.filter;
      sessionStorage.setItem('woodshed.filter', filter);
      paint();
    })
  );
  await load();
}
