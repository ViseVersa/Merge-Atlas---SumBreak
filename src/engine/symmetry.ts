import { LevelDef } from './engine';

/**
 * Board symmetries. Every rule in the game is preserved by the eight rotations
 * and mirrors of the grid (one-way edges turn with the board), so two boards
 * related by any of them are the same puzzle. Tile values are also divided by
 * their gcd so "the same board in 3s instead of 2s" counts as a duplicate.
 */

type XY = (x: number, y: number, w: number, h: number) => [number, number];

const TRANSFORMS: { swap: boolean; f: XY }[] = [
  { swap: false, f: (x, y) => [x, y] },
  { swap: false, f: (x, y, w) => [w - 1 - x, y] },
  { swap: false, f: (x, y, _w, h) => [x, h - 1 - y] },
  { swap: false, f: (x, y, w, h) => [w - 1 - x, h - 1 - y] },
  { swap: true, f: (x, y) => [y, x] },
  { swap: true, f: (x, y, _w, h) => [h - 1 - y, x] },
  { swap: true, f: (x, y, w) => [y, w - 1 - x] },
  { swap: true, f: (x, y, w, h) => [h - 1 - y, w - 1 - x] },
];

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

export function transformLevel(def: LevelDef, t: number): LevelDef {
  const { swap, f } = TRANSFORMS[t];
  const w2 = swap ? def.h : def.w;
  const h2 = swap ? def.w : def.h;
  const map = (c: number): number => {
    const [x, y] = f(c % def.w, (c / def.w) | 0, def.w, def.h);
    return y * w2 + x;
  };
  const cells = new Array<number>(def.cells.length);
  def.cells.forEach((v, c) => (cells[map(c)] = v));
  return {
    w: w2,
    h: h2,
    cells,
    goal: def.goal >= 0 ? map(def.goal) : -1,
    oneWay: def.oneWay.map(([a, b]) => [map(a), map(b)]),
    portals: def.portals.map(([a, b]) => [map(a), map(b)]),
    frozen: def.frozen.map(map),
    relays: def.relays.map(map),
    valueEdges: def.valueEdges.map(([a, b, v]) => [map(a), map(b), v]),
    onceEdges: def.onceEdges.map(([a, b, g]) => [map(a), map(b), g]),
    stars: def.stars.map(map),
  };
}

/** Ember seams, with colour labels renumbered so that recolouring is not a new puzzle. */
function emberKey(def: LevelDef): string {
  const und = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const groups = new Map<number, string[]>();
  for (const [a, b, g] of def.onceEdges) groups.set(g, [...(groups.get(g) ?? []), und(a, b)]);
  return [...groups.values()]
    .map((g) => g.sort().join('+'))
    .sort()
    .join(' ');
}

function serialize(def: LevelDef): string {
  let g = 0;
  for (const v of def.cells) if (v > 0) g = gcd(g, v);
  if (!g) g = 1;
  const und = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const sortS = (xs: string[]) => xs.sort().join(' ');
  return [
    def.w,
    def.h,
    def.cells.map((v) => (v > 0 ? v / g : v)).join(','),
    def.goal,
    sortS(def.oneWay.map(([a, b]) => `${a}>${b}`)),
    sortS(def.portals.map(([a, b]) => und(a, b))),
    def.frozen
      .slice()
      .sort((a, b) => a - b)
      .join(','),
    def.relays
      .slice()
      .sort((a, b) => a - b)
      .join(','),
    sortS(def.valueEdges.map(([a, b, v]) => `${und(a, b)}=${v / g}`)),
    emberKey(def),
    def.stars.join(','),
  ].join('|');
}

/** Smallest serialisation over all eight symmetries. Equal keys = same puzzle. */
export function canonicalKey(def: LevelDef): string {
  let best = '';
  for (let t = 0; t < 8; t++) {
    const s = serialize(transformLevel(def, t));
    if (best === '' || s < best) best = s;
  }
  return best;
}
