// Scanning a handwritten page, and reviewing the result in the editor.
import { esc, h, api, onLeave } from '/lib.js';
import { editView, SCAN_KEY, SCAN_RETURN_KEY } from '/views/edit.js';

const SCAN_MAX_EDGE = 2576; // Claude's high-res vision tier; larger gets downscaled anyway

/** Shrinks a phone photo (often 12+ MP) to a JPEG Claude can read in full detail, honoring EXIF rotation. */
async function prepareImage(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, SCAN_MAX_EDGE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const hgt = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = hgt;
  canvas.getContext('2d').drawImage(bmp, 0, 0, w, hgt);
  bmp.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

/**
 * @param {HTMLElement} view
 * @param {{ songId?: number }} [opts]  scan into this existing song instead of a new one
 */
export async function scanView(view, { songId } = {}) {
  view.className = '';
  document.title = 'Scan · Woodshed';
  const [config, song] = await Promise.all([api('/config'), songId ? api(`/songs/${songId}`) : null]);
  // A return target only belongs to a scan into a song (set by the Song work block).
  if (!songId) sessionStorage.removeItem(SCAN_RETURN_KEY);
  let hint = sessionStorage.getItem('woodshed.scanHint') ?? 'auto';

  const el = h(`
    <section class="scan">
      <div class="song-head">
        <div>
          <h1>Scan a page${song ? ` for ${esc(song.title)}` : ''}</h1>
          <div class="sub">Snap your handwritten tab or chord sheet. Claude transcribes it, then you check it against the photo before saving.</div>
        </div>
      </div>
      ${config.scan ? '' : `<div class="render-error">Scanning isn't set up on this server yet: it needs an Anthropic API key in <code>ANTHROPIC_API_KEY</code>.</div>`}
      <label>What's on the page?</label>
      <div class="seg" role="radiogroup" aria-label="What's on the page">
        <button type="button" role="radio" data-hint="auto">Not sure</button>
        <button type="button" role="radio" data-hint="alphatex">Tab</button>
        <button type="button" role="radio" data-hint="chordpro">Chords &amp; lyrics</button>
      </div>
      <div class="scan-actions">
        <label class="btn btn-accent big${config.scan ? '' : ' disabled'}">
          <input type="file" accept="image/*" capture="environment" id="cam" hidden ${config.scan ? '' : 'disabled'}>
          Take photo
        </label>
        <label class="btn big${config.scan ? '' : ' disabled'}">
          <input type="file" accept="image/*" id="pick" hidden ${config.scan ? '' : 'disabled'}>
          Choose a photo
        </label>
      </div>
      <p class="tips">For the best read: one song per photo, shoot straight on, good light, no shadows across the lines.</p>
      <div id="scan-status" aria-live="polite"></div>
      <img id="scan-img" class="scan-img" alt="The photo being scanned" hidden>
    </section>`);
  view.replaceChildren(el);

  const status = el.querySelector('#scan-status');
  const img = el.querySelector('#scan-img');
  const paintHint = () =>
    el.querySelectorAll('[data-hint]').forEach((b) => b.setAttribute('aria-checked', b.dataset.hint === hint));
  el.querySelectorAll('[data-hint]').forEach((b) =>
    b.addEventListener('click', () => {
      hint = b.dataset.hint;
      sessionStorage.setItem('woodshed.scanHint', hint);
      paintHint();
    })
  );
  paintHint();

  let controller = null;
  onLeave(() => controller?.abort());

  const run = async (dataUrl) => {
    controller?.abort();
    controller = new AbortController();
    const started = Date.now();
    status.innerHTML = `<div class="scan-progress"><span class="spinner"></span><span>Reading your handwriting… <span id="elapsed">0s</span></span></div>
      <p class="tips">Usually 10–40 seconds. Keep this screen open.</p>`;
    const tick = setInterval(() => {
      const e = status.querySelector('#elapsed');
      if (e) e.textContent = `${Math.round((Date.now() - started) / 1000)}s`;
    }, 1000);
    try {
      const result = await api('/scan', { method: 'POST', body: { image: dataUrl, hint }, signal: controller.signal });
      sessionStorage.setItem(SCAN_KEY, JSON.stringify(result));
      location.hash = songId ? `#/song/${songId}/scan/review` : '#/scan/review';
    } catch (e) {
      if (e.name === 'AbortError') return;
      status.innerHTML = `<div class="render-error">${esc(e.message)}</div><button type="button" class="btn" id="retry">Try again</button>`;
      status.querySelector('#retry').addEventListener('click', () => run(dataUrl));
    } finally {
      clearInterval(tick);
    }
  };

  for (const input of el.querySelectorAll('input[type=file]')) {
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = ''; // allow picking the same file again
      if (!file) return;
      status.innerHTML = '<div class="scan-progress"><span class="spinner"></span><span>Preparing photo…</span></div>';
      let dataUrl;
      try {
        dataUrl = await prepareImage(file);
      } catch {
        status.innerHTML = `<div class="render-error">Couldn't open that image. Try a JPEG or PNG.</div>`;
        return;
      }
      img.src = dataUrl;
      img.hidden = false;
      run(dataUrl);
    });
  }
}

/** @param {{ songId?: number }} [opts]  the song a scan goes into, if not a new one */
export function scanReviewView(view, { songId } = {}) {
  let result = null;
  try {
    result = JSON.parse(sessionStorage.getItem(SCAN_KEY) ?? 'null');
  } catch {
    /* corrupted */
  }
  if (!result?.draft) {
    location.hash = songId ? `#/song/${songId}/scan` : '#/scan';
    return;
  }
  return editView(view, songId ?? null, result);
}
