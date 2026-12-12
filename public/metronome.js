// Small Web Audio metronome for chord sheets and the practice routine (alphaTab has its own
// for tabs). The timing maths is in pure functions; only the Metronome class touches Web Audio,
// and only once it starts, so this module imports fine under Node.

export const MIN_BPM = 30;
export const MAX_BPM = 250;
export const DEFAULT_BPM = 80;

/**
 * Fired on the document when one of these starts, so the Metronome tab's player
 * (public/metroplayer.js), which keeps going from page to page, can stop.
 */
export const PAGE_CLICK_EVENT = 'woodshed:page-metronome-start';

const LOOK_AHEAD = 0.1; // seconds of beats scheduled ahead of the audio clock
const INTERVAL = 25; // ms between scheduler runs
const RAMP = 0.005; // 5 ms gain ramps, so clicks, starts and stops don't pop
const CLICK = 0.05; // seconds per click

// A tempo within the metronome's range, rounded. Anything that isn't a number gives the default.
export function clampBpm(n) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return DEFAULT_BPM;
  return Math.min(MAX_BPM, Math.max(MIN_BPM, v));
}

// Beat k falls at start + k * 60 / bpm (seconds). Returns the beats from fromBeat that fall
// before until, each with its time, number and whether it starts a bar.
export function beatTimes({ start, bpm, fromBeat = 0, until, beatsPerBar = 4 }) {
  const out = [];
  const step = 60 / bpm;
  for (let k = fromBeat; ; k++) {
    const time = start + k * step;
    if (!(time < until)) break;
    out.push({ time, beat: k, accent: k % beatsPerBar === 0 });
  }
  return out;
}

// Tap tempo: the average of the last four intervals between taps, null until two taps. A gap
// over two seconds starts a new series.
export class TapTempo {
  static MAX_GAP = 2000;
  static INTERVALS = 4;
  #taps = [];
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

function cleanBeatsPerBar(n) {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= 1 && v <= 16 ? v : 4;
}

export class Metronome {
  // `context` is for tests; the browser gets a real AudioContext on the first start.
  constructor({ context = null } = {}) {
    this.ctx = context;
    this.timer = null;
    this.out = null;
    this.onBeat = null; // onBeat(beat, accent, time): called as each beat is scheduled
    this.beatsPerBar = 4;
    this.#bpm = DEFAULT_BPM;
    this.#origin = 0;
    this.#next = 0;
  }

  #bpm;
  #origin; // audio time of beat 0 at the current tempo
  #next; // number of the next beat to schedule

  get running() {
    return this.timer !== null;
  }

  get bpm() {
    return this.#bpm;
  }

  // The song page sets the tempo by assignment.
  set bpm(v) {
    this.setBpm(v);
  }

  start(bpm, { beatsPerBar = 4 } = {}) {
    if (this.running) this.stop();
    this.#bpm = clampBpm(bpm);
    this.beatsPerBar = cleanBeatsPerBar(beatsPerBar);
    this.ctx ??= new AudioContext();
    this.ctx.resume?.();
    this.out = this.ctx.createGain();
    this.out.connect(this.ctx.destination);
    this.#origin = this.ctx.currentTime + 0.05;
    this.#next = 0;
    this.timer = setInterval(() => this.#schedule(), INTERVAL);
    this.#schedule();
    globalThis.document?.dispatchEvent(new Event(PAGE_CLICK_EVENT));
  }

  // While running, the beat after the last scheduled one is the first at the new tempo: the
  // origin moves so that beat numbering (and so the accents) carries on.
  setBpm(bpm) {
    const next = clampBpm(bpm);
    if (this.running && this.#next > 0) {
      const last = this.#next - 1;
      const lastTime = this.#origin + (last * 60) / this.#bpm;
      this.#origin = lastTime - (last * 60) / next;
    }
    this.#bpm = next;
  }

  stop() {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
    // Fade the output out rather than cut it, which also silences clicks already queued.
    const out = this.out;
    this.out = null;
    const now = this.ctx.currentTime;
    out.gain.cancelScheduledValues?.(now);
    out.gain.setValueAtTime(1, now);
    out.gain.linearRampToValueAtTime(0, now + RAMP);
    setTimeout(() => out.disconnect(), (LOOK_AHEAD + CLICK) * 1000 + 50);
  }

  #schedule() {
    const now = this.ctx.currentTime;
    const step = 60 / this.#bpm;
    // After the page was throttled or asleep, skip the beats already in the past instead of
    // playing them all at once.
    const due = Math.ceil((now - this.#origin) / step);
    if (due > this.#next) this.#next = due;
    const beats = beatTimes({
      start: this.#origin,
      bpm: this.#bpm,
      fromBeat: this.#next,
      until: now + LOOK_AHEAD,
      beatsPerBar: this.beatsPerBar,
    });
    for (const { time, beat, accent } of beats) {
      this.#click(time, accent);
      this.#next = beat + 1;
      this.onBeat?.(beat, accent, time);
    }
  }

  #click(t, accent) {
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.frequency.value = accent ? 1500 : 1000;
    const peak = accent ? 0.6 : 0.4;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + RAMP);
    env.gain.exponentialRampToValueAtTime(0.01, t + CLICK - RAMP);
    env.gain.linearRampToValueAtTime(0, t + CLICK);
    osc.connect(env).connect(this.out);
    osc.start(t);
    osc.stop(t + CLICK + 0.01);
  }
}
