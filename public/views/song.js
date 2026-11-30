// Song page: header, status, links, notes, then the song's music (songmusic.js).
import { esc, h, api, onLeave, useStyles } from '/lib.js';
import { mountMusic, photoBox } from '/songmusic.js';
import { songChordStrip } from '/fretpage.js';
import { STATUSES, STATUS_LABELS, songParts, orphanPhotos } from '/model.js';
import { findTabUrl } from '/tablink.js';

const tagChips = (song) =>
  [
    ...song.tracks.map((t) => `<span class="tag track">${esc(t)}</span>`),
    ...song.styles.map((t) => `<span class="tag style">${esc(t)}</span>`),
  ].join('');

export async function songView(view, id) {
  view.className = '';
  const [song] = await Promise.all([api(`/songs/${id}`), useStyles('/views/library.css')]);
  document.title = `${song.title} · Woodshed`;
  const hasMusic = songParts(song).length > 0;
  const scanLink = `<a class="btn" href="#/song/${song.id}/scan" data-scan hidden>Scan a page</a>`;
  // A part cleared after a scan keeps its photo (spec 4.2); show it on its own.
  const PHOTO_LABELS = { tab: 'Original photo (tab)', sheet: 'Original photo (chord sheet)' };
  const orphans = orphanPhotos(song)
    .map(({ part, name }) => photoBox(name, { label: PHOTO_LABELS[part] }))
    .join('');

  const el = h(`
    <section>
      <div class="song-head">
        <div>
          <h1>${esc(song.title)}</h1>
          <div class="sub">${esc(song.artist || '—')} · <span class="tag status-${song.status}" id="status-tag">${esc(STATUS_LABELS[song.status] ?? song.status)}</span></div>
          ${song.tracks.length || song.styles.length ? `<div class="song-tags-row">${tagChips(song)}</div>` : ''}
        </div>
        <div class="actions">
          <a class="btn" href="#/">Library</a>
          <a class="btn" href="#/song/${song.id}/edit">Edit</a>
        </div>
      </div>
      <div class="status-bar" role="group" aria-label="Set status">
        <span class="label">Status</span>
        ${STATUSES.map((s) => `<button class="btn${s === song.status ? ' on' : ''}" data-status-btn="${s}" aria-pressed="${s === song.status}">${STATUS_LABELS[s]}</button>`).join('')}
      </div>
      <p class="form-error" id="status-err" hidden></p>
      <div class="tab-links">
        ${song.tab_url
          ? `<a class="btn" href="${esc(song.tab_url)}" target="_blank" rel="noopener">Open tab</a>`
          : `<a class="btn" href="${esc(findTabUrl(song.title, song.artist))}" target="_blank" rel="noopener">Find tab</a>`}
        ${hasMusic ? scanLink : ''}
      </div>
      ${song.notes ? `<div class="notes">${esc(song.notes)}</div>` : ''}
      ${hasMusic
        ? `<div id="music"></div>${orphans}`
        : `<div class="chords-used song-chords"${song.chords.length ? '' : ' hidden'}>${songChordStrip(song.chords)}</div>
           <p class="empty">No tab or chord sheet in Woodshed yet. <a href="#/song/${song.id}/edit">Add one</a></p>
           <div class="tab-links empty-actions">${scanLink}</div>
           ${orphans}`}
    </section>`);
  view.replaceChildren(el);

  // Quick status buttons: PUT the whole song with the new status.
  const statusErr = el.querySelector('#status-err');
  el.querySelectorAll('[data-status-btn]').forEach((b) =>
    b.addEventListener('click', async () => {
      const status = b.dataset.statusBtn;
      if (status === song.status) return;
      const buttons = [...el.querySelectorAll('[data-status-btn]')];
      buttons.forEach((x) => (x.disabled = true));
      try {
        const saved = await api(`/songs/${id}`, { method: 'PUT', body: { ...song, status } });
        song.status = saved.status;
        statusErr.hidden = true;
        const tag = el.querySelector('#status-tag');
        tag.className = `tag status-${song.status}`;
        tag.textContent = STATUS_LABELS[song.status] ?? song.status;
      } catch (ex) {
        statusErr.textContent = ex.message;
        statusErr.hidden = false;
      } finally {
        buttons.forEach((x) => {
          x.disabled = false;
          x.classList.toggle('on', x.dataset.statusBtn === song.status);
          x.setAttribute('aria-pressed', x.dataset.statusBtn === song.status);
        });
      }
    })
  );

  // Scanning needs an API key on the server, like the top bar's Scan button.
  api('/config')
    .then((cfg) => el.querySelectorAll('[data-scan]').forEach((a) => (a.hidden = !cfg.scan)))
    .catch(() => {});

  if (hasMusic) {
    const music = mountMusic(el.querySelector('#music'), song);
    onLeave(() => music.destroy());
  }
}
