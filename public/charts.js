// Pure helpers for the practice log's hand-drawn SVG charts. No DOM and no imports,
// so Node tests can load it and the browser can too.
//
// Colors are CSS variables (--chart-1 … --chart-6, --chart-target, --chart-surface,
// --chart-grid, --chart-text, --chart-text-muted), defined for light and dark in
// /views/log.css. Text never wears a series color: the legend (HTML) carries identity.

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const num = (n) => String(Math.round(n * 100) / 100);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 'YYYY-MM-DD' -> 'Jun 10'. Pure string work, no time zone. */
export function shortDate(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date));
  return m ? `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${Number(m[3])}` : String(date);
}

/** A 1, 2, 5 or 10 times a power of ten near `x`. `round` picks the nearest, else the next one up. */
function niceNumber(x, round) {
  const exp = Math.floor(Math.log10(x));
  const f = x / 10 ** exp;
  const nf = round ? (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) : f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}

/**
 * Round tick values covering [min, max], about `count` of them: niceTicks(0, 47) is
 * [0, 10, 20, 30, 40, 50]. A single value (min === max) gets a small range around it.
 */
export function niceTicks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min > max) [min, max] = [max, min];
  if (min === max) {
    const pad = (Math.abs(min) || 1) * 0.1;
    min -= pad;
    max += pad;
  }
  const step = niceNumber((max - min) / Math.max(1, count - 1), true);
  const first = Math.floor(min / step + 1e-9) * step;
  const last = Math.ceil(max / step - 1e-9) * step;
  const decimals = Math.max(0, -Math.floor(Math.log10(step)));
  const out = [];
  for (let i = 0; first + i * step <= last + step / 2; i++) out.push(Number((first + i * step).toFixed(decimals)));
  return out;
}

/** Maps a domain onto a range. A zero-width domain maps everything to the middle of the range. */
export function scaleLinear([d0, d1], [r0, r1]) {
  if (d0 === d1) return () => (r0 + r1) / 2;
  return (v) => r0 + ((v - d0) / (d1 - d0)) * (r1 - r0);
}

