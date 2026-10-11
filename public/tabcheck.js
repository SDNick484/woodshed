// Checks shared by the browser (editor warnings) and the server (validating
// scanned transcriptions). Pure functions over alphaTab objects; no imports, so
// the same file works in both places.

/** Collects alphaTex parse diagnostics from alphaTab's nested errors as "Line 3, col 13: …". */
export function texErrors(e) {
  const lines = [];
  for (let err = e, depth = 0; err && depth < 5; err = err.inner ?? err.cause, depth++) {
    for (const bag of [err.lexerDiagnostics, err.parserDiagnostics, err.semanticDiagnostics]) {
      for (const d of bag?.errors ?? []) {
        lines.push(d.start ? `Line ${d.start.line}, col ${d.start.col}: ${d.message}` : d.message);
      }
    }
  }
  return lines.length ? lines : [e?.message ?? String(e)];
}

const QUARTER = 960; // alphaTab ticks per quarter note

function beatsLabel(ticks, denominator) {
  const n = ticks / (QUARTER * (4 / denominator));
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '');
}

/**
 * Bars whose notes don't add up to the time signature. Overfull bars are always
 * flagged; short bars are allowed first (pickup) and last (ending).
 */
export function barWarnings(score) {
  const warnings = [];
  const masterBars = score?.masterBars ?? [];
  const bars = score?.tracks?.[0]?.staves?.[0]?.bars ?? [];
  bars.forEach((bar, i) => {
    const mb = masterBars[i];
    if (!mb) return;
    const expected = mb.calculateDuration();
    const actual = (bar.voices?.[0]?.beats ?? []).reduce((sum, b) => sum + (b.playbackDuration ?? 0), 0);
    if (actual === 0 || actual === expected) return;
    const isEdge = i === 0 || i === bars.length - 1;
    if (actual < expected && isEdge) return;
    const ts = `${mb.timeSignatureNumerator}/${mb.timeSignatureDenominator}`;
    const have = beatsLabel(actual, mb.timeSignatureDenominator);
    warnings.push(
      `Bar ${i + 1} has ${have} beat${have === '1' ? '' : 's'} but ${ts} time needs ${mb.timeSignatureNumerator}` +
        (actual > expected ? ' (too many)' : ' (too few)')
    );
  });
  return warnings;
}
