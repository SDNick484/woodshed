// The practice routine timer: a pure state machine on wall-clock time (no DOM, no timers).
//
// A Run is a plain, JSON-safe object, so the page can save it to localStorage after every
// transition and restore it after a reload or a locked screen:
//   blocks        [{ kind, label, minutes }], copied from the template
//   index         the current block
//   spent         ms spent in each block, folded in up to `runningSince`
//   runningSince  wall-clock ms the current running stretch began, or null when not running
//   started       whether start() has been called
//   finished      the run is over (time ran out, the last block was skipped, or end())
//   announced     the last block whose end tick() has handled; blocks.length once `finished`
//                 has been emitted
//
// Every function takes `now` (Date.now()) and works out where the run is from the time that
// has passed, never by counting ticks. Blocks that ran out while the page slept are folded in,
// with the remaining time carried into the next block; tick() then announces each of those block
// ends once, in order. A block that was skipped, or cut short by end(), is never announced.

const MS_PER_MIN = 60_000;

const blockMs = (block) => Math.round(block.minutes * MS_PER_MIN);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

function copy(run) {
  return { ...run, blocks: run.blocks.map((b) => ({ ...b })), spent: [...run.spent] };
}

// Folds the time since `runningSince` into the blocks, moving through as many as ran out.
// Returns a new run with runningSince at `now` (or null once finished).
function advance(run, now) {
  const r = copy(run);
  if (r.runningSince === null || r.finished) return r;
  let left = Math.max(0, now - r.runningSince);
  r.runningSince = now;
  for (;;) {
    const room = blockMs(r.blocks[r.index]) - r.spent[r.index];
    if (left < room) {
      r.spent[r.index] += left;
      return r;
    }
    r.spent[r.index] += room;
    left -= room;
    if (r.index === r.blocks.length - 1) {
      r.finished = true;
      r.runningSince = null;
      return r; // time past the end of the routine is not counted
    }
    r.index += 1;
  }
}

const isRunning = (run) => run.runningSince !== null && !run.finished;
const isPaused = (run) => run.started && run.runningSince === null && !run.finished;

export function createRun(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new TypeError('A routine needs at least one block');
  }
  for (const b of blocks) {
    if (typeof b?.minutes !== 'number' || !(b.minutes > 0) || !Number.isFinite(b.minutes)) {
      throw new TypeError('Each block needs a positive number of minutes');
    }
  }
  return {
    blocks: blocks.map(({ kind, label, minutes }) => ({ kind, label, minutes })),
    index: 0,
    spent: blocks.map(() => 0),
    runningSince: null,
    started: false,
    finished: false,
    announced: -1,
  };
}

export function start(run, now) {
  if (run.started || run.finished) return copy(run);
  return { ...copy(run), started: true, runningSince: now };
}

export function pause(run, now) {
  if (!isRunning(run)) return copy(run);
  const r = advance(run, now);
  r.runningSince = null;
  return r;
}

export function resume(run, now) {
  if (!isPaused(run)) return copy(run);
  return { ...copy(run), runningSince: now };
}

// Leaves the current block now, keeping the time spent in it, and moves to the next one
// (running or paused as before). Skipping the last block finishes the run.
export function skip(run, now) {
  if (!run.started || run.finished) return copy(run);
  const r = advance(run, now);
  if (r.finished) return r;
  if (r.index === r.blocks.length - 1) {
    r.finished = true;
    r.runningSince = null;
  } else {
    r.index += 1;
  }
  return r;
}

export function end(run, now) {
  if (run.finished) return copy(run);
  const r = advance(run, now);
  r.finished = true;
  r.runningSince = null;
  return r;
}

// Brings the run up to `now` and reports what happened since the last tick: one block-end per
// block that ran out (in order, each once), then `finished` once.
export function tick(run, now) {
  const r = advance(run, now);
  const events = [];
  const n = r.blocks.length;
  const behind = r.finished ? n : r.index; // blocks before this one are over
  for (let i = r.announced + 1; i < behind; i++) {
    if (r.spent[i] >= blockMs(r.blocks[i])) events.push({ type: 'block-end', index: i });
  }
  r.announced = Math.max(r.announced, behind - 1);
  if (r.finished && r.announced < n) {
    events.push({ type: 'finished' });
    r.announced = n;
  }
  return { run: r, events };
}

export function view(run, now) {
  const r = advance(run, now);
  const block = r.blocks[r.index];
  return {
    index: r.index,
    block,
    remainingMs: r.finished ? 0 : blockMs(block) - r.spent[r.index],
    elapsedMs: sum(r.spent),
    totalMs: sum(r.blocks.map(blockMs)),
    paused: isPaused(r),
    finished: r.finished,
  };
}

// Time spent in blocks, rounded up to whole minutes; 0 if the run never started.
export function minutesPracticed(run, now) {
  return Math.ceil(sum(advance(run, now).spent) / MS_PER_MIN);
}
