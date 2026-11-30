import { GROUP_SIZE } from '../campaign/types';

/**
 * Adaptive ordering.
 *
 * The campaign is 100 groups of ten levels. Inside a group the same verified
 * puzzles can be dealt in a different order for each player. A puzzle is bound
 * to a level the first time that level is opened and never changes afterwards.
 * Fixed slots (tutorials, mechanic introductions, milestones, the finale)
 * always hold their own puzzle. Because every group is dealt without
 * replacement, each puzzle is used exactly once across the campaign.
 */

export interface PerfRecord {
  level: number;
  /** Active solve time divided by the puzzle's expected time. */
  ratio: number;
  restarts: number;
  hints: number;
}

export type Mood = 'gentle' | 'neutral' | 'tough';

export interface PuzzleMeta {
  id: number;
  score: number;
  fixed: boolean;
}

export const HISTORY_SIZE = 5;
export const SLOW_RATIO = 1.75;

export const isStruggle = (r: PerfRecord): boolean => r.hints > 0 || r.restarts >= 2 || r.ratio > SLOW_RATIO;
export const isComfortable = (r: PerfRecord): boolean => r.hints === 0 && r.restarts === 0 && r.ratio <= 1;

/**
 * Reads the last five completed puzzles.
 *  - struggled on two of the last three (or three of the five)  -> gentle
 *  - last three all comfortable, no hints, no restarts           -> tough
 *  - anything else, including a single slow solve                -> neutral
 */
export function moodFrom(history: PerfRecord[]): Mood {
  const five = history.slice(-HISTORY_SIZE);
  const three = five.slice(-3);
  if (three.filter(isStruggle).length >= 2) return 'gentle';
  if (five.filter(isStruggle).length >= 3) return 'gentle';
  if (three.length === 3 && three.every(isComfortable)) return 'tough';
  return 'neutral';
}

export function groupLevels(level: number): number[] {
  const g = Math.floor((level - 1) / GROUP_SIZE);
  return Array.from({ length: GROUP_SIZE }, (_, i) => g * GROUP_SIZE + i + 1);
}

/**
 * Picks the puzzle for `level`. `assignments` maps already-opened levels to
 * puzzle ids. `metas[id - 1]` describes puzzle `id`.
 */
export function assignPuzzle(
  level: number,
  assignments: Record<number, number>,
  metas: PuzzleMeta[],
  mood: Mood,
): number {
  const existing = assignments[level];
  if (existing !== undefined) return existing;
  if (metas[level - 1].fixed) return level;

  const group = groupLevels(level);
  const used = new Set<number>();
  for (const l of group) if (assignments[l] !== undefined) used.add(assignments[l]);
  const pool = group.filter((id) => !metas[id - 1].fixed && !used.has(id)).map((id) => metas[id - 1]);
  if (!pool.length) return level; // cannot happen: every group is a permutation
  const byScore = pool.slice().sort((a, b) => a.score - b.score || a.id - b.id);

  if (mood === 'gentle') return byScore[0].id;

  if (mood === 'tough') {
    // Spike guard: after two above-median puzzles in a row, fall back to the planned curve.
    const all = group.filter((id) => !metas[id - 1].fixed).map((id) => metas[id - 1].score);
    const median = all.slice().sort((a, b) => a - b)[Math.floor(all.length / 2)];
    const prev = [level - 1, level - 2]
      .filter((l) => group.includes(l) && assignments[l] !== undefined)
      .map((l) => metas[assignments[l] - 1].score);
    const stacked = prev.length === 2 && prev.every((s) => s > median);
    if (!stacked) return byScore[byScore.length - 1].id;
  }

  // neutral: the designed slot, or the closest remaining puzzle to it
  const target = metas[level - 1];
  if (pool.some((p) => p.id === target.id)) return target.id;
  let best = byScore[0];
  for (const p of byScore) if (Math.abs(p.score - target.score) < Math.abs(best.score - target.score)) best = p;
  return best.id;
}
