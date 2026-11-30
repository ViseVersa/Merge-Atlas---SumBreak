/**
 * Deterministic campaign generator.
 *
 *   npm run generate
 *
 * Every board is built backwards from a known clear path (start with the final
 * tile, repeatedly "un-merge" it into free linked cells), decorated with the
 * world's rules so that path stays legal, then REPLAYED with the live rules
 * engine and exhaustively analysed. Search is bounded everywhere: a fixed
 * attempt budget per slot and a hard cap on reachable states per board.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BLOCK,
  VOID,
  LevelDef,
  Move,
  compile,
  edgeKey,
  initialState,
  isWin,
  replay,
} from '../src/engine/engine';
import { analyze, difficultyScore, expectedSeconds, pathStats } from '../src/engine/analyze';
import { canonicalKey } from '../src/engine/symmetry';
import {
  GROUP_SIZE,
  LEVEL_COUNT,
  LevelKind,
  Manifest,
  PuzzleEntry,
  kindOfSlot,
  slotOf,
  worldOf,
} from '../src/campaign/types';

export const MANIFEST_VERSION = 1;
export const CAMPAIGN_SEED = 'merge-atlas-2026';

// ---------------------------------------------------------------- rng
function hash32(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const ri = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rng, xs: T[]): T => xs[Math.floor(r() * xs.length)];
function shuffle<T>(r: Rng, xs: T[]): T[] {
  const a = xs.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------------------------------------------------------------- specs
type Flavor = 'quick' | 'standard' | 'compact' | 'shape' | 'branching';
type MechKey = 'oneWay' | 'portals' | 'frozen' | 'relays' | 'valueEdges' | 'onceEdges' | 'stars';
type ReqKey = MechKey | 'goal';

interface Spec {
  level: number;
  kind: LevelKind;
  flavor: Flavor;
  tiles: number;
  maxDim: number;
  allowRow: boolean;
  shape: 'rect' | 'shaped' | 'pyramid';
  blocks: number;
  goal: boolean;
  mech: Partial<Record<MechKey, number>>;
  require: ReqKey[];
  minDecisions: number;
  candidates: number;
  pick: 'min' | 'median' | 'max';
  cap: number;
  bases: number[];
}

const FLAVORS: Flavor[] = [
  'quick',
  'standard',
  'compact',
  'standard',
  'branching',
  'quick',
  'shape',
  'standard',
  'branching',
  'compact',
];
const TILE_RANGE: [number, number][] = [
  [3, 7],
  [4, 8],
  [5, 9],
  [5, 9],
  [5, 10],
  [6, 10],
  [6, 10],
  [6, 11],
  [6, 11],
  [7, 12],
];
const FEATURE: (MechKey | null)[] = [
  null,
  null,
  'oneWay',
  'portals',
  'frozen',
  'relays',
  'valueEdges',
  'onceEdges',
  'stars',
  null,
];
const FEATURE_MAX: Record<MechKey, [number, number]> = {
  oneWay: [1, 4],
  portals: [1, 2],
  frozen: [1, 3],
  relays: [1, 3],
  valueEdges: [1, 4],
  onceEdges: [1, 3],
  stars: [2, 4],
};
/** Readable Summit pairings; `blocks` is handled through the board shape. */
const COMBOS: (MechKey | 'blocks')[][] = [
  ['blocks', 'oneWay'],
  ['portals', 'frozen'],
  ['relays', 'stars'],
  ['valueEdges', 'blocks'],
  ['onceEdges', 'stars'],
  ['frozen', 'relays'],
  ['portals', 'stars'],
  ['oneWay', 'onceEdges'],
  ['valueEdges', 'frozen'],
  ['portals', 'relays'],
  ['oneWay', 'frozen'],
  ['onceEdges', 'relays'],
  ['valueEdges', 'stars'],
  ['portals', 'oneWay'],
];
const TRIPLES: (MechKey | 'blocks')[][] = [
  ['portals', 'frozen', 'stars'],
  ['oneWay', 'relays', 'blocks'],
  ['valueEdges', 'onceEdges', 'relays'],
  ['frozen', 'onceEdges', 'stars'],
  ['portals', 'valueEdges', 'relays'],
  ['oneWay', 'frozen', 'stars'],
];

