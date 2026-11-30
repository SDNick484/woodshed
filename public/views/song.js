// Song page: the tab player or chord sheet, plus the renderers the editor shares.
import * as alphaTab from '/vendor/alphatab/alphaTab.mjs';
import { esc, h, api, onLeave } from '/lib.js';
import { texErrors, barWarnings } from '/tabcheck.js';
import { songChordStrip } from '/fretpage.js';
import { transposeChordName, spellingForTranspose } from '/chords.js';
import { Metronome } from '/metronome.js';
import { STATUS_LABELS } from '/model.js';

export const describeTabError = (e) => texErrors(e).join('\n');

/** Renders alphaTex into `el`. Returns the AlphaTabApi so callers can drive playback. */
export function renderTab(el, tex, { player = false, profile = 'Tab', onError, onRendered, onWarnings } = {}) {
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
  at.scoreLoaded.on((score) => onWarnings?.(barWarnings(score)));
  try {
    at.tex(tex);
  } catch (e) {
    onError?.(describeTabError(e));
  }
  onLeave(() => at.destroy());
  return at;
}

/** Renders ChordPro into `el`, transposed by `semitones`. Returns the chords used. */
export function renderChordPro(el, text, semitones = 0) {
  const CSJ = window.ChordSheetJS;
  let song = new CSJ.ChordProParser().parse(text);
  if (semitones) {
    // Respell for the new key (Ab not G#, Fm not E#m) instead of ChordSheetJS's fixed accidental.
    const flats = spellingForTranspose(song.key ?? song.getChords()[0], semitones);
    song = song.mapItems((item) =>
      item instanceof CSJ.ChordLyricsPair && item.chords
        ? item.set({ chords: transposeChordName(item.chords, semitones, flats), chordObj: null })
        : item
    );
  }
  el.innerHTML = new CSJ.HtmlDivFormatter().format(song);
  return song.getChords();
}

export function photoBox(name, { open = false } = {}) {
  if (!name) return '';
  const src = `/api/photos/${encodeURIComponent(name)}`;
  return `<details class="photo-box"${open ? ' open' : ''}>
      <summary>Original photo</summary>
      <a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="Photo of the original page" loading="lazy"></a>
    </details>`;
}

export async function songView(view, id) {
  view.className = '';
  const song = await api(`/songs/${id}`);
  document.title = `${song.title} · Woodshed`;
  const isTab = song.format === 'alphatex';
  const hasBody = Boolean(song.body?.trim());

  const el = h(`
    <section>
      <div class="song-head">
        <div>
          <h1>${esc(song.title)}</h1>
          <div class="sub">${esc(song.artist || '—')} · <span class="tag status-${song.status}">${esc(STATUS_LABELS[song.status] ?? song.status)}</span></div>
        </div>
        <div class="actions">
          <a class="btn" href="#/">Library</a>
          <a class="btn" href="#/song/${song.id}/edit">Edit</a>
        </div>
      </div>
      <div class="controls" id="controls"></div>
      ${song.notes ? `<div class="notes">${esc(song.notes)}</div>` : ''}
      ${photoBox(song.photo)}
      <div class="render-error" id="err" hidden></div>
      <div class="chords-used" id="chords" hidden></div>
      ${hasBody
        ? `<div class="paper"><div id="sheet" class="${isTab ? '' : 'chord-sheet'}"></div></div>`
        : `<p class="empty">No tab or chord sheet in Woodshed yet. <a href="#/song/${song.id}/edit">Add one</a></p>`}
    </section>`);
  view.replaceChildren(el);
  if (!hasBody) return;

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
        chips.innerHTML = songChordStrip(chords);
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
