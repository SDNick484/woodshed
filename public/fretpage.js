// The Fretboard page: chord library, power-chord explorer, and note finding.
// Routes: #/fretboard, #/fretboard/chord/<name>, #/fretboard/power, #/fretboard/notes
import {
  LIBRARY, ROOTS, QUALITIES, STRING_NUMBERS, parseChord, shapesFor, shapeNotes, powerChord, shapeToTex,
  midiAt, noteName, pitchClass,
} from './chords.js';
import { neckSvg, chordBoxSvg, shapeDots } from './fretboard.js';
import { strum, pluck } from './pluck.js';

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TABS = [
  { id: 'chord', label: 'Chords' },
  { id: 'power', label: 'Power chords' },
  { id: 'notes', label: 'Find the notes' },
];
const LABEL_MODES = [
  { id: 'finger', label: 'Fingers' },
  { id: 'note', label: 'Notes' },
  { id: 'interval', label: 'Intervals' },
];
const NATURALS = new Set([0, 2, 4, 5, 7, 9, 11]);

const pref = (k, d) => {
  try {
    return localStorage.getItem(`woodshed.fb.${k}`) ?? d;
  } catch {
    return d;
  }
};
const setPref = (k, v) => {
  try {
    localStorage.setItem(`woodshed.fb.${k}`, v);
  } catch {
    /* private mode */
  }
};
const setHash = (h) => history.replaceState(null, '', h);

function seg(items, current, attr) {
  return `<div class="seg" role="radiogroup">${items
    .map((it) => `<button type="button" role="radio" ${attr}="${it.id}" aria-checked="${it.id === current}">${esc(it.label)}</button>`)
    .join('')}</div>`;
}

/** Mounts the page into `view`. `sub` is the part of the hash after /fretboard. */
export function fretboardView(view, sub = '') {
  view.className = '';
  document.title = 'Fretboard · Woodshed';
  const [tab0, arg] = sub.replace(/^\//, '').split('/');
  let tab = TABS.some((t) => t.id === tab0) ? tab0 : 'chord';

  const root = document.createElement('section');
  root.className = 'fretboard-page';
  root.innerHTML = `
    <div class="song-head"><div><h1>Fretboard</h1>
      <div class="sub">See where your fingers go and why. Orange dots are the root note.</div></div></div>
    <nav class="fb-tabs">${seg(TABS, tab, 'data-tab')}</nav>
    <div id="fb-body"></div>`;
  view.replaceChildren(root);
  const body = root.querySelector('#fb-body');

  const show = (t, a) => {
    tab = t;
    root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-checked', b.dataset.tab === t));
    if (t === 'chord') chordTab(body, a ? decodeURIComponent(a) : pref('chord', 'G'));
    else if (t === 'power') powerTab(body);
    else notesTab(body);
  };
  root.querySelectorAll('[data-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      setHash(`#/fretboard/${b.dataset.tab === 'chord' ? '' : b.dataset.tab}`.replace(/\/$/, ''));
      show(b.dataset.tab);
    })
  );
  show(tab, arg);
}

// ------------------------------------------------------------------ chords

