/**
 * Merge Atlas rules engine.
 *
 * Pure, rendering-free. Tap, drag, keyboard, hints, the solver, the campaign
 * generator and the validator all go through `moveStatus` / `applyMove`.
 *
 * RULES (exact definitions)
 * -------------------------
 * Base      A tile may merge onto a LINKED tile of the same value. The sum is
 *           written to the destination cell; the source cell becomes empty.
 *           Tiles never move otherwise.
 * Links     Two cells are linked if they are orthogonal grid neighbours and
 *           both playable, or if they are the two ends of one portal pair.
 * Goal      (objective) the last tile must rest on the goal cell.
 * Block     A blocked/void cell is not playable and links nothing.
 * One-way   A grid edge with an allowed source cell. A merge may cross it only
 *           from that source toward the other side.
 * Portal    Each portal cell belongs to exactly one pair. The pair behaves as
 *           one extra two-way link. Edge rules never sit on portal links.
 * Frost     A frozen tile cannot be a merge source or destination. It thaws,
 *           permanently, when any merge LANDS on a cell orthogonally adjacent
 *           to it (grid adjacency only; a portal partner does not count).
 * Relay     (objective) a relay cell lights, permanently, when a merge lands on
 *           it. All relays must be lit to win.
 * Value     A grid edge labelled v can be crossed only by a merge of two tiles
 *   edge    that each show v (either direction).
 * Ember     Ember seams are grid edges grouped by colour; each colour holds one
 *   seam    spark. The first merge across ANY seam of a colour (either
 *           direction) spends the spark: that seam is "used" and every seam of
 *           the colour goes dark and blocks all later crossings. (A plain
 *           per-edge "cross once" limit would never matter in this game: a
 *           cell a tile has left stays empty, so no edge can be crossed twice.
 *           Sharing the spark is what makes the limit a real choice.)
 * Stars     (objective) ordered cells. Star k is claimed when a merge lands on
 *           it while stars 1..k-1 are already claimed. Landing on a later star
 *           early is legal but claims nothing. All stars must be claimed.
 *
 * A grid edge carries at most one of: one-way, value, ember.
 * WIN = exactly one tile left AND goal satisfied AND all relays lit AND all
 * stars claimed.
 */

export const VOID = -2;
export const BLOCK = -1;

export interface LevelDef {
  w: number;
  h: number;
  /** VOID, BLOCK, 0 (empty) or a positive tile value, row-major. */
  cells: number[];
  /** Goal cell index or -1. */
  goal: number;
  /** [from, to]: the merge may only travel from -> to across this edge. */
  oneWay: [number, number][];
  portals: [number, number][];
  /** Cells whose starting tile is frozen. */
  frozen: number[];
  relays: number[];
  /** [a, b, value] */
  valueEdges: [number, number, number][];
  /** [a, b, colour group] */
  onceEdges: [number, number, number][];
  /** Ordered star cells. */
  stars: number[];
}

export interface GameState {
  vals: number[];
  /** Cells still frozen, ascending. */
  frozen: number[];
  /** Bitmask over def.relays. */
  lit: number;
  /** Bitmask over ember colour groups whose spark is spent. */
  burnt: number;
  /** Index of the next unclaimed star. */
  star: number;
}

export interface Move {
  from: number;
  to: number;
}

export type LinkKind = 'grid' | 'portal';
export interface Link {
  to: number;
  kind: LinkKind;
}

export interface Rules {
  def: LevelDef;
  size: number;
  links: Link[][];
  /** In-bounds orthogonal neighbours of every cell (for thawing). */
  gridNbrs: number[][];
  oneWay: Map<number, number>;
  valueEdge: Map<number, number>;
  onceEdge: Map<number, number>;
  relayIdx: Map<number, number>;
  portalOf: Map<number, number>;
  allLit: number;
}

export type BlockReason =
  | 'no-tile'
  | 'same-cell'
  | 'not-linked'
  | 'value'
  | 'frozen'
  | 'one-way'
  | 'value-edge'
  | 'burnt';

export type MoveStatus = { ok: true; via: LinkKind } | { ok: false; reason: BlockReason };

export interface MoveEvents {
  from: number;
  to: number;
  /** Value of each merging tile before the merge. */
  part: number;
  /** New value at the destination. */
  value: number;
  via: LinkKind;
  thawed: number[];
  /** Relay cell lit by this move, or -1. */
  relay: number;
  /** Ember colour group spent by this move, or -1. */
  burnt: number;
  /** Star index claimed by this move, or -1. */
  star: number;
  oneWay: boolean;
  valueEdge: boolean;
  win: boolean;
}

export const edgeKey = (a: number, b: number): number => (a < b ? a * 4096 + b : b * 4096 + a);

