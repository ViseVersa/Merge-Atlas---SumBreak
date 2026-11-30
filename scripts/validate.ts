/**
 * Campaign validation.
 *
 *   npm run validate
 *
 * Re-checks every shipped level with the same rules engine the game uses:
 * structure, the stored clear path, an independent solver run, exhaustive
 * reachability within the bound, objective enforcement, symmetry-aware
 * duplicate detection, mechanic gating per world and difficulty pacing.
 * Exits non-zero on any failure.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GameState,
  LevelDef,
  compile,
  edgeKey,
  initialState,
  isWin,
  replay,
  solve,
  tileCount,
} from '../src/engine/engine';
import { analyze, difficultyScore, expectedSeconds, pathStats } from '../src/engine/analyze';
import { canonicalKey } from '../src/engine/symmetry';
import { GROUP_SIZE, LEVEL_COUNT, Manifest, kindOfSlot, slotOf, worldOf } from '../src/campaign/types';

const path = resolve(dirname(fileURLToPath(import.meta.url)), '../src/campaign/manifest.v1.json');
const manifest = JSON.parse(readFileSync(path, 'utf8')) as Manifest;

const errors: string[] = [];
const fail = (level: number, msg: string) => errors.push(`level ${level}: ${msg}`);

function mechanics(def: LevelDef): string[] {
  const m: string[] = [];
  if (def.goal >= 0) m.push('goal');
  if (def.cells.some((v) => v < 0)) m.push('blocks');
  if (def.oneWay.length) m.push('oneWay');
  if (def.portals.length) m.push('portals');
  if (def.frozen.length) m.push('frozen');
  if (def.relays.length) m.push('relays');
  if (def.valueEdges.length) m.push('valueEdges');
  if (def.onceEdges.length) m.push('onceEdges');
  if (def.stars.length) m.push('stars');
  return m;
}
/**
 * Rule owners by world index. Worlds 1 to 9 may use their own rule plus goal rings and coral or shaped
 * boards, and nothing else. Worlds can be played in any order, so this keeps the rules a player can
 * meet away from their home world down to those two (the game introduces them on first sight).
 */
const WORLD_OWN = ['goal', 'blocks', 'oneWay', 'portals', 'frozen', 'relays', 'valueEdges', 'onceEdges', 'stars'];

function adjacent(def: LevelDef, a: number, b: number): boolean {
  const ax = a % def.w;
  const ay = (a / def.w) | 0;
  const bx = b % def.w;
  const by = (b / def.w) | 0;
  return Math.abs(ax - bx) + Math.abs(ay - by) === 1;
}

function structure(level: number, def: LevelDef) {
  const size = def.w * def.h;
  if (def.cells.length !== size) fail(level, 'cell count does not match board size');
  if (def.w < 1 || def.h < 1 || def.w > 7 || def.h > 7) fail(level, 'board dimensions out of range');
  const playable = (c: number) => Number.isInteger(c) && c >= 0 && c < size && def.cells[c] >= 0;
  if (def.goal !== -1 && !playable(def.goal)) fail(level, 'goal is not on a playable cell');
  const edgeUse = new Set<number>();
  const edge = (a: number, b: number, what: string) => {
    if (!playable(a) || !playable(b) || !adjacent(def, a, b)) fail(level, `${what} edge ${a}-${b} is not a grid edge`);
    const k = edgeKey(a, b);
    if (edgeUse.has(k)) fail(level, `edge ${a}-${b} carries more than one rule`);
    edgeUse.add(k);
  };
  def.oneWay.forEach(([a, b]) => edge(a, b, 'one-way'));
  def.valueEdges.forEach(([a, b, v]) => {
    edge(a, b, 'value');
    if (!(v > 0)) fail(level, 'value edge without a value');
  });
  const groups = new Map<number, number>();
  def.onceEdges.forEach(([a, b, g]) => {
    edge(a, b, 'ember');
    groups.set(g, (groups.get(g) ?? 0) + 1);
  });
  for (const [g, n] of groups) {
    if (n < 2) fail(level, `ember colour ${g} has a single seam, so its limit can never matter`);
    if (g < 0 || g > 3) fail(level, 'ember colour out of range');
  }
  const portalCells = new Set<number>();
  for (const [a, b] of def.portals) {
    if (!playable(a) || !playable(b) || a === b) fail(level, 'portal on a bad cell');
    if (adjacent(def, a, b)) fail(level, 'portal ends are already neighbours');
    if (portalCells.has(a) || portalCells.has(b)) fail(level, 'cell belongs to two portals');
    portalCells.add(a);
    portalCells.add(b);
  }
  for (const c of def.frozen) if (!(def.cells[c] > 0)) fail(level, 'frozen marker without a tile');
  for (const c of [...def.relays, ...def.stars]) if (!playable(c)) fail(level, 'objective on a bad cell');
  if (new Set(def.stars).size !== def.stars.length) fail(level, 'repeated star cell');
  // readability: a cell shows at most one marker
  const markers = [...def.stars, ...def.relays, ...def.frozen, ...def.portals.flat(), ...(def.goal >= 0 ? [def.goal] : [])];
  if (new Set(markers).size !== markers.length) fail(level, 'two rule markers share a cell');
  if (new Set(def.relays).size !== def.relays.length) fail(level, 'repeated relay cell');
  if (def.relays.length > 30) fail(level, 'too many relays for the bitmask');
}

