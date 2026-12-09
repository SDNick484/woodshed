// Starts the app on port 0 with a fresh temporary data directory.
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../src/app.js';

/**
 * @param {{ env?: object, dataDir?: string }} [opts]
 * @returns {Promise<{ url: string, dataDir: string, app: object,
 *   request: (method: string, path: string, body?: any) => Promise<{ status: number, json: any }>,
 *   close: () => Promise<void> }>}
 */
export async function startApp(opts = {}) {
  const ownDir = !opts.dataDir;
  const dataDir = opts.dataDir ?? mkdtempSync(path.join(tmpdir(), 'woodshed-test-'));
  const app = createApp({
    dataDir,
    env: opts.env ?? {},
    commitFile: opts.commitFile ?? path.join(dataDir, 'no-such-COMMIT'),
  });
  const server = http.createServer(app.handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  async function request(method, p, body) {
    const res = await fetch(url + p, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = text;
      }
    }
    return { status: res.status, json };
  }

  async function close() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    app.close();
    if (ownDir) rmSync(dataDir, { recursive: true, force: true });
  }

  return { url, dataDir, app, request, close };
}
