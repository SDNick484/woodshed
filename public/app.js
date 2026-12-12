// Woodshed front end: hash-routed vanilla JS, no build step.
// This file is only the router. Each page is a module under /views/.
//
// The existing pages have explicit routes. Any other hash `/<name>[/rest]`, with a
// lowercase name, loads /views/<name>.js and calls its default export as
// default(view, rest), where rest is like '', '/new' or '/12/edit'.
import { esc, api, runTeardown } from '/lib.js';
import { metronome } from '/metroplayer.js';

const view = document.getElementById('view');

// The Metronome tab's metronome keeps going from page to page. While it runs and another
// page is open, a small pill shows its tempo (a way back to the tab) and a stop button.
const mini = document.getElementById('metro-mini');
const miniBpm = document.getElementById('metro-mini-bpm');
const onMetronomeTab = () => /^#\/metronome(\/|$)/.test(location.hash);
function showMini() {
  const show = metronome.isRunning() && !onMetronomeTab();
  mini.hidden = !show;
  document.body.classList.toggle('metro-mini-shown', show);
  miniBpm.textContent = String(metronome.settings.bpm);
}
metronome.subscribe(showMini);
document.getElementById('metro-mini-stop').addEventListener('click', () => metronome.stop());

const NOT_FOUND = '<p class="empty">Page not found. <a href="#/">Back to the library</a></p>';

/** [pattern, (match) => render] for the pages that existed before the view convention. */
const ROUTES = [
  [/^\/$/, async () => (await import('/views/library.js')).default(view)],
  [/^\/new$/, async () => (await import('/views/edit.js')).editView(view, null)],
  [/^\/scan$/, async () => (await import('/views/scan.js')).scanView(view)],
  [/^\/scan\/review$/, async () => (await import('/views/scan.js')).scanReviewView(view)],
  [/^\/fretboard(\/.*)?$/, async (m) => (await import('/fretpage.js')).fretboardView(view, m[1] ?? '')],
  [/^\/song\/(\d+)$/, async (m) => (await import('/views/song.js')).songView(view, Number(m[1]))],
  [/^\/song\/(\d+)\/edit$/, async (m) => (await import('/views/edit.js')).editView(view, Number(m[1]))],
  [/^\/song\/(\d+)\/scan$/, async (m) => (await import('/views/scan.js')).scanView(view, { songId: Number(m[1]) })],
  [/^\/song\/(\d+)\/scan\/review$/, async (m) => (await import('/views/scan.js')).scanReviewView(view, { songId: Number(m[1]) })],
];

/** Loads /views/<name>.js by convention. Resolves false when there is no such page. */
async function conventionRoute(hash) {
  const m = hash.match(/^\/([a-z]+)(\/.*)?$/);
  if (!m) return false;
  let mod;
  try {
    mod = await import(`/views/${m[1]}.js`);
  } catch (e) {
    // A missing module is the usual case; a broken one is worth a console line.
    console.debug(`no view for #/${m[1]}:`, e);
    return false;
  }
  if (typeof mod.default !== 'function') return false;
  await mod.default(view, m[2] ?? '');
  return true;
}

async function route() {
  runTeardown();
  showMini();
  document.title = 'Woodshed';
  window.scrollTo(0, 0);
  const hash = location.hash.replace(/^#/, '') || '/';
  try {
    for (const [pattern, render] of ROUTES) {
      const m = hash.match(pattern);
      if (m) return void (await render(m));
    }
    if (!(await conventionRoute(hash))) {
      view.className = '';
      view.innerHTML = NOT_FOUND;
    }
  } catch (e) {
    view.innerHTML = `<p class="empty">${esc(e.message)}<br><a href="#/">Back to the library</a></p>`;
  }
}

window.addEventListener('hashchange', route);
// Only show the Scan button when the server has an API key.
api('/config')
  .then((c) => {
    document.getElementById('scan-btn').hidden = !c.scan;
  })
  .catch(() => {});
// ChordSheetJS is a classic deferred script; make sure it's there before first render.
if (window.ChordSheetJS) route();
else window.addEventListener('DOMContentLoaded', route, { once: true });
