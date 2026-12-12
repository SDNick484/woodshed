// The three ways to watch the beat on the Metronome tab: ring, bars, and swing. Each shows the same
// things: which beat is sounding, which beats are accented or muted, and the clicks
// inside a beat. A tap on a beat changes it (normal, accent, muted).
//
// A view is built again when the bar changes, and painted every frame from the audio
// clock, so what is seen matches what is heard.
import { MUTE, ACCENT } from './metrosettings.js';

const LEVEL_CLASS = { [MUTE]: 'mute', [ACCENT]: 'accent' };
const LEVEL_NAME = { [MUTE]: 'muted', [ACCENT]: 'accent' };
const levelClass = (level) => LEVEL_CLASS[level] ?? '';
const beatLabel = (i, level) => `Beat ${i + 1}, ${LEVEL_NAME[level] ?? 'normal'}. Tap to change.`;
const range = (n) => Array.from({ length: n }, (_, i) => i);
const num = (n) => Number(n.toFixed(2));

/** How long a beat stays lit: 0.18 seconds, or half the beat when that is shorter. */
const litFor = (bpm) => Math.min(0.18, 30 / bpm);
const isLit = (settings, current, now) => current !== null && now - current.beatStart < litFor(settings.bpm);

// ---------------------------------------------------------------- ring

const C = 110; // centre of the 220 by 220 drawing
const OUTER = 104;
const INNER = 66;
const DOTS = 54; // the clicks inside a beat sit just inside the ring

