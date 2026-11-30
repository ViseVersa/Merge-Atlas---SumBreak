import {
  GameState,
  LevelDef,
  Move,
  Rules,
  applyMove,
  isWin,
  legalMoves,
  moveStatus,
  stateKey,
  tileCount,
} from './engine';

export interface Analysis {
  /** Distinct reachable states (including the start). */
  states: number;
  solvable: boolean;
  /** Reachable states where a rule stopped an otherwise matching, linked pair. */
  ruleBlocks: { frozen: number; oneWay: number; valueEdge: number; burnt: number };
  /** Reachable one-tile states that are not wins, split by the unmet objective. */
  miss: { goal: number; relays: number; stars: number };
  /** Solvability of every reachable state, keyed by stateKey. */
  solv: Map<string, boolean>;
}

/**
 * Exhaustively enumerates the reachable state graph (a DAG: every move removes
 * a tile). Returns null if more than `cap` states are reachable.
 */
export function analyze(rules: Rules, start: GameState, cap: number): Analysis | null {
  const solv = new Map<string, boolean>();
  const ruleBlocks = { frozen: 0, oneWay: 0, valueEdge: 0, burnt: 0 };
  const miss = { goal: 0, relays: 0, stars: 0 };
  const d = rules.def;
  let overflow = false;

  const visit = (s: GameState): boolean => {
    const key = stateKey(s);
    const known = solv.get(key);
    if (known !== undefined) return known;
    if (solv.size >= cap) {
      overflow = true;
      return false;
    }
    if (isWin(rules, s)) {
      solv.set(key, true);
      return true;
    }
    solv.set(key, false);
    if (tileCount(s) === 1) {
      if (d.goal >= 0 && !(s.vals[d.goal] > 0)) miss.goal++;
      if (s.lit !== rules.allLit) miss.relays++;
      if (s.star !== d.stars.length) miss.stars++;
      return false;
    }
    // rule-block census
    for (let c = 0; c < rules.size; c++) {
      if (!(s.vals[c] > 0)) continue;
      for (const l of rules.links[c]) {
        const st = moveStatus(rules, s, c, l.to);
        if (st.ok) continue;
        if (st.reason === 'frozen') ruleBlocks.frozen++;
        else if (st.reason === 'one-way') ruleBlocks.oneWay++;
        else if (st.reason === 'value-edge') ruleBlocks.valueEdge++;
        else if (st.reason === 'burnt') ruleBlocks.burnt++;
      }
    }
    let ok = false;
    for (const m of legalMoves(rules, s)) {
      const r = applyMove(rules, s, m)!;
      if (visit(r.state)) ok = true;
      if (overflow) return false;
    }
    solv.set(key, ok);
    return ok;
  };

  const solvable = visit(start);
  if (overflow) return null;
  return { states: solv.size, solvable, ruleBlocks, miss, solv };
}

export interface PathStats {
  depth: number;
  /** Steps on the solution where at least one legal move loses. */
  decisions: number;
  /** Mean share of losing moves along the solution. */
  trap: number;
}

export function pathStats(rules: Rules, start: GameState, solution: Move[], a: Analysis): PathStats {
  let s = start;
  let decisions = 0;
  let trapSum = 0;
  for (const m of solution) {
    const moves = legalMoves(rules, s);
    let losing = 0;
    for (const mv of moves) {
      const r = applyMove(rules, s, mv)!;
      if (!a.solv.get(stateKey(r.state))) losing++;
    }
    if (losing > 0) decisions++;
    trapSum += moves.length ? losing / moves.length : 0;
    s = applyMove(rules, s, m)!.state;
  }
  return { depth: solution.length, decisions, trap: solution.length ? trapSum / solution.length : 0 };
}

export function mechanicCount(def: LevelDef): number {
  let n = 0;
  if (def.goal >= 0) n++;
  if (def.oneWay.length) n++;
  if (def.portals.length) n++;
  if (def.frozen.length) n++;
  if (def.relays.length) n++;
  if (def.valueEdges.length) n++;
  if (def.onceEdges.length) n++;
  if (def.stars.length) n++;
  return n;
}

/** Difficulty score from solution depth, decision points, trap density and search size. */
export function difficultyScore(def: LevelDef, p: PathStats, states: number): number {
  const raw = p.depth + 2.5 * p.decisions + 8 * p.trap + 0.8 * Math.log2(1 + states) + 0.5 * mechanicCount(def);
  return Math.round(raw * 10) / 10;
}

/** Expected active solve time in seconds, used by pacing and adaptive difficulty. */
export function expectedSeconds(p: PathStats): number {
  const t = 6 + 1.5 * p.depth + 3 * p.decisions + 10 * p.trap;
  return Math.max(6, Math.min(180, Math.round(t)));
}