const dayNumber = (date) => {
  const [y, m, d] = String(date).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

/**
 * A scale from 'YYYY-MM-DD' strings to a range: the earliest date lands on r0, the latest on r1,
 * the days between are spaced to scale. One distinct date lands in the middle.
 */
export function scaleDates(dates, [r0, r1]) {
  const days = dates.map(dayNumber).filter(Number.isFinite);
  const scale = scaleLinear([Math.min(...days), Math.max(...days)], [r0, r1]);
  return (date) => scale(dayNumber(date));
}

const A11Y = (title, desc) => `role="img" aria-label="${esc(title ?? 'Chart')}${desc ? `. ${esc(desc)}` : ''}"`;
const slotVar = (slot) => `var(--chart-${((slot - 1) % 6) + 1})`;

/**
 * A line chart over dates.
 * @param {{ series: Array<{ label: string, slot?: number, points: Array<{ date: string, value: number }> }>,
 *   target?: number|null, width: number, height: number, title?: string, unit?: string }} o
 * `slot` (1-6) pins a series to a color so filtering never repaints the survivors.
 */
export function lineChartSvg({ series, target = null, width, height, title = 'Line chart', unit = '' }) {
  const m = { top: 10, right: 14, bottom: 26, left: 38 };
  const all = series.flatMap((s) => s.points);
  const hasTarget = target !== null && target !== undefined && Number.isFinite(target);
  const head = `<svg xmlns="http://www.w3.org/2000/svg" class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ${A11Y(title)}>`;
  if (!all.length) {
    return `${head}<text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="chart-text">No data yet</text></svg>`;
  }

  const values = all.map((p) => p.value).concat(hasTarget ? [target] : []);
  const ticks = niceTicks(Math.min(...values), Math.max(...values), 5);
  const y = scaleLinear([ticks[0], ticks[ticks.length - 1]], [height - m.bottom, m.top]);
  const dates = [...new Set(all.map((p) => p.date))].sort();
  const x = scaleDates(dates, [m.left + 6, width - m.right - 6]);

  const out = [head];
  for (const t of ticks) {
    out.push(
      `<line class="chart-grid" x1="${m.left}" x2="${width - m.right}" y1="${num(y(t))}" y2="${num(y(t))}"/>`,
      `<text class="chart-text" x="${m.left - 6}" y="${num(y(t))}" text-anchor="end" dominant-baseline="middle">${t}</text>`
    );
  }
  // x labels: first, last, and the middle one when the chart is wide enough
  const labelDates = dates.length > 2 && width >= 300 ? [dates[0], dates[Math.floor((dates.length - 1) / 2)], dates[dates.length - 1]] : [dates[0], dates[dates.length - 1]];
  for (const d of new Set(labelDates)) {
    const anchor = d === dates[0] && dates.length > 1 ? 'start' : d === dates[dates.length - 1] && dates.length > 1 ? 'end' : 'middle';
    const px = anchor === 'start' ? m.left : anchor === 'end' ? width - m.right : x(d);
    out.push(`<text class="chart-text" x="${num(px)}" y="${height - 6}" text-anchor="${anchor}">${esc(shortDate(d))}</text>`);
  }
  if (hasTarget) {
    out.push(
      `<line class="chart-target" x1="${m.left}" x2="${width - m.right}" y1="${num(y(target))}" y2="${num(y(target))}" stroke="var(--chart-target)" stroke-width="1.5" stroke-dasharray="6 4"><title>Target ${esc(target)}${esc(unit)}</title></line>`
    );
  }
  series.forEach((s, i) => {
    const color = slotVar(s.slot ?? i + 1);
    const pts = [...s.points].sort((a, b) => a.date.localeCompare(b.date));
    if (pts.length > 1) {
      out.push(
        `<polyline class="chart-line" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map((p) => `${num(x(p.date))},${num(y(p.value))}`).join(' ')}"/>`
      );
    }
    for (const p of pts) {
      out.push(
        `<circle class="chart-dot" cx="${num(x(p.date))}" cy="${num(y(p.value))}" r="4" fill="${color}" stroke="var(--chart-surface)" stroke-width="2"><title>${esc(s.label)}, ${esc(shortDate(p.date))}: ${esc(p.value)}${esc(unit)}</title></circle>`
      );
    }
  });
  out.push('</svg>');
  return out.join('');
}

/**
 * A bar chart from zero. Bars have a 4px rounded top and sit on the baseline.
 * @param {{ bars: Array<{ label: string, value: number }>, width: number, height: number, title?: string, unit?: string }} o
 */
export function barChartSvg({ bars, width, height, title = 'Bar chart', unit = '' }) {
  const m = { top: 10, right: 10, bottom: 26, left: 38 };
  const head = `<svg xmlns="http://www.w3.org/2000/svg" class="chart" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" ${A11Y(title)}>`;
  if (!bars.length) {
    return `${head}<text x="${width / 2}" y="${height / 2}" text-anchor="middle" class="chart-text">No data yet</text></svg>`;
  }
  const ticks = niceTicks(0, Math.max(1, ...bars.map((b) => b.value)), 5);
  const y = scaleLinear([0, ticks[ticks.length - 1]], [height - m.bottom, m.top]);
  const band = (width - m.left - m.right) / bars.length;
  const barW = Math.max(2, Math.min(band - 2, 28)); // 2px gap between neighbours
  const every = Math.max(1, Math.ceil(44 / band)); // thin out labels when bars are narrow

  const out = [head];
  for (const t of ticks) {
    out.push(
      `<line class="chart-grid" x1="${m.left}" x2="${width - m.right}" y1="${num(y(t))}" y2="${num(y(t))}"/>`,
      `<text class="chart-text" x="${m.left - 6}" y="${num(y(t))}" text-anchor="end" dominant-baseline="middle">${t}</text>`
    );
  }
  bars.forEach((b, i) => {
    const cx = m.left + band * i + band / 2;
    const x0 = cx - barW / 2;
    const base = y(0);
    const top = y(b.value);
    const h = base - top;
    const tip = `<title>${esc(b.label)}: ${esc(b.value)}${esc(unit)}</title>`;
    if (h > 0) {
      const r = Math.min(4, h, barW / 2);
      out.push(
        `<path class="chart-bar" fill="var(--chart-1)" d="M${num(x0)},${num(base)} V${num(top + r)} Q${num(x0)},${num(top)} ${num(x0 + r)},${num(top)} H${num(x0 + barW - r)} Q${num(x0 + barW)},${num(top)} ${num(x0 + barW)},${num(top + r)} V${num(base)} Z">${tip}</path>`
      );
    } else {
      out.push(`<rect class="chart-bar-empty" x="${num(x0)}" y="${num(base - 1)}" width="${num(barW)}" height="1" fill="var(--chart-grid)">${tip}</rect>`);
    }
    if ((bars.length - 1 - i) % every === 0) { // the newest bar is always labelled
      out.push(`<text class="chart-text" x="${num(cx)}" y="${height - 6}" text-anchor="middle">${esc(b.label)}</text>`);
    }
  });
  out.push('</svg>');
  return out.join('');
}
