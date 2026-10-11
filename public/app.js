// Woodshed front end: hash-routed vanilla JS, no build step.
import * as alphaTab from '/vendor/alphatab/alphaTab.mjs';

const view = document.getElementById('view');
const STATUSES = ['learning', 'practicing', 'comfortable'];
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

// ---------------------------------------------------------------- utilities

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    ...opts,
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

function relTime(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

// Every view registers teardown work here (alphaTab instances, metronome, listeners).
let teardown = [];
function onLeave(fn) {
  teardown.push(fn);
}

// ---------------------------------------------------------------- renderers

/** Turns alphaTab's nested parse errors into "Line 3, col 13: …" messages a person can act on. */
function describeTabError(e) {
  const lines = [];
  for (let err = e, depth = 0; err && depth < 5; err = err.inner ?? err.cause, depth++) {
    for (const bag of [err.lexerDiagnostics, err.parserDiagnostics, err.semanticDiagnostics]) {
      for (const d of bag?.errors ?? []) {
        lines.push(d.start ? `Line ${d.start.line}, col ${d.start.col}: ${d.message}` : d.message);
      }
    }
  }
  return lines.length ? lines.join('\n') : (e?.message ?? String(e));
}

/** Renders alphaTex into `el`. Returns the AlphaTabApi so callers can drive playback. */
function renderTab(el, tex, { player = false, profile = 'Tab', onError, onRendered } = {}) {
  const at = new alphaTab.AlphaTabApi(el, {
    core: { fontDirectory: '/vendor/alphatab/font/' },
    display: {
      staveProfile: profile,
      scale: window.innerWidth < 560 ? 0.85 : 1,
    },
    player: {
      playerMode: player ? alphaTab.PlayerMode.EnabledSynthesizer : alphaTab.PlayerMode.Disabled,
      soundFont: '/vendor/alphatab/soundfont/sonivox.sf2',
      enableCursor: true,
      enableAnimatedBeatCursor: true,
      // alphaTab's own auto-scroll jumps the page on load and fights the sticky
      // header, so songView follows the cursor itself while playing.
      scrollMode: alphaTab.ScrollMode.Off,
    },
  });
  at.error.on((e) => onError?.(describeTabError(e)));
  at.renderFinished.on(() => onRendered?.());
  try {
    at.tex(tex);
  } catch (e) {
    onError?.(describeTabError(e));
  }
  onLeave(() => at.destroy());
  return at;
}

/** Renders ChordPro into `el`, transposed by `semitones`. Returns the chords used. */
function renderChordPro(el, text, semitones = 0) {
  const CSJ = window.ChordSheetJS;
  let song = new CSJ.ChordProParser().parse(text);
  if (semitones) song = song.transpose(semitones);
  el.innerHTML = new CSJ.HtmlDivFormatter().format(song);
  return song.getChords();
}

// Small Web Audio metronome for chord sheets (alphaTab has its own for tabs).
class Metronome {
  constructor() {
    this.ctx = null;
    this.timer = null;
    this.bpm = 80;
    this.beat = 0;
  }
  get running() {
    return this.timer !== null;
  }
  start(bpm) {
    this.bpm = bpm;
    this.ctx ??= new AudioContext();
    this.ctx.resume();
    this.beat = 0;
    this.next = this.ctx.currentTime + 0.05;
    this.timer = setInterval(() => this.#schedule(), 25);
  }
  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
  #schedule() {
    while (this.next < this.ctx.currentTime + 0.1) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.frequency.value = this.beat % 4 === 0 ? 1500 : 1000;
      gain.gain.setValueAtTime(0.5, this.next);
      gain.gain.exponentialRampToValueAtTime(0.001, this.next + 0.05);
      osc.connect(gain).connect(this.ctx.destination);
      osc.start(this.next);
      osc.stop(this.next + 0.06);
      this.next += 60 / this.bpm;
      this.beat++;
    }
  }
}

function powerChordName(rootString, fret) {
  const pitch = (OPEN_STRING_PITCH[rootString] + fret) % 12;
  return `${NOTE_NAMES[pitch]}5`;
}

// ---------------------------------------------------------------- views

