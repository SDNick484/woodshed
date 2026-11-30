// Helpers for a song's tab link. Pure string work: Woodshed never fetches the
// tab site, it only builds links the owner opens in a new tab.

/**
 * The numeric song id in a tab URL like
 * https://www.songsterr.com/a/wsa/<slug>-tab-s<id> (query and fragment allowed),
 * or null for any other URL. Artist pages (...-tabs-a25) have no song id.
 */
export function songsterrId(url) {
  let u;
  try {
    u = new URL(String(url ?? '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.hostname !== 'songsterr.com' && !u.hostname.endsWith('.songsterr.com')) return null;
  const m = /^\/a\/wsa\/[^/]+-tab-s(\d+)\/?$/.exec(u.pathname);
  return m ? Number(m[1]) : null;
}

// Search URL shape, checked by fetching songsterr.com/?pattern=Zombie+Cranberries by hand:
// the search page keeps its state in the `pattern` query parameter (its instrument filters
// link to /?pattern=Zombie%20Cranberries&inst=guitar), and results link to /a/wsa/<slug>-tab-s<id>.
// No stable URL needed a DuckDuckGo fallback.
const SEARCH = 'https://www.songsterr.com/?pattern=';

/** A search link for a song, for the "Find tab" button. */
export function findTabUrl(title, artist) {
  const words = [artist, title].map((s) => String(s ?? '').trim()).filter(Boolean).join(' ');
  return SEARCH + encodeURIComponent(words);
}