function specFor(level: number): Spec {
  const W = worldOf(level);
  const s = slotOf(level);
  const p = s / 99;
  const kind = kindOfSlot(level);
  const r = mulberry32(hash32(`${CAMPAIGN_SEED}:spec:${level}`));
  const flavor: Flavor = kind === 'milestone' || kind === 'finale' ? 'branching' : FLAVORS[s % 10];
  const [lo, hi] = TILE_RANGE[W];
  let tiles = lo + (hi - lo) * Math.pow(p, 0.85);
  if (flavor === 'quick') tiles -= 1.2;
  if (flavor === 'branching') tiles += 0.8;
  tiles = Math.round(tiles + (r() - 0.5));
  tiles = Math.max(3, Math.min(12, tiles));

  const spec: Spec = {
    level,
    kind,
    flavor,
    tiles,
    maxDim: W === 0 && s < 30 ? 4 : 5,
    allowRow: W === 0 && s < 12,
    shape: 'rect',
    blocks: 0,
    goal: false,
    mech: {},
    require: [],
    minDecisions: 1,
    candidates: 5,
    pick: 'median',
    cap: 25000,
    bases: W === 0 && s < 15 ? [2] : [2, 2, 2, 2, 1, 1, 3, 3, 5],
  };

  if (flavor === 'quick') {
    spec.candidates = 3;
    spec.pick = 'min';
  } else if (flavor === 'branching') {
    spec.candidates = 6;
    spec.pick = 'max';
    spec.minDecisions = tiles >= 8 ? 3 : 2;
  } else if (flavor === 'standard' || flavor === 'compact') {
    spec.minDecisions = tiles >= 6 ? 2 : 1;
  } else if (flavor === 'shape') {
    spec.candidates = 4;
  }

  const feature = FEATURE[W];
  const featureCount = (k: MechKey) => {
    const [a, b] = FEATURE_MAX[k];
    return Math.max(a, Math.min(b, Math.round(a + (b - a) * p + (r() - 0.5) * 0.9)));
  };

  if (W === 0) {
    spec.goal = s >= 10 ? r() < 0.75 : s >= 3 ? r() < 0.5 : false;
    if (spec.goal) spec.require.push('goal');
    if (s >= 20 && flavor === 'shape') spec.shape = 'shaped';
    if (s < 6) spec.minDecisions = s < 4 ? 0 : 1;
  } else if (W === 1) {
    spec.blocks = Math.max(1, Math.round(1 + p * 3 + (r() - 0.5)));
    if (flavor === 'shape' || (s >= 10 && r() < 0.35)) spec.shape = 'shaped';
    spec.goal = s >= 10 && r() < 0.45;
  } else if (W < 9) {
    const k = feature!;
    spec.mech[k] = featureCount(k);
    spec.require.push(k);
    if (s >= 10) {
      if (flavor === 'shape') spec.shape = 'shaped';
      else if (r() < 0.2) spec.blocks = ri(r, 1, 2);
      spec.goal = r() < (W === 8 ? 0.3 : 0.45);
    }
  } else {
    const combo =
      s >= 45 && (flavor === 'branching' || r() < 0.2) ? TRIPLES[s % TRIPLES.length] : COMBOS[s % COMBOS.length];
    for (const k of combo) {
      if (k === 'blocks') {
        spec.blocks = ri(r, 2, 3);
        continue;
      }
      const [a, b] = FEATURE_MAX[k];
      spec.mech[k] = Math.max(a, Math.min(b - 1, Math.round(a + (b - a) * p * 0.6 + (r() - 0.5) * 0.8)));
      spec.require.push(k);
    }
    if (flavor === 'shape' || r() < 0.3) spec.shape = 'shaped';
    spec.goal = r() < 0.5;
    spec.maxDim = 6;
  }

  if (kind === 'intro') {
    // One clear instance of the new rule, nothing else on the board.
    spec.tiles = 4 + (s > 0 ? 1 : 0);
    spec.flavor = 'quick';
    spec.shape = 'rect';
    spec.goal = false;
    spec.blocks = W === 1 ? 1 + (s > 1 ? 1 : 0) : 0;
    spec.candidates = 4;
    spec.pick = 'min';
    spec.minDecisions = 1;
    spec.maxDim = 4;
    if (W === 9) {
      const combo = COMBOS[s];
      spec.mech = {};
      spec.require = [];
      spec.tiles = 6;
      for (const k of combo) {
        if (k === 'blocks') spec.blocks = 2;
        else {
          spec.mech[k] = k === 'stars' ? 2 : 1;
          spec.require.push(k);
        }
      }
    } else if (feature) {
      spec.mech = { [feature]: feature === 'stars' ? 2 : 1 };
      spec.require = [feature];
    }
  }
  if (kind === 'milestone') {
    spec.tiles = Math.min(12, hi + 1 - (s < 50 ? 1 : 0));
    spec.goal = true;
    if (!spec.require.includes('goal')) spec.require.push('goal');
    spec.candidates = 10;
    spec.pick = 'max';
    spec.minDecisions = 3;
    spec.maxDim = 6;
    spec.shape = s % 50 === 24 ? 'shaped' : 'rect';
    if (feature) spec.mech[feature] = FEATURE_MAX[feature][1];
    if (W === 1) spec.blocks = 4;
  }
  if (kind === 'finale') {
    spec.tiles = 13;
    spec.goal = true;
    spec.shape = 'pyramid';
    spec.blocks = 0;
    // five earlier rules at once, one or two of each so the summit stays readable on a phone
    spec.mech = { portals: 1, frozen: 2, stars: 3, oneWay: 1, onceEdges: 1 };
    spec.require = ['goal', 'frozen', 'stars', 'oneWay', 'onceEdges', 'portals'];
    spec.candidates = 6;
    spec.pick = 'max';
    spec.minDecisions = 5;
    spec.cap = 120000;
    spec.bases = [2];
  }
  return spec;
}

