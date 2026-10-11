// A plucked-string sound via Karplus-Strong synthesis: a burst of noise fed
// through a short, slightly lossy delay line sounds surprisingly like a string.
// Buffers are cached per note, so strumming the same chord again is instant.
let ctx = null;
const cache = new Map();

function audio() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

const freqOf = (midi) => 440 * 2 ** ((midi - 69) / 12);

function stringBuffer(ac, midi) {
  const key = `${ac.sampleRate}:${midi}`;
  if (cache.has(key)) return cache.get(key);
  const sr = ac.sampleRate;
  const dur = 2.4;
  const n = Math.floor(sr * dur);
  const buf = ac.createBuffer(1, n, sr);
  const out = buf.getChannelData(0);
  const period = Math.max(2, Math.round(sr / freqOf(midi)));
  const ring = new Float32Array(period);
  // Softened noise burst (a plectrum, not a click).
  let prev = 0;
  for (let i = 0; i < period; i++) {
    const w = Math.random() * 2 - 1;
    prev = prev * 0.5 + w * 0.5;
    ring[i] = prev;
  }
  const decay = 0.9965 - Math.max(0, midi - 52) * 0.00012; // higher strings ring a little shorter
  let idx = 0;
  for (let i = 0; i < n; i++) {
    const next = idx + 1 === period ? 0 : idx + 1;
    const v = ring[idx];
    out[i] = v;
    ring[idx] = decay * 0.5 * (v + ring[next]);
    idx = next;
  }
  // Short fade-out so the tail never clicks.
  const fade = Math.floor(sr * 0.05);
  for (let i = 0; i < fade; i++) out[n - 1 - i] *= i / fade;
  cache.set(key, buf);
  return buf;
}

/**
 * Strums the given MIDI notes (low to high).
 * @param {number[]} midis
 * @param {{ gap?: number, up?: boolean, volume?: number }} opts  gap = seconds between strings
 */
export function strum(midis, { gap = 0.035, up = false, volume = 0.5 } = {}) {
  if (!midis.length) return;
  const ac = audio();
  const master = ac.createGain();
  master.gain.value = volume / Math.sqrt(midis.length);
  master.connect(ac.destination);
  const order = up ? [...midis].reverse() : midis;
  const t0 = ac.currentTime + 0.02;
  order.forEach((m, i) => {
    const src = ac.createBufferSource();
    src.buffer = stringBuffer(ac, m);
    src.connect(master);
    src.start(t0 + i * gap);
  });
}

/** Plays one note. */
export const pluck = (midi) => strum([midi], { volume: 0.6 });
