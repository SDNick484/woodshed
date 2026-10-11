// SVG drawing for the fretboard page and chord diagrams. Returns markup strings;
// colors come from CSS classes so the drawings follow the app theme.
import {
  STRING_NUMBERS, INTERVAL_LABELS, midiAt, noteName, pitchClass, boxBaseFret,
} from './chords.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const STRING_LABELS = { 1: 'e', 2: 'B', 3: 'G', 4: 'D', 5: 'A', 6: 'E' };
const INLAYS = [3, 5, 7, 9, 15, 17, 19, 21];

/**
 * What to print inside a dot.
 * mode: 'finger' | 'note' | 'interval' | 'none'
 */
export function dotLabel(mode, { string, fret, finger, rootPc, flats }) {
  const pc = pitchClass(midiAt(string, fret));
  if (mode === 'note') return noteName(pc, flats);
  if (mode === 'interval') return rootPc == null ? '' : INTERVAL_LABELS[pitchClass(pc - rootPc)];
  if (mode === 'finger') return finger ? String(finger) : '';
  return '';
}

/** Turns a chord shape into neck dots. */
export function shapeDots(shape, { mode = 'finger', rootPc = null, flats = false, kind = 'note' } = {}) {
  return shape.frets
    .map((fret, i) => ({ string: STRING_NUMBERS[i], fret, finger: shape.fingers[i] }))
    .filter((d) => d.fret >= 0)
    .map((d) => {
      const isRoot = rootPc != null && pitchClass(midiAt(d.string, d.fret)) === rootPc;
      return { ...d, kind: isRoot ? 'root' : kind, label: dotLabel(mode, { ...d, rootPc, flats }) };
    });
}

/**
 * Horizontal neck, nut on the left, high e on top (same as tab).
 * opts.dots:   [{ string, fret, label, kind: 'root'|'note'|'ghost'|'hint' }]  (fret 0 = open string)
 * opts.muted:  [string numbers] drawn as × at the nut
 * opts.barre:  { fret, from, to }
 * opts.frets:  number of frets to draw (default 12)
 * opts.clickable: adds data-string/data-fret hit areas for every position
 */
export function neckSvg({ dots = [], muted = [], barre = null, frets = 12, clickable = false, title = '' } = {}) {
  const FW = 54; // fret width
  const SS = 24; // string spacing
  const NUT = 52; // x of the nut
  const TOP = 18;
  const y = (s) => TOP + (s - 1) * SS;
  const xFret = (f) => NUT + f * FW; // fret wire f
  const xDot = (f) => (f === 0 ? NUT - 17 : NUT + (f - 0.5) * FW);
  const W = NUT + frets * FW + 12;
  const H = TOP + 5 * SS + 34;
  const parts = [];

  parts.push(`<svg class="neck" viewBox="0 0 ${W} ${H}" width="${W}" role="img" aria-label="${esc(title || 'Fretboard')}" xmlns="http://www.w3.org/2000/svg">`);
  if (title) parts.push(`<title>${esc(title)}</title>`);

  // wood + inlays
  parts.push(`<rect class="fb-wood" x="${NUT}" y="${TOP - 8}" width="${frets * FW}" height="${5 * SS + 16}" rx="3"/>`);
  for (const f of INLAYS.filter((f) => f <= frets)) {
    parts.push(`<circle class="fb-inlay" cx="${xDot(f)}" cy="${y(3.5)}" r="5"/>`);
  }
  if (frets >= 12) {
    parts.push(`<circle class="fb-inlay" cx="${xDot(12)}" cy="${y(2.5)}" r="5"/><circle class="fb-inlay" cx="${xDot(12)}" cy="${y(4.5)}" r="5"/>`);
  }
  // frets + nut
  for (let f = 1; f <= frets; f++) {
    parts.push(`<line class="fb-fret" x1="${xFret(f)}" y1="${TOP - 8}" x2="${xFret(f)}" y2="${y(6) + 8}"/>`);
  }
  parts.push(`<rect class="fb-nut" x="${NUT - 4}" y="${TOP - 9}" width="6" height="${5 * SS + 18}" rx="1.5"/>`);
  // strings (thicker toward the low E) + labels
  for (const s of STRING_NUMBERS) {
    const w = 0.9 + (s - 1) * 0.38;
    parts.push(`<line class="fb-string" x1="${NUT}" y1="${y(s)}" x2="${W - 12}" y2="${y(s)}" stroke-width="${w.toFixed(2)}"/>`);
    parts.push(`<text class="fb-strlabel" x="10" y="${y(s) + 4}">${STRING_LABELS[s]}</text>`);
  }
  // fret numbers
  for (let f = 1; f <= frets; f++) {
    const marked = INLAYS.includes(f) || f === 12;
    parts.push(`<text class="fb-fretnum${marked ? ' marked' : ''}" x="${xDot(f)}" y="${y(6) + 26}" text-anchor="middle">${f}</text>`);
  }
  // click targets under the dots
  if (clickable) {
    for (const s of STRING_NUMBERS) {
      for (let f = 0; f <= frets; f++) {
        const x0 = f === 0 ? NUT - 30 : xFret(f - 1);
        const w = f === 0 ? 30 : FW;
        parts.push(`<rect class="fb-hit" data-string="${s}" data-fret="${f}" x="${x0}" y="${y(s) - SS / 2}" width="${w}" height="${SS}"/>`);
      }
    }
  }
  // barre
  if (barre && barre.fret > 0 && barre.fret <= frets) {
    const y1 = y(barre.to) - 10;
    const y2 = y(barre.from) + 10;
    parts.push(`<rect class="fb-barre" x="${xDot(barre.fret) - 10}" y="${y1}" width="20" height="${y2 - y1}" rx="10"/>`);
  }
  // muted strings
  for (const s of muted) {
    parts.push(`<text class="fb-muted" x="${NUT - 17}" y="${y(s) + 5}" text-anchor="middle">×</text>`);
  }
  // dots
  for (const d of dots) {
    if (d.fret > frets) continue;
    const cx = xDot(d.fret);
    const cy = y(d.string);
    const open = d.fret === 0;
    parts.push(
      `<g class="fb-dot ${d.kind ?? 'note'}${open ? ' open' : ''}" data-string="${d.string}" data-fret="${d.fret}">` +
        `<circle cx="${cx}" cy="${cy}" r="${open ? 8 : 10}"/>` +
        (d.label ? `<text x="${cx}" y="${cy + 4}" text-anchor="middle">${esc(d.label)}</text>` : '') +
        `</g>`
    );
  }
  parts.push('</svg>');
  return parts.join('');
}

