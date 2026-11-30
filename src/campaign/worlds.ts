import type { LevelDef } from '../engine/engine';

export type RuleKey = 'goal' | 'block' | 'oneWay' | 'portal' | 'frost' | 'relay' | 'magnet' | 'ember' | 'star';

export interface WorldTheme {
  index: number;
  key: string;
  name: string;
  tagline: string;
  /** The rule this world teaches. */
  rule: RuleKey | 'remix';
  ruleTitle: string;
  ruleText: string;
  colors: {
    bg: string;
    bg2: string;
    ink: string;
    soft: string;
    panel: string;
    board: string;
    cell: string;
    edge: string;
    accent: string;
    accent2: string;
    onAccent: string;
  };
  /** Tile ramp: hue/lightness run from the smallest value to the largest. */
  tile: { h0: number; h1: number; s: number; l0: number; l1: number };
  dark: boolean;
}

export const WORLDS: WorldTheme[] = [
  {
    index: 0,
    key: 'paper',
    name: 'Paper Garden',
    tagline: 'Fold, press, and learn which way a sum falls.',
    rule: 'goal',
    ruleTitle: 'Direction, then goals',
    ruleText: 'The sum lands on the tile you merge into. Later boards add a ringed goal cell where the last tile must rest.',
    colors: {
      bg: '#f3ecdc',
      bg2: '#e6dabd',
      ink: '#2b3a2c',
      soft: '#5d6a57',
      panel: '#fbf6ea',
      board: '#e2d5b6',
      cell: '#f8f1e0',
      edge: '#c9ba95',
      accent: '#2f6d44',
      accent2: '#c2506a',
      onAccent: '#ffffff',
    },
    tile: { h0: 108, h1: -24, s: 58, l0: 80, l1: 66 },
    dark: false,
  },
  {
    index: 1,
    key: 'reef',
    name: 'Glass Reef',
    tagline: 'Coral closes cells. Find the narrow water between.',
    rule: 'block',
    ruleTitle: 'Coral',
    ruleText: 'Coral fills a cell. Nothing merges into it or across it.',
    colors: {
      bg: '#0c3944',
      bg2: '#072630',
      ink: '#e8fbf7',
      soft: '#a3cfcb',
      panel: '#114853',
      board: '#0e434f',
      cell: '#185d69',
      edge: '#2c8790',
      accent: '#5ff0d0',
      accent2: '#ff9a7a',
      onAccent: '#06303a',
    },
    tile: { h0: 172, h1: 372, s: 72, l0: 66, l1: 64 },
    dark: true,
  },
  {
    index: 2,
    key: 'foundry',
    name: 'Clockwork Foundry',
    tagline: 'Gears turn one way. So do the merges that cross them.',
    rule: 'oneWay',
    ruleTitle: 'One-way gear',
    ruleText: 'A merge may cross a gear only in the direction of its arrow.',
    colors: {
      bg: '#2a1d14',
      bg2: '#170f0a',
      ink: '#f8e9d4',
      soft: '#c9ae8e',
      panel: '#38271a',
      board: '#32231a',
      cell: '#463120',
      edge: '#735234',
      accent: '#f3a63c',
      accent2: '#7fd3c6',
      onAccent: '#2a1708',
    },
    tile: { h0: 46, h1: -8, s: 74, l0: 70, l1: 56 },
    dark: true,
  },
  {
    index: 3,
    key: 'cloud',
    name: 'Cloud Circuit',
    tagline: 'Paired portals make far cells neighbours.',
    rule: 'portal',
    ruleTitle: 'Portal pair',
    ruleText: 'Two portals with the same letter count as neighbours, in both directions.',
    colors: {
      bg: '#dceefb',
      bg2: '#bcdcf4',
      ink: '#15304b',
      soft: '#466683',
      panel: '#f4faff',
      board: '#cbe3f5',
      cell: '#eff7fd',
      edge: '#a4c9e6',
      accent: '#1f6fc4',
      accent2: '#7a4fe0',
      onAccent: '#ffffff',
    },
    tile: { h0: 200, h1: 292, s: 80, l0: 78, l1: 68 },
    dark: false,
  },
  {
    index: 4,
    key: 'frost',
    name: 'Frost Archive',
    tagline: 'Frozen tiles wait for a merge to land beside them.',
    rule: 'frost',
    ruleTitle: 'Frost',
    ruleText: 'A frozen tile cannot merge until any merge lands on a cell next to it.',
    colors: {
      bg: '#e8f0f4',
      bg2: '#cfdde6',
      ink: '#1a2d3b',
      soft: '#4f6878',
      panel: '#f6fafc',
      board: '#d2e0e8',
      cell: '#eef5f8',
      edge: '#a9c1ce',
      accent: '#1f7a9c',
      accent2: '#4d53bd',
      onAccent: '#ffffff',
    },
    tile: { h0: 186, h1: 256, s: 58, l0: 80, l1: 66 },
    dark: false,
  },
  {
    index: 5,
    key: 'lantern',
    name: 'Lantern District',
    tagline: 'Land a merge on every lantern to light the street.',
    rule: 'relay',
    ruleTitle: 'Lantern',
    ruleText: 'A lantern lights when a merge lands on its cell. Light them all to finish.',
    colors: {
      bg: '#251a32',
      bg2: '#150e1f',
      ink: '#fcefd9',
      soft: '#c9adcd',
      panel: '#33233f',
      board: '#2d2038',
      cell: '#402d4f',
      edge: '#6c4c7c',
      accent: '#ffc857',
      accent2: '#ff8463',
      onAccent: '#2a1a05',
    },
    tile: { h0: 50, h1: -6, s: 88, l0: 70, l1: 58 },
    dark: true,
  },
  {
    index: 6,
    key: 'caves',
    name: 'Magnetic Caves',
    tagline: 'Charged edges pass only the number they name.',
    rule: 'magnet',
    ruleTitle: 'Magnet edge',
    ruleText: 'Only two tiles showing the edge’s number can merge across it.',
    colors: {
      bg: '#151925',
      bg2: '#0a0d15',
      ink: '#e9edff',
      soft: '#a1aacd',
      panel: '#1f2536',
      board: '#1a2030',
      cell: '#293146',
      edge: '#4a567e',
      accent: '#56e1ff',
      accent2: '#ff5fbd',
      onAccent: '#06202a',
    },
    tile: { h0: 188, h1: 322, s: 82, l0: 68, l1: 68 },
    dark: true,
  },
  {
    index: 7,
    key: 'ember',
    name: 'Ember Vault',
    tagline: 'Each colour of seam holds one spark. Spend it well.',
    rule: 'ember',
    ruleTitle: 'Ember seam',
    ruleText: 'Seams of one colour share a single spark. Cross one and every seam of that colour goes dark.',
    colors: {
      bg: '#1e1512',
      bg2: '#0f0a08',
      ink: '#ffeada',
      soft: '#cfa58c',
      panel: '#2c1e19',
      board: '#261a16',
      cell: '#3a2822',
      edge: '#6e4333',
      accent: '#ff8a3d',
      accent2: '#ffd36b',
      onAccent: '#2a0f02',
    },
    tile: { h0: 54, h1: 2, s: 92, l0: 68, l1: 56 },
    dark: true,
  },
  {
    index: 8,
    key: 'observatory',
    name: 'Midnight Observatory',
    tagline: 'Land on the stars in order to draw the constellation.',
    rule: 'star',
    ruleTitle: 'Numbered stars',
    ruleText: 'Land merges on the stars in order: 1, then 2, then 3. Early landings on a later star don’t count.',
    colors: {
      bg: '#0e1332',
      bg2: '#06081c',
      ink: '#eff1ff',
      soft: '#a7aedc',
      panel: '#18204b',
      board: '#141b41',
      cell: '#202959',
      edge: '#424d94',
      accent: '#f7d97c',
      accent2: '#93b8ff',
      onAccent: '#221a02',
    },
    tile: { h0: 236, h1: 404, s: 66, l0: 74, l1: 70 },
    dark: true,
  },
  {
    index: 9,
    key: 'summit',
    name: 'Atlas Summit',
    tagline: 'Every rule in the atlas, two and three at a time.',
    rule: 'remix',
    ruleTitle: 'Remix',
    ruleText:
      'Rules from the other nine worlds meet here. Each one is explained the first time you see it, and the legend under the board names every rule in play.',
    colors: {
      bg: '#f7efe9',
      bg2: '#efd5cb',
      ink: '#2a2838',
      soft: '#625d76',
      panel: '#fffaf6',
      board: '#ead9cf',
      cell: '#fcf4ef',
      edge: '#d3b9ab',
      accent: '#c2355c',
      accent2: '#14808a',
      onAccent: '#ffffff',
    },
    tile: { h0: 344, h1: 532, s: 74, l0: 77, l1: 64 },
    dark: false,
  },
];