// ---------------------------------------------------------------- boards
function connected(cells: number[], w: number, h: number): boolean {
  const start = cells.findIndex((v) => v >= 0);
  if (start < 0) return false;
  const seen = new Set<number>([start]);
  const q = [start];
  while (q.length) {
    const c = q.pop()!;
    const x = c % w;
    const y = (c / w) | 0;
    const nb = [];
    if (x > 0) nb.push(c - 1);
    if (x < w - 1) nb.push(c + 1);
    if (y > 0) nb.push(c - w);
    if (y < h - 1) nb.push(c + w);
    for (const n of nb)
      if (cells[n] >= 0 && !seen.has(n)) {
        seen.add(n);
        q.push(n);
      }
  }
  return seen.size === cells.filter((v) => v >= 0).length;
}

const SHAPES = ['corners', 'L', 'plus', 'ring', 'stairs', 'notch', 'U', 'H', 'zig', 'scatter'] as const;

function applyShape(r: Rng, w: number, h: number): number[] | null {
  const cells = new Array<number>(w * h).fill(0);
  const at = (x: number, y: number) => y * w + x;
  const kill = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < w && y < h) cells[at(x, y)] = VOID;
  };
  const shape = pick(r, SHAPES as unknown as string[]);
  switch (shape) {
    case 'corners': {
      const cs = shuffle(r, [
        [0, 0],
        [w - 1, 0],
        [0, h - 1],
        [w - 1, h - 1],
      ]).slice(0, ri(r, 1, 3));
      for (const [x, y] of cs) kill(x, y);
      break;
    }
    case 'L': {
      const cw = ri(r, 1, Math.max(1, w - 2));
      const ch = ri(r, 1, Math.max(1, h - 2));
      const left = r() < 0.5;
      const top = r() < 0.5;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) kill(left ? x : w - 1 - x, top ? y : h - 1 - y);
      break;
    }
    case 'plus':
      kill(0, 0);
      kill(w - 1, 0);
      kill(0, h - 1);
      kill(w - 1, h - 1);
      break;
    case 'ring':
      if (w < 3 || h < 3) return null;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (r() < 0.8) kill(x, y);
      break;
    case 'stairs': {
      const k = ri(r, 1, Math.min(w, h) - 1);
      const flip = r() < 0.5;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((flip ? w - 1 - x : x) + y < k) kill(x, y);
      break;
    }
    case 'notch': {
      if (r() < 0.5) kill(ri(r, 1, Math.max(1, w - 2)), r() < 0.5 ? 0 : h - 1);
      else kill(r() < 0.5 ? 0 : w - 1, ri(r, 1, Math.max(1, h - 2)));
      if (r() < 0.5) kill(ri(r, 0, w - 1), ri(r, 0, h - 1));
      break;
    }
    case 'U':
      if (w < 3) return null;
      for (let x = 1; x < w - 1; x++) for (let y = 0; y < Math.max(1, h - 2); y++) kill(x, y);
      break;
    case 'H':
      if (w < 3 || h < 3) return null;
      for (let x = 1; x < w - 1; x++) {
        kill(x, 0);
        kill(x, h - 1);
      }
      break;
    case 'zig':
      for (let y = 0; y < h; y++) {
        if (y % 2 === 0) kill(w - 1, y);
        else kill(0, y);
      }
      break;
    default: {
      const k = ri(r, 1, Math.max(1, Math.floor((w * h) / 5)));
      for (let i = 0; i < k; i++) kill(ri(r, 0, w - 1), ri(r, 0, h - 1));
    }
  }
  return connected(cells, w, h) ? cells : null;
}

