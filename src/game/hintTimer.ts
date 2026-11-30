/**
 * Hint pacing.
 *
 * The Hint button is visible but locked at the start of every puzzle.
 *  - Until the player has ten first-time clears: unlocks after 45 s.
 *  - Afterwards: the mean active solve time of the last ten first-time clears,
 *    rounded to the nearest second and clamped to 30..60 s.
 * The threshold is computed once when a puzzle opens and stored with that
 * puzzle's session, so it cannot move while the puzzle is being played.
 */
export const DEFAULT_HINT_SEC = 45;
export const MIN_HINT_SEC = 30;
export const MAX_HINT_SEC = 60;
export const HINT_WINDOW = 10;

export function hintThresholdSec(firstClearSecs: number[], firstClears: number): number {
  if (firstClears < HINT_WINDOW || firstClearSecs.length < HINT_WINDOW) return DEFAULT_HINT_SEC;
  const last = firstClearSecs.slice(-HINT_WINDOW);
  const avg = last.reduce((s, x) => s + x, 0) / last.length;
  return Math.max(MIN_HINT_SEC, Math.min(MAX_HINT_SEC, Math.round(avg)));
}

/** Whole seconds left before the hint unlocks (0 once it has). */
export function hintRemainingSec(elapsedMs: number, thresholdSec: number): number {
  return Math.max(0, Math.ceil(thresholdSec - elapsedMs / 1000));
}
