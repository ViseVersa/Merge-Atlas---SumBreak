import { LEVELS_PER_WORLD, LEVEL_COUNT, WORLD_COUNT, slotOf, worldOf } from '../campaign/types';

/**
 * Progression rules.
 *
 * The ten worlds are independent. The first level of every world is open from
 * the start; inside a world the levels open in order, each one when the level
 * before it is cleared. Nothing in one world ever gates another.
 *
 * Everything here is derived from the map of cleared levels, so there is no
 * separate "unlocked" counter that could drift out of step with it.
 */

/** Anything keyed by level number; only the presence of a key matters. */
export type ClearedMap = Readonly<Record<number, unknown>>;

export interface OpenOptions {
  /** Debug: every level open. */
  allOpen?: boolean;
  /**
   * Saves from the build where levels unlocked in one chain carry the highest
   * level that chain had opened. Nothing that was open then is ever locked now.
   */
  floor?: number;
}

export const firstLevelOf = (world: number): number => world * LEVELS_PER_WORLD + 1;
export const lastLevelOf = (world: number): number => (world + 1) * LEVELS_PER_WORLD;
export const isLastOfWorld = (level: number): boolean => slotOf(level) === LEVELS_PER_WORLD - 1;

export const isValidLevel = (level: unknown): level is number =>
  typeof level === 'number' && Number.isInteger(level) && level >= 1 && level <= LEVEL_COUNT;

/**
 * A level is open when it starts a world, or the level before it in the same
 * world is cleared. A level that has been cleared stays open for replay
 * whatever else is true.
 */
export function isLevelOpen(cleared: ClearedMap, level: number, opts: OpenOptions = {}): boolean {
  if (!isValidLevel(level)) return false;
  if (opts.allOpen) return true;
  if (slotOf(level) === 0 || !!cleared[level - 1] || !!cleared[level]) return true;
  return isValidLevel(opts.floor) && level <= opts.floor;
}

/** How many levels of a world are cleared. */
export function worldCleared(cleared: ClearedMap, world: number): number {
  let n = 0;
  for (let l = firstLevelOf(world); l <= lastLevelOf(world); l++) if (cleared[l]) n++;
  return n;
}

export const isWorldComplete = (cleared: ClearedMap, world: number): boolean =>
  worldCleared(cleared, world) === LEVELS_PER_WORLD;

/** The first level of a world that is not cleared yet (always open), or null when the world is finished. */
export function worldFrontier(cleared: ClearedMap, world: number): number | null {
  for (let l = firstLevelOf(world); l <= lastLevelOf(world); l++) if (!cleared[l]) return l;
  return null;
}

export function totalCleared(cleared: ClearedMap): number {
  let n = 0;
  for (let w = 0; w < WORLD_COUNT; w++) n += worldCleared(cleared, w);
  return n;
}

/** The campaign finale belongs to the whole atlas, not to any one level. */
export const isAtlasComplete = (cleared: ClearedMap): boolean => totalCleared(cleared) === LEVEL_COUNT;

/**
 * Where "Continue" should take the player: the next uncleared level of the
 * world they played last; failing that, of the unfinished world they have
 * progressed furthest in. Null when there is nothing to continue (nothing
 * started yet, or every started world is finished).
 */
export function continueTarget(cleared: ClearedMap, last: number | null | undefined): number | null {
  if (isValidLevel(last)) {
    const f = worldFrontier(cleared, worldOf(last));
    if (f !== null) return f;
  }
  let best: number | null = null;
  let bestCount = 0;
  for (let w = 0; w < WORLD_COUNT; w++) {
    const n = worldCleared(cleared, w);
    if (n > bestCount && n < LEVELS_PER_WORLD) {
      bestCount = n;
      best = worldFrontier(cleared, w);
    }
  }
  return best;
}
