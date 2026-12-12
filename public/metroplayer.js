// The Metronome tab's player: one for the app, shared by the Metronome page and the small
// indicator in the top bar, so it keeps going from page to page. The timing maths is in
// metrosettings.js; this file keeps the settings, schedules each click on the audio clock
// a moment before it is due, and tells whoever is watching what is going on.
import { keepAwake } from './keepawake.js';
import { PAGE_CLICK_EVENT } from './metronome.js';
import { SUBS, VIEWS, MUTE, ACCENT, clampBpm, cleanSettings, withBeats, cycleLevel, clicksBetween, catchUp, TapTempo } from './metrosettings.js';

/** Where the settings are kept on the device. */
export const STORAGE_KEY = 'woodshed.metronome';

// Seconds of clicks scheduled ahead of the audio clock. A hold-up shorter than this (a page
// being drawn, a file being read) loses nothing; a tempo change is heard at most this much later.
export const LOOK_AHEAD = 0.25;
const LATE_OK = 0.03; // a click no later than this is played at once rather than skipped
const INTERVAL = 25; // ms between scheduler runs
const LEAD_IN = 0.06; // seconds from pressing start to the first click
const RAMP = 0.005; // 5 ms gain ramps, so clicks, starts, and stops do not pop
const CLICK = 0.04; // seconds per click
const IDLE = 400; // ms after stopping before the audio clock is put to sleep

// Pitch and loudness: the accent is highest, a click inside a beat lowest and quietest.
const SOUND = {
  accent: { freq: 1760, peak: 0.6 },
  normal: { freq: 1175, peak: 0.45 },
  inside: { freq: 880, peak: 0.22 },
};

const freeze = (s) => Object.freeze({ ...s, levels: Object.freeze([...s.levels]) });

function deviceStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Builds a metronome. The app uses the one instance below; the arguments are there so
 * the tests can run it on a fake audio clock.
 * @param {object} [parts]
 * @param {() => AudioContext} [parts.makeContext]  called on the first start
 * @param {{ getItem(k: string): string | null, setItem(k: string, v: string): void } | null} [parts.storage]
 * @param {EventTarget & { visibilityState: string } | null} [parts.page]  the document
 * @param {{ hold(reason: string): void, release(reason: string): void }} [parts.keep]
 * @param {() => number} [parts.clockMs]  a steady clock for tap tempo
 */
