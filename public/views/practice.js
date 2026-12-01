// Practice page (#/practice): the daily routine timer, its four blocks, and the review screen
// that logs the session. #/practice/settings edits the template.
//
// The timing and everything else that can be pure lives in /routine.js and /practicelogic.js;
// this file only draws the page and wires the browser (storage, Web Audio, Wake Lock).
import { esc, h, api, onLeave, useStyles } from '/lib.js';
import { pairKey } from '/model.js';
import { parseChord } from '/chords.js';
import { start, pause, resume, skip, end, tick, view as runView } from '/routine.js';
import { Metronome, TapTempo, clampBpm } from '/metronome.js';
import { sessionForm, localDate } from '/sessionform.js';
import { findTabUrl } from '/tablink.js';
import { mountMusic } from '/songmusic.js';
import { songChordStrip } from '/fretpage.js';
import { SCAN_RETURN_KEY } from '/views/edit.js';
import { shortDate } from '/charts.js';
import {
  RUN_KEY,
  STRUM_KEY,
  DEFAULT_BLOCKS,
  KIND_LABELS,
  readJson,
  writeJson,
  removeKey,
  newPractice,
  restorePractice,
  fmtClock,
  isPauseKey,
  totalMinutes,
  pairSuggestions,
  lastBest,
  pairDiagrams,
  songWorkLayout,
  songGroups,
  exerciseBpm,
  reviewInitial,
  startChangeTest,
  changeTestStep,
  moveBlock,
  addBlock,
  removeBlock,
  missingKinds,
} from '/practicelogic.js';

const TICK_MS = 250;
const PROGRESS_WEEKS = 52; // enough history for "last time" on most pairs
const METRONOME_KINDS = new Set(['warmup', 'strumming']);

/** localStorage, or null where reading it throws (blocked site data, some private modes). */
function getStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export default async function practiceView(view, rest = '') {
  view.className = '';
  await useStyles('/views/practice.css');
  if (rest === '/settings') return settingsView(view);
  return routineView(view);
}

// ====================================================================== the routine

