// gzip for static files: what to compress, who accepts it, and the in-memory cache.
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

export const gzipAsync = promisify(zlib.gzip);

// Text, and the sound font. Other fonts and pictures are compressed already.
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.webmanifest', '.sf2']);

/** True for a file extension (with its dot, lowercase) worth compressing. */
export const isCompressible = (ext) => COMPRESSIBLE.has(ext);

/** True when an Accept-Encoding header allows gzip. Naming gzip beats `*`; q=0 refuses. */
export function acceptsGzip(header = '') {
  let any = false;
  for (const part of header.toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map((s) => s.trim());
    const q = params.find((p) => p.startsWith('q='));
    const ok = q === undefined || Number(q.slice(2)) > 0;
    if (name === 'gzip' || name === 'x-gzip') return ok;
    if (name === '*') any = ok;
  }
  return any;
}

/**
 * Compresses each file once and keeps only the compressed bytes, one version per path, so
 * memory is bounded by the files there are to serve.
 */
export class GzipCache {
  #entries = new Map(); // path -> { size, mtimeMs, body: Promise<Buffer | null> }
  #gzip;

  /** @param {(data: Buffer) => Promise<Buffer>} gzip */
  constructor(gzip = gzipAsync) {
    this.#gzip = gzip;
  }

  /**
   * The compressed file, or null when compression fails. Rejects when the file cannot be
   * read. Neither outcome is kept, so the next request tries again.
   * @param {string} file
   * @param {{ size: number, mtimeMs: number }} st
   * @returns {Promise<Buffer | null>}
   */
  get(file, { size, mtimeMs }) {
    const hit = this.#entries.get(file);
    if (hit && hit.size === size && hit.mtimeMs === mtimeMs) return hit.body;
    const entry = { size, mtimeMs };
    const forget = () => {
      if (this.#entries.get(file) === entry) this.#entries.delete(file);
    };
    entry.body = this.#compress(file).then(
      (body) => {
        if (body === null) forget();
        return body;
      },
      (err) => {
        forget();
        throw err;
      },
    );
    this.#entries.set(file, entry);
    return entry.body;
  }

  async #compress(file) {
    const data = await readFile(file);
    try {
      return await this.#gzip(data);
    } catch (err) {
      console.error(err);
      return null;
    }
  }
}