export function createMetronome({
  makeContext = () => new AudioContext(),
  storage = deviceStorage(),
  page = typeof document === 'undefined' ? null : document,
  keep = keepAwake,
  clockMs = () => performance.now(),
} = {}) {
  let settings = freeze(cleanSettings(load()));
  let ctx = null;
  let out = null; // the gain node every click of this run goes through
  let timer = null;
  let nextTime = 0; // audio time of the next click to schedule
  let step = 0; // that click's place in the bar
  let beatCount = -1; // beats scheduled since start, counting from 0
  let queue = []; // clicks scheduled and not yet due
  let shown = null; // the click that most recently became due
  const taps = new TapTempo();
  const subscribers = new Set();

  function load() {
    try {
      return JSON.parse(storage?.getItem(STORAGE_KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  function save() {
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      /* storage is full or refused: the settings last for this visit */
    }
  }

  function notify() {
    for (const fn of [...subscribers]) {
      try {
        fn();
      } catch {
        /* a view that has gone away must not stop the others */
      }
    }
  }

  const isRunning = () => timer !== null;

  function sound(time, { freq, peak }) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.frequency.value = freq;
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(peak, time + RAMP);
    env.gain.exponentialRampToValueAtTime(0.01, time + CLICK - RAMP);
    env.gain.linearRampToValueAtTime(0, time + CLICK);
    osc.connect(env).connect(out);
    osc.start(time);
    osc.stop(time + CLICK + 0.01);
  }

  function schedule() {
    const now = ctx.currentTime;
    // After the timer was held up for longer than the look-ahead, skip what is well past
    // instead of playing it all at once.
    const caught = catchUp({ settings, nextTime, step, now: now - LATE_OK });
    if (caught.skipped > 0) {
      const from = step;
      beatCount += Math.ceil((from + caught.skipped) / settings.sub) - Math.ceil(from / settings.sub);
      nextTime = caught.nextTime;
      step = caught.step;
    }
    const due = clicksBetween({ settings, nextTime, step, until: now + LOOK_AHEAD });
    const gap = 60 / settings.bpm / settings.sub;
    for (const c of due.clicks) {
      if (c.sub === 0 || beatCount < 0) beatCount += 1;
      queue.push({ ...c, beatStart: c.time - c.sub * gap, beatCount });
      if (c.level === MUTE) continue;
      sound(Math.max(c.time, now), c.sub > 0 ? SOUND.inside : c.level === ACCENT ? SOUND.accent : SOUND.normal);
    }
    nextTime = due.nextTime;
    step = due.step;
  }

  /** Starts the click. Does nothing if it is already going. False if the phone cannot make sound. */
  function start() {
    if (isRunning()) return true;
    try {
      ctx ??= makeContext();
      // Harmless when the clock is running; needed after it was put to sleep or never woke.
      Promise.resolve(ctx.resume?.()).catch(() => {});
      out = ctx.createGain();
      out.connect(ctx.destination);
    } catch {
      out = null;
      return false;
    }
    nextTime = ctx.currentTime + LEAD_IN;
    step = 0;
    beatCount = -1;
    queue = [];
    shown = null;
    timer = setInterval(schedule, INTERVAL);
    schedule();
    keep.hold('metronome');
    notify();
    return true;
  }

  function stop() {
    if (!isRunning()) return;
    clearInterval(timer);
    timer = null;
    queue = [];
    shown = null;
    // Fade the output rather than cut it, which also silences clicks already scheduled.
    const old = out;
    out = null;
    const now = ctx.currentTime;
    old.gain.cancelScheduledValues?.(now);
    old.gain.setValueAtTime(1, now);
    old.gain.linearRampToValueAtTime(0, now + RAMP);
    setTimeout(() => {
      old.disconnect();
      // Nothing is playing: let the phone's audio rest until the next start.
      if (!isRunning()) Promise.resolve(ctx.suspend?.()).catch(() => {});
    }, IDLE);
    keep.release('metronome');
    notify();
  }

  /**
   * Changes settings: any of bpm, beats, sub, levels, view. A value that is not valid
   * leaves that setting as it was. Takes effect at once; a change to the beats in a bar
   * or the clicks per beat starts the bar again from beat 1.
   */
  function set(patch) {
    const p = patch !== null && typeof patch === 'object' ? patch : {};
    let next = cleanSettings(settings);
    if (p.bpm !== undefined && p.bpm !== null && String(p.bpm).trim() !== '' && Number.isFinite(Number(p.bpm))) next.bpm = clampBpm(p.bpm);
    if (p.beats !== undefined) next = withBeats(next, p.beats);
    if (SUBS.includes(p.sub)) next.sub = p.sub;
    if (Array.isArray(p.levels)) next = cleanSettings({ ...next, levels: p.levels });
    if (VIEWS.includes(p.view)) next.view = p.view;
    if (next.beats !== settings.beats || next.sub !== settings.sub) step = 0;
    settings = freeze(next);
    save();
    notify();
  }

  /** A tap on a beat: normal, accent, muted, normal. */
  function tapBeat(beat) {
    settings = freeze(cycleLevel(settings, beat));
    save();
    notify();
  }

  /** A tap on the tap-tempo button. Sets the tempo once there are two taps; returns it, or null. */
  function tapTempo() {
    const bpm = taps.tap(clockMs());
    if (bpm !== null) set({ bpm });
    return bpm;
  }

  /**
   * The click that most recently became due, for drawing: its beat and place inside the
   * beat, its level, when its beat began (audio time), and how many beats have gone by
   * since start. Null when stopped or before the first click.
   */
  function current() {
    if (!isRunning()) return null;
    const now = ctx.currentTime;
    while (queue.length > 0 && queue[0].time <= now) shown = queue.shift();
    return shown;
  }

  page?.addEventListener('visibilitychange', () => {
    if (page.visibilityState === 'hidden') stop();
  });
  // The song or practice page started its own metronome: two clicks at once help no one.
  page?.addEventListener(PAGE_CLICK_EVENT, stop);

  return {
    /** The settings now. Read only: change them with set(). */
    get settings() {
      return settings;
    },
    isRunning,
    start,
    stop,
    set,
    tapBeat,
    tapTempo,
    /** The audio clock in seconds, or 0 before the first start. */
    now: () => ctx?.currentTime ?? 0,
    current,
    /** Calls `fn` on start, stop, and any settings change. Returns a function that stops the calls. */
    subscribe(fn) {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
}

/** The app's metronome. */
export const metronome = createMetronome();
