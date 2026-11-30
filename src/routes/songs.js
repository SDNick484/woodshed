// /api routes for songs, tags, scanning, photos and config.
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { sendJson, httpError } from '../http.js';
import { SongStore, validateSong } from '../store/songs.js';
import { STATUSES, parseLessonDay } from '../../public/model.js';
import { transcribe, scanEnabled, ScanError, MODEL } from '../scan.js';

const MAX_IMAGE_BYTES = 7_500_000; // stays under the API's 10 MB base64 limit
const PHOTO_FIELDS = ['tab_photo', 'sheet_photo'];
const PHOTO_TYPES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

function sniffImageType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/**
 * @param {import('../router.js').Router} router
 * @param {{ db: import('node:sqlite').DatabaseSync, photos: import('../photos.js').PhotoStore, env: object }} deps
 */
export function register(router, { db, photos, env }) {
  const store = new SongStore(db);

  // Works out which photo a saved song should point at, moving a freshly scanned
  // photo out of "pending" if needed. Throws a 400 for an unknown photo.
  const resolvePhoto = (requested, current) => {
    if (requested === undefined) return current ?? null;
    if (requested === null) return null;
    if (requested === current) return current;
    if (!photos.commit(requested)) throw httpError(400, 'photo not found; scan it again');
    return requested;
  };

  router.add('GET', '/api/config', ({ res }) =>
    sendJson(res, 200, {
      scan: scanEnabled(),
      model: scanEnabled() ? MODEL : null,
      lessonDay: parseLessonDay(env.WOODSHED_LESSON_DAY),
    })
  );

  router.add('GET', '/api/tags', ({ res }) => sendJson(res, 200, store.tags()));

  router.add('POST', '/api/scan', async ({ res, body }) => {
    if (!scanEnabled()) {
      return sendJson(res, 503, { error: 'Scanning needs an Anthropic API key. Set ANTHROPIC_API_KEY on the server.' });
    }
    const { image, hint = 'auto' } = await body(12_000_000);
    if (typeof image !== 'string' || !image) return sendJson(res, 400, { error: 'image is required (base64)' });
    const buf = Buffer.from(image.replace(/^data:[^,]*,/, ''), 'base64');
    if (buf.length > MAX_IMAGE_BYTES) return sendJson(res, 413, { error: 'Image is too large; keep it under 7 MB' });
    const mediaType = sniffImageType(buf);
    if (!mediaType) return sendJson(res, 400, { error: 'Send a JPEG, PNG or WebP photo' });

    const photo = photos.savePending(buf, mediaType);
    try {
      const result = await transcribe(buf.toString('base64'), mediaType, hint);
      console.log(
        `scan: ${result.draft.format} "${result.draft.title}" model=${result.model} ` +
          `tokens=${result.usage?.input_tokens ?? '?'}/${result.usage?.output_tokens ?? '?'}` +
          `${result.repaired ? ' (repaired)' : ''} errors=${result.errors.length} warnings=${result.warnings.length}`
      );
      return sendJson(res, 200, { ...result, photo });
    } catch (e) {
      photos.discardPending(photo);
      if (e instanceof ScanError) return sendJson(res, e.status, { error: e.message });
      throw e;
    }
  });

  router.add('GET', '/api/photos/:name', ({ res, params }) => {
    const file = photos.locate(params.name);
    if (!file) return sendJson(res, 404, { error: 'Not found' });
    const st = statSync(file);
    res.writeHead(200, {
      'Content-Type': PHOTO_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': 'private, max-age=31536000, immutable',
    });
    createReadStream(file).pipe(res);
  });

  router.add('GET', '/api/songs', ({ res, query }) => {
    const filters = {
      q: query.get('q') ?? '',
      status: query.get('status') ?? '',
      track: query.get('track') ?? '',
      style: query.get('style') ?? '',
    };
    if (filters.status && !STATUSES.includes(filters.status)) {
      return sendJson(res, 400, { error: `status must be one of ${STATUSES.join(', ')}` });
    }
    return sendJson(res, 200, store.list(filters));
  });

  router.add('POST', '/api/songs', async ({ res, body }) => {
    const { song, error } = validateSong(await body(), { knownTags: store.tags() });
    if (error) return sendJson(res, 400, { error });
    song.tab ??= '';
    song.sheet ??= '';
    for (const k of PHOTO_FIELDS) song[k] = resolvePhoto(song[k], null);
    return sendJson(res, 201, store.create(song));
  });

  router.add('GET', '/api/songs/:id', ({ res, params }) => {
    const song = store.get(params.id);
    return song ? sendJson(res, 200, song) : sendJson(res, 404, { error: 'Not found' });
  });

  router.add('PUT', '/api/songs/:id', async ({ res, params, body }) => {
    const { song, error } = validateSong(await body(), { knownTags: store.tags() });
    if (error) return sendJson(res, 400, { error });
    const existing = store.get(params.id);
    if (!existing) return sendJson(res, 404, { error: 'Not found' });
    // Fields left out of the payload keep their current values.
    for (const k of ['tracks', 'styles', 'chords', 'tab_url', 'tab', 'sheet']) if (song[k] === undefined) song[k] = existing[k];
    for (const k of PHOTO_FIELDS) song[k] = resolvePhoto(song[k], existing[k]);
    const updated = store.update(params.id, song);
    // A part's old photo goes only once the save that replaced it has succeeded.
    for (const k of PHOTO_FIELDS) if (existing[k] && existing[k] !== updated[k]) photos.remove(existing[k]);
    return sendJson(res, 200, updated);
  });

  router.add('DELETE', '/api/songs/:id', ({ res, params }) => {
    const existing = store.get(params.id);
    if (!existing || !store.remove(params.id)) return sendJson(res, 404, { error: 'Not found' });
    for (const k of PHOTO_FIELDS) if (existing[k]) photos.remove(existing[k]);
    res.writeHead(204).end();
  });
}