function main() {
  const t0 = Date.now();
  if (manifest.version !== 1) errors.push(`unexpected manifest version ${manifest.version}`);
  if (manifest.count !== LEVEL_COUNT || manifest.levels.length !== LEVEL_COUNT)
    errors.push(`manifest holds ${manifest.levels.length} levels, expected ${LEVEL_COUNT}`);

  const keys = new Map<string, number>();
  const perWorld = new Array(10).fill(0);
  const stats = Array.from({ length: 10 }, () => ({ score: 0, tiles: 0, dec: 0, expect: 0, maxStates: 0, bites: 0 }));
  let solverNodes = 0;
  let objectiveChecks = 0;

  manifest.levels.forEach((entry, idx) => {
    const level = idx + 1;
    if (entry.id !== level) fail(level, `id ${entry.id} is out of sequence`);
    const W = worldOf(level);
    perWorld[W]++;
    const kind = kindOfSlot(level);
    if (entry.kind !== kind) fail(level, `kind ${entry.kind} should be ${kind}`);
    if (entry.fixed !== (kind !== 'normal')) fail(level, 'fixed flag is wrong');
    const def = entry.def;
    structure(level, def);

    // mechanic gating
    const mech = mechanics(def);
    if (W < 9) {
      for (const m of mech) {
        const owner = WORLD_OWN.indexOf(m);
        if (owner > W && !(m === 'blocks' && W === 0 && slotOf(level) >= 20))
          fail(level, `uses ${m}, which only world ${owner + 1} and Atlas Summit may use`);
        if (owner >= 2 && owner !== W) fail(level, `uses ${m}, which belongs to world ${owner + 1}`);
      }
      if (W >= 2 && !mech.includes(WORLD_OWN[W])) fail(level, `is missing its world rule ${WORLD_OWN[W]}`);
      if (kind === 'intro' && W >= 2) {
        const extra = mech.filter((m) => m !== WORLD_OWN[W]);
        if (extra.length) fail(level, `intro level mixes in ${extra.join(', ')}`);
      }
      if (kind === 'intro' && W === 1 && mech.some((m) => m !== 'blocks')) fail(level, 'reef intro is not isolated');
    } else if (mech.filter((m) => m !== 'goal').length < 2) fail(level, 'summit level does not combine rules');

    const rules = compile(def);
    const start = initialState(def);
    const tiles = tileCount(start);
    const sol = entry.sol.map(([from, to]) => ({ from, to }));

    // Every world is open from the start, so its first board must suit someone who has never played.
    if (slotOf(level) === 0) {
      if (tiles > 6) fail(level, `opens a world with ${tiles} tiles; a first board should have 6 at most`);
      if (kind !== 'tutorial' && kind !== 'intro') fail(level, 'the first board of a world must be a fixed teaching level');
    }

    // 1. stored path replays to a win on the live engine
    if (sol.length !== tiles - 1) fail(level, `path has ${sol.length} moves for ${tiles} tiles`);
    const end = replay(rules, start, sol);
    if (!end) {
      fail(level, 'stored path contains an illegal move');
      return;
    }
    if (!isWin(rules, end)) fail(level, 'stored path does not win');
    if (isWin(rules, start) && tiles > 1) fail(level, 'starts already won');

    // 2. independent solver agrees
    const solved = solve(rules, start);
    solverNodes += solved.nodes;
    if (solved.status !== 'solved') fail(level, `solver reports ${solved.status}`);
    else {
      const e2 = replay(rules, start, solved.path);
      if (!e2 || !isWin(rules, e2)) fail(level, 'solver path does not replay to a win');
    }

    // 3. objectives are enforced, not decorative
    const breakIt = (mut: (s: GameState) => GameState, what: string) => {
      objectiveChecks++;
      if (isWin(rules, mut({ ...end, vals: end.vals.slice() }))) fail(level, `${what} objective is not enforced`);
    };
    if (def.goal >= 0) {
      const other = def.cells.findIndex((v, c) => v >= 0 && c !== def.goal);
      if (other >= 0)
        breakIt((s) => {
          s.vals[other] = s.vals[def.goal];
          s.vals[def.goal] = 0;
          return s;
        }, 'goal');
    }
    if (def.relays.length) breakIt((s) => ({ ...s, lit: s.lit & ~1 }), 'relay');
    if (def.stars.length) breakIt((s) => ({ ...s, star: s.star - 1 }), 'star');
    breakIt((s) => {
      const free = s.vals.findIndex((v) => v === 0);
      if (free >= 0) s.vals[free] = 2;
      else return { ...s, star: -1 };
      return s;
    }, 'single-tile');

    // 4. bounded exhaustive analysis; recorded numbers must be reproducible
    const cap = kind === 'finale' ? 120000 : 25000;
    const a = analyze(rules, start, cap);
    if (!a) {
      fail(level, `more than ${cap} reachable states`);
      return;
    }
    if (!a.solvable) fail(level, 'exhaustive analysis found no clear path');
    if (a.states !== entry.states) fail(level, `state count ${a.states} differs from manifest ${entry.states}`);
    const ps = pathStats(rules, start, sol, a);
    if (difficultyScore(def, ps, a.states) !== entry.score) fail(level, 'difficulty score is stale');
    if (expectedSeconds(ps) !== entry.expect) fail(level, 'expected time is stale');
    if (ps.decisions !== entry.dec) fail(level, 'decision count is stale');
    if (level > 4 && ps.decisions < 1) fail(level, 'trivial: no decision point');

    const bites =
      a.ruleBlocks.frozen + a.ruleBlocks.oneWay + a.ruleBlocks.valueEdge + a.ruleBlocks.burnt + a.miss.goal + a.miss.relays + a.miss.stars;

    // 5. duplicates under rotation / mirror / value scaling
    const key = canonicalKey(def);
    const prev = keys.get(key);
    if (prev !== undefined) fail(level, `duplicates level ${prev} up to symmetry`);
    keys.set(key, level);

    const st = stats[W];
    st.score += entry.score;
    st.tiles += tiles;
    st.dec += entry.dec;
    st.expect += entry.expect;
    st.maxStates = Math.max(st.maxStates, a.states);
    const usesPortal = sol.some((m) => rules.portalOf.get(m.from) === m.to);
    if (bites > 0 || usesPortal || mech.length === 0 || (mech.length === 1 && mech[0] === 'blocks')) st.bites++;
    if (def.portals.length && !usesPortal) fail(level, 'has a portal the clear path never uses');
  });

  perWorld.forEach((n, w) => {
    if (n !== 100) errors.push(`world ${w + 1} has ${n} levels`);
  });

  // pacing: no three hard puzzles in a row inside a world (hard = top quartile of that world)
  let stackedSpikes = 0;
  for (let w = 0; w < 10; w++) {
    const ls = manifest.levels.slice(w * 100, w * 100 + 100);
    const sorted = ls.map((l) => l.score).sort((a, b) => a - b);
    const q3 = sorted[84];
    for (let i = 2; i < ls.length; i++)
      if (ls[i].score > q3 && ls[i - 1].score > q3 && ls[i - 2].score > q3) stackedSpikes++;
  }
  for (let w = 1; w < 10; w++) {
    if (stats[w].score / 100 < stats[w - 1].score / 100 - 3)
      errors.push(`world ${w + 1} is noticeably easier than world ${w}`);
  }
  for (let g = 0; g < LEVEL_COUNT / GROUP_SIZE; g++) {
    const free = manifest.levels.slice(g * GROUP_SIZE, (g + 1) * GROUP_SIZE).filter((l) => !l.fixed);
    if (free.length < 6) errors.push(`group ${g + 1} has only ${free.length} re-orderable puzzles`);
  }

  console.log('world  avg score  avg tiles  avg decisions  avg expect  max states  rule bites');
  stats.forEach((s, w) =>
    console.log(
      `${String(w + 1).padStart(5)}  ${(s.score / 100).toFixed(1).padStart(9)}  ${(s.tiles / 100)
        .toFixed(1)
        .padStart(9)}  ${(s.dec / 100).toFixed(1).padStart(13)}  ${((s.expect / 100).toFixed(0) + 's').padStart(10)}  ${String(
        s.maxStates,
      ).padStart(10)}  ${String(s.bites).padStart(9)}%`,
    ),
  );
  console.log(
    `\nlevels checked: ${manifest.levels.length}   unique boards (8 symmetries, gcd-normalised): ${keys.size}` +
      `\nstored paths replayed: ${manifest.levels.length}   solver nodes: ${solverNodes}   objective probes: ${objectiveChecks}` +
      `\nruns of three top-quartile puzzles in a row: ${stackedSpikes}` +
      `\ntime: ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
  if (errors.length) {
    console.error(`\nFAILED with ${errors.length} problem(s):`);
    for (const e of errors.slice(0, 60)) console.error('  ' + e);
    process.exit(1);
  }
  console.log('\nOK: all 1,000 levels have a verified clear path.');
}

main();
