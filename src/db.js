// Opens Woodshed's SQLite database with Node's built-in node:sqlite (Node >= 22.5,
// started with --experimental-sqlite on older 22.x), so there are no native modules
// to compile on Alpine/musl. Queries live in src/store/<area>.js.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { migrate } from './migrate.js';

/**
 * Opens <dataDir>/woodshed.db with WAL and foreign keys on, migrated to the current schema.
 * Throws (with the database closed) when the migration fails.
 * @returns {DatabaseSync}
 */
export function openDb(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const dataFile = path.join(dataDir, 'woodshed.db');
  const db = new DatabaseSync(dataFile);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const { from, to, backup } = migrate(db, { dataFile });
    if (backup) console.log(`woodshed: migrated the database from schema v${from} to v${to}; backup at ${backup}`);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