async function routineView(view) {
  document.title = 'Practice · Woodshed';
  const storage = getStorage();

  // The main element is a polite live region; the clock must not be read out every tick.
  const el = h(`<section class="pr" aria-live="off"><div class="pr-live" role="status"></div><div class="pr-body"></div></section>`);
  view.replaceChildren(el);
  const live = el.querySelector('.pr-live');
  const body = el.querySelector('.pr-body');
  const announce = (text) => {
    live.textContent = text;
  };

  // ------------------------------------------------------------------ data
  let template = null;
  let loadError = '';
  let exercises = []; // current exercises, with target_bpm and best_bpm
  let allExercises = [];
  let songs = [];
  let progressPairs = [];
  const [r, latest, s, p, ex, cfg] = await Promise.all([
    api('/routine').catch((e) => {
      loadError = e.message;
      return null;
    }),
    api('/lessons/latest').catch(() => null),
    api('/songs').catch(() => []),
    api(`/progress?weeks=${PROGRESS_WEEKS}`).catch(() => null),
    api('/exercises').catch(() => []),
    api('/config').catch(() => ({ scan: false })),
  ]);
  const canScan = Boolean(cfg?.scan);
  template = r?.blocks ?? null;
  exercises = latest?.current_exercises ?? [];
  songs = s;
  progressPairs = p?.pairs ?? [];
  allExercises = ex;
  const suggestions = pairSuggestions(songs, progressPairs);

  // ------------------------------------------------------------------ state
  let practice = restorePractice(readJson(storage, RUN_KEY));
  if (practice && !practice.run.started) practice = null;
  const strum = { pattern: '', bpm: null, ...(readJson(storage, STRUM_KEY) ?? {}) };
  let mode = null; // 'idle' | 'active' | 'review'
  let shown = 0; // index of the block whose panel is open
  let confirming = false; // the in-page "End now?" question
  let lastPhase = null; // change-test phase last drawn
  let music = null; // the Song work block's mounted music ({ destroy }), or null
  let musicToken = 0; // bumped on every song paint, so a slow fetch for an older pick is ignored

  /** Stops and frees the Song work block's player, if any. Never touches the routine. */
  function stopMusic() {
    musicToken++;
    music?.destroy();
    music = null;
  }
  const pairText = { a: practice?.test?.chord_a ?? '', b: practice?.test?.chord_b ?? '' }; // the pair typed in

  const save = () => writeJson(storage, RUN_KEY, practice);
  const clear = () => {
    removeKey(storage, RUN_KEY);
    practice = null;
  };

  // ------------------------------------------------------------------ audio and wake lock
  let ctx = null;
  function audio() {
    try {
      ctx ??= new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume?.();
    } catch {
      ctx = null;
    }
    return ctx;
  }
  // A reload has no user gesture, so the context may start suspended; any tap wakes it.
  const wake = () => ctx?.resume?.();
  el.addEventListener('pointerdown', wake);

  /** Two short rising tones, `delay` seconds from now. */
  function chime(delay = 0) {
    const c = audio();
    if (!c) return;
    const t0 = c.currentTime + 0.03 + delay;
    for (const [freq, off] of [
      [880, 0],
      [1318.5, 0.16],
    ]) {
      const osc = c.createOscillator();
      const g = c.createGain();
      const t = t0 + off;
      osc.frequency.value = freq;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.35, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
      osc.connect(g).connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.5);
    }
  }

  const metro = new Metronome();
  const tapper = new TapTempo();
  let bpm = clampBpm(strum.bpm ?? 80);
  metro.onBeat = (beat, accent, time) => {
    const dot = el.querySelector('.pr-beat');
    if (!dot || !ctx) return;
    const ms = Math.max(0, (time - ctx.currentTime) * 1000);
    setTimeout(() => {
      dot.classList.toggle('accent', accent);
      dot.classList.add('on');
      setTimeout(() => dot.classList.remove('on'), 90);
    }, ms);
  };
  function metroStart() {
    metro.ctx = audio() ?? metro.ctx;
    metro.start(bpm);
    paintMetro();
  }
  function metroStop() {
    metro.stop();
    paintMetro();
  }
  function setBpm(v, { fromStrum = shownKind() === 'strumming' } = {}) {
    bpm = clampBpm(v);
    metro.setBpm(bpm);
    if (fromStrum) {
      strum.bpm = bpm;
      writeJson(storage, STRUM_KEY, strum);
    }
    paintMetro();
  }

  let lock = null;
  let locking = false;
  async function lockScreen() {
    if (lock || locking || !navigator.wakeLock || document.visibilityState !== 'visible') return;
    locking = true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      // The browser releases it when the page is hidden; visibilitychange asks again.
      sentinel.addEventListener('release', () => {
        if (lock === sentinel) lock = null;
      });
      lock = sentinel;
      // Paused or ended while the request was in flight.
      if (!isRunning()) unlockScreen();
    } catch {
      lock = null; // battery saver, permissions policy, or not supported: the timer still works
    } finally {
      locking = false;
    }
  }
  function unlockScreen() {
    const l = lock;
    lock = null;
    l?.release?.().catch(() => {});
  }

  const isRunning = () => practice?.run.runningSince != null && !practice.run.finished;
  const shownKind = () => (mode === 'active' ? practice.run.blocks[shown]?.kind : null);

  // ------------------------------------------------------------------ the loop
  // Each step works out where the run is from the wall clock, so a slow or throttled
  // interval, a locked phone or a reload all land on the right block and second.
  function step() {
    if (mode !== 'active') return;
    const now = Date.now();
    const before = practice.run.index;
    const { run, events } = tick(practice.run, now);
    practice.run = run;
    let changed = events.length > 0;

    if (practice.test) {
      const t = changeTestStep(practice.test, now);
      if (t.ended) {
        practice.test = null;
        changed = true;
        chime();
        announce('Time. Enter the count.');
        askCount();
      } else {
        if (t.phase !== 'countin' && !practice.test.run) changed = true;
        practice.test = t.test;
      }
    }

    // One chime per block that ran out, spaced out so catch-up after sleep is countable.
    events.filter((e) => e.type === 'block-end').forEach((_, i) => chime(i * 0.7));
    if (changed) save();

    if (run.finished) {
      finish();
      return;
    }
    if (run.index !== before) onBlockChange(before);
    paintClock(now);
  }

  function onBlockChange(before) {
    const block = practice.run.blocks[practice.run.index];
    announce(`${block.label}, ${block.minutes} ${block.minutes === 1 ? 'minute' : 'minutes'}`);
    // The open panel follows the routine, unless it was showing another block on purpose or
    // a change test is running in it.
    const busy = practice.test && practice.run.blocks[shown]?.kind === 'changes';
    const follow = !busy && shown === before;
    if (follow) shown = practice.run.index;
    if (metro.running && !METRONOME_KINDS.has(block.kind)) metroStop();
    paintTabs();
    // A block change stops the song (spec 4.1): repaint even a Song work panel left open on purpose.
    if (follow || music) paintPanel();
  }

  function finish() {
    metroStop();
    unlockScreen();
    paintReview();
  }

  const timer = setInterval(step, TICK_MS);
  function onVisible() {
    if (document.visibilityState !== 'visible') return;
    step();
    if (isRunning()) lockScreen();
  }
  document.addEventListener('visibilitychange', onVisible);

  // Space pauses and resumes the timer from anywhere on the active page.
  const pauseTarget = (e) => {
    const t = e.target instanceof Element ? e.target : document.body;
    let focusVisible = false;
    try {
      focusVisible = t.matches(':focus-visible');
    } catch {
      focusVisible = true; // no :focus-visible: leave buttons alone rather than double-fire them
    }
    return { tag: t.tagName, editable: t.isContentEditable, focusVisible };
  };
  const spacePauses = (e) => mode === 'active' && !confirming && !practice.run.finished && isPauseKey(e.key, e, pauseTarget(e));
  function onSpaceDown(e) {
    if (!spacePauses(e)) return;
    e.preventDefault(); // no page scroll, and no click on a button that still has focus
    act('pause');
  }
  // Firefox clicks a focused button on keyup, so swallow that half of the press too.
  function onSpaceUp(e) {
    if (mode === 'active' && !confirming && isPauseKey(e.key, e, pauseTarget(e))) e.preventDefault();
  }
  document.addEventListener('keydown', onSpaceDown);
  document.addEventListener('keyup', onSpaceUp);
  onLeave(() => {
    document.removeEventListener('keydown', onSpaceDown);
    document.removeEventListener('keyup', onSpaceUp);
    stopMusic();
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisible);
    metro.stop();
    unlockScreen();
    ctx?.close?.().catch(() => {});
  });

  // ------------------------------------------------------------------ idle: the template
  function paintIdle() {
    stopMusic();
    mode = 'idle';
    if (!template) {
      body.innerHTML = `<div class="song-head"><div><h1>Practice</h1></div></div>
        <p class="form-error" role="alert">Could not load the routine: ${esc(loadError)}</p>`;
      return;
    }
    const total = totalMinutes(template);
    body.innerHTML = `
      <div class="song-head">
        <div><h1>Practice</h1><div class="sub">Today's routine, ${total} minutes.</div></div>
        <div class="actions"><a class="btn" href="#/practice/settings">Edit routine</a></div>
      </div>
      <ol class="pr-template">
        ${template.map((b) => `<li><span class="pr-t-label">${esc(b.label)}</span><span class="pr-t-min">${b.minutes} min</span></li>`).join('')}
      </ol>
      <button type="button" class="btn btn-accent big pr-start" data-act="start">Start</button>`;
  }

  // ------------------------------------------------------------------ active: timer and panels
  function paintActive() {
    mode = 'active';
    const { run } = practice;
    body.innerHTML = `
      <div class="pr-timer">
        <div class="pr-now"><span class="pr-label"></span><span class="pr-of"></span></div>
        <div class="pr-clock" role="timer"></div>
        <div class="pr-next"></div>
        <div class="pr-bar" role="progressbar" aria-label="Whole routine" aria-valuemin="0"><span></span></div>
        <div class="pr-total"></div>
        <div class="pr-controls">
          <button type="button" class="btn" data-act="pause"></button>
          <button type="button" class="btn" data-act="skip">Skip</button>
          <button type="button" class="btn btn-danger" data-act="end">End</button>
        </div>
        <div class="pr-confirm" role="alert" ${confirming ? '' : 'hidden'}>
          <span>End now and review what you played?</span>
          <button type="button" class="btn btn-danger" data-act="end-yes">End</button>
          <button type="button" class="btn" data-act="end-no">Keep going</button>
        </div>
      </div>
      <div class="pr-tabs" role="group" aria-label="Blocks"></div>
      <div class="pr-panel"></div>`;
    paintTabs();
    paintClock(Date.now());
    paintPanel();
  }

  function paintTabs() {
    const { run } = practice;
    body.querySelector('.pr-tabs').innerHTML = run.blocks
      .map((b, i) => {
        const state = i === run.index ? ' current' : i < run.index ? ' done' : '';
        const note = i === run.index ? ' (now)' : '';
        return `<button type="button" class="pr-tab${state}" data-show="${i}" aria-pressed="${i === shown}">${esc(b.label)}<span class="pr-sr">${note}</span></button>`;
      })
      .join('');
  }

  function paintClock(now) {
    if (mode !== 'active') return;
    const v = runView(practice.run, now);
    const q = (s) => body.querySelector(s);
    q('.pr-label').textContent = v.block.label;
    q('.pr-of').textContent = `${v.index + 1} of ${practice.run.blocks.length}`;
    q('.pr-clock').textContent = fmtClock(v.remainingMs);
    q('.pr-clock').classList.toggle('paused', v.paused);
    const next = practice.run.blocks[v.index + 1];
    q('.pr-next').textContent = v.paused ? 'Paused' : next ? `Next: ${next.label}` : 'Last block';
    const bar = q('.pr-bar');
    bar.setAttribute('aria-valuemax', String(Math.round(v.totalMs / 1000)));
    bar.setAttribute('aria-valuenow', String(Math.round(v.elapsedMs / 1000)));
    bar.setAttribute('aria-valuetext', `${fmtClock(v.elapsedMs)} of ${fmtClock(v.totalMs)}`);
    bar.firstElementChild.style.width = `${Math.min(100, (100 * v.elapsedMs) / v.totalMs)}%`;
    q('.pr-total').textContent = `${fmtClock(v.elapsedMs)} of ${fmtClock(v.totalMs)}`;
    const pauseBtn = q('[data-act=pause]');
    pauseBtn.textContent = v.paused ? 'Resume' : 'Pause';
    pauseBtn.classList.toggle('btn-accent', v.paused);
    paintTest(now);
  }

  // ---------------------------------------------------- panels
  function paintPanel() {
    stopMusic();
    const panel = body.querySelector('.pr-panel');
    if (!panel) return;
    const block = practice.run.blocks[shown];
    lastPhase = null;
    const html = { warmup: warmupHtml, changes: changesHtml, strumming: strumHtml, song: songHtml }[block.kind]?.() ?? '';
    panel.innerHTML = `<h2>${esc(block.label)}</h2>${html}`;
    if (block.kind === 'strumming' && !metro.running && strum.bpm) bpm = clampBpm(strum.bpm);
    paintMetro();
    paintTest(Date.now());
    paintRows();
    paintPair();
    paintSong();
  }

  /** After a change test: back to idle, and ask for the count. */
  function askCount() {
    paintTest(Date.now());
    const count = body.querySelector('[data-f=count]');
    count?.closest('.pr-count')?.classList.add('ask');
    count?.focus();
  }

  const metroHtml = () => `
    <div class="pr-metro" role="group" aria-label="Metronome">
      <span class="pr-beat" aria-hidden="true"></span>
      <button type="button" class="btn" data-bpm="-5" aria-label="5 bpm slower">−5</button>
      <input type="number" data-f="bpm" inputmode="numeric" min="30" max="250" step="1" aria-label="Tempo in bpm">
      <button type="button" class="btn" data-bpm="5" aria-label="5 bpm faster">+5</button>
      <button type="button" class="btn" data-act="tap">Tap</button>
      <button type="button" class="btn" data-act="metro"></button>
    </div>`;

  function paintMetro() {
    const box = body.querySelector('.pr-metro');
    if (!box) return;
    const input = box.querySelector('[data-f=bpm]');
    if (document.activeElement !== input) input.value = bpm;
    const btn = box.querySelector('[data-act=metro]');
    btn.textContent = metro.running ? 'Stop' : 'Start';
    btn.classList.toggle('btn-accent', !metro.running);
    btn.setAttribute('aria-label', metro.running ? 'Stop metronome' : 'Start metronome');
  }

  function warmupHtml() {
    const list = exercises.length
      ? exercises
          .map((e) => {
            const facts = [e.target_bpm ? `Target ${e.target_bpm}` : '', e.best_bpm ? `Best ${e.best_bpm}` : ''].filter(Boolean).join(' · ');
            return `<li class="pr-ex">
              <div class="pr-ex-head"><b>${esc(e.name)}</b>${facts ? `<span>${esc(facts)} bpm</span>` : ''}</div>
              ${e.details ? `<p class="pr-ex-details">${esc(e.details)}</p>` : ''}
              <div class="pr-ex-row">
                <button type="button" class="btn" data-use="${e.id}">Use ${exerciseBpm(e)} bpm</button>
                <label class="pr-reached">Reached
                  <input type="number" data-reached="${e.id}" inputmode="numeric" min="20" max="300" step="1" placeholder="bpm" value="${practice.reached[e.id] ?? ''}">
                </label>
              </div>
            </li>`;
          })
          .join('')
      : `<li class="pr-empty">No current exercises. <a href="#/lessons/new">Add some in a lesson</a>.</li>`;
    return `<ul class="pr-ex-list">${list}</ul>${metroHtml()}`;
  }

  function changesHtml() {
    const t = practice.test;
    const chips = suggestions.length
      ? `<div class="pr-chips" role="group" aria-label="Suggested pairs">${suggestions
          .map(
            (s) => `<button type="button" class="pr-chip" data-pair="${esc(s.key)}" title="${esc(s.songs.length ? `From ${s.songs.join(', ')}` : 'From your log')}">${esc(s.label)}${s.last ? ` <small>${s.last.best}</small>` : ''}</button>`
          )
          .join('')}</div>`
      : '<p class="pr-hint">Pairs from your Learning songs and your log show up here. Type any pair below.</p>';
    return `
      ${chips}
      <div class="pr-pair">
        <input type="text" data-f="a" aria-label="Chord A" placeholder="G" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(t?.chord_a ?? pairText.a)}">
        <span aria-hidden="true">↔</span>
        <input type="text" data-f="b" aria-label="Chord B" placeholder="C" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(t?.chord_b ?? pairText.b)}">
      </div>
      <div class="pr-diagrams"></div>
      <p class="pr-last" aria-live="polite"></p>
      <div class="pr-test"></div>
      <div class="pr-count">
        <label for="pr-count">Changes in one minute</label>
        <div class="pr-count-row">
          <input id="pr-count" type="number" data-f="count" inputmode="numeric" min="0" max="300" step="1" placeholder="count">
          <button type="button" class="btn" data-act="add-count">Add</button>
        </div>
      </div>
      <p class="form-error pr-error" role="alert" hidden></p>
      <ul class="pr-rows"></ul>`;
  }

  function paintTest(now) {
    const box = body.querySelector('.pr-test');
    if (!box) return;
    const t = practice.test ? changeTestStep(practice.test, now) : null;
    const phase = t?.phase ?? 'idle';
    if (phase !== lastPhase) {
      lastPhase = phase;
      box.innerHTML =
        phase === 'idle'
          ? `<button type="button" class="btn btn-accent big" data-act="test-start">Start 60 s</button>`
          : `<div class="pr-test-run ${phase}"><span class="pr-test-num"></span><span class="pr-test-sub">${phase === 'countin' ? 'Get ready' : 'Change back and forth'}</span></div>
             <button type="button" class="btn" data-act="test-cancel">Cancel</button>`;
      body.querySelectorAll('.pr-pair input').forEach((i) => (i.disabled = phase !== 'idle'));
    }
    if (t) box.querySelector('.pr-test-num').textContent = phase === 'countin' ? String(t.secondsLeft) : fmtClock(t.secondsLeft * 1000);
  }

  const pairInputs = () => [body.querySelector('[data-f=a]')?.value.trim() ?? '', body.querySelector('[data-f=b]')?.value.trim() ?? ''];

  /** The chord boxes and the "Last time" line for the pair typed in. */
  function paintPair() {
    const out = body.querySelector('.pr-last');
    if (!out) return;
    const [a, b] = pairInputs();
    body.querySelector('.pr-diagrams').innerHTML = pairDiagrams(a, b);
    if (!a || !b) {
      out.textContent = '';
      return;
    }
    const last = lastBest(progressPairs, a, b);
    const today = practice.changes.filter((c) => pairKey(c.chord_a, c.chord_b) === pairKey(a, b)).map((c) => c.count);
    const parts = [last ? `Last time: ${last.best} on ${shortDate(last.date)}` : 'No count logged for this pair yet'];
    if (today.length) parts.push(`today: ${today.join(', ')}`);
    out.textContent = parts.join(' · ');
  }

  function paintRows() {
    const list = body.querySelector('.pr-rows');
    if (!list) return;
    list.innerHTML = practice.changes
      .map(
        (c, i) => `<li><span>${esc(c.chord_a)} ↔ ${esc(c.chord_b)}</span><b>${c.count}</b>
          <button type="button" class="btn sf-x" data-remove-row="${i}" aria-label="Remove ${esc(c.chord_a)} ${esc(c.chord_b)} ${c.count}">×</button></li>`
      )
      .join('');
  }

  function pairError(msg) {
    const e = body.querySelector('.pr-error');
    if (!e) return;
    e.textContent = msg;
    e.hidden = !msg;
  }

  /** The two chords typed in, or null after saying what is wrong. */
  function readPair() {
    const [a, b] = pairInputs();
    if (!a || !b) return pairError('Enter both chords, or tap a pair above.'), null;
    for (const c of [a, b]) if (!parseChord(c)) return pairError(`${c} is not a chord Woodshed knows, like G, Em or F#m7.`), null;
    if (a === b) return pairError('Pick two different chords.'), null;
    pairError('');
    return [a, b];
  }

  function strumHtml() {
    return `
      <label for="pr-pattern">Pattern</label>
      <input id="pr-pattern" type="text" data-f="pattern" placeholder="D DU UDU" autocomplete="off" spellcheck="false" maxlength="200" value="${esc(strum.pattern)}">
      ${metroHtml()}`;
  }

  function songHtml() {
    const groups = songGroups(songs);
    if (!groups.length) return `<p class="pr-empty">No songs yet. <a href="#/new">Add one</a>.</p>`;
    const options = groups
      .map(
        (g) => `<optgroup label="${esc(g.label)}">${g.songs
          .map((s) => `<option value="${s.id}"${s.id === practice.song_id ? ' selected' : ''}>${esc(s.title)}${s.artist ? ` · ${esc(s.artist)}` : ''}</option>`)
          .join('')}</optgroup>`
      )
      .join('');
    return `
      <label for="pr-song">Song</label>
      <select id="pr-song" data-f="song"><option value="">Pick a song…</option>${options}</select>
      <div class="pr-song-links"></div>
      <div class="pr-music"></div>`;
  }

  const scanLink = (song) =>
    canScan ? `<a class="btn" href="#/song/${song.id}/scan" data-scan-return>Scan a page</a>` : '';

  /** The picked song in the Song work block: its links, then its music or the empty state. */
  function paintSong() {
    const box = body.querySelector('.pr-music');
    const links = body.querySelector('.pr-song-links');
    if (!box || !links) return;
    stopMusic();
    const token = musicToken;
    let song = songs.find((x) => x.id === practice.song_id);
    if (practice.song_id && !song) {
      // The saved pick was deleted: start the block unpicked.
      practice.song_id = null;
      save();
      const select = body.querySelector('#pr-song');
      if (select) select.value = '';
      song = null;
    }
    links.innerHTML = songLinks();
    box.className = 'pr-music';
    const layout = songWorkLayout(song, { canScan });
    if (!layout) return box.replaceChildren();
    if (!layout.music) {
      box.innerHTML = `
        ${song.chords?.length ? `<div class="chords-used song-chords">${songChordStrip(song.chords)}</div>` : ''}
        <p class="pr-empty">No tab or chord sheet in Woodshed yet.</p>
        <div class="pr-song-links"><a class="btn" href="#/song/${song.id}/edit">Add one</a></div>`;
      return;
    }
    box.innerHTML = '<p class="pr-hint">Loading…</p>';
    api(`/songs/${song.id}`)
      .then((full) => {
        if (token !== musicToken) return; // another song was picked, or the block changed
        music = mountMusic(box, full, { compact: true });
      })
      .catch((e) => {
        if (token === musicToken) box.innerHTML = `<div class="render-error">${esc(e.message)}</div>`;
      });
  }

  const tabLink = (song) =>
    song.tab_url
      ? `<a class="btn" href="${esc(song.tab_url)}" target="_blank" rel="noopener">Open tab</a>`
      : `<a class="btn" href="${esc(findTabUrl(song.title, song.artist))}" target="_blank" rel="noopener">Find tab</a>`;

  /** The row under the picker: Song page, Open tab / Find tab and Scan a page, for every picked song. */
  function songLinks() {
    const song = songs.find((s) => s.id === practice.song_id);
    const layout = songWorkLayout(song, { canScan });
    if (!layout) return '';
    const link = { song: `<a class="btn" href="#/song/${song.id}">Song page</a>`, tab: tabLink(song), scan: scanLink(song) };
    return `${layout.links.map((k) => link[k]).join('')}<span class="pr-hint">The timer keeps running while you are away.</span>`;
  }



  // ------------------------------------------------------------------ review
  function paintReview() {
    stopMusic();
    mode = 'review';
    const init = reviewInitial(practice, { now: Date.now(), today: localDate(), exercises: allExercises.length ? allExercises : exercises, strumPattern: strum.pattern });
    const done = practice.run.spent.every((ms, i) => ms >= practice.run.blocks[i].minutes * 60_000);
    body.innerHTML = `
      <div class="song-head"><div><h1>${done ? 'Routine done' : 'Practice ended'}</h1><div class="sub">Check what you played, then save it to the log.</div></div></div>
      <div class="pr-review"></div>
      <div class="pr-confirm" role="alert" hidden>
        <span>Discard this practice? Nothing is logged.</span>
        <button type="button" class="btn btn-danger" data-act="discard-yes">Discard</button>
        <button type="button" class="btn" data-act="discard-no">Keep</button>
      </div>`;
    const form = sessionForm(body.querySelector('.pr-review'), {
      initial: init,
      songs: songs.map(({ id, title, artist }) => ({ id, title, artist })),
      exercises: (allExercises.length ? allExercises : exercises).map(({ id, name }) => ({ id, name })),
      onSave: async (payload) => {
        await api('/sessions', { method: 'POST', body: payload });
        clear();
        location.hash = '#/log';
      },
      onCancel: () => {
        body.querySelector('.pr-confirm').hidden = false;
        body.querySelector('[data-act=discard-no]').focus();
      },
    });
    const cancel = form.querySelector('[data-cancel]');
    cancel.textContent = 'Discard';
    cancel.classList.add('btn-danger');
  }

  // ------------------------------------------------------------------ actions
  function act(name) {
    const now = Date.now();
    switch (name) {
      case 'start': {
        audio(); // created inside the tap, so iOS lets it play
        practice = newPractice(template);
        practice.run = start(practice.run, now);
        shown = 0;
        save();
        lockScreen();
        paintActive();
        announce(`${template[0].label}, ${template[0].minutes} minutes`);
        break;
      }
      case 'pause':
        if (practice.run.runningSince === null) {
          practice.run = resume(practice.run, now);
          lockScreen();
        } else {
          practice.run = pause(practice.run, now);
          metroStop();
          unlockScreen();
        }
        save();
        paintClock(now);
        break;
      case 'skip': {
        const before = practice.run.index;
        practice.run = skip(practice.run, now);
        save();
        if (practice.run.finished) step();
        else {
          onBlockChange(before);
          paintClock(now);
        }
        break;
      }
      case 'end':
        confirming = true;
        body.querySelector('.pr-timer .pr-confirm').hidden = false;
        body.querySelector('[data-act=end-no]').focus();
        break;
      case 'end-no':
        confirming = false;
        body.querySelector('.pr-timer .pr-confirm').hidden = true;
        break;
      case 'end-yes':
        confirming = false;
        practice.run = end(practice.run, now);
        practice.test = null;
        save();
        step();
        break;
      case 'discard-no':
        body.querySelector('.pr-confirm').hidden = true;
        break;
      case 'discard-yes':
        clear();
        paintIdle();
        break;
      case 'tap': {
        const v = tapper.tap(performance.now());
        if (v !== null) setBpm(v);
        break;
      }
      case 'metro':
        if (metro.running) metroStop();
        else metroStart();
        break;
      case 'test-start': {
        const pair = readPair();
        if (!pair) return;
        audio();
        practice.test = startChangeTest(pair[0], pair[1], now);
        save();
        paintTest(now);
        break;
      }
      case 'test-cancel':
        practice.test = null;
        save();
        paintTest(now);
        break;
      case 'add-count': {
        const pair = readPair();
        if (!pair) return;
        const input = body.querySelector('[data-f=count]');
        const text = input.value.trim();
        const count = /^\d+$/.test(text) ? Number(text) : NaN;
        if (!(count >= 0 && count <= 300)) return pairError('Enter the count as a whole number from 0 to 300.');
        practice.changes.push({ chord_a: pair[0], chord_b: pair[1], count });
        save();
        input.value = '';
        input.closest('.pr-count').classList.remove('ask');
        paintRows();
        paintPair();
        announce(`${pair[0]} to ${pair[1]}: ${count} added`);
        break;
      }
    }
  }

  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.act) return act(b.dataset.act);
    if (b.dataset.show !== undefined) {
      shown = Number(b.dataset.show);
      body.querySelectorAll('[data-show]').forEach((t) => t.setAttribute('aria-pressed', String(t === b)));
      paintPanel();
      return;
    }
    if (b.dataset.bpm) return setBpm(bpm + Number(b.dataset.bpm));
    if (b.dataset.use) {
      const ex = exercises.find((x) => x.id === Number(b.dataset.use));
      if (!ex) return;
      setBpm(exerciseBpm(ex), { fromStrum: false });
      if (!metro.running) metroStart();
      return;
    }
    if (b.dataset.pair) {
      if (practice.test) return;
      const sug = suggestions.find((x) => x.key === b.dataset.pair);
      pairText.a = body.querySelector('[data-f=a]').value = sug.chord_a;
      pairText.b = body.querySelector('[data-f=b]').value = sug.chord_b;
      pairError('');
      paintPair();
      return;
    }
    if (b.dataset.removeRow !== undefined) {
      practice.changes.splice(Number(b.dataset.removeRow), 1);
      save();
      paintRows();
      paintPair();
    }
  });

  // A scan started from Song work comes back here once it is saved or discarded.
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-scan-return]')) sessionStorage.setItem(SCAN_RETURN_KEY, '#/practice');
  });

  el.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset.reached) {
      const v = t.value.trim();
      if (/^\d+$/.test(v) && Number(v) >= 20 && Number(v) <= 300) practice.reached[t.dataset.reached] = Number(v);
      else delete practice.reached[t.dataset.reached];
      save();
    } else if (t.dataset.f === 'pattern') {
      strum.pattern = t.value;
      writeJson(storage, STRUM_KEY, strum);
    } else if (t.dataset.f === 'a' || t.dataset.f === 'b') {
      pairText[t.dataset.f] = t.value;
      paintPair();
    }
  });

  el.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.f === 'bpm') setBpm(t.value);
    else if (t.dataset.f === 'song') {
      practice.song_id = t.value ? Number(t.value) : null;
      save();
      paintSong();
    }
  });

  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.dataset.f === 'count') {
      e.preventDefault();
      act('add-count');
    } else if (e.target.dataset.f === 'bpm') {
      e.preventDefault();
      setBpm(e.target.value);
    }
  });

  // ------------------------------------------------------------------ first paint
  if (!practice) paintIdle();
  else if (practice.run.finished) paintReview();
  else {
    shown = practice.run.index;
    paintActive();
    step(); // catch up on whatever ran out while the page was closed
    if (isRunning()) lockScreen();
  }
}

