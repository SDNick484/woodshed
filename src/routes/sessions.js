// /api routes for practice sessions and progress.
import { sendJson, httpError } from '../http.js';
import { SessionStore } from '../store/sessions.js';

const MAX_WEEKS = 104;

const wholeNumber = (text, name, { min, max }) => {
  if (!/^\d{1,6}$/.test(text)) throw httpError(400, `${name}: must be a whole number`);
  const n = Number(text);
  if (n < min || n > max) throw httpError(400, `${name}: must be from ${min} to ${max}`);
  return n;
};

/**
 * @param {import('../router.js').Router} router
 * @param {{ db: import('node:sqlite').DatabaseSync, photos: import('../photos.js').PhotoStore, env: object }} deps
 */
export function register(router, { db }) {
  const store = new SessionStore(db);

  router.add('GET', '/api/sessions', ({ res, query }) => {
    const filters = { since: query.get('since') ?? undefined, until: query.get('until') ?? undefined };
    if (query.has('limit')) filters.limit = Math.min(wholeNumber(query.get('limit'), 'limit', { min: 1, max: 1e6 }), 500);
    return sendJson(res, 200, store.list(filters));
  });

  router.add('POST', '/api/sessions', async ({ res, body }) => sendJson(res, 201, store.create(await body())));

  router.add('GET', '/api/sessions/:id', ({ res, params }) => {
    const s = store.get(params.id);
    return s ? sendJson(res, 200, s) : sendJson(res, 404, { error: 'Not found' });
  });

  router.add('PUT', '/api/sessions/:id', async ({ res, params, body }) => {
    const s = store.update(params.id, await body());
    return s ? sendJson(res, 200, s) : sendJson(res, 404, { error: 'Not found' });
  });

  router.add('DELETE', '/api/sessions/:id', ({ res, params }) => {
    if (!store.remove(params.id)) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(204).end();
  });

  router.add('GET', '/api/progress', ({ res, query }) => {
    const weeks = query.has('weeks') ? wholeNumber(query.get('weeks'), 'weeks', { min: 1, max: MAX_WEEKS }) : 12;
    return sendJson(res, 200, store.progress(weeks));
  });
}