function chordTab(body, initial) {
  let name = parseChord(initial) ? initial : 'G';
  let shapeIdx = 0;
  let mode = pref('labels', 'finger');

  body.innerHTML = `
    <div class="fb-panel">
      <div class="fb-chord-head">
        <div>
          <div class="fb-chord-name" id="cname"></div>
          <div class="fb-chord-sub" id="csub"></div>
        </div>
        <form class="fb-search" id="search" autocomplete="off">
          <input type="search" id="q" placeholder="Any chord: F#m, Bb7, Dsus4" aria-label="Look up a chord" autocapitalize="off" spellcheck="false">
          <button class="btn" type="submit">Show</button>
        </form>
      </div>
      <p class="form-error" id="qerr" hidden></p>
      <div class="fb-toolbar">
        ${seg(LABEL_MODES, mode, 'data-mode')}
        <button type="button" class="btn btn-accent" id="strum">Strum ▸</button>
      </div>
      <div class="neck-scroll" id="neck"></div>
      <div class="fb-notes-line" id="cnotes"></div>
      <div id="alts"></div>
    </div>
    ${LIBRARY.map(
      (g) => `<h2 class="fb-h2">${esc(g.title)}</h2>
      <div class="box-grid">${g.chords.map((c) => libraryCard(c)).join('')}</div>`
    ).join('')}`;

  const paint = () => {
    const chord = parseChord(name);
    const shapes = shapesFor(chord);
    if (!shapes.length) return;
    shapeIdx = Math.min(shapeIdx, shapes.length - 1);
    const shape = shapes[shapeIdx];
    const notes = shapeNotes(shape);
    const highest = Math.max(...shape.frets);
    const frets = Math.min(15, Math.max(5, highest + 1));

    body.querySelector('#cname').textContent = chord.name;
    body.querySelector('#csub').textContent =
      `${QUALITIES[chord.quality].name}` + (shape.kind === 'open' ? ' · open position' : ` · ${shape.kind} barre, fret ${Math.min(...shape.frets.filter((f) => f > 0))}`);
    body.querySelector('#neck').innerHTML = neckSvg({
      dots: shapeDots(shape, { mode, rootPc: chord.pc, flats: chord.flats }),
      muted: shape.frets.map((f, i) => (f < 0 ? STRING_NUMBERS[i] : null)).filter(Boolean),
      barre: shape.barre,
      frets,
      title: `${chord.name} on the neck`,
    });
    const spelled = [...new Set(notes.map((n) => noteName(n.pc, chord.flats)))];
    const formula = QUALITIES[chord.quality].formula.map((iv) => noteName(chord.pc + iv, chord.flats));
    body.querySelector('#cnotes').innerHTML =
      `Notes in ${esc(chord.name)}: <b>${formula.map(esc).join(' – ')}</b>` +
      (spelled.length < formula.length ? ` <span class="muted">(this shape leaves out ${esc(formula.filter((n) => !spelled.includes(n)).join(', '))})</span>` : '');

    const alts = body.querySelector('#alts');
    alts.innerHTML =
      shapes.length > 1
        ? `<div class="fb-alt-title">Other ways to play ${esc(chord.name)}</div><div class="box-grid small">${shapes
            .map(
              (s, i) => `<button type="button" class="box-card${i === shapeIdx ? ' on' : ''}" data-alt="${i}">
                ${chordBoxSvg(s, { title: `${chord.name} ${s.kind}`, rootPc: chord.pc, size: 0.8 })}
                <span>${s.kind === 'open' ? 'Open' : `${s.kind}`}</span></button>`
            )
            .join('')}</div>`
        : '';
    alts.querySelectorAll('[data-alt]').forEach((b) =>
      b.addEventListener('click', () => {
        shapeIdx = Number(b.dataset.alt);
        paint();
      })
    );
    body.querySelectorAll('.box-grid:not(.small) .box-card').forEach((b) => b.classList.toggle('on', b.dataset.chord === name));
    body.querySelector('#strum').onclick = () => strum(notes.map((n) => n.midi));
  };

  const select = (n) => {
    name = n;
    shapeIdx = 0;
    setPref('chord', n);
    setHash(`#/fretboard/chord/${encodeURIComponent(n)}`);
    paint();
  };

  body.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      setPref('labels', mode);
      body.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-checked', x.dataset.mode === mode));
      paint();
    })
  );
  body.querySelectorAll('.box-grid:not(.small) [data-chord]').forEach((b) =>
    b.addEventListener('click', () => {
      select(b.dataset.chord);
      body.querySelector('.fb-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      strum(shapeNotes(shapesFor(b.dataset.chord)[0]).map((n) => n.midi));
    })
  );
  body.querySelector('#search').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = body.querySelector('#q').value.trim();
    const err = body.querySelector('#qerr');
    const c = parseChord(q);
    if (!c || !shapesFor(c).length) {
      err.textContent = q ? `I don't have a shape for “${q}”. Try names like G, F#m, Bb7, Cmaj7, Dsus4, E5.` : '';
      err.hidden = !q;
      return;
    }
    err.hidden = true;
    select(q);
  });
  paint();
}

