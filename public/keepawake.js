// Keeps the screen from dimming while the Metronome tab's player runs, with the Screen Wake
// Lock where the browser has one. Several things can ask at once; the screen is let go when
// the last of them is done. (The practice page keeps its own lock while a routine runs.)

/**
 * Counts who wants the screen on. `apply(on)` is called only when the answer changes.
 * @param {(on: boolean) => void} apply
 * @returns {{ hold(reason: string): void, release(reason: string): void, isOn(): boolean }}
 */
export function createKeepAwake(apply) {
  const holders = new Set();
  const change = (on) => {
    try {
      apply(on);
    } catch {
      /* a screen that dims is not worth stopping the music for */
    }
  };
  return {
    hold(reason) {
      const was = holders.size > 0;
      holders.add(reason);
      if (!was) change(true);
    },
    release(reason) {
      if (holders.delete(reason) && holders.size === 0) change(false);
    },
    isOn: () => holders.size > 0,
  };
}

// The browser drops the lock whenever the page is hidden, so it is asked for again when the
// page comes back, for as long as it is wanted.
let wanted = false;
let lock = null;
let listening = false;
async function requestLock() {
  if (!wanted || lock || document.visibilityState !== 'visible') return;
  try {
    const got = await navigator.wakeLock.request('screen');
    got.addEventListener('release', () => {
      if (lock === got) lock = null;
    });
    if (wanted && !lock) lock = got;
    else got.release().catch(() => {});
  } catch {
    /* refused (battery saver, permissions policy): the screen dims as usual */
  }
}

function applyToDevice(on) {
  if (typeof navigator === 'undefined' || !navigator.wakeLock) return;
  wanted = on;
  if (!listening) {
    listening = true;
    document.addEventListener('visibilitychange', requestLock);
  }
  if (on) {
    requestLock();
  } else if (lock) {
    lock.release().catch(() => {});
    lock = null;
  }
}

/** The app's one keeper of the screen for the Metronome tab. */
export const keepAwake = createKeepAwake(applyToDevice);
