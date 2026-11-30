import raw from './manifest.v1.json';
import { LEVELS_PER_WORLD, WORLD_COUNT } from './types';
import type { Manifest, PuzzleEntry } from './types';

/**
 * The shipped, versioned campaign. Puzzles are frozen data: nothing is
 * generated at runtime, so a refresh or redeploy can never change a board.
 */
export const manifest = raw as unknown as Manifest;

export const MANIFEST_VERSION = manifest.version;

export function getPuzzle(id: number): PuzzleEntry {
  const p = manifest.levels[id - 1];
  if (!p) throw new Error(`unknown puzzle ${id}`);
  return p;
}

export const puzzleMetas = manifest.levels.map((l) => ({ id: l.id, score: l.score, fixed: l.fixed }));

/** Mean difficulty score of each world's hundred puzzles. */
export const worldMeanScore: number[] = Array.from({ length: WORLD_COUNT }, (_, w) => {
  const levels = manifest.levels.slice(w * LEVELS_PER_WORLD, (w + 1) * LEVELS_PER_WORLD);
  return levels.reduce((t, l) => t + l.score, 0) / levels.length;
});

/** Upper bounds (mean score) of difficulty ratings 1 to 4; anything above the last is 5. */
export const DIFFICULTY_BANDS = [23, 28, 33, 38.5];
export const DIFFICULTY_WORDS = ['Gentle', 'Easy', 'Medium', 'Hard', 'Expert'] as const;

/**
 * A 1 to 5 rating per world for the world picker. It is read off the shipped
 * boards, so it cannot drift from them. Worlds are independent, so this is how
 * a player choosing where to start can tell them apart.
 */
export const worldDifficulty: number[] = worldMeanScore.map((m) => {
  const i = DIFFICULTY_BANDS.findIndex((limit) => m < limit);
  return i < 0 ? DIFFICULTY_BANDS.length + 1 : i + 1;
});
