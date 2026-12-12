// The Metronome tab's settings and timing maths. Nothing here touches the page or Web Audio,
// so it runs under Node for the tests; public/metroplayer.js makes the sound. (The small
// metronome on the song and practice pages is public/metronome.js.)

/** Slowest and fastest tempo, in beats per minute. */
export const BPM_RANGE = Object.freeze([30, 240]);
/** Fewest and most beats in a bar. */
export const BEATS_RANGE = Object.freeze([2, 7]);
/** Clicks per beat: 1 is the beat alone, 2 eighths, 3 triplets, 4 sixteenths. */
export const SUBS = Object.freeze([1, 2, 3, 4]);
/** The ways to watch the beat. The first is the default. */
export const VIEWS = Object.freeze(['ring', 'bars', 'swing']);

/** How loud a beat is. A muted beat keeps its time and makes no sound. */
export const MUTE = 0;
export const NORMAL = 1;
export const ACCENT = 2;

/**
 * @typedef {{ bpm: number, beats: number, sub: number, levels: number[], view: string }} Settings
 *   `levels` has one entry per beat: MUTE, NORMAL, or ACCENT.
 */

/** @type {Settings} */
export const DEFAULT_SETTINGS = Object.freeze({ bpm: 90, beats: 4, sub: 1, levels: Object.freeze([ACCENT, NORMAL, NORMAL, NORMAL]), view: 'ring' });

/** A tempo inside the range, rounded. Anything that is not a number gives the default. */
export function clampBpm(n) {
  if (n === null || n === undefined || typeof n === 'boolean' || (typeof n === 'string' && n.trim() === '')) return DEFAULT_SETTINGS.bpm;
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return DEFAULT_SETTINGS.bpm;
  return Math.min(BPM_RANGE[1], Math.max(BPM_RANGE[0], v));
}

const validBeats = (n) => Number.isInteger(n) && n >= BEATS_RANGE[0] && n <= BEATS_RANGE[1];
const validLevel = (n) => n === MUTE || n === NORMAL || n === ACCENT;
const defaultLevel = (beat) => (beat === 0 ? ACCENT : NORMAL);

/**
 * Settings that are safe to use, from anything: saved settings that are missing, old, or
 * junk. Each field that is not valid falls back to its default on its own, and `levels`
 * always has one entry per beat. Always a fresh object.
 * @returns {Settings}
 */
export function cleanSettings(value) {
  const v = value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const beats = validBeats(v.beats) ? v.beats : DEFAULT_SETTINGS.beats;
  const given = Array.isArray(v.levels) ? v.levels : [];
  return {
    bpm: clampBpm(v.bpm),
    beats,
    sub: SUBS.includes(v.sub) ? v.sub : DEFAULT_SETTINGS.sub,
    levels: Array.from({ length: beats }, (_, i) => (validLevel(given[i]) ? given[i] : defaultLevel(i))),
    view: VIEWS.includes(v.view) ? v.view : DEFAULT_SETTINGS.view,
  };
}

/**
 * The same settings with a different number of beats in the bar: new beats are normal,
 * extra ones are cut. A number outside the range changes nothing.
 * @returns {Settings}
 */
export function withBeats(settings, beats) {
  const s = cleanSettings(settings);
  if (!validBeats(beats)) return s;
  return { ...s, beats, levels: Array.from({ length: beats }, (_, i) => s.levels[i] ?? NORMAL) };
}

/**
 * The same settings with one beat moved on a step: normal, accent, muted, normal.
 * @param {number} beat  0 for the first beat of the bar
 * @returns {Settings}
 */
export function cycleLevel(settings, beat) {
  const s = cleanSettings(settings);
  if (!Number.isInteger(beat) || beat < 0 || beat >= s.beats) return s;
  const next = { [NORMAL]: ACCENT, [ACCENT]: MUTE, [MUTE]: NORMAL };
  s.levels[beat] = next[s.levels[beat]];
  return s;
}

/**
 * The clicks that fall before `until`, starting from the next one due.
 *
 * The caller keeps two numbers between calls: `nextTime`, when the next click falls (on
 * whatever clock it uses, in seconds), and `step`, that click's place in the bar, counting
 * every click from 0 to beats * sub - 1. Clicks are 60 / bpm / sub seconds apart. Because
 * only the gap after each click depends on the settings, a change of tempo takes effect
 * from the next click and the bar carries on.
 *
 * Muted beats are returned too, with level 0, so a view can show them going by.
 *
 * @param {{ settings: Settings, nextTime: number, step: number, until: number }} at
 * @returns {{ clicks: { time: number, beat: number, sub: number, level: number }[], nextTime: number, step: number }}
 */
export function clicksBetween({ settings, nextTime, step, until }) {
  const s = cleanSettings(settings);
  const total = s.beats * s.sub;
  const gap = 60 / s.bpm / s.sub;
  let at = Number.isInteger(step) && step >= 0 ? step % total : 0;
  let time = nextTime;
  const clicks = [];
  while (time < until) {
    const beat = Math.floor(at / s.sub);
    clicks.push({ time, beat, sub: at % s.sub, level: s.levels[beat] });
    time += gap;
    at = (at + 1) % total;
  }
  // Nothing was due: hand back the caller's own place, untouched.
  if (clicks.length === 0) return { clicks, nextTime, step };
  return { clicks, nextTime: time, step: at };
}

/**
 * Moves the caller's place past any clicks that are already in the past, so that after
 * the page has been asleep or held up they are skipped rather than all played at once.
 * The beat keeps its timing: the place moves on by whole clicks.
 * @param {{ settings: Settings, nextTime: number, step: number, now: number }} at
 * @returns {{ nextTime: number, step: number, skipped: number }}
 */
export function catchUp({ settings, nextTime, step, now }) {
  if (!(now > nextTime)) return { nextTime, step, skipped: 0 };
  const s = cleanSettings(settings);
  const total = s.beats * s.sub;
  const gap = 60 / s.bpm / s.sub;
  const skipped = Math.ceil((now - nextTime) / gap);
  const from = Number.isInteger(step) && step >= 0 ? step % total : 0;
  return { nextTime: nextTime + skipped * gap, step: (from + skipped) % total, skipped };
}

/**
 * Tap tempo: the average of the last four gaps between taps, or null until there are two
 * taps. A gap of more than 2.5 seconds starts a new count.
 */
export class TapTempo {
  static MAX_GAP = 2500;
  static INTERVALS = 4;
  #taps = [];

  /** @param {number} ms  when the tap happened, in milliseconds on any steady clock */
  tap(ms) {
    const last = this.#taps.at(-1);
    if (last === undefined || ms - last > TapTempo.MAX_GAP || ms <= last) this.#taps = [];
    this.#taps.push(ms);
    if (this.#taps.length > TapTempo.INTERVALS + 1) this.#taps.shift();
    if (this.#taps.length < 2) return null;
    const avg = (this.#taps.at(-1) - this.#taps[0]) / (this.#taps.length - 1);
    return clampBpm(60_000 / avg);
  }

  reset() {
    this.#taps = [];
  }
}