export const isPlayable = (v: number): boolean => v >= 0;

export function compile(def: LevelDef): Rules {
  const size = def.w * def.h;
  const links: Link[][] = [];
  const gridNbrs: number[][] = [];
  for (let c = 0; c < size; c++) {
    const x = c % def.w;
    const y = (c / def.w) | 0;
    const nb: number[] = [];
    if (y > 0) nb.push(c - def.w);
    if (x < def.w - 1) nb.push(c + 1);
    if (y < def.h - 1) nb.push(c + def.w);
    if (x > 0) nb.push(c - 1);
    gridNbrs.push(nb);
    const l: Link[] = [];
    if (isPlayable(def.cells[c])) {
      for (const n of nb) if (isPlayable(def.cells[n])) l.push({ to: n, kind: 'grid' });
    }
    links.push(l);
  }
  const portalOf = new Map<number, number>();
  for (const [a, b] of def.portals) {
    portalOf.set(a, b);
    portalOf.set(b, a);
    links[a].push({ to: b, kind: 'portal' });
    links[b].push({ to: a, kind: 'portal' });
  }
  const oneWay = new Map<number, number>();
  for (const [from, to] of def.oneWay) oneWay.set(edgeKey(from, to), from);
  const valueEdge = new Map<number, number>();
  for (const [a, b, v] of def.valueEdges) valueEdge.set(edgeKey(a, b), v);
  const onceEdge = new Map<number, number>();
  for (const [a, b, g] of def.onceEdges) onceEdge.set(edgeKey(a, b), g);
  const relayIdx = new Map<number, number>();
  def.relays.forEach((c, i) => relayIdx.set(c, i));
  return {
    def,
    size,
    links,
    gridNbrs,
    oneWay,
    valueEdge,
    onceEdge,
    relayIdx,
    portalOf,
    allLit: (1 << def.relays.length) - 1,
  };
}

export function initialState(def: LevelDef): GameState {
  return {
    vals: def.cells.slice(),
    frozen: def.frozen.slice().sort((a, b) => a - b),
    lit: 0,
    burnt: 0,
    star: 0,
  };
}

export function stateKey(s: GameState): string {
  return s.vals.join(',') + '|' + s.frozen.join(',') + '|' + s.lit + '|' + s.burnt + '|' + s.star;
}

export function tileCount(s: GameState): number {
  let n = 0;
  for (const v of s.vals) if (v > 0) n++;
  return n;
}

export function linkBetween(rules: Rules, a: number, b: number): Link | undefined {
  const l = rules.links[a];
  if (!l) return undefined;
  for (const k of l) if (k.to === b) return k;
  return undefined;
}

export function moveStatus(rules: Rules, s: GameState, from: number, to: number): MoveStatus {
  if (from === to) return { ok: false, reason: 'same-cell' };
  const a = s.vals[from];
  const b = s.vals[to];
  if (!(a > 0) || !(b > 0)) return { ok: false, reason: 'no-tile' };
  const link = linkBetween(rules, from, to);
  if (!link) return { ok: false, reason: 'not-linked' };
  if (a !== b) return { ok: false, reason: 'value' };
  if (s.frozen.length && (s.frozen.includes(from) || s.frozen.includes(to))) {
    return { ok: false, reason: 'frozen' };
  }
  if (link.kind === 'grid') {
    const k = edgeKey(from, to);
    const src = rules.oneWay.get(k);
    if (src !== undefined && src !== from) return { ok: false, reason: 'one-way' };
    const need = rules.valueEdge.get(k);
    if (need !== undefined && need !== a) return { ok: false, reason: 'value-edge' };
    const oi = rules.onceEdge.get(k);
    if (oi !== undefined && s.burnt & (1 << oi)) return { ok: false, reason: 'burnt' };
  }
  return { ok: true, via: link.kind };
}

export function legalMoves(rules: Rules, s: GameState): Move[] {
  const out: Move[] = [];
  for (let c = 0; c < rules.size; c++) {
    if (!(s.vals[c] > 0)) continue;
    for (const l of rules.links[c]) {
      if (moveStatus(rules, s, c, l.to).ok) out.push({ from: c, to: l.to });
    }
  }
  return out;
}

/** Legal destinations for one source tile. */
export function targetsFrom(rules: Rules, s: GameState, from: number): number[] {
  const out: number[] = [];
  if (!(s.vals[from] > 0)) return out;
  for (const l of rules.links[from]) if (moveStatus(rules, s, from, l.to).ok) out.push(l.to);
  return out;
}

export function isWin(rules: Rules, s: GameState): boolean {
  if (tileCount(s) !== 1) return false;
  const d = rules.def;
  if (d.goal >= 0 && !(s.vals[d.goal] > 0)) return false;
  if (s.lit !== rules.allLit) return false;
  if (s.star !== d.stars.length) return false;
  return true;
}

