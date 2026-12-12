// The Metronome tab: tempo, the bar, and one of three views of the beat. The metronome
// itself is the app's one player (public/metroplayer.js), so it keeps going when the
// user opens another page; this page only shows it and changes it. Route: #/metronome
import { esc, onLeave, useStyles } from '/lib.js';
import { BPM_RANGE, BEATS_RANGE, SUBS, VIEWS } from '/metrosettings.js';
import { metronome } from '/metroplayer.js';
import { createView } from '/metroviews.js';

const VIEW_LABELS = { ring: 'Ring', bars: 'Bars', swing: 'Swing' };
const SUB_NAMES = { 1: 'the beat', 2: 'eighths', 3: 'triplets', 4: 'sixteenths' };
const STEPS = [-5, -1, 1, 5];
const stepLabel = (d) => (d < 0 ? `−${-d}` : `+${d}`);
const beatsList = Array.from({ length: BEATS_RANGE[1] - BEATS_RANGE[0] + 1 }, (_, i) => BEATS_RANGE[0] + i);

/** A row of radio buttons, one of them checked. */
function seg(items, current, attr) {
  return `<div class="seg" role="radiogroup" aria-label="View">${items
    .map((it) => `<button type="button" role="radio" ${attr}="${it.id}" aria-checked="${it.id === current}">${esc(it.label)}</button>`)
    .join('')}</div>`;
}

export default async function metronomeView(view) {
  view.className = '';
  await useStyles('/views/metronome.css');
  // Left while the styles loaded: the next page owns the view now.
  if (!/^#\/metronome(\/|$)/.test(location.hash)) return;
  document.title = 'Metronome · Woodshed';
  view.className = 'metronome-page';
  const s0 = metronome.settings;
  const stepButton = (d) =>
    `<button type="button" class="btn" data-bpm-step="${d}" aria-label="${d < 0 ? 'Slower' : 'Faster'} by ${Math.abs(d)}">${stepLabel(d)}</button>`;

  view.innerHTML = `
    <div class="page-head">
      <div><h1>Metronome</h1></div>
      ${seg(VIEWS.map((id) => ({ id, label: VIEW_LABELS[id] })), s0.view, 'data-view')}
    </div>

    <div id="m-stage" class="m-stage" aria-live="off"></div>

    <section class="card m-card">
      <div class="m-tempo">
        ${STEPS.slice(0, 2).map(stepButton).join('')}
        <div class="m-bpm" aria-live="off"><b id="m-bpm">${s0.bpm}</b><small>bpm</small></div>
        ${STEPS.slice(2).map(stepButton).join('')}
      </div>
      <input type="range" id="m-slider" min="${BPM_RANGE[0]}" max="${BPM_RANGE[1]}" step="1" value="${s0.bpm}" aria-label="Tempo in beats per minute">
      <div class="m-actions">
        <button type="button" class="btn big" id="m-tap">Tap tempo</button>
        <button type="button" class="btn btn-accent big" id="m-go">Start</button>
      </div>
      <p class="form-error" id="m-err" hidden>This browser would not start the sound.</p>
    </section>

    <section class="card">
      <h3 id="m-beats-h">Beats in a bar</h3>
      <div class="chip-picker" role="radiogroup" aria-labelledby="m-beats-h">
        ${beatsList.map((n) => `<button type="button" role="radio" data-beats="${n}" aria-checked="${n === s0.beats}">${n}</button>`).join('')}
      </div>
      <h3 id="m-sub-h">Clicks per beat</h3>
      <div class="chip-picker m-subs" role="radiogroup" aria-labelledby="m-sub-h">
        ${SUBS.map((n) => `<button type="button" role="radio" data-sub="${n}" aria-checked="${n === s0.sub}"><b>${n}</b><small>${SUB_NAMES[n]}</small></button>`).join('')}
      </div>
      <p class="tips">Tap a beat in the picture to change it: normal, accent, or muted. A muted beat keeps its time and makes no sound.</p>
    </section>`;

  const $ = (sel) => view.querySelector(sel);
  const stage = $('#m-stage');
  const bpmText = $('#m-bpm');
  const slider = $('#m-slider');
  const go = $('#m-go');
  const err = $('#m-err');

  let drawing = null; // the view on the stage
  let drawnKind = null;
  let drawnBar = ''; // beats, clicks per beat, and levels the stage was built for
  let frame = 0;

  const paint = () => drawing.paint(metronome.settings, metronome.current(), metronome.now());
  const loop = () => {
    paint();
    frame = metronome.isRunning() ? requestAnimationFrame(loop) : 0;
  };

  /** Brings the page in line with the metronome: called at first and on every change. */
  function sync() {
    const s = metronome.settings;
    if (drawnKind !== s.view) {
      drawing?.destroy();
      drawing = createView(s.view, stage, { onTapBeat: (beat) => metronome.tapBeat(beat) });
      drawnKind = s.view;
      drawnBar = '';
    }
    const bar = `${s.beats}/${s.sub}/${s.levels.join('')}`;
    if (bar !== drawnBar) {
      drawing.build(s);
      drawnBar = bar;
    }
    stage.dataset.kind = s.view;
    bpmText.textContent = String(s.bpm);
    if (slider.value !== String(s.bpm)) slider.value = String(s.bpm);
    go.textContent = metronome.isRunning() ? 'Stop' : 'Start';
    view.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.view === s.view)));
    view.querySelectorAll('[data-beats]').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.beats) === s.beats)));
    view.querySelectorAll('[data-sub]').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.sub) === s.sub)));
    paint();
    if (metronome.isRunning() && !frame) frame = requestAnimationFrame(loop);
  }

  const onClick = (e) => {
    const b = e.target instanceof Element ? e.target.closest('button') : null;
    if (!b || !view.contains(b)) return;
    if (b.dataset.bpmStep) metronome.set({ bpm: metronome.settings.bpm + Number(b.dataset.bpmStep) });
    else if (b.dataset.beats) metronome.set({ beats: Number(b.dataset.beats) });
    else if (b.dataset.sub) metronome.set({ sub: Number(b.dataset.sub) });
    else if (b.dataset.view) metronome.set({ view: b.dataset.view });
    else if (b.id === 'm-tap') metronome.tapTempo();
    else if (b.id === 'm-go') {
      if (metronome.isRunning()) metronome.stop();
      else err.hidden = metronome.start();
    }
  };
  // The page's container outlives the page, so this listener is taken off again on leaving.
  view.addEventListener('click', onClick);
  slider.addEventListener('input', () => metronome.set({ bpm: Number(slider.value) }));

  const leave = metronome.subscribe(sync);
  onLeave(() => {
    leave();
    view.removeEventListener('click', onClick);
    cancelAnimationFrame(frame);
    drawing?.destroy();
  });
  sync();
}