function pyramid(): { w: number; h: number; cells: number[] } {
  const w = 5;
  const h = 5;
  const cells = new Array<number>(w * h).fill(VOID);
  const widths = [1, 3, 5, 5, 5];
  widths.forEach((wd, y) => {
    const x0 = (w - wd) / 2;
    for (let x = x0; x < x0 + wd; x++) cells[y * w + x] = 0;
  });
  return { w, h, cells };
}

function makeBoard(r: Rng, spec: Spec): { w: number; h: number; cells: number[] } | null {
  if (spec.shape === 'pyramid') return pyramid();
  const n = spec.tiles;
  const extraMin = spec.flavor === 'compact' ? 0 : 1;
  const extraMax = spec.flavor === 'compact' ? 2 : spec.flavor === 'quick' ? 4 : 7;
  for (let tries = 0; tries < 40; tries++) {
    let w = ri(r, spec.allowRow ? 1 : 2, spec.maxDim);
    let h = ri(r, spec.allowRow ? 1 : 2, spec.maxDim);
    if (w > h && r() < 0.7) [w, h] = [h, w];
    if (Math.abs(w - h) > 2 && !(spec.allowRow && Math.min(w, h) === 1)) continue;
    if (w * h < n) continue;
    let cells: number[] | null = new Array<number>(w * h).fill(0);
    if (spec.shape === 'shaped') {
      if (w < 3 && h < 3) continue;
      cells = applyShape(r, w, h);
      if (!cells) continue;
    }
    if (spec.blocks > 0) {
      const open = shuffle(
        r,
        cells.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0),
      );
      let placed = 0;
      for (const c of open) {
        if (placed >= spec.blocks) break;
        cells[c] = BLOCK;
        if (connected(cells, w, h)) placed++;
        else cells[c] = 0;
      }
      if (placed < spec.blocks) continue;
    }
    const playable = cells.filter((v) => v === 0).length;
    if (playable < n + extraMin || playable > n + extraMax) continue;
    return { w, h, cells };
  }
  return null;
}

// ---------------------------------------------------------------- candidate
interface Candidate {
  def: LevelDef;
  sol: Move[];
  score: number;
  expect: number;
  dec: number;
  states: number;
  key: string;
  seed: string;
}

function gridNeighbours(c: number, w: number, h: number): number[] {
  const x = c % w;
  const y = (c / w) | 0;
  const nb: number[] = [];
  if (y > 0) nb.push(c - w);
  if (x < w - 1) nb.push(c + 1);
  if (y < h - 1) nb.push(c + w);
  if (x > 0) nb.push(c - 1);
  return nb;
}

