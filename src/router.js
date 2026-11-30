// A tiny route table for /api.
//
//   router.add('GET', '/api/lessons/:id', (ctx) => ...)
//
// A `:id` segment must be a positive integer (else 400 `Bad id`) and arrives as a
// number. Any other `:name` segment arrives as a decoded string. A literal segment
// beats a parameter, so `/api/lessons/latest` wins over `/api/lessons/:id`.
// A path that matches only with another method gets 405.
import { sendJson, readJson, httpError } from './http.js';

// Up to 15 digits, so every id is a safe integer.
const ID_RE = /^[1-9]\d{0,14}$/;

export class Router {
  #routes = [];

  add(method, pattern, fn) {
    const segments = pattern.split('/').filter(Boolean).map((s) => (s.startsWith(':') ? { param: s.slice(1) } : s));
    const literals = segments.filter((s) => typeof s === 'string').length;
    this.#routes.push({ method: method.toUpperCase(), segments, literals, fn });
    return this;
  }

  /** Resolves true when a route answered (or the path matched with another method), false otherwise. */
  async handle(req, res, url) {
    const parts = url.pathname.split('/').filter(Boolean);
    const shaped = this.#routes.filter((r) => matches(r.segments, parts));
    if (!shaped.length) return false;

    const candidates = shaped.filter((r) => r.method === req.method).sort((a, b) => b.literals - a.literals);
    if (!candidates.length) {
      sendJson(res, 405, { error: 'Method not allowed' });
      return true;
    }
    const route = candidates[0];
    const params = {};
    for (let i = 0; i < route.segments.length; i++) {
      const seg = route.segments[i];
      if (typeof seg === 'string') continue;
      if (seg.param === 'id') {
        if (!ID_RE.test(parts[i])) {
          sendJson(res, 400, { error: 'Bad id' });
          return true;
        }
        params.id = Number(parts[i]);
      } else {
        try {
          params[seg.param] = decodeURIComponent(parts[i]);
        } catch {
          throw httpError(400, 'Bad path');
        }
      }
    }
    await route.fn({ req, res, url, params, query: url.searchParams, body: (limit) => readJson(req, limit) });
    return true;
  }
}

function matches(segments, parts) {
  if (segments.length !== parts.length) return false;
  return segments.every((s, i) => typeof s !== 'string' || s === parts[i]);
}
