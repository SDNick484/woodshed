// /api routes for lessons and exercises (spec 4.2, 4.6).
import { sendJson } from '../http.js';
import { LessonStore } from '../store/lessons.js';

/**
 * @param {import('../router.js').Router} router
 * @param {{ db: import('node:sqlite').DatabaseSync, photos: import('../photos.js').PhotoStore, env: object }} deps
 */
export function register(router, { db }) {
  const store = new LessonStore(db);
  const notFound = (res) => sendJson(res, 404, { error: 'Not found' });

  router.add('GET', '/api/lessons', ({ res }) => sendJson(res, 200, store.list()));

  // A literal segment beats :id, so this does not clash with /api/lessons/:id.
  router.add('GET', '/api/lessons/latest', ({ res }) =>
    sendJson(res, 200, { lesson: store.latest(), current_exercises: store.currentExercises() })
  );

  router.add('POST', '/api/lessons', async ({ res, body }) => sendJson(res, 201, store.create(await body())));

  router.add('GET', '/api/lessons/:id', ({ res, params }) => {
    const lesson = store.get(params.id);
    return lesson ? sendJson(res, 200, lesson) : notFound(res);
  });

  router.add('PUT', '/api/lessons/:id', async ({ res, params, body }) => {
    const lesson = store.update(params.id, await body());
    return lesson ? sendJson(res, 200, lesson) : notFound(res);
  });

  router.add('DELETE', '/api/lessons/:id', ({ res, params }) => {
    if (!store.remove(params.id)) return notFound(res);
    res.writeHead(204).end();
  });

  router.add('GET', '/api/exercises', ({ res }) => sendJson(res, 200, store.exercises()));
}
