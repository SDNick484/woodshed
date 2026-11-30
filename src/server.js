// Woodshed: a self-hosted guitar practice notebook.
// Entry point: reads the environment, builds the app, listens, and handles signals.
// The handler itself lives in app.js.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 8484);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = path.resolve(process.env.WOODSHED_DATA ?? path.join(ROOT, 'data'));

let app;
try {
  app = createApp({ dataDir: DATA_DIR, env: process.env });
} catch (e) {
  // Most likely a failed migration; it rolled back, so the database is as it was.
  console.error(`woodshed: ${e.message}`);
  process.exit(1);
}
const server = http.createServer(app.handler);

server.listen(PORT, HOST, () => {
  console.log(`woodshed listening on http://${HOST}:${PORT} (data: ${DATA_DIR})`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () =>
    server.close(() => {
      app.close();
      process.exit(0);
    })
  );
}