function libraryCard(name) {
  const c = parseChord(name);
  const s = shapesFor(c)[0];
  return `<button type="button" class="box-card" data-chord="${esc(name)}">
    <b>${esc(name)}</b>${chordBoxSvg(s, { title: name, rootPc: c.pc, size: 0.9 })}</button>`;
}

// ------------------------------------------------------------------ power chords

function powerTab(body) {
  let pc = Number(pref('powerRoot', 7));
  let string = Number(pref('powerString', 6));

  body.innerHTML = `
    <div class="fb-panel">
      <div class="fb-chord-head"><div>
        <div class="fb-chord-name" id="pname"></div>
        <div class="fb-chord-sub">Root + fifth (+ octave). One shape, every key: slide it to change chords.</div>
      </div></div>
      <label>Root note</label>
      <div class="note-picker" id="roots">${ROOTS.map((r, i) => `<button type="button" data-pc="${i}">${r}</button>`).join('')}</div>
      <label>Root on the</label>
      ${seg([{ id: '6', label: 'Low E string' }, { id: '5', label: 'A string' }, { id: '4', label: 'D string' }], String(string), 'data-string')}
      <div class="neck-scroll" id="neck"></div>
      <p class="tips">Tap any spot on the E, A or D string to move the root there. Faded dots: the same chord on another string.</p>
      <div class="fb-readout" id="readout"></div>
    </div>`;

  const paint = () => {
    const name = `${noteName(pc)}5`;
    const shape = powerChord(pc, string);
    const others = [6, 5, 4].filter((s) => s !== string).map((s) => powerChord(pc, s));
    const notes = shapeNotes(shape);
    body.querySelector('#pname').textContent = name;
    body.querySelectorAll('[data-pc]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.pc) === pc));
    body.querySelectorAll('[data-string]').forEach((b) => b.setAttribute('aria-checked', b.dataset.string === String(string)));
    const ghostDots = others.flatMap((o) => shapeDots(o, { mode: 'interval', rootPc: pc }).map((d) => ({ ...d, kind: 'ghost' })));
    body.querySelector('#neck').innerHTML = neckSvg({
      dots: [...ghostDots, ...shapeDots(shape, { mode: 'interval', rootPc: pc })],
      frets: 15,
      clickable: true,
      title: `${name} power chord`,
    });
    body.querySelectorAll('#neck .fb-hit').forEach((r) =>
      r.addEventListener('click', () => {
        const s = Number(r.dataset.string);
        if (![6, 5, 4].includes(s)) return;
        pc = pitchClass(midiAt(s, Number(r.dataset.fret)));
        string = s;
        save();
        paint();
        strum(shapeNotes(powerChord(pc, string)).map((n) => n.midi));
      })
    );
    const strings = notes.map((n) => ({ 6: 'E', 5: 'A', 4: 'D', 3: 'G', 2: 'B', 1: 'e' })[n.string]).join('-');
    const tex = shapeToTex(shape);
    body.querySelector('#readout').innerHTML = `
      <div><b>${esc(name)}</b> = frets <b>${notes.map((n) => n.fret).join('-')}</b> on the ${strings} strings</div>
      <div class="fb-tex"><code id="tex">${esc(tex)}.4</code>
        <button type="button" class="btn" id="copy">Copy as tab</button>
        <button type="button" class="btn btn-accent" id="strum">Strum ▸</button></div>
      ${string === 4 ? '<p class="tips">On the D string the top note moves up one extra fret, because the B string is tuned differently from the others.</p>' : ''}`;
    body.querySelector('#strum').onclick = () => strum(notes.map((n) => n.midi));
    body.querySelector('#copy').onclick = async (e) => {
      try {
        await navigator.clipboard.writeText(`${tex}.4`);
        e.target.textContent = 'Copied';
        setTimeout(() => (e.target.textContent = 'Copy as tab'), 1200);
      } catch {
        e.target.textContent = 'Copy failed';
      }
    };
  };
  const save = () => {
    setPref('powerRoot', pc);
    setPref('powerString', string);
  };
  body.querySelectorAll('[data-pc]').forEach((b) =>
    b.addEventListener('click', () => {
      pc = Number(b.dataset.pc);
      save();
      paint();
      strum(shapeNotes(powerChord(pc, string)).map((n) => n.midi));
    })
  );
  body.querySelectorAll('[data-string]').forEach((b) =>
    b.addEventListener('click', () => {
      string = Number(b.dataset.string);
      save();
      paint();
    })
  );
  paint();
}

// ------------------------------------------------------------------ notes

function notesTab(body) {
  let target = Number(pref('noteTarget', 7));
  let naturals = pref('naturals', '1') === '1';
  let quiz = null; // { string, fret, answered }
  let score = { right: 0, total: 0, streak: 0 };

  body.innerHTML = `
    <div class="fb-panel">
      <div class="fb-toolbar">
        ${seg([{ id: 'find', label: 'Find a note' }, { id: 'quiz', label: 'Quiz me' }], 'find', 'data-nmode')}
        <label class="check"><input type="checkbox" id="naturals" ${naturals ? 'checked' : ''}> Show all natural notes (no sharps/flats)</label>
      </div>
      <div id="find-ui">
        <label>Show me every</label>
        <div class="note-picker" id="targets">${ROOTS.map((r, i) => `<button type="button" data-pc="${i}">${r}</button>`).join('')}</div>
      </div>
      <div id="quiz-ui" hidden>
        <p class="fb-quiz-q" id="qq"></p>
        <div class="note-picker" id="answers">${ROOTS.map((r, i) => `<button type="button" data-ans="${i}">${r}</button>`).join('')}</div>
        <p class="fb-quiz-score" id="qs"></p>
      </div>
      <div class="neck-scroll" id="neck"></div>
      <p class="tips" id="ntip"></p>
    </div>`;

  const neck = body.querySelector('#neck');
  const paintFind = () => {
    body.querySelectorAll('[data-pc]').forEach((b) => b.setAttribute('aria-pressed', Number(b.dataset.pc) === target));
    const dots = [];
    for (const s of STRING_NUMBERS) {
      for (let f = 0; f <= 12; f++) {
        const p = pitchClass(midiAt(s, f));
        if (p === target) dots.push({ string: s, fret: f, label: noteName(p), kind: 'root' });
        else if (naturals && NATURALS.has(p)) dots.push({ string: s, fret: f, label: noteName(p), kind: 'ghost' });
      }
    }
    neck.innerHTML = neckSvg({ dots, frets: 12, clickable: true, title: `Every ${noteName(target)} on the neck` });
    neck.querySelectorAll('.fb-hit').forEach((r) => r.addEventListener('click', () => pluck(midiAt(Number(r.dataset.string), Number(r.dataset.fret)))));
    const count = dots.filter((d) => d.kind === 'root').length;
    body.querySelector('#ntip').textContent =
      `${noteName(target)} appears ${count} times in the first 12 frets. Notice the octave pattern: two strings up and two frets over ` +
      `(three frets over when you cross the B string). Tap any spot to hear it.`;
  };

  const newQuestion = () => {
    const pool = [];
    for (const s of STRING_NUMBERS) for (let f = 0; f <= 12; f++) if (!naturals || NATURALS.has(pitchClass(midiAt(s, f)))) pool.push({ string: s, fret: f });
    let q;
    do q = pool[Math.floor(Math.random() * pool.length)];
    while (quiz && q.string === quiz.string && q.fret === quiz.fret);
    quiz = { ...q, answered: false };
    paintQuiz();
  };
  const paintQuiz = () => {
    const sName = { 6: 'low E', 5: 'A', 4: 'D', 3: 'G', 2: 'B', 1: 'high e' }[quiz.string];
    body.querySelector('#qq').textContent = quiz.fret === 0 ? `What note is the open ${sName} string?` : `What note is fret ${quiz.fret} on the ${sName} string?`;
    neck.innerHTML = neckSvg({ dots: [{ string: quiz.string, fret: quiz.fret, label: '?', kind: 'root' }], frets: 12, title: 'Quiz' });
    body.querySelectorAll('[data-ans]').forEach((b) => {
      b.disabled = false;
      b.className = '';
      b.hidden = naturals && !NATURALS.has(Number(b.dataset.ans));
    });
    const pct = score.total ? Math.round((score.right / score.total) * 100) : 0;
    body.querySelector('#qs').textContent = score.total ? `${score.right}/${score.total} right (${pct}%) · streak ${score.streak}` : '';
    body.querySelector('#ntip').textContent = 'Hint: count up from the open string. E-F and B-C are only one fret apart; every other step is two.';
  };
  body.querySelectorAll('[data-ans]').forEach((b) =>
    b.addEventListener('click', () => {
      if (!quiz || quiz.answered) return;
      const truth = pitchClass(midiAt(quiz.string, quiz.fret));
      const ok = Number(b.dataset.ans) === truth;
      quiz.answered = true;
      score.total++;
      if (ok) {
        score.right++;
        score.streak++;
      } else score.streak = 0;
      b.classList.add(ok ? 'right' : 'wrong');
      body.querySelector('#qs').textContent =
        `${ok ? 'Yes!' : `It's ${noteName(truth)}.`} ${score.right}/${score.total} right · streak ${score.streak}`;
      body.querySelector(`[data-ans="${truth}"]`).classList.add('right');
      neck.innerHTML = neckSvg({ dots: [{ string: quiz.string, fret: quiz.fret, label: noteName(truth), kind: 'root' }], frets: 12, title: 'Quiz' });
      pluck(midiAt(quiz.string, quiz.fret));
      setTimeout(newQuestion, ok ? 900 : 1800);
    })
  );

  body.querySelectorAll('[data-pc]').forEach((b) =>
    b.addEventListener('click', () => {
      target = Number(b.dataset.pc);
      setPref('noteTarget', target);
      paintFind();
    })
  );
  body.querySelector('#naturals').addEventListener('change', (e) => {
    naturals = e.target.checked;
    setPref('naturals', naturals ? '1' : '0');
    if (quiz) newQuestion();
    else paintFind();
  });
  body.querySelectorAll('[data-nmode]').forEach((b) =>
    b.addEventListener('click', () => {
      const isQuiz = b.dataset.nmode === 'quiz';
      body.querySelectorAll('[data-nmode]').forEach((x) => x.setAttribute('aria-checked', x === b));
      body.querySelector('#find-ui').hidden = isQuiz;
      body.querySelector('#quiz-ui').hidden = !isQuiz;
      if (isQuiz) {
        score = { right: 0, total: 0, streak: 0 };
        quiz = null;
        newQuestion();
      } else {
        quiz = null;
        paintFind();
      }
    })
  );
  paintFind();
}

// ------------------------------------------------------------------ song pages

/** Chord diagrams for the chords used in a song (unknown chords become plain chips). */
export function songChordStrip(chordNames) {
  return chordNames
    .map((n) => {
      const c = parseChord(n);
      const s = c && shapesFor(c)[0];
      if (!s) return `<span class="chip">${esc(n)}</span>`;
      return `<a class="box-card mini" href="#/fretboard/chord/${encodeURIComponent(c.name)}" title="Open ${esc(c.name)} on the fretboard">
        <b>${esc(n)}</b>${chordBoxSvg(s, { title: n, rootPc: c.pc, size: 0.7 })}</a>`;
    })
    .join('');
}