function tryCandidate(spec: Spec, r: Rng, relax: number, seen: Set<string>): Candidate | null {
  const board = makeBoard(r, spec);
  if (!board) return null;
  const { w, h } = board;
  const cells = board.cells.slice();
  const size = w * h;
  const playable = cells.map((v, i) => (v === 0 ? i : -1)).filter((i) => i >= 0);
  const manhattan = (a: number, b: number) => Math.abs((a % w) - (b % w)) + Math.abs(((a / w) | 0) - ((b / w) | 0));

  const final = spec.shape === 'pyramid' ? 2 : pick(r, playable);

  // portals are part of the link graph, so they go in before the path is built
  const portals: [number, number][] = [];
  const portalOf = new Map<number, number>();
  const wantPortals = spec.mech.portals ?? 0;
  for (let i = 0, guard = 0; i < wantPortals && guard < 60; guard++) {
    const a = pick(r, playable);
    const b = pick(r, playable);
    if (a === b || portalOf.has(a) || portalOf.has(b)) continue;
    if (spec.goal && (a === final || b === final)) continue; // the goal cell keeps its own marker
    if (manhattan(a, b) < (spec.shape === 'pyramid' ? 3 : 2) + (guard < 30 ? 1 : 0)) continue;
    portals.push([a, b]);
    portalOf.set(a, b);
    portalOf.set(b, a);
    i++;
  }
  if (portals.length < wantPortals) return null;

  const linksOf = (c: number): { to: number; portal: boolean }[] => {
    const out = gridNeighbours(c, w, h)
      .filter((n) => cells[n] >= 0)
      .map((n) => ({ to: n, portal: false }));
    const p = portalOf.get(c);
    if (p !== undefined) out.push({ to: p, portal: true });
    return out;
  };

  // ---- build the clear path backwards
  const base = pick(r, spec.bases);
  const n = spec.tiles;
  const kmin = Math.ceil(Math.log2(n));
  let k = kmin + ri(r, 0, 2);
  while (base * 2 ** k > 640 && k > kmin) k--;
  cells[final] = base * 2 ** k;
  const splits: Move[] = [];
  let portalUsed = 0;
  let tiles = 1;
  while (tiles < n) {
    const opts: { to: number; from: number; portal: boolean }[] = [];
    for (const c of playable) {
      const v = cells[c];
      if (v < base * 2) continue;
      for (const l of linksOf(c)) if (cells[l.to] === 0) opts.push({ to: c, from: l.to, portal: l.portal });
    }
    if (!opts.length) return null;
    const viaPortal = opts.filter((o) => o.portal);
    const o = viaPortal.length && r() < 0.6 ? pick(r, viaPortal) : pick(r, opts);
    if (o.portal) portalUsed++;
    const half = cells[o.to] / 2;
    cells[o.to] = half;
    cells[o.from] = half;
    splits.push({ from: o.from, to: o.to });
    tiles++;
  }
  const sol = splits.reverse();
  if (wantPortals && portalUsed < 1) return null;

  // ---- decorate along the known path
  const isPortalMove = (m: Move) => portalOf.get(m.from) === m.to;
  const usedEdge = new Map<number, { dirs: Set<number>; vals: Set<number>; count: number; a: number; b: number }>();
  {
    const v = cells.slice();
    for (const m of sol) {
      if (!isPortalMove(m)) {
        const key = edgeKey(m.from, m.to);
        const e = usedEdge.get(key) ?? { dirs: new Set(), vals: new Set(), count: 0, a: m.from, b: m.to };
        e.dirs.add(m.from);
        e.vals.add(v[m.from]);
        e.count++;
        usedEdge.set(key, e);
      }
      v[m.to] = v[m.from] * 2;
      v[m.from] = 0;
    }
  }
  const allEdges: [number, number][] = [];
  for (const c of playable)
    for (const nb of gridNeighbours(c, w, h)) if (nb > c && cells[nb] >= 0) allEdges.push([c, nb]);
  const unusedEdges = shuffle(
    r,
    allEdges.filter(([a, b]) => !usedEdge.has(edgeKey(a, b))),
  );
  const taken = new Set<number>();

  const goal = spec.goal ? final : -1;

  const oneWay: [number, number][] = [];
  const wantOW = spec.mech.oneWay ?? 0;
  if (wantOW) {
    const onPath = shuffle(
      r,
      [...usedEdge.values()].filter((e) => e.dirs.size === 1),
    );
    const fromPath = Math.min(onPath.length, Math.max(1, Math.ceil(wantOW * 0.6)));
    for (const e of onPath.slice(0, fromPath)) {
      const src = [...e.dirs][0];
      oneWay.push([src, src === e.a ? e.b : e.a]);
      taken.add(edgeKey(e.a, e.b));
    }
    for (const [a, b] of unusedEdges) {
      if (oneWay.length >= wantOW) break;
      if (taken.has(edgeKey(a, b))) continue;
      oneWay.push(r() < 0.5 ? [a, b] : [b, a]);
      taken.add(edgeKey(a, b));
    }
    if (!oneWay.length) return null;
  }

  const valueEdges: [number, number, number][] = [];
  const wantVE = spec.mech.valueEdges ?? 0;
  if (wantVE) {
    const solVals = [...new Set([...usedEdge.values()].flatMap((e) => [...e.vals]))];
    const onPath = shuffle(
      r,
      [...usedEdge.values()].filter((e) => e.vals.size === 1 && !taken.has(edgeKey(e.a, e.b))),
    );
    const fromPath = Math.min(onPath.length, Math.max(1, Math.ceil(wantVE * 0.5)));
    for (const e of onPath.slice(0, fromPath)) {
      valueEdges.push([e.a, e.b, [...e.vals][0]]);
      taken.add(edgeKey(e.a, e.b));
    }
    for (const [a, b] of unusedEdges) {
      if (valueEdges.length >= wantVE) break;
      if (taken.has(edgeKey(a, b)) || !solVals.length) continue;
      valueEdges.push([a, b, pick(r, solVals)]);
      taken.add(edgeKey(a, b));
    }
    if (!valueEdges.length) return null;
  }

  // Ember seams: each colour gets one seam on the clear path plus one or two
  // tempting seams off it. Crossing a decoy first burns the one you need.
  const onceEdges: [number, number, number][] = [];
  const wantOE = spec.mech.onceEdges ?? 0;
  if (wantOE) {
    const hasTile = (c: number) => cells[c] > 0;
    const onPath = shuffle(
      r,
      [...usedEdge.values()].filter((e) => !taken.has(edgeKey(e.a, e.b))),
    );
    // prefer decoys that join two starting tiles: those are the ones a player can actually cross
    const decoys = unusedEdges
      .filter(([a, b]) => !taken.has(edgeKey(a, b)))
      .sort((x, y) => Number(hasTile(y[0]) && hasTile(y[1])) - Number(hasTile(x[0]) && hasTile(x[1])));
    let di = 0;
    for (let g = 0; g < wantOE && g < onPath.length; g++) {
      const extra = r() < 0.3 ? 2 : 1;
      if (di + 1 > decoys.length) break;
      const e = onPath[g];
      onceEdges.push([e.a, e.b, g]);
      taken.add(edgeKey(e.a, e.b));
      for (let k = 0; k < extra && di < decoys.length; k++, di++) {
        onceEdges.push([decoys[di][0], decoys[di][1], g]);
        taken.add(edgeKey(decoys[di][0], decoys[di][1]));
      }
    }
    if (!onceEdges.length) return null;
  }

  // One marker per cell (goal, portal, frost, star, lantern) so badges never stack up.
  const marked = new Set<number>(portalOf.keys());
  if (goal >= 0) marked.add(goal);

  const frozen: number[] = [];
  const wantFr = spec.mech.frozen ?? 0;
  if (wantFr) {
    const firstUse = new Map<number, number>();
    sol.forEach((m, i) => {
      if (!firstUse.has(m.from)) firstUse.set(m.from, i);
      if (!firstUse.has(m.to)) firstUse.set(m.to, i);
    });
    const cands: number[] = [];
    for (const c of playable) {
      if (!(cells[c] > 0) || marked.has(c)) continue;
      const fu = firstUse.get(c);
      if (fu === undefined) continue;
      const nb = gridNeighbours(c, w, h);
      const thaw = sol.findIndex((m) => nb.includes(m.to));
      if (thaw >= 0 && thaw < fu) cands.push(c);
    }
    frozen.push(...shuffle(r, cands).slice(0, wantFr));
    if (!frozen.length) return null;
    for (const c of frozen) marked.add(c);
  }

  const landings = sol.map((m) => m.to);

  const stars: number[] = [];
  const wantSt = spec.mech.stars ?? 0;
  if (wantSt) {
    const steps = shuffle(
      r,
      landings.map((_, i) => i),
    )
      .slice(0, wantSt + 2)
      .sort((a, b) => a - b);
    for (const i of steps) {
      if (stars.length >= wantSt) break;
      const c = landings[i];
      if (marked.has(c)) continue;
      stars.push(c);
      marked.add(c);
    }
    if (stars.length < 2) return null;
  }

  const relays: number[] = [];
  const wantRe = spec.mech.relays ?? 0;
  if (wantRe) {
    for (const c of shuffle(r, [...new Set(landings)])) {
      if (relays.length >= wantRe) break;
      if (marked.has(c)) continue;
      relays.push(c);
      marked.add(c);
    }
    if (!relays.length) return null;
  }

  const def: LevelDef = { w, h, cells, goal, oneWay, portals, frozen, relays, valueEdges, onceEdges, stars };
  void size;

  // ---- verify with the live engine
  const rules = compile(def);
  const start = initialState(def);
  const end = replay(rules, start, sol);
  if (!end || !isWin(rules, end)) return null;

  const key = canonicalKey(def);
  if (seen.has(key)) return null;

  const a = analyze(rules, start, spec.cap);
  if (!a || !a.solvable) return null;
  const ps = pathStats(rules, start, sol, a);

  // the featured rules must actually bite somewhere in the reachable space
  const meaningful: Record<ReqKey, boolean> = {
    goal: a.miss.goal > 0,
    oneWay: a.ruleBlocks.oneWay > 0,
    portals: portalUsed > 0,
    frozen: a.ruleBlocks.frozen > 0,
    relays: a.miss.relays > 0,
    valueEdges: a.ruleBlocks.valueEdge > 0,
    onceEdges: a.ruleBlocks.burnt > 0,
    stars: a.miss.stars > 0,
  };
  const met = spec.require.filter((k) => meaningful[k]).length;
  const needMet = relax === 0 ? spec.require.length : relax === 1 ? Math.min(1, spec.require.length) : 0;
  if (met < needMet) return null;
  if (ps.decisions < Math.max(0, spec.minDecisions - relax)) return null;

  return {
    def,
    sol,
    score: difficultyScore(def, ps, a.states),
    expect: expectedSeconds(ps),
    dec: ps.decisions,
    states: a.states,
    key,
    seed: '',
  };
}

