// The practice routine template (spec 4.3.1). Takes the DatabaseSync from openDb.
//
// Template JSON: { blocks: [{ kind, label, minutes }] } in position order.
// Validation errors are thrown as httpError(400, message) and name the field,
// e.g. `blocks[1].kind: warmup is already in the routine`.
import { httpError } from '../http.js';
import { BLOCK_KINDS } from '../../public/model.js';

const MAX_LABEL = 40;
const MIN_MINUTES = 1;
const MAX_MINUTES = 60;

/** Checks a PUT body and returns the clean block list, or throws httpError(400). */
export function validateRoutine(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError(400, 'Body must be a JSON object');
  const { blocks } = input;
  if (!Array.isArray(blocks)) throw httpError(400, 'blocks: must be a list');
  if (blocks.length === 0) throw httpError(400, 'blocks: a routine needs at least one block');
  if (blocks.length > BLOCK_KINDS.length) throw httpError(400, `blocks: at most ${BLOCK_KINDS.length} blocks, one of each kind`);
  const seen = new Set();
  return blocks.map((b, i) => {
    const at = `blocks[${i}]`;
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw httpError(400, `${at}: must be an object with kind, label and minutes`);
    if (!BLOCK_KINDS.includes(b.kind)) throw httpError(400, `${at}.kind: must be one of ${BLOCK_KINDS.join(', ')}`);
    if (seen.has(b.kind)) throw httpError(400, `${at}.kind: ${b.kind} is already in the routine`);
    seen.add(b.kind);
    const label = typeof b.label === 'string' ? b.label.trim() : '';
    if (!label || label.length > MAX_LABEL) throw httpError(400, `${at}.label: must be 1 to ${MAX_LABEL} characters`);
    if (!Number.isInteger(b.minutes) || b.minutes < MIN_MINUTES || b.minutes > MAX_MINUTES) {
      throw httpError(400, `${at}.minutes: must be a whole number from ${MIN_MINUTES} to ${MAX_MINUTES}`);
    }
    return { kind: b.kind, label, minutes: b.minutes };
  });
}

export class RoutineStore {
  /** @param {import('node:sqlite').DatabaseSync} db */
  constructor(db) {
    this.db = db;
  }

  get() {
    const blocks = this.db.prepare('SELECT kind, label, minutes FROM routine_blocks ORDER BY position').all();
    return { blocks: blocks.map(({ kind, label, minutes }) => ({ kind, label, minutes })) };
  }

  /** Replaces every block in one transaction. Throws httpError(400) for bad input, storing nothing. */
  replace(input) {
    const blocks = validateRoutine(input);
    const insert = this.db.prepare('INSERT INTO routine_blocks (position, kind, label, minutes) VALUES (?, ?, ?, ?)');
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM routine_blocks');
      blocks.forEach((b, i) => insert.run(i, b.kind, b.label, b.minutes));
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return this.get();
  }
}
