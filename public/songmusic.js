// A song's music, wherever it is shown: the song page and the Practice page's Song work
// block. A song has a tab (alphaTex), a chord sheet (ChordPro), both or neither; with both,
// a Tab / Chords switch picks one, opening on the tab. Also the renderers the editor shares.
import * as alphaTab from '/vendor/alphatab/alphaTab.mjs';
import { esc, onLeave } from '/lib.js';
import { texErrors, barWarnings } from '/tabcheck.js';
import { songChordStrip } from '/fretpage.js';
import { transposeChordName, spellingForTranspose } from '/chords.js';
import { Metronome } from '/metronome.js';
import { songParts } from '/model.js';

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
      // header, so mountMusic follows the cursor itself while playing.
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

export function photoBox(name, { open = false, label = 'Original photo' } = {}) {
  if (!name) return '';
  const src = `/api/photos/${encodeURIComponent(name)}`;
  return `<details class="photo-box"${open ? ' open' : ''}>
      <summary>${esc(label)}</summary>
      <a href="${src}" target="_blank" rel="noopener"><img src="${src}" alt="Photo of the original page" loading="lazy"></a>
    </details>`;
}

const PART_LABELS = { tab: 'Tab', sheet: 'Chords' };

/**
 * Shows `song`'s music in `container`: the Tab / Chords switch (only with both parts), the
 * chord diagrams, the part's controls, an error box, the music, and the part's original photo.
 * A song with no music renders nothing; callers show their own empty state.
 * `compact` (the Song work block) trims the controls to fit beside the routine.
 * Returns { destroy() }, which stops playback and frees the player; calling it twice is fine.
 * @param {HTMLElement} container
 * @param {object} song  a full song from GET /api/songs/:id
 * @param {{ compact?: boolean }} [opts]
 */