// ---------------------------------------------------------------- tutorials
function handmade(level: number): { def: LevelDef; sol: Move[] } | null {
  const blank = { goal: -1, oneWay: [], portals: [], frozen: [], relays: [], valueEdges: [], onceEdges: [], stars: [] };
  if (level === 1) return { def: { ...blank, w: 2, h: 1, cells: [2, 2] }, sol: [{ from: 0, to: 1 }] };
  if (level === 2)
    return {
      def: { ...blank, w: 3, h: 1, cells: [2, 2, 4] },
      sol: [
        { from: 0, to: 1 },
        { from: 1, to: 2 },
      ],
    };
  if (level === 3)
    return {
      def: { ...blank, w: 2, h: 2, cells: [2, 2, 0, 4], goal: 3 },
      sol: [
        { from: 0, to: 1 },
        { from: 1, to: 3 },
      ],
    };
  return null;
}

// ---------------------------------------------------------------- main
function generateLevel(level: number, seen: Set<string>): Candidate {
  const hm = handmade(level);
  if (hm) {
    const rules = compile(hm.def);
    const start = initialState(hm.def);
    const end = replay(rules, start, hm.sol);
    if (!end || !isWin(rules, end)) throw new Error(`handmade level ${level} is broken`);
    const a = analyze(rules, start, 1000)!;
    const ps = pathStats(rules, start, hm.sol, a);
    const key = canonicalKey(hm.def);
    if (seen.has(key)) throw new Error(`handmade level ${level} duplicates another board`);
    return {
      def: hm.def,
      sol: hm.sol,
      score: difficultyScore(hm.def, ps, a.states),
      expect: expectedSeconds(ps),
      dec: ps.decisions,
      states: a.states,
      key,
      seed: `${CAMPAIGN_SEED}:handmade:${level}`,
    };
  }
  const spec = specFor(level);
  const MAX_ATTEMPTS = 900;
  for (let shrink = 0; shrink < 4; shrink++) {
    const found: Candidate[] = [];
    const local = new Set<string>();
    for (let attempt = 0; attempt < MAX_ATTEMPTS && found.length < spec.candidates; attempt++) {
      // only loosen the "rule must bite" requirements when strict search found nothing
      if ((attempt === 400 || attempt === 700) && found.length) break;
      const relax = attempt < 400 ? 0 : attempt < 700 ? 1 : 2;
      const seed = `${CAMPAIGN_SEED}:${level}:${shrink}:${attempt}`;
      const c = tryCandidate(spec, mulberry32(hash32(seed)), relax, seen);
      if (!c || local.has(c.key)) continue;
      c.seed = seed;
      local.add(c.key);
      found.push(c);
    }
    if (found.length) {
      found.sort((a, b) => a.score - b.score);
      const i = spec.pick === 'min' ? 0 : spec.pick === 'max' ? found.length - 1 : Math.floor(found.length / 2);
      return found[i];
    }
    spec.tiles = Math.max(3, spec.tiles - 1);
  }
  throw new Error(`could not generate level ${level}`);
}