/**
 * Classic vertical chord box: low E on the left, nut on top.
 * Dots show finger numbers; ○ open, × muted; "5fr" when the shape starts up the neck.
 */
export function chordBoxSvg(shape, { title = '', rootPc = null, size = 1 } = {}) {
  const SS = 18; // string spacing
  const FS = 22; // fret spacing
  const L = 32; // room for a "10fr" label
  const T = 26;
  const ROWS = 4;
  const base = boxBaseFret(shape);
  const rows = Math.max(ROWS, Math.max(...shape.frets.filter((f) => f > 0), base) - base + 1);
  const W = L + 5 * SS + 18;
  const H = T + rows * FS + 10;
  const x = (i) => L + i * SS; // i = 0 for low E
  const yRow = (f) => T + (f - base + 0.5) * FS;
  const p = [];
  p.push(`<svg class="chord-box" viewBox="0 0 ${W} ${H}" width="${Math.round(W * size)}" height="${Math.round(H * size)}" role="img" aria-label="${esc(title)}" xmlns="http://www.w3.org/2000/svg">`);
  if (title) p.push(`<title>${esc(title)}</title>`);
  for (let r = 0; r <= rows; r++) {
    const isNut = r === 0 && base === 1;
    p.push(`<line class="${isNut ? 'cb-nut' : 'cb-fret'}" x1="${x(0)}" y1="${T + r * FS}" x2="${x(5)}" y2="${T + r * FS}"/>`);
  }
  for (let i = 0; i < 6; i++) p.push(`<line class="cb-string" x1="${x(i)}" y1="${T}" x2="${x(i)}" y2="${T + rows * FS}"/>`);
  if (base > 1) p.push(`<text class="cb-base" x="${L - 6}" y="${T + FS * 0.5 + 4}" text-anchor="end">${base}fr</text>`);
  if (shape.barre) {
    const i1 = STRING_NUMBERS.indexOf(shape.barre.from);
    const i2 = STRING_NUMBERS.indexOf(shape.barre.to);
    const cy = yRow(shape.barre.fret);
    p.push(`<rect class="cb-barre" x="${x(i1) - 7}" y="${cy - 7}" width="${x(i2) - x(i1) + 14}" height="14" rx="7"/>`);
  }
  shape.frets.forEach((f, i) => {
    const s = STRING_NUMBERS[i];
    if (f < 0) p.push(`<text class="cb-mark" x="${x(i)}" y="${T - 8}" text-anchor="middle">×</text>`);
    else if (f === 0) p.push(`<circle class="cb-open" cx="${x(i)}" cy="${T - 12}" r="4.5"/>`);
    else {
      const isRoot = rootPc != null && pitchClass(midiAt(s, f)) === rootPc;
      const onBarre = shape.barre && f === shape.barre.fret && s <= shape.barre.from && s >= shape.barre.to && shape.fingers[i] === 1;
      if (onBarre && !isRoot) return; // the barre bar already shows it
      p.push(`<circle class="cb-dot${isRoot ? ' root' : ''}" cx="${x(i)}" cy="${yRow(f)}" r="7.5"/>`);
      if (shape.fingers[i]) p.push(`<text class="cb-finger" x="${x(i)}" y="${yRow(f) + 3.5}" text-anchor="middle">${shape.fingers[i]}</text>`);
    }
  });
  p.push('</svg>');
  return p.join('');
}
