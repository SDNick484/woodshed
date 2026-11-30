// Small helpers shared by the router and every view. No imports, so any module can use it.

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Parses an HTML string into its first element. */
export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

/** Calls /api<path>. Resolves to the JSON body (null for 204); throws with the server's error text. */
export async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? 'GET',
    signal: opts.signal,
    headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export function relTime(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString();
}

// Every view registers teardown work here (alphaTab instances, metronome, listeners).
// The router runs it before rendering the next page.
let teardown = [];

export function onLeave(fn) {
  teardown.push(fn);
}

export function runTeardown() {
  const fns = teardown;
  teardown = [];
  for (const fn of fns) {
    try {
      fn();
    } catch {
      /* already destroyed */
    }
  }
}

const styles = new Map();

/**
 * Adds <link rel="stylesheet" href> to the page once per href. Resolves when it has
 * loaded (or failed), so a view can await it to avoid a flash of unstyled content.
 */
export function useStyles(href) {
  if (!styles.has(href)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    styles.set(
      href,
      new Promise((resolve) => {
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', resolve, { once: true });
      })
    );
    document.head.append(link);
  }
  return styles.get(href);
}