export function mountMusic(container, song, { compact = false } = {}) {
  const parts = songParts(song);
  let stopPart = null;
  let destroyed = false;
  if (!parts.length) {
    container.replaceChildren();
    return { destroy() {} };
  }
  container.innerHTML = `
    ${parts.length > 1
      ? `<div class="part-switch" role="group" aria-label="Show">${parts
          .map((p) => `<button type="button" class="btn" data-part="${p}" aria-pressed="false">${PART_LABELS[p]}</button>`)
          .join('')}</div>`
      : ''}
    <div class="chords-used song-chords" data-m="chords" hidden></div>
    <div class="controls" data-m="controls"></div>
    <div class="render-error" data-m="err" hidden></div>
    <div class="paper"><div data-m="music"></div></div>
    <div data-m="photo"></div>`;
  const $ = (name) => container.querySelector(`[data-m=${name}]`);
  const err = $('err');
  const showErr = (m) => {
    err.textContent = m;
    err.hidden = !m;
  };
  const showChords = (names) => {
    $('chords').hidden = !names.length;
    $('chords').innerHTML = songChordStrip(names);
  };

  function show(part) {
    stopPart?.();
    stopPart = null;
    container.querySelectorAll('[data-part]').forEach((b) => {
      const on = b.dataset.part === part;
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('on', on);
    });
    showErr('');
    $('photo').innerHTML = photoBox(song[`${part}_photo`]);
    // A fresh element per part: alphaTab leaves its own markup and listeners behind.
    const music = document.createElement('div');
    $('music').replaceWith(music);
    music.dataset.m = 'music';
    stopPart = part === 'tab' ? mountTab(music) : mountSheet(music);
  }

  function mountTab(music) {
    showChords(song.chords ?? []);
    const baseBpm = song.bpm ?? 80;
    const controls = $('controls');
    controls.innerHTML = `
      <button class="btn btn-accent play-btn" data-c="play" disabled>Loading…</button>
      <button class="btn" data-c="stop" disabled>Stop</button>
      <span class="sep"></span>
      <div class="group">
        <label for="m-speed" style="margin:0">Speed</label>
        <input type="range" id="m-speed" data-c="speed" min="25" max="125" step="5" value="100">
        <span class="readout" data-c="speed-val">100%</span>
      </div>
      <span class="sep"></span>
      ${compact ? '' : '<button class="btn" data-c="metro" aria-pressed="false">Metronome</button>'}
      <button class="btn" data-c="countin" aria-pressed="false">Count-in</button>
      <button class="btn" data-c="loop" aria-pressed="false">Loop</button>
      ${compact ? '' : '<button class="btn" data-c="notation" aria-pressed="false">+ Notation</button>'}`;
    const c = (name) => controls.querySelector(`[data-c=${name}]`);
    const play = c('play');
    const stop = c('stop');
    const speed = c('speed');
    const toggles = { metro: false, countin: false, loop: false };

    // Keep the playing line in view: when the cursor leaves the visible band,
    // scroll so it sits just under the sticky header.
    let followTimer = null;
    const followStop = () => {
      clearInterval(followTimer);
      followTimer = null;
    };
    const followStart = () => {
      followStop();
      followTimer = setInterval(() => {
        const bar = music.querySelector('.at-cursor-bar');
        if (!bar) return;
        const r = bar.getBoundingClientRect();
        const top = (document.querySelector('.topbar')?.offsetHeight ?? 0) + 12;
        if (r.top < top || r.bottom > window.innerHeight - 24) {
          window.scrollTo({ top: window.scrollY + r.top - top, behavior: 'smooth' });
        }
      }, 250);
    };

    let at = null;
    const applyToggles = () => {
      at.playbackSpeed = Number(speed.value) / 100;
      at.metronomeVolume = toggles.metro ? 1 : 0;
      at.countInVolume = toggles.countin ? 1 : 0;
      at.isLooping = toggles.loop;
    };
    const mount = (profile) => {
      at = renderTab(music, song.tab, { player: true, profile, onError: showErr });
      at.playerReady.on(() => {
        play.disabled = false;
        stop.disabled = false;
        play.textContent = 'Play';
      });
      at.playerStateChanged.on((e) => {
        const playing = e.state === alphaTab.synth.PlayerState.Playing;
        play.textContent = playing ? 'Pause' : 'Play';
        if (playing) followStart();
        else followStop();
      });
      applyToggles();
    };
    const unmount = () => {
      followStop();
      try {
        at?.stop();
      } catch {
        /* not ready yet */
      }
      at?.destroy(); // renderTab's queued teardown call later is a harmless no-op
      at = null;
    };

    play.addEventListener('click', () => at?.playPause());
    stop.addEventListener('click', () => at?.stop());
    speed.addEventListener('input', () => {
      const pct = Number(speed.value);
      c('speed-val').textContent = `${pct}%`;
      c('speed-val').title = `${Math.round((baseBpm * pct) / 100)} bpm`;
      if (at) at.playbackSpeed = pct / 100;
    });
    for (const key of Object.keys(toggles)) {
      const b = c(key);
      if (!b) continue;
      b.addEventListener('click', () => {
        toggles[key] = !toggles[key];
        b.classList.toggle('on', toggles[key]);
        b.setAttribute('aria-pressed', toggles[key]);
        if (at) applyToggles();
      });
    }
    const notation = c('notation');
    notation?.addEventListener('click', () => {
      const on = notation.getAttribute('aria-pressed') !== 'true';
      notation.setAttribute('aria-pressed', on);
      notation.classList.toggle('on', on);
      unmount();
      play.disabled = stop.disabled = true;
      play.textContent = 'Loading…';
      mount(on ? 'ScoreTab' : 'Tab');
    });
    mount('Tab');
    return unmount;
  }

  function mountSheet(music) {
    music.className = 'chord-sheet';
    let shift = 0;
    const metro = compact ? null : new Metronome();
    const controls = $('controls');
    controls.innerHTML = `
      <div class="group">
        <button class="btn" data-c="down" aria-label="Transpose down">−</button>
        <span class="readout" data-c="shift">Key ±0</span>
        <button class="btn" data-c="up" aria-label="Transpose up">+</button>
      </div>
      ${compact
        ? ''
        : `<span class="sep"></span>
      <button class="btn" data-c="metro" aria-pressed="false">Metronome</button>
      <div class="group">
        <input type="range" data-c="bpm" min="40" max="200" step="1" value="${esc(song.bpm ?? 80)}" aria-label="Tempo">
        <span class="readout" data-c="bpm-val">${esc(song.bpm ?? 80)} bpm</span>
      </div>`}`;
    const c = (name) => controls.querySelector(`[data-c=${name}]`);
    const draw = () => {
      try {
        // The sheet's own chords follow the transpose; a sheet with none falls back to the chords saved on the song.
        const rendered = renderChordPro(music, song.sheet, shift);
        showChords(rendered.length ? rendered : (song.chords ?? []));
        showErr('');
      } catch (e) {
        showErr(e.message);
      }
      c('shift').textContent = `Key ${shift >= 0 ? '+' : '−'}${Math.abs(shift)}`;
    };
    c('down').addEventListener('click', () => {
      shift--;
      draw();
    });
    c('up').addEventListener('click', () => {
      shift++;
      draw();
    });
    if (metro) {
      const bpm = c('bpm');
      const mBtn = c('metro');
      bpm.addEventListener('input', () => {
        c('bpm-val').textContent = `${bpm.value} bpm`;
        if (metro.running) metro.bpm = Number(bpm.value);
      });
      mBtn.addEventListener('click', () => {
        if (metro.running) metro.stop();
        else metro.start(Number(bpm.value));
        mBtn.classList.toggle('on', metro.running);
        mBtn.setAttribute('aria-pressed', metro.running);
      });
    }
    draw();
    return () => metro?.stop();
  }

  container.querySelectorAll('[data-part]').forEach((b) =>
    b.addEventListener('click', () => {
      if (!destroyed && b.getAttribute('aria-pressed') !== 'true') show(b.dataset.part);
    })
  );
  show(parts[0]);

  return {
    destroy() {
      destroyed = true;
      stopPart?.();
      stopPart = null;
    },
  };
}
