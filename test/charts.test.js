// Chart helpers: scale maths and SVG output (spec 4.5.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { niceTicks, scaleLinear, scaleDates, lineChartSvg, barChartSvg, shortDate } from '../public/charts.js';

test('niceTicks rounds outward to a 1, 2 or 5 step', () => {
  assert.deepEqual(niceTicks(0, 47), [0, 10, 20, 30, 40, 50]);
  assert.deepEqual(niceTicks(0, 1), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  const t = niceTicks(55, 83);
  assert.ok(t[0] <= 55 && t[t.length - 1] >= 83);
});

test('niceTicks with one value does not divide by zero and contains it', () => {
  for (const v of [60, 0, 1, -5]) {
    const t = niceTicks(v, v);
    assert.ok(t.length >= 2, `${v}`);
    assert.ok(t.every(Number.isFinite), `${v}`);
    assert.ok(t.includes(v) || (t[0] <= v && t[t.length - 1] >= v), `${v}`);
  }
  assert.ok(niceTicks(60, 60).includes(60));
});

test('niceTicks has no float noise', () => {
  assert.deepEqual(niceTicks(0, 0.7, 5), [0, 0.2, 0.4, 0.6, 0.8]);
});

test('scaleLinear maps the domain onto the range', () => {
  assert.equal(scaleLinear([0, 10], [0, 100])(5), 50);
  assert.equal(scaleLinear([0, 10], [100, 0])(0), 100); // inverted, like an SVG y axis
  assert.equal(scaleLinear([4, 4], [0, 100])(4), 50);
});

test('scaleDates puts the ends on the range ends, spaces days to scale, and centres one date', () => {
  const dates = ['2026-06-01', '2026-06-03', '2026-06-11'];
  const s = scaleDates(dates, [10, 110]);
  assert.equal(s('2026-06-01'), 10);
  assert.equal(s('2026-06-11'), 110);
  assert.equal(s('2026-06-03'), 30);
  assert.equal(scaleDates(['2026-06-05'], [0, 100])('2026-06-05'), 50);
  // across a month and a year boundary
  assert.equal(scaleDates(['2026-12-31', '2027-01-02'], [0, 100])('2027-01-01'), 50);
});

test('lineChartSvg with one point renders a circle and no line', () => {
  const svg = lineChartSvg({ series: [{ label: 'C ↔ G', points: [{ date: '2026-06-10', value: 24 }] }], width: 320, height: 180 });
  assert.match(svg, /<circle /);
  assert.doesNotMatch(svg, /<polyline/);
  assert.match(svg, /^<svg /);
});

test('lineChartSvg draws a line per series and pins colors by slot', () => {
  const pts = [{ date: '2026-06-10', value: 20 }, { date: '2026-06-12', value: 30 }];
  const svg = lineChartSvg({ series: [{ label: 'a', points: pts }, { label: 'b', slot: 4, points: pts }], width: 320, height: 180 });
  assert.equal((svg.match(/<polyline/g) ?? []).length, 2);
  assert.match(svg, /stroke="var\(--chart-1\)"/);
  assert.match(svg, /stroke="var\(--chart-4\)"/);
});

test('a target renders a dashed line, and no target renders none', () => {
  const series = [{ label: 'Spider', points: [{ date: '2026-06-10', value: 60 }, { date: '2026-06-12', value: 66 }] }];
  const withTarget = lineChartSvg({ series, target: 80, width: 320, height: 180 });
  assert.match(withTarget, /stroke-dasharray/);
  assert.match(withTarget, /--chart-target/);
  assert.doesNotMatch(lineChartSvg({ series, width: 320, height: 180 }), /stroke-dasharray/);
  assert.doesNotMatch(lineChartSvg({ series, target: null, width: 320, height: 180 }), /stroke-dasharray/);
});

test('label text is escaped', () => {
  const evil = '<script>alert(1)</script>';
  const line = lineChartSvg({ series: [{ label: evil, points: [{ date: '2026-06-10', value: 5 }] }], width: 320, height: 180, title: evil });
  const bar = barChartSvg({ bars: [{ label: evil, value: 5 }], width: 320, height: 180, title: evil });
  for (const svg of [line, bar]) {
    assert.doesNotMatch(svg, /<script>/);
    assert.match(svg, /&lt;script&gt;/);
  }
});

test('empty charts say so instead of throwing', () => {
  assert.match(lineChartSvg({ series: [], width: 300, height: 100 }), /No data yet/);
  assert.match(barChartSvg({ bars: [], width: 300, height: 100 }), /No data yet/);
  assert.match(lineChartSvg({ series: [{ label: 'x', points: [] }], width: 300, height: 100 }), /No data yet/);
});

test('barChartSvg draws one bar per value and handles all zeros', () => {
  const svg = barChartSvg({ bars: [{ label: 'a', value: 10 }, { label: 'b', value: 0 }, { label: 'c', value: 25 }], width: 320, height: 160 });
  assert.equal((svg.match(/class="chart-bar"/g) ?? []).length, 2);
  assert.equal((svg.match(/class="chart-bar-empty"/g) ?? []).length, 1);
  const zeros = barChartSvg({ bars: [{ label: 'a', value: 0 }], width: 320, height: 160 });
  assert.doesNotMatch(zeros, /NaN/);
});

test('no chart output contains NaN or Infinity', () => {
  const one = lineChartSvg({ series: [{ label: 'x', points: [{ date: '2026-06-10', value: 60 }] }], target: 60, width: 320, height: 180 });
  assert.doesNotMatch(one, /NaN|Infinity/);
});

test('shortDate', () => {
  assert.equal(shortDate('2026-06-10'), 'Jun 10');
  assert.equal(shortDate('2026-01-05'), 'Jan 5');
});