function wedgePath(i, n) {
  const gap = 0.05;
  const a0 = -Math.PI / 2 + (i / n) * 2 * Math.PI + gap;
  const a1 = -Math.PI / 2 + ((i + 1) / n) * 2 * Math.PI - gap;
  const at = (r, a) => `${num(C + r * Math.cos(a))} ${num(C + r * Math.sin(a))}`;
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${at(OUTER, a0)} A ${OUTER} ${OUTER} 0 ${big} 1 ${at(OUTER, a1)} L ${at(INNER, a1)} A ${INNER} ${INNER} 0 ${big} 0 ${at(INNER, a0)} Z`;
}

function ring(container) {
  let wedges = [];
  let dots = []; // dots[beat][sub]
  let number = null;
  return {
    build(s) {
      const parts = [];
      for (const i of range(s.beats)) {
        parts.push(`<path class="wedge ${levelClass(s.levels[i])}" data-beat="${i}" role="button" tabindex="0" aria-label="${beatLabel(i, s.levels[i])}" d="${wedgePath(i, s.beats)}"/>`);
        if (s.sub > 1) {
          for (const k of range(s.sub)) {
            const a = -Math.PI / 2 + ((i + (k + 0.5) / s.sub) / s.beats) * 2 * Math.PI;
            parts.push(`<circle class="subdot" data-of="${i}" cx="${num(C + DOTS * Math.cos(a))}" cy="${num(C + DOTS * Math.sin(a))}" r="3.2"/>`);
          }
        }
      }
      parts.push(`<text class="ring-num" x="${C}" y="124" aria-hidden="true"></text><text class="ring-of" x="${C}" y="144" aria-hidden="true">of ${s.beats}</text>`);
      container.innerHTML = `<svg class="m-ring" viewBox="0 0 220 220">${parts.join('')}</svg>`;
      wedges = [...container.querySelectorAll('.wedge')];
      dots = range(s.beats).map((i) => [...container.querySelectorAll(`.subdot[data-of="${i}"]`)]);
      number = container.querySelector('.ring-num');
    },
    paint(s, current, now) {
      const lit = isLit(s, current, now);
      wedges.forEach((el, i) => el.classList.toggle('now', lit && current.beat === i));
      dots.forEach((row, i) => row.forEach((el, k) => el.classList.toggle('now', current !== null && current.beat === i && current.sub === k)));
      const text = current === null ? '' : String(current.beat + 1);
      if (number && number.textContent !== text) number.textContent = text;
    },
  };
}

// ---------------------------------------------------------------- bars

function bars(container) {
  let pads = [];
  let dots = [];
  return {
    build(s) {
      container.innerHTML = `<div class="pads">${range(s.beats)
        .map(
          (i) => `<button type="button" class="pad ${levelClass(s.levels[i])}" data-beat="${i}" aria-label="${beatLabel(i, s.levels[i])}">
            <span class="pad-bar"></span>
            <span class="pad-subs">${s.sub > 1 ? range(s.sub).map(() => '<span class="pad-sub"></span>').join('') : ''}</span>
            <span class="pad-num" aria-hidden="true">${i + 1}</span>
          </button>`
        )
        .join('')}</div>`;
      pads = [...container.querySelectorAll('.pad')];
      dots = pads.map((pad) => [...pad.querySelectorAll('.pad-sub')]);
    },
    paint(s, current, now) {
      const lit = isLit(s, current, now);
      pads.forEach((el, i) => el.classList.toggle('now', lit && current.beat === i));
      dots.forEach((row, i) => row.forEach((el, k) => el.classList.toggle('now', current !== null && current.beat === i && current.sub === k)));
    },
  };
}

// ---------------------------------------------------------------- swing

const TRACK_W = 300;
const TRACK_H = 110;
const EDGE = 26; // how close the ball's centre comes to either end
/** Where the ball is, 0 to 1 across the track, `p` of the way through a beat. It eases in and out like a pendulum. */
const swingAt = (p) => 0.5 - 0.5 * Math.cos(Math.PI * p);
const trackX = (pos) => num(EDGE + pos * (TRACK_W - 2 * EDGE));

function swing(container) {
  let track = null;
  let ball = null;
  let ticks = [];
  let dotEls = [];
  return {
    build(s) {
      // A mark where the ball is at each click inside the beat (the same marks serve both directions).
      const marks = range(s.sub)
        .slice(1)
        .map((k) => `<line class="swing-tick" x1="${trackX(swingAt(k / s.sub))}" x2="${trackX(swingAt(k / s.sub))}" y1="${TRACK_H - 26}" y2="${TRACK_H - 10}"/>`)
        .join('');
      container.innerHTML = `
        <div class="swing">
          <svg class="swing-svg" viewBox="0 0 ${TRACK_W} ${TRACK_H}" aria-hidden="true">
            <rect class="swing-track" width="${TRACK_W}" height="${TRACK_H}" rx="12"/>
            ${marks}
            <circle class="swing-ball" cx="${trackX(0.5)}" cy="${TRACK_H / 2 - 6}" r="17"/>
          </svg>
          <div class="swing-dots">${range(s.beats)
            .map((i) => `<button type="button" class="dot ${levelClass(s.levels[i])}" data-beat="${i}" aria-label="${beatLabel(i, s.levels[i])}"></button>`)
            .join('')}</div>
        </div>`;
      track = container.querySelector('.swing-track');
      ball = container.querySelector('.swing-ball');
      ticks = [...container.querySelectorAll('.swing-tick')];
      dotEls = [...container.querySelectorAll('.dot')];
    },
    paint(s, current, now) {
      const lit = isLit(s, current, now);
      dotEls.forEach((el, i) => el.classList.toggle('now', lit && current.beat === i));
      // The ball crosses once per beat and is at an end exactly on the beat; it turns round each beat.
      let pos = 0.5;
      let forward = true;
      if (current !== null) {
        const p = Math.min(1, Math.max(0, (now - current.beatStart) / (60 / s.bpm)));
        forward = current.beatCount % 2 === 0;
        pos = forward ? swingAt(p) : 1 - swingAt(p);
      }
      const cx = String(trackX(pos));
      if (ball.getAttribute('cx') !== cx) ball.setAttribute('cx', cx);
      const tick = current !== null && current.sub > 0 ? (forward ? current.sub : s.sub - current.sub) - 1 : -1;
      ticks.forEach((el, k) => el.classList.toggle('now', k === tick));
      track.classList.toggle('flash', current !== null && current.beat === 0 && s.levels[0] === ACCENT && now - current.beatStart < 0.12);
    },
  };
}

const KINDS = { ring, bars, swing };

/**
 * One of the three views, drawn into `container`.
 * @param {'ring' | 'bars' | 'swing'} kind
 * @param {HTMLElement} container
 * @param {{ onTapBeat?: (beat: number) => void }} [opts]  called when a beat is tapped
 * @returns {{ build(settings): void, paint(settings, current, now: number): void, destroy(): void }}
 *   `build` when beats, clicks per beat, or levels change; `paint` every frame, with the
 *   player's current() and now().
 */
export function createView(kind, container, { onTapBeat } = {}) {
  const view = (KINDS[kind] ?? ring)(container);
  let built = null; // the settings the drawing was made for
  const beatOf = (e) => {
    const el = e.target instanceof Element ? e.target.closest('[data-beat]') : null;
    return el && container.contains(el) ? Number(el.dataset.beat) : null;
  };
  const onClick = (e) => {
    const beat = beatOf(e);
    if (beat !== null) onTapBeat?.(beat);
  };
  // Buttons answer the keyboard by themselves; the ring's drawn wedges need this.
  const onKey = (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !(e.target instanceof SVGElement)) return;
    const beat = beatOf(e);
    if (beat === null) return;
    e.preventDefault();
    onTapBeat?.(beat);
  };
  container.addEventListener('click', onClick);
  container.addEventListener('keydown', onKey);
  return {
    build(settings) {
      // Keep the keyboard's place on a beat when the drawing is made again after a tap.
      const active = document.activeElement;
      const focused = active instanceof Element && container.contains(active) ? active.getAttribute('data-beat') : null;
      view.build(settings);
      built = settings;
      if (focused !== null) container.querySelector(`[data-beat="${focused}"]`)?.focus();
    },
    paint(settings, current, now) {
      if (built === null) return;
      // A click scheduled for a longer bar can still be going by just after the bar was shortened.
      const c = current !== null && current.beat < built.beats ? current : null;
      view.paint(settings, c, now);
    },
    destroy() {
      container.removeEventListener('click', onClick);
      container.removeEventListener('keydown', onKey);
      container.innerHTML = '';
      built = null;
    },
  };
}
