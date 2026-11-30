import type { LevelDef } from '../engine/engine';

export type LevelKind = 'tutorial' | 'intro' | 'normal' | 'milestone' | 'finale';

export interface PuzzleEntry {
  /** Canonical campaign slot, 1..1000. Also the puzzle's stable id. */
  id: number;
  kind: LevelKind;
  /** Fixed puzzles always sit in their own slot; the rest may be re-ordered per player. */
  fixed: boolean;
  /** Deterministic seed label the board was generated from. */
  seed: string;
  /** Difficulty score (depth, decision points, trap density, search size). */
  score: number;
  /** Expected active solve time in seconds. */
  expect: number;
  /** Decision points on the stored solution. */
  dec: number;
  /** Reachable state count (bounds every in-game solver call). */
  states: number;
  def: LevelDef;
  /** A verified clear path, as [from, to] cell pairs. */
  sol: [number, number][];
}

export interface Manifest {
  version: number;
  campaignSeed: string;
  generator: string;
  count: number;
  levels: PuzzleEntry[];
}

export const LEVELS_PER_WORLD = 100;
export const WORLD_COUNT = 10;
export const LEVEL_COUNT = LEVELS_PER_WORLD * WORLD_COUNT;
export const GROUP_SIZE = 10;

export const worldOf = (level: number): number => Math.floor((level - 1) / LEVELS_PER_WORLD);
export const slotOf = (level: number): number => (level - 1) % LEVELS_PER_WORLD;

/** Slots that never move: tutorials, mechanic introductions, milestones, the finale. */
export function kindOfSlot(level: number): LevelKind {
  const w = worldOf(level);
  const s = slotOf(level);
  if (s < 3) return w === 0 ? 'tutorial' : 'intro';
  if (s % 25 === 24) return level === LEVEL_COUNT ? 'finale' : 'milestone';
  return 'normal';
}