/** Pacing inside a group of ten: ease in, build, breather, build to a peak. */
const PACING = [2, 3, 6, 0, 4, 8, 1, 5, 7, 9];

function main() {
  const t0 = Date.now();
  const seen = new Set<string>();
  const made: Candidate[] = [];
  for (let level = 1; level <= LEVEL_COUNT; level++) {
    const tl = Date.now();
    const c = generateLevel(level, seen);
    if (Date.now() - tl > 4000) console.log(`  slow: level ${level} took ${((Date.now() - tl) / 1000).toFixed(1)}s (${c.seed}, ${c.states} states)`);
    seen.add(c.key);
    made.push(c);
    if (level % 100 === 0) {
      const ws = made.slice(level - 100, level);
      const avg = (f: (c: Candidate) => number) => (ws.reduce((s, c) => s + f(c), 0) / ws.length).toFixed(1);
      console.log(
        `world ${level / 100}: score ${avg((c) => c.score)}  tiles ${avg((c) => c.sol.length + 1)}  decisions ${avg(
          (c) => c.dec,
        )}  expect ${avg((c) => c.expect)}s  max states ${Math.max(...ws.map((c) => c.states))}  (${(
          (Date.now() - t0) /
          1000
        ).toFixed(0)}s)`,
      );
    }
  }

  // arrange each group of ten along the pacing curve; fixed slots stay put
  const ordered: Candidate[] = made.slice();
  for (let g = 0; g < LEVEL_COUNT / GROUP_SIZE; g++) {
    const levels = Array.from({ length: GROUP_SIZE }, (_, i) => g * GROUP_SIZE + i + 1);
    const free = levels.filter((l) => kindOfSlot(l) === 'normal');
    const pool = free.map((l) => made[l - 1]).sort((a, b) => a.score - b.score);
    const ranks = free
      .map((l, i) => ({ i, p: PACING[(l - 1) % GROUP_SIZE] }))
      .sort((a, b) => a.p - b.p)
      .map((x, rank) => ({ i: x.i, rank }));
    for (const { i, rank } of ranks) ordered[free[i] - 1] = pool[rank];
  }

  const levels: PuzzleEntry[] = ordered.map((c, i) => {
    const kind = kindOfSlot(i + 1);
    return {
      id: i + 1,
      kind,
      fixed: kind !== 'normal',
      seed: c.seed,
      score: c.score,
      expect: c.expect,
      dec: c.dec,
      states: c.states,
      def: c.def,
      sol: c.sol.map((m) => [m.from, m.to] as [number, number]),
    };
  });
  const manifest: Manifest = {
    version: MANIFEST_VERSION,
    campaignSeed: CAMPAIGN_SEED,
    generator: 'scripts/generate.ts',
    count: levels.length,
    levels,
  };
  const out = resolve(dirname(fileURLToPath(import.meta.url)), '../src/campaign/manifest.v1.json');
  mkdirSync(dirname(out), { recursive: true });
  const body = levels.map((l) => '    ' + JSON.stringify(l)).join(',\n');
  writeFileSync(
    out,
    `{\n  "version": ${manifest.version},\n  "campaignSeed": ${JSON.stringify(manifest.campaignSeed)},\n  "generator": ${JSON.stringify(
      manifest.generator,
    )},\n  "count": ${manifest.count},\n  "levels": [\n${body}\n  ]\n}\n`,
  );
  console.log(`wrote ${levels.length} levels to ${out} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main();
