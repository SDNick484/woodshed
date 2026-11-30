// Song queries and validation. Takes the DatabaseSync from openDb.
//
// Song JSON: { id, title, artist, status, tracks, styles, chords, tab_url, format, body,
//              bpm, notes, photo, created_at, updated_at }
// List item: the same without body, plus has_body and has_photo.
import { STATUSES, DEFAULT_TRACKS, DEFAULT_STYLES, splitChords } from '../../public/model.js';
import { parseChord } from '../../public/chords.js';

export const FORMATS = ['chordpro', 'alphatex'];
const MAX_CHORDS = 24;
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 40;
const MAX_URL_LENGTH = 2000;
const KINDS = { tracks: 'track', styles: 'style' };

const byName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }) || a.localeCompare(b);

export class SongStore {
  /** @param {import('node:sqlite').DatabaseSync} db */
  constructor(db) {
    this.db = db;
  }

  /** @param {{ q?: string, status?: string, track?: string, style?: string }} [filters] */
  list({ q = '', status = '', track = '', style = '' } = {}) {
    const where = [];
    const args = [];
    if (q.trim()) {
      const like = `%${q.trim()}%`;
      where.push('(title LIKE ? OR artist LIKE ? OR notes LIKE ?)');
      args.push(like, like, like);
    }
    if (status) {
      where.push('status = ?');
      args.push(status);
    }
    for (const [kind, tag] of [['track', track], ['style', style]]) {
      if (!tag.trim()) continue;
      // song_tags.tag is COLLATE NOCASE, so this matches in any case.
      where.push('EXISTS (SELECT 1 FROM song_tags t WHERE t.song_id = songs.id AND t.kind = ? AND t.tag = ?)');
      args.push(kind, tag.trim());
    }
    const rows = this.db
      .prepare(
        `SELECT id, title, artist, status, chords, tab_url, format, bpm, notes, photo, created_at, updated_at,
                body != '' AS has_body
         FROM songs ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
         ORDER BY updated_at DESC, id`
      )
      .all(...args);
    const tags = this.#tagsBySong();
    return rows.map(({ has_body, ...r }) => ({
      ...this.#shape(r, tags.get(r.id)),
      has_body: Boolean(has_body),
      has_photo: r.photo !== null,
    }));
  }

  get(id) {
    const row = this.db.prepare('SELECT * FROM songs WHERE id = ?').get(id);
    if (!row) return null;
    return this.#shape(row, this.#tagsBySong(id).get(row.id));
  }

