// /api routes for the routine template (spec 4.3.1, 4.6).
import { sendJson } from '../http.js';
import { RoutineStore } from '../store/routine.js';

/**
 * @param {import('../router.js').Router} router
 * @param {{ db: import('node:sqlite').DatabaseSync, photos: import('../photos.js').PhotoStore, env: object }} deps
 */
export function register(router, { db }) {
  const store = new RoutineStore(db);

  router.add('GET', '/api/routine', ({ res }) => sendJson(res, 200, store.get()));

  router.add('PUT', '/api/routine', async ({ res, body }) => sendJson(res, 200, store.replace(await body())));
}
