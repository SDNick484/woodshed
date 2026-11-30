// Practice log (#/log): progress charts, the sessions list and the "Log practice" form.
import { esc, h, api, onLeave, useStyles } from '/lib.js';
import { pairLabel } from '/model.js';
import { barChartSvg, lineChartSvg, shortDate } from '/charts.js';
import { sessionForm, localDate } from '/sessionform.js';

const MAX_PAIR_LINES = 6; // one color slot each; colors are never reused or cycled
const LIST_LIMIT = 50;

const fullDate = (date) => `${shortDate(date)}${date.slice(0, 4) === localDate().slice(0, 4) ? '' : `, ${date.slice(0, 4)}`}`;

/** A collapsed table with the same numbers as the chart, for screen readers and light-mode contrast. */
function tableView(headers, rows) {
  if (!rows.length) return '';
  return `<details class="chart-table"><summary>Show as table</summary><div class="scroll"><table>
    <thead><tr>${headers.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div></details>`;
}

export default async function logView(view) {
  view.className = '';
  document.title = 'Log · Woodshed';
  await useStyles('/views/log.css');

  const el = h(`
    <section class="log">
      <div class="log-head">
        <div><h1>Log</h1><div class="sub">Your practice and how it is going.</div></div>
        <button class="btn btn-accent" id="new" type="button">Log practice</button>
      </div>
      <div id="form-slot"></div>
      <div class="log-cards" id="charts"></div>
      <h2 class="log-list-head">Sessions</h2>
      <ul class="log-list" id="list"></ul>
      <p class="log-more" id="more" hidden></p>
    </section>`);
  view.replaceChildren(el);

  const slot = el.querySelector('#form-slot');
  const newBtn = el.querySelector('#new');
  const closeForm = () => {
    slot.replaceChildren();
    newBtn.hidden = false;
  };
  const chartsEl = el.querySelector('#charts');
  const list = el.querySelector('#list');
  const more = el.querySelector('#more');

  let progress = { weeks: [], pairs: [], exercises: [] };
  let sessions = [];
  let songs = [];
  let exercises = [];
  let selected = null; // pair key -> color slot, once the picker has been touched
  let editingId = null;
  let deletingId = null;
  let listError = '';

  // ---------------------------------------------------------------- data
  async function load() {
    const [p, s] = await Promise.all([api('/progress?weeks=12'), api(`/sessions?limit=${LIST_LIMIT}`)]);
    progress = p;
    sessions = s;
  }

  async function loadFormData() {
    [songs, exercises] = await Promise.all([api('/songs').catch(() => []), api('/exercises').catch(() => [])]);
  }

  // ---------------------------------------------------------------- charts
  const widthOf = (node) => Math.max(220, Math.floor(node.clientWidth || 320));

  function pairSelection() {
    const pairs = progress.pairs;
    if (selected === null) {
      selected = new Map(pairs.slice(0, MAX_PAIR_LINES).map((p, i) => [p.pair, i + 1]));
    }
    for (const key of [...selected.keys()]) if (!pairs.some((p) => p.pair === key)) selected.delete(key);
    return pairs.filter((p) => selected.has(p.pair));
  }

  function togglePair(key) {
    if (selected.has(key)) selected.delete(key);
    else if (selected.size < MAX_PAIR_LINES) {
      const used = new Set(selected.values());
      selected.set(key, [1, 2, 3, 4, 5, 6].find((n) => !used.has(n)));
    }
    paintCharts();
  }

  function weeksCard() {
    const bars = progress.weeks.map((w) => ({ label: shortDate(w.week_start), value: w.minutes }));
    const total = bars.reduce((n, b) => n + b.value, 0);
    return `<section class="chart-card wide" aria-labelledby="c-weeks">
      <h2 id="c-weeks">Minutes per week</h2>
      <p class="chart-sub">Last 12 weeks, weeks start Monday.</p>
      ${total ? `<div class="chart-body" data-chart="weeks"></div>` : '<p class="empty">No practice logged in the last 12 weeks.</p>'}
      ${total ? tableView(['Week of', 'Minutes'], progress.weeks.map((w) => [shortDate(w.week_start), w.minutes])) : ''}
    </section>`;
  }

  function changesCard() {
    const { pairs } = progress;
    if (!pairs.length) {
      return `<section class="chart-card" aria-labelledby="c-ch"><h2 id="c-ch">Chord changes</h2><p class="chart-sub">Best count in one minute, per day.</p><p class="empty">No chord changes logged yet.</p></section>`;
    }
    const shown = pairSelection();
    const picker = pairs.length > MAX_PAIR_LINES;
    const legend = picker
      ? `<div class="chart-legend" role="group" aria-label="Chord pairs to show">${pairs
          .map((p) => {
            const slot = selected.get(p.pair);
            const full = !slot && selected.size >= MAX_PAIR_LINES;
            return `<button type="button" data-pair="${esc(p.pair)}" aria-pressed="${Boolean(slot)}"${full ? ' disabled' : ''}><span class="swatch" style="--c:${slot ? `var(--chart-${slot})` : 'transparent'}"></span>${esc(p.label)}</button>`;
          })
          .join('')}</div>`
      : shown.length > 1
        ? `<ul class="chart-legend">${shown.map((p) => `<li><span class="swatch" style="--c:var(--chart-${selected.get(p.pair)})"></span>${esc(p.label)}</li>`).join('')}</ul>`
        : '';
    const rows = shown.flatMap((p) => p.points.map((pt) => [p.label, shortDate(pt.date), pt.best]));
    return `<section class="chart-card" aria-labelledby="c-ch">
      <h2 id="c-ch">Chord changes</h2>
      <p class="chart-sub">Best count in one minute, per day.${picker ? ` Showing ${shown.length} of ${pairs.length} pairs (up to ${MAX_PAIR_LINES}).` : ''}</p>
      ${legend}
      ${shown.length ? '<div class="chart-body" data-chart="changes"></div>' : '<p class="empty">Pick a pair to see it.</p>'}
      ${tableView(['Pair', 'Day', 'Best'], rows)}
    </section>`;
  }

  function tempoCard() {
    const { exercises: list } = progress;
    if (!list.length) {
      return `<section class="chart-card" aria-labelledby="c-tp"><h2 id="c-tp">Tempo</h2><p class="chart-sub">Best bpm per day, per exercise.</p><p class="empty">No tempos logged yet.</p></section>`;
    }
    const rows = list.flatMap((e) => e.points.map((pt) => [e.name, shortDate(pt.date), pt.best]));
    return `<section class="chart-card" aria-labelledby="c-tp">
      <h2 id="c-tp">Tempo</h2>
      <p class="chart-sub">Best bpm per day, per exercise. The dashed line is the current target.</p>
      <div class="tempo-grid">${list
        .map(
          (e, i) => `<div><h3>${esc(e.name)}</h3>
            ${e.target_bpm ? `<ul class="chart-legend"><li><span class="swatch dashed"></span>Target ${e.target_bpm} bpm</li></ul>` : ''}
            <div class="chart-body" data-chart="tempo" data-i="${i}"></div></div>`
        )
        .join('')}</div>
      ${tableView(['Exercise', 'Day', 'Best bpm'], rows)}
    </section>`;
  }

  function drawCharts() {
    for (const node of chartsEl.querySelectorAll('[data-chart]')) {
      const width = widthOf(node);
      const kind = node.dataset.chart;
      if (kind === 'weeks') {
        node.innerHTML = barChartSvg({
          bars: progress.weeks.map((w) => ({ label: shortDate(w.week_start), value: w.minutes })),
          width,
          height: 170,
          title: 'Minutes practiced per week',
          unit: ' min',
        });
      } else if (kind === 'changes') {
        node.innerHTML = lineChartSvg({
          series: pairSelection().map((p) => ({ label: p.label, slot: selected.get(p.pair), points: p.points.map((x) => ({ date: x.date, value: x.best })) })),
          width,
          height: 200,
          title: 'Best chord changes in one minute per day',
        });
      } else {
        const e = progress.exercises[Number(node.dataset.i)];
        node.innerHTML = lineChartSvg({
          series: [{ label: e.name, slot: 1, points: e.points.map((x) => ({ date: x.date, value: x.best })) }],
          target: e.target_bpm,
          width,
          height: 170,
          title: `${e.name} tempo per day`,
          unit: ' bpm',
        });
      }
    }
  }

  function paintCharts() {
    // The details elements keep their open state across a repaint.
    const open = [...chartsEl.querySelectorAll('details')].map((d) => d.open);
    chartsEl.innerHTML = weeksCard() + changesCard() + tempoCard();
    chartsEl.querySelectorAll('details').forEach((d, i) => (d.open = open[i] ?? false));
    drawCharts();
  }

  chartsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pair]');
    if (b && !b.disabled) togglePair(b.dataset.pair);
  });

  let frame = 0;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(drawCharts);
  });
  ro.observe(chartsEl);
  onLeave(() => {
    ro.disconnect();
    cancelAnimationFrame(frame);
  });

  // ---------------------------------------------------------------- sessions list
  function itemHtml(s) {
    const changes = s.changes.map((c) => `${esc(pairLabel(c.pair))} <b>${c.count}</b>`).join(', ');
    const tempos = s.tempos.map((t) => `${esc(t.name)} <b>${t.bpm}</b> bpm`).join(', ');
    const confirming = deletingId === s.id;
    return `<li class="log-item" data-id="${s.id}">
      <div class="row1">
        <span class="date">${esc(fullDate(s.date))}</span>
        <span class="mins">${s.minutes} min</span>
        ${s.song ? `<span class="song"><a href="#/song/${s.song.id}">${esc(s.song.title)}</a></span>` : ''}
        ${s.source !== 'manual' ? `<span class="tag">${esc(s.source === 'mcp' ? 'Duet' : s.source)}</span>` : ''}
      </div>
      ${changes ? `<p class="detail">Changes: ${changes}</p>` : ''}
      ${tempos ? `<p class="detail">Tempos: ${tempos}</p>` : ''}
      ${s.notes ? `<p class="note">${esc(s.notes)}</p>` : ''}
      <div class="item-actions">
        ${
          confirming
            ? `<span class="confirm" role="alert">Delete this ${s.minutes} minute session from ${esc(fullDate(s.date))}?</span>
               <button class="btn btn-danger" type="button" data-confirm-delete>Delete</button>
               <button class="btn" type="button" data-cancel-delete>Keep</button>`
            : `<button class="btn" type="button" data-edit>Edit</button>
               <button class="btn btn-danger" type="button" data-delete>Delete</button>`
        }
      </div>
    </li>`;
  }

  function paintList() {
    if (!sessions.length) {
      list.innerHTML = '<li class="empty">Nothing logged yet. Tap <b>Log practice</b> after you play.</li>';
    } else {
      list.innerHTML = sessions.map((s) => (s.id === editingId ? `<li class="log-item" data-id="${s.id}" data-editing></li>` : itemHtml(s))).join('');
      const editing = list.querySelector('[data-editing]');
      if (editing) {
        const s = sessions.find((x) => x.id === editingId);
        sessionForm(editing, {
          initial: { date: s.date, minutes: s.minutes, song_id: s.song?.id ?? null, notes: s.notes, source: s.source, changes: s.changes, tempos: s.tempos },
          songs: withSong(songs, s.song),
          exercises,
          onSave: async (payload) => {
            await api(`/sessions/${s.id}`, { method: 'PUT', body: payload });
            editingId = null;
            await refresh();
          },
          onCancel: () => {
            editingId = null;
            paintList();
          },
        });
      }
    }
    if (listError) list.insertAdjacentHTML('afterbegin', `<li class="form-error" role="alert">${esc(listError)}</li>`);
    more.hidden = sessions.length < LIST_LIMIT;
    more.textContent = `Showing the latest ${LIST_LIMIT} sessions.`;
  }

  const withSong = (all, song) => (song && !all.some((x) => x.id === song.id) ? [...all, song] : all);

  list.addEventListener('click', async (e) => {
    const item = e.target.closest('.log-item');
    if (!item) return;
    const id = Number(item.dataset.id);
    listError = '';
    if (e.target.closest('[data-edit]')) {
      editingId = id;
      deletingId = null;
      closeForm();
      paintList();
      list.querySelector('[data-editing]')?.scrollIntoView({ block: 'nearest' });
    } else if (e.target.closest('[data-delete]')) {
      deletingId = id;
      paintList();
    } else if (e.target.closest('[data-cancel-delete]')) {
      deletingId = null;
      paintList();
    } else if (e.target.closest('[data-confirm-delete]')) {
      try {
        await api(`/sessions/${id}`, { method: 'DELETE' });
        deletingId = null;
        await refresh();
      } catch (err) {
        listError = err.message;
        paintList();
      }
    }
  });

  // ---------------------------------------------------------------- new session
  newBtn.addEventListener('click', () => {
    editingId = null;
    paintList();
    newBtn.hidden = true;
    const box = h('<div class="log-new"><h2>Log practice</h2><div></div></div>');
    slot.replaceChildren(box);
    sessionForm(box.lastElementChild, {
      initial: { date: localDate() },
      songs,
      exercises,
      onSave: async (payload) => {
        await api('/sessions', { method: 'POST', body: payload });
        closeForm();
        await refresh();
      },
      onCancel: closeForm,
    });
    box.querySelector('[name=minutes]').focus();
  });

  async function refresh() {
    await load();
    paintCharts();
    paintList();
  }

  try {
    await Promise.all([load(), loadFormData()]);
  } catch (e) {
    el.insertAdjacentHTML('beforeend', `<p class="form-error" role="alert">${esc(e.message)}</p>`);
  }
  paintCharts();
  paintList();
}