  /** @param {ReturnType<typeof validateSong>['song']} song */
  create(song) {
    return this.#tx(() => {
      const r = this.db
        .prepare(
          `INSERT INTO songs (title, artist, status, format, body, bpm, notes, chords, tab_url, photo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(...this.#values(song));
      const id = Number(r.lastInsertRowid);
      this.#setTags(id, song);
      return this.get(id);
    });
  }

  update(id, song) {
    return this.#tx(() => {
      const r = this.db
        .prepare(
          `UPDATE songs SET title = ?, artist = ?, status = ?, format = ?, body = ?, bpm = ?, notes = ?,
             chords = ?, tab_url = ?, photo = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')
           WHERE id = ?`
        )
        .run(...this.#values(song), id);
      if (!r.changes) return null;
      this.#setTags(id, song);
      return this.get(id);
    });
  }

  /** Deletes a song; its tags, lesson links and session links follow the foreign keys. */
  remove(id) {
    return this.db.prepare('DELETE FROM songs WHERE id = ?').run(id).changes > 0;
  }

  setStatus(id, status) {
    if (!STATUSES.includes(status)) throw new Error(`status must be one of ${STATUSES.join(', ')}`);
    const r = this.db
      .prepare(`UPDATE songs SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?`)
      .run(status, id);
    return r.changes ? this.get(id) : null;
  }

  /** { tracks, styles }: the starting values plus every tag in use, one spelling each, sorted. */
  tags() {
    const out = { tracks: new Map(), styles: new Map() };
    // Stored spellings first, so they win over a default in another case.
    for (const { kind, tag } of this.db.prepare('SELECT kind, tag FROM song_tags ORDER BY rowid').all()) {
      const map = kind === 'track' ? out.tracks : out.styles;
      if (!map.has(tag.toLowerCase())) map.set(tag.toLowerCase(), tag);
    }
    for (const t of DEFAULT_TRACKS) if (!out.tracks.has(t.toLowerCase())) out.tracks.set(t.toLowerCase(), t);
    for (const t of DEFAULT_STYLES) if (!out.styles.has(t.toLowerCase())) out.styles.set(t.toLowerCase(), t);
    return { tracks: [...out.tracks.values()].sort(byName), styles: [...out.styles.values()].sort(byName) };
  }

  #values(s) {
    return [s.title, s.artist, s.status, s.format, s.body, s.bpm, s.notes, (s.chords ?? []).join(' '), s.tab_url ?? null, s.photo ?? null];
  }

  #setTags(id, song) {
    this.db.prepare('DELETE FROM song_tags WHERE song_id = ?').run(id);
    const ins = this.db.prepare('INSERT OR IGNORE INTO song_tags (song_id, kind, tag) VALUES (?, ?, ?)');
    for (const [field, kind] of Object.entries(KINDS)) for (const tag of song[field] ?? []) ins.run(id, kind, tag);
  }

  /** Map of song id -> { tracks, styles }, for one song or all of them. */
  #tagsBySong(id) {
    const rows = id === undefined
      ? this.db.prepare('SELECT song_id, kind, tag FROM song_tags ORDER BY rowid').all()
      : this.db.prepare('SELECT song_id, kind, tag FROM song_tags WHERE song_id = ? ORDER BY rowid').all(id);
    const map = new Map();
    for (const r of rows) {
      if (!map.has(r.song_id)) map.set(r.song_id, { tracks: [], styles: [] });
      map.get(r.song_id)[r.kind === 'track' ? 'tracks' : 'styles'].push(r.tag);
    }
    return map;
  }

  #shape(row, tags = { tracks: [], styles: [] }) {
    const { id, title, artist, status, chords, tab_url, format, body, bpm, notes, photo, created_at, updated_at } = row;
    const out = { id, title, artist, status, tracks: tags.tracks, styles: tags.styles, chords: splitChords(chords), tab_url, format };
    if (body !== undefined) out.body = body;
    return { ...out, bpm, notes, photo, created_at, updated_at };
  }

  #tx(fn) {
    this.db.exec('BEGIN');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}

function cleanTags(input, field, known) {
  if (input === undefined) return { value: undefined };
  if (input === null) return { value: [] };
  if (!Array.isArray(input) || input.some((t) => typeof t !== 'string')) return { error: `${field} must be a list of strings` };
  const spelling = new Map((known ?? []).map((t) => [t.toLowerCase(), t]));
  const out = new Map();
  for (const raw of input) {
    const t = raw.trim().replace(/\s+/g, ' ');
    if (!t) continue;
    if (t.length > MAX_TAG_LENGTH) return { error: `${field}: "${t.slice(0, 20)}…" is longer than ${MAX_TAG_LENGTH} characters` };
    const key = t.toLowerCase();
    if (!out.has(key)) out.set(key, spelling.get(key) ?? t);
  }
  if (out.size > MAX_TAGS) return { error: `at most ${MAX_TAGS} ${field}` };
  return { value: [...out.values()] };
}

/**
 * Validates and normalizes a song payload. Returns { song } or { error }.
 * Fields left out come back undefined where "keep what's there" makes sense on an
 * update: photo, tracks, styles, chords and tab_url.
 * @param {object} input
 * @param {{ knownTags?: { tracks: string[], styles: string[] } }} [opts]  tags whose spelling wins
 */
export function validateSong(input, { knownTags } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'Body must be a JSON object' };
  const title = String(input.title ?? '').trim();
  if (!title) return { error: 'title is required' };

  const status = String(input.status ?? 'queued');
  if (!STATUSES.includes(status)) return { error: `status must be one of ${STATUSES.join(', ')}` };

  const rawBody = String(input.body ?? '');
  const hasBody = rawBody.trim() !== '';
  let format = null;
  if (hasBody) {
    format = String(input.format ?? '');
    if (!format) return { error: 'format is required with a tab or chord sheet' };
    if (!FORMATS.includes(format)) return { error: `format must be one of ${FORMATS.join(', ')}` };
  }

  let bpm = null;
  if (input.bpm !== undefined && input.bpm !== null && input.bpm !== '') {
    bpm = Number.parseInt(input.bpm, 10);
    if (!Number.isFinite(bpm) || bpm < 20 || bpm > 300) return { error: 'bpm must be 20-300' };
  }

  let tab_url;
  if (input.tab_url !== undefined) {
    const s = String(input.tab_url ?? '').trim();
    if (!s) tab_url = null;
    else {
      if (s.length > MAX_URL_LENGTH) return { error: `tab_url must be at most ${MAX_URL_LENGTH} characters` };
      let url;
      try {
        url = new URL(s);
      } catch {
        return { error: 'tab_url must be an https:// link' };
      }
      if (url.protocol !== 'https:') return { error: 'tab_url must be an https:// link' };
      tab_url = s;
    }
  }

  let chords;
  if (input.chords !== undefined) {
    if (input.chords !== null && typeof input.chords !== 'string' && !Array.isArray(input.chords)) {
      return { error: 'chords must be text or a list' };
    }
    if (Array.isArray(input.chords) && input.chords.some((c) => typeof c !== 'string')) {
      return { error: 'chords must be text or a list' };
    }
    chords = splitChords(input.chords);
    if (chords.length > MAX_CHORDS) return { error: `at most ${MAX_CHORDS} chords` };
    const bad = chords.filter((c) => !parseChord(c));
    if (bad.length) return { error: `chords not recognised: ${bad.join(', ')}` };
  }

  const tracks = cleanTags(input.tracks, 'tracks', knownTags?.tracks);
  if (tracks.error) return { error: tracks.error };
  const styles = cleanTags(input.styles, 'styles', knownTags?.styles);
  if (styles.error) return { error: styles.error };

  return {
    song: {
      title: title.slice(0, 200),
      artist: String(input.artist ?? '').trim().slice(0, 200),
      status,
      format,
      body: hasBody ? rawBody : '',
      bpm,
      notes: String(input.notes ?? ''),
      tracks: tracks.value,
      styles: styles.value,
      chords,
      tab_url,
      // undefined = leave as is (on update); null = no photo; string = photo filename
      photo: input.photo === undefined ? undefined : input.photo === null || input.photo === '' ? null : String(input.photo),
    },
  };
}