async function libraryView() {
  view.className = '';
  const el = h(`
    <section>
      <div class="toolbar">
        <input type="search" placeholder="Search songs, artists, notes…" aria-label="Search" id="q">
        <div class="filters" role="group" aria-label="Filter by status">
          <button class="btn on" data-filter="">All</button>
          ${STATUSES.map((s) => `<button class="btn" data-filter="${s}">${s[0].toUpperCase() + s.slice(1)}</button>`).join('')}
        </div>
      </div>
      <ul class="song-list" id="list"></ul>
    </section>`);
  view.replaceChildren(el);

  let songs = [];
  let filter = sessionStorage.getItem('woodshed.filter') ?? '';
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
          <span class="tag status-${s.status}">${s.status}</span>
          <span class="tag">${s.format === 'alphatex' ? 'tab' : 'chords'}</span>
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

async function songView(id) {
  view.className = '';
  const song = await api(`/songs/${id}`);
  document.title = `${song.title} · Woodshed`;
  const isTab = song.format === 'alphatex';

  const el = h(`
    <section>
      <div class="song-head">
        <div>
          <h1>${esc(song.title)}</h1>
          <div class="sub">${esc(song.artist || '—')} · <span class="tag status-${song.status}">${song.status}</span></div>
        </div>
        <div class="actions">
          <a class="btn" href="#/">Library</a>
          <a class="btn" href="#/song/${song.id}/edit">Edit</a>
        </div>
      </div>
      <div class="controls" id="controls"></div>
      ${song.notes ? `<div class="notes">${esc(song.notes)}</div>` : ''}
      <div class="render-error" id="err" hidden></div>
      <div class="chords-used" id="chords" hidden></div>
      <div class="paper"><div id="sheet" class="${isTab ? '' : 'chord-sheet'}"></div></div>
    </section>`);
  view.replaceChildren(el);

  const controls = el.querySelector('#controls');
  const sheet = el.querySelector('#sheet');
  const err = el.querySelector('#err');
  const showErr = (m) => {
    err.textContent = m;
    err.hidden = !m;
  };

  if (isTab) {
    const baseBpm = song.bpm ?? 80;
    controls.innerHTML = `
      <button class="btn btn-accent play-btn" id="play" disabled>Loading…</button>
      <button class="btn" id="stop" disabled>Stop</button>
      <span class="sep"></span>
      <div class="group">
        <label for="speed" style="margin:0">Speed</label>
        <input type="range" id="speed" min="25" max="125" step="5" value="100">
        <span class="readout" id="speed-val">100%</span>
      </div>
      <span class="sep"></span>
      <button class="btn" id="metro" aria-pressed="false">Metronome</button>
      <button class="btn" id="countin" aria-pressed="false">Count-in</button>
      <button class="btn" id="loop" aria-pressed="false">Loop</button>
      <button class="btn" id="notation" aria-pressed="false">+ Notation</button>`;

    let at;
    const mount = (profile) => {
      at = renderTab(sheet, song.body, {
        player: true,
        profile,
        onError: showErr,
      });
      at.playerReady.on(() => {
        play.disabled = false;
        stop.disabled = false;
        play.textContent = 'Play';
      });
      at.playerStateChanged.on((e) => {
        const playing = e.state === alphaTab.synth.PlayerState.Playing;
        play.textContent = playing ? 'Pause' : 'Play';
        if (playing) follow.start();
        else follow.stop();
      });
      applyToggles();
    };

    // Keep the playing line in view: when the cursor leaves the visible band,
    // scroll so it sits just under the sticky header.
    const follow = {
      timer: null,
      start() {
        this.stop();
        this.timer = setInterval(() => {
          const bar = sheet.querySelector('.at-cursor-bar');
          if (!bar) return;
          const r = bar.getBoundingClientRect();
          const top = document.querySelector('.topbar').offsetHeight + 12;
          if (r.top < top || r.bottom > window.innerHeight - 24) {
            window.scrollTo({ top: window.scrollY + r.top - top, behavior: 'smooth' });
          }
        }, 250);
      },
      stop() {
        clearInterval(this.timer);
        this.timer = null;
      },
    };
    onLeave(() => follow.stop());

    const $ = (s) => controls.querySelector(s);
    const play = $('#play');
    const stop = $('#stop');
    const speed = $('#speed');
    const toggles = { metro: false, countin: false, loop: false };
    const applyToggles = () => {
      at.playbackSpeed = Number(speed.value) / 100;
      at.metronomeVolume = toggles.metro ? 1 : 0;
      at.countInVolume = toggles.countin ? 1 : 0;
      at.isLooping = toggles.loop;
    };

    play.addEventListener('click', () => at.playPause());
    stop.addEventListener('click', () => at.stop());
    speed.addEventListener('input', () => {
      const pct = Number(speed.value);
      $('#speed-val').textContent = `${pct}%`;
      $('#speed-val').title = `${Math.round((baseBpm * pct) / 100)} bpm`;
      at.playbackSpeed = pct / 100;
    });
    for (const key of Object.keys(toggles)) {
      const b = $(`#${key}`);
      b.addEventListener('click', () => {
        toggles[key] = !toggles[key];
        b.classList.toggle('on', toggles[key]);
        b.setAttribute('aria-pressed', toggles[key]);
        applyToggles();
      });
    }
    const notation = $('#notation');
    notation.addEventListener('click', () => {
      const on = notation.getAttribute('aria-pressed') !== 'true';
      notation.setAttribute('aria-pressed', on);
      notation.classList.toggle('on', on);
      at.destroy(); // its queued teardown call later is a harmless no-op
      play.disabled = stop.disabled = true;
      play.textContent = 'Loading…';
      mount(on ? 'ScoreTab' : 'Tab');
    });
    mount('Tab');
  } else {
    let shift = 0;
    const metro = new Metronome();
    onLeave(() => metro.stop());
    controls.innerHTML = `
      <div class="group">
        <button class="btn" id="down" aria-label="Transpose down">−</button>
        <span class="readout" id="shift">Key ±0</span>
        <button class="btn" id="up" aria-label="Transpose up">+</button>
      </div>
      <span class="sep"></span>
      <button class="btn" id="metro" aria-pressed="false">Metronome</button>
      <div class="group">
        <input type="range" id="bpm" min="40" max="200" step="1" value="${song.bpm ?? 80}" aria-label="Tempo">
        <span class="readout" id="bpm-val">${song.bpm ?? 80} bpm</span>
      </div>`;
    const chips = el.querySelector('#chords');
    const draw = () => {
      try {
        const chords = renderChordPro(sheet, song.body, shift);
        chips.hidden = !chords.length;
        chips.innerHTML = chords.map((c) => `<span class="chip">${esc(c)}</span>`).join('');
        showErr('');
      } catch (e) {
        showErr(e.message);
      }
      controls.querySelector('#shift').textContent = `Key ${shift >= 0 ? '+' : '−'}${Math.abs(shift)}`;
    };
    controls.querySelector('#down').addEventListener('click', () => { shift--; draw(); });
    controls.querySelector('#up').addEventListener('click', () => { shift++; draw(); });
    const bpm = controls.querySelector('#bpm');
    const mBtn = controls.querySelector('#metro');
    bpm.addEventListener('input', () => {
      controls.querySelector('#bpm-val').textContent = `${bpm.value} bpm`;
      if (metro.running) metro.bpm = Number(bpm.value);
    });
    mBtn.addEventListener('click', () => {
      if (metro.running) metro.stop();
      else metro.start(Number(bpm.value));
      mBtn.classList.toggle('on', metro.running);
      mBtn.setAttribute('aria-pressed', metro.running);
    });
    draw();
  }
}

async function editView(id) {
  view.className = 'wide';
  const song = id
    ? await api(`/songs/${id}`)
    : { title: '', artist: '', format: 'alphatex', body: TEMPLATES.alphatex, bpm: 80, status: 'learning', notes: '' };
  document.title = `${id ? 'Edit' : 'New'} · Woodshed`;

  const el = h(`
    <section class="editor">
      <form id="form" novalidate>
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
              ${STATUSES.map((s) => `<option value="${s}"${song.status === s ? ' selected' : ''}>${s}</option>`).join('')}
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
            <a class="btn" href="${id ? `#/song/${id}` : '#/'}" id="cancel">Cancel</a>
          </div>
          ${id ? '<button type="button" class="btn btn-danger" id="delete">Delete</button>' : ''}
        </div>
      </form>
      <div class="preview-pane">
        <label>Preview</label>
        <div class="render-error" id="err" hidden></div>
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

  let dirty = false;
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
    if (format.value === 'alphatex') {
      preview.className = '';
      if (!at) {
        preview.innerHTML = '';
        at = renderTab(preview, body.value, { onError: showErr, onRendered: () => showErr('') });
      } else {
        showErr('');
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
  if (!id) el.querySelector('#title').focus({ preventScroll: true });
}

// ---------------------------------------------------------------- router

async function route() {
  for (const fn of teardown.splice(0)) {
    try {
      fn();
    } catch {
      /* already destroyed */
    }
  }
  document.title = 'Woodshed';
  window.scrollTo(0, 0);
  const hash = location.hash.replace(/^#/, '') || '/';
  let m;
  try {
    if (hash === '/') await libraryView();
    else if (hash === '/new') await editView(null);
    else if ((m = hash.match(/^\/song\/(\d+)$/))) await songView(Number(m[1]));
    else if ((m = hash.match(/^\/song\/(\d+)\/edit$/))) await editView(Number(m[1]));
    else view.innerHTML = '<p class="empty">Page not found. <a href="#/">Back to the library</a></p>';
  } catch (e) {
    view.innerHTML = `<p class="empty">${esc(e.message)}<br><a href="#/">Back to the library</a></p>`;
  }
}

window.addEventListener('hashchange', route);
// ChordSheetJS is a classic deferred script; make sure it's there before first render.
if (window.ChordSheetJS) route();
else window.addEventListener('DOMContentLoaded', route, { once: true });
