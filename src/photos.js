// Original photos of scanned songs, kept next to the database so you can always
// compare the transcription with what you wrote.
//
//   <data>/photos/pending/<uuid>.jpg   uploaded by /api/scan, not yet saved to a song
//   <data>/photos/<uuid>.jpg           attached to a song (songs.photo = filename)
//
// Pending photos that never get saved are swept after a day.
import { mkdirSync, writeFileSync, renameSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

const NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export const isPhotoName = (name) => typeof name === 'string' && NAME_RE.test(name);
export const extForMediaType = (mediaType) => EXT[mediaType] ?? null;

export class PhotoStore {
  constructor(dataDir) {
    this.dir = path.join(dataDir, 'photos');
    this.pendingDir = path.join(this.dir, 'pending');
    mkdirSync(this.pendingDir, { recursive: true });
  }

  savePending(buffer, mediaType) {
    const ext = extForMediaType(mediaType);
    if (!ext) throw new Error(`Unsupported image type ${mediaType}`);
    const name = `${randomUUID()}.${ext}`;
    writeFileSync(path.join(this.pendingDir, name), buffer);
    return name;
  }

  /** Path of a saved or pending photo, or null if it doesn't exist. */
  locate(name) {
    if (!isPhotoName(name)) return null;
    for (const dir of [this.dir, this.pendingDir]) {
      const p = path.join(dir, name);
      if (existsSync(p)) return p;
    }
    return null;
  }

  /** Moves a pending photo into the saved set. Returns false if the photo doesn't exist. */
  commit(name) {
    if (!isPhotoName(name)) return false;
    const saved = path.join(this.dir, name);
    if (existsSync(saved)) return true;
    const pending = path.join(this.pendingDir, name);
    if (!existsSync(pending)) return false;
    renameSync(pending, saved);
    return true;
  }

  remove(name) {
    if (isPhotoName(name)) rmSync(path.join(this.dir, name), { force: true });
  }

  /** Throws away a pending upload (e.g. the scan failed). */
  discardPending(name) {
    if (isPhotoName(name)) rmSync(path.join(this.pendingDir, name), { force: true });
  }

  sweepPending(maxAgeMs = 24 * 3600 * 1000) {
    const cutoff = Date.now() - maxAgeMs;
    for (const f of readdirSync(this.pendingDir)) {
      const p = path.join(this.pendingDir, f);
      try {
        if (statSync(p).mtimeMs < cutoff) rmSync(p, { force: true });
      } catch {
        /* raced with commit */
      }
    }
  }
}