// ====================================================================== settings

async function settingsView(view) {
  document.title = 'Edit routine · Woodshed';
  const el = h(`
    <section class="pr-settings">
      <div class="song-head"><div><h1>Edit routine</h1><div class="sub">Up to four blocks, 1 to 60 minutes each. Changes apply from the next start.</div></div></div>
      <ol class="pr-set-list"></ol>
      <div class="pr-set-add"></div>
      <p class="pr-set-total"></p>
      <p class="form-error" role="alert" hidden></p>
      <div class="form-actions">
        <button type="button" class="btn" data-act="default">Reset to 5/8/7/10</button>
        <div class="pr-set-end">
          <a class="btn" href="#/practice">Cancel</a>
          <button type="button" class="btn btn-accent" data-act="save">Save</button>
        </div>
      </div>
    </section>`);
  view.replaceChildren(el);
  const list = el.querySelector('.pr-set-list');
  const error = el.querySelector('.form-error');
  const showError = (msg) => {
    error.textContent = msg;
    error.hidden = !msg;
  };

  let blocks;
  try {
    blocks = (await api('/routine')).blocks;
  } catch (e) {
    blocks = DEFAULT_BLOCKS.map((b) => ({ ...b }));
    showError(`Could not load the routine (${e.message}). Showing the default.`);
  }

  // Inputs write straight into `blocks`; the list is redrawn only when its shape changes.
  function paint(focus) {
    list.innerHTML = blocks
      .map(
        (b, i) => `<li data-i="${i}">
          <div class="pr-set-kind">${esc(KIND_LABELS[b.kind] ?? b.kind)}</div>
          <div class="pr-set-fields">
            <input type="text" data-f="label" maxlength="40" value="${esc(b.label)}" aria-label="Label for the ${esc(KIND_LABELS[b.kind] ?? b.kind)} block">
            <input type="number" data-f="minutes" inputmode="numeric" min="1" max="60" step="1" value="${esc(b.minutes)}" aria-label="Minutes for the ${esc(KIND_LABELS[b.kind] ?? b.kind)} block">
            <span class="pr-set-unit" aria-hidden="true">min</span>
          </div>
          <div class="pr-set-btns">
            <button type="button" class="btn" data-move="-1" aria-label="Move ${esc(b.label)} up"${i === 0 ? ' disabled' : ''}>↑</button>
            <button type="button" class="btn" data-move="1" aria-label="Move ${esc(b.label)} down"${i === blocks.length - 1 ? ' disabled' : ''}>↓</button>
            <button type="button" class="btn btn-danger" data-remove aria-label="Remove ${esc(b.label)}"${blocks.length === 1 ? ' disabled' : ''}>×</button>
          </div>
        </li>`
      )
      .join('');
    el.querySelector('.pr-set-add').innerHTML = missingKinds(blocks)
      .map((k) => `<button type="button" class="btn" data-add="${k}">+ ${esc(KIND_LABELS[k])}</button>`)
      .join('');
    paintTotal();
    if (focus) list.querySelector(focus)?.focus();
  }
  function paintTotal() {
    const ok = blocks.every((b) => Number.isInteger(b.minutes));
    el.querySelector('.pr-set-total').textContent = ok ? `Total ${totalMinutes(blocks)} minutes` : '';
  }

  el.addEventListener('input', (e) => {
    const li = e.target.closest('[data-i]');
    if (!li) return;
    const b = blocks[Number(li.dataset.i)];
    if (e.target.dataset.f === 'label') b.label = e.target.value;
    if (e.target.dataset.f === 'minutes') b.minutes = /^\s*\d+\s*$/.test(e.target.value) ? Number(e.target.value) : e.target.value;
    paintTotal();
  });

  el.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    const li = btn.closest('[data-i]');
    const i = li ? Number(li.dataset.i) : -1;
    showError('');
    if (btn.dataset.move) {
      const d = Number(btn.dataset.move);
      blocks = moveBlock(blocks, i, d);
      paint(`[data-i="${i + d}"] [data-move="${d}"]:not([disabled]), [data-i="${i + d}"] [data-move]:not([disabled])`);
    } else if (btn.dataset.remove !== undefined) {
      blocks = removeBlock(blocks, i);
      paint();
    } else if (btn.dataset.add) {
      blocks = addBlock(blocks, btn.dataset.add);
      paint(`[data-i="${blocks.length - 1}"] [data-f=label]`);
    } else if (btn.dataset.act === 'default') {
      blocks = DEFAULT_BLOCKS.map((b) => ({ ...b }));
      paint();
    } else if (btn.dataset.act === 'save') {
      btn.disabled = true;
      try {
        await api('/routine', { method: 'PUT', body: { blocks } });
        location.hash = '#/practice';
      } catch (err) {
        // "blocks[1].minutes: ..." reads better as "Block 2 minutes: ..."
        showError(err.message.replace(/^blocks\[(\d+)\]\.?/, (_, n) => `Block ${Number(n) + 1} `));
      } finally {
        btn.disabled = false;
      }
    }
  });

  paint();
}