/**
 * Applies a move. Returns null when the move is illegal, so a caller can never
 * commit an unvalidated merge.
 */
export function applyMove(
  rules: Rules,
  s: GameState,
  m: Move,
): { state: GameState; events: MoveEvents } | null {
  const st = moveStatus(rules, s, m.from, m.to);
  if (!st.ok) return null;
  const d = rules.def;
  const part = s.vals[m.from];
  const vals = s.vals.slice();
  vals[m.from] = 0;
  vals[m.to] = part * 2;

  let frozen = s.frozen;
  const thawed: number[] = [];
  if (frozen.length) {
    for (const n of rules.gridNbrs[m.to]) if (frozen.includes(n)) thawed.push(n);
    if (thawed.length) frozen = frozen.filter((c) => !thawed.includes(c));
  }

  let lit = s.lit;
  let relay = -1;
  const ri = rules.relayIdx.get(m.to);
  if (ri !== undefined && !(lit & (1 << ri))) {
    lit |= 1 << ri;
    relay = m.to;
  }

  let burnt = s.burnt;
  let burntIdx = -1;
  let oneWay = false;
  let valueEdge = false;
  if (st.via === 'grid') {
    const k = edgeKey(m.from, m.to);
    const oi = rules.onceEdge.get(k);
    if (oi !== undefined) {
      burnt |= 1 << oi;
      burntIdx = oi;
    }
    oneWay = rules.oneWay.has(k);
    valueEdge = rules.valueEdge.has(k);
  }

  let star = s.star;
  let starIdx = -1;
  if (star < d.stars.length && d.stars[star] === m.to) {
    starIdx = star;
    star++;
  }

  const state: GameState = { vals, frozen, lit, burnt, star };
  return {
    state,
    events: {
      from: m.from,
      to: m.to,
      part,
      value: part * 2,
      via: st.via,
      thawed,
      relay,
      burnt: burntIdx,
      star: starIdx,
      oneWay,
      valueEdge,
      win: isWin(rules, state),
    },
  };
}

/**
 * Sound arithmetic prune: scanning values upward, an odd count of the smallest
 * remaining value can never be paired (nothing smaller can build another one),
 * unless it is the single final tile. Returns the stranded value or 0.
 */
export function strandedValue(s: GameState): number {
  const counts = new Map<number, number>();
  let total = 0;
  for (const v of s.vals) {
    if (v > 0) {
      counts.set(v, (counts.get(v) ?? 0) + 1);
      total++;
    }
  }
  if (total <= 1) return 0;
  const keys = [...counts.keys()].sort((a, b) => a - b);
  let i = 0;
  while (i < keys.length) {
    const v = keys[i];
    const c = counts.get(v)!;
    const isLast = i === keys.length - 1;
    if (c % 2 === 1 && !(isLast && c === 1)) return v;
    if (isLast && c === 1) return 0;
    const up = v * 2;
    if (!counts.has(up)) {
      counts.set(up, 0);
      keys.splice(i + 1, 0, up);
    }
    counts.set(up, counts.get(up)! + c / 2);
    i++;
  }
  return 0;
}

export type SolveResult =
  | { status: 'solved'; path: Move[]; nodes: number }
  | { status: 'dead'; nodes: number }
  | { status: 'unknown'; nodes: number };

/** Bounded depth-first search with a dead-state memo. Every solution has the same length. */
export function solve(rules: Rules, start: GameState, nodeLimit = 400000): SolveResult {
  const dead = new Set<string>();
  const path: Move[] = [];
  let nodes = 0;
  let overflow = false;

  const dfs = (s: GameState): boolean => {
    if (isWin(rules, s)) return true;
    if (strandedValue(s)) return false;
    const key = stateKey(s);
    if (dead.has(key)) return false;
    if (++nodes > nodeLimit) {
      overflow = true;
      return false;
    }
    for (const m of legalMoves(rules, s)) {
      const r = applyMove(rules, s, m)!;
      path.push(m);
      if (dfs(r.state)) return true;
      path.pop();
      if (overflow) return false;
    }
    dead.add(key);
    return false;
  };

  if (dfs(start)) return { status: 'solved', path: path.slice(), nodes };
  return overflow ? { status: 'unknown', nodes } : { status: 'dead', nodes };
}

/** Replays a move list. Returns the final state, or null if any move is illegal. */
export function replay(rules: Rules, start: GameState, moves: Move[]): GameState | null {
  let s = start;
  for (const m of moves) {
    const r = applyMove(rules, s, m);
    if (!r) return null;
    s = r.state;
  }
  return s;
}

export const cellXY = (def: LevelDef, c: number): [number, number] => [c % def.w, (c / def.w) | 0];