export const RULE_INFO: Record<RuleKey, { label: string; text: string }> = {
  goal: { label: 'Goal', text: 'The last tile must end on the ringed cell.' },
  block: { label: 'Coral', text: 'Closed cell. Nothing merges through it.' },
  oneWay: { label: 'One-way', text: 'Cross only along the arrow.' },
  portal: { label: 'Portal', text: 'Same letter = neighbours.' },
  frost: { label: 'Frost', text: 'Thaws when a merge lands next to it.' },
  relay: { label: 'Lantern', text: 'Land a merge here to light it. Light all.' },
  magnet: { label: 'Magnet', text: 'Only tiles of this number cross.' },
  ember: { label: 'Ember', text: 'One spark per colour. First crossing burns the rest.' },
  star: { label: 'Stars', text: 'Land on them in order: 1, 2, 3.' },
};

/**
 * The full sentence used the first time a player meets a rule. Worlds can be
 * played in any order, so a rule may first appear far from its home world; this
 * is what the "new rule" card shows then.
 */
export const RULE_INTRO: Record<RuleKey, string> = {
  goal: 'The last tile must end up on the ringed cell. Plan your final merge so it lands there.',
  block: WORLDS[1].ruleText,
  oneWay: WORLDS[2].ruleText,
  portal: WORLDS[3].ruleText,
  frost: WORLDS[4].ruleText,
  relay: WORLDS[5].ruleText,
  magnet: WORLDS[6].ruleText,
  ember: WORLDS[7].ruleText,
  star: WORLDS[8].ruleText,
};

/** The world that teaches each rule on its own, step by step. */
export const RULE_HOME: Record<RuleKey, number> = {
  goal: 0,
  block: 1,
  oneWay: 2,
  portal: 3,
  frost: 4,
  relay: 5,
  magnet: 6,
  ember: 7,
  star: 8,
};
export const RULE_COUNT = Object.keys(RULE_HOME).length;

export function rulesInPlay(def: LevelDef): RuleKey[] {
  const out: RuleKey[] = [];
  if (def.goal >= 0) out.push('goal');
  if (def.cells.includes(-1)) out.push('block');
  if (def.oneWay.length) out.push('oneWay');
  if (def.portals.length) out.push('portal');
  if (def.frozen.length) out.push('frost');
  if (def.relays.length) out.push('relay');
  if (def.valueEdges.length) out.push('magnet');
  if (def.onceEdges.length) out.push('ember');
  if (def.stars.length) out.push('star');
  return out;
}

// ---------------------------------------------------------------- tile colour
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  s /= 100;
  l /= 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}
function luminance([r, g, b]: [number, number, number]): number {
  const c = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}

export interface TileColor {
  bg: string;
  ink: string;
  rim: string;
}

/** Colour for a tile by rank (0 = smallest value on the board). Ink is chosen for contrast >= 7:1 where possible. */
export function tileColor(world: number, rank: number): TileColor {
  const t = WORLDS[world].tile;
  const u = Math.min(1, rank / 6);
  const h = t.h0 + (t.h1 - t.h0) * u;
  const l = t.l0 + (t.l1 - t.l0) * u;
  const rgb = hslToRgb(h, t.s, l);
  const lum = luminance(rgb);
  const dark = (lum + 0.05) / 0.05 >= 1.05 / (lum + 0.05);
  return {
    bg: `hsl(${Math.round(((h % 360) + 360) % 360)} ${t.s}% ${Math.round(l)}%)`,
    ink: dark ? '#14161c' : '#ffffff',
    rim: `hsl(${Math.round(((h % 360) + 360) % 360)} ${Math.max(20, t.s - 15)}% ${Math.round(l - 18)}%)`,
  };
}

/** Rank of a value on a board whose smallest starting tile is `base`. */
export function valueRank(value: number, base: number): number {
  return Math.max(0, Math.round(Math.log2(value / base)));
}

export const worldName = (w: number) => WORLDS[w].name;
