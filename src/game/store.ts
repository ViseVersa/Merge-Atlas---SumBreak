import { MANIFEST_VERSION, getPuzzle, puzzleMetas } from '../campaign/campaign';
import { GROUP_SIZE, LevelKind, WORLD_COUNT, kindOfSlot, slotOf, worldOf } from '../campaign/types';
import { RuleKey, WORLDS, rulesInPlay } from '../campaign/worlds';
import {
  GameState,
  LevelDef,
  Move,
  MoveEvents,
  Rules,
  applyMove,
  compile,
  initialState,
  isWin,
  legalMoves,
  solve,
  tileCount,
} from '../engine/engine';
import { explainDead, explainMove } from './hintText';
import { hintRemainingSec, hintThresholdSec, HINT_WINDOW } from './hintTimer';
import { HISTORY_SIZE, Mood, PerfRecord, PuzzleMeta, assignPuzzle, moodFrom } from './ordering';
import { continueTarget, isAtlasComplete, isLastOfWorld, isLevelOpen, isValidLevel, isWorldComplete } from './progress';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface Settings {
  mute: boolean;
  /** 'system' follows prefers-reduced-motion. */
  reducedMotion: 'system' | 'on' | 'off';
  haptics: boolean;
}

export interface Completion {
  moves: number;
  par: boolean;
  timeMs: number;
}

export interface Session {
  level: number;
  puzzleId: number;
  kind: LevelKind;
  /** Snapshot of the board definition: an app update cannot swap a puzzle that is in play. */
  def: LevelDef;
  expect: number;
  state: GameState;
  undo: GameState[];
  /** Merges committed since the puzzle was opened or restarted. Undo does not refund. */
  moves: number;
  elapsedMs: number;
  hintThresholdSec: number;
  hintUnlocked: boolean;
  hintsUsed: number;
  restarts: number;
  cleared: boolean;
  firstTime: boolean;
  /** Stamp from `SaveData.clock` at the last open: larger = opened more recently. */
  seq?: number;
}

export type Screen = 'home' | 'map' | 'game' | 'finale';
/** The atlas shows either the grid of ten worlds or one world's hundred levels. */
export type MapView = 'worlds' | 'levels';

export interface SaveData {
  v: 1;
  manifestVersion: number;
  settings: Settings;
  /**
   * Cleared levels. This is the whole of the player's progress: which levels
   * are open is derived from it (see progress.ts), world by world.
   */
  completed: Record<number, Completion>;
  /**
   * Legacy field from the build in which levels unlocked in one chain of 1,000:
   * the highest level that chain had opened. It is never advanced any more. It
   * is kept as a floor, so nothing an older save could open is ever locked, and
   * so that build can still read the save.
   */
  unlocked?: number;
  /** level -> puzzle id, bound the first time a level is opened. */
  assignments: Record<number, number>;
  history: PerfRecord[];
  firstClearSecs: number[];
  firstClears: number;
  sessions: Record<number, Session>;
  active: number | null;
  screen: Screen;
  mapView: MapView;
  mapWorld: number;
  seenWorlds: number[];
  /** Rules the player has been introduced to, whichever world they met them in. */
  seenRules: RuleKey[];
  /** The level opened most recently. "Continue" follows its world. */
  last: number | null;
  /** Monotonic counter; stamps sessions so the most recently opened boards are the ones kept. */
  clock: number;
  /** Debug only: every level open. */
  allOpen?: boolean;
}

export interface Snapshot {
  data: SaveData;
  session: Session | null;
  rules: Rules | null;
  /** Level that became available with the latest clear (drives the map unlock animation). */
  justUnlocked: number | null;
  /** World whose last level was just cleared for the first time (drives the atlas stamp). */
  justFinishedWorld: number | null;
  rev: number;
}

export type HintResult =
  | { kind: 'locked'; remainingSec: number }
  | { kind: 'move'; move: Move; reason: string }
  | { kind: 'dead'; reason: string }
  | { kind: 'none' };

export const SAVE_KEY = 'merge-atlas-save-v1';
/**
 * An unfinished board on a level that is not cleared yet is progress the player cannot get back, so
 * those are all kept. Normal play has at most one per world; the cap only bounds debug saves.
 */
export const MAX_FIRST_TIME_SESSIONS = WORLD_COUNT * 2;
/** How often the running play clock is written to storage on its own (seconds). */
export const CLOCK_SAVE_EVERY_SEC = 10;
/** An unfinished replay of a cleared level is a convenience: the most recent few are kept. */
export const MAX_REPLAY_SESSIONS = 6;

const RULE_KEYS: RuleKey[] = ['goal', 'block', 'oneWay', 'portal', 'frost', 'relay', 'magnet', 'ember', 'star'];

function freshSave(): SaveData {
  return {
    v: 1,
    manifestVersion: MANIFEST_VERSION,
    settings: { mute: false, reducedMotion: 'system', haptics: true },
    completed: {},
    assignments: {},
    history: [],
    firstClearSecs: [],
    firstClears: 0,
    sessions: {},
    active: null,
    screen: 'home',
    mapView: 'worlds',
    mapWorld: 0,
    seenWorlds: [],
    seenRules: [],
    last: null,
    clock: 0,
  };
}

const SCREENS: Screen[] = ['home', 'map', 'game', 'finale'];
const DEF_LISTS = ['oneWay', 'portals', 'frozen', 'relays', 'valueEdges', 'onceEdges', 'stars'] as const;

/**
 * A stored board is only resumed if it is complete enough to compile and
 * render. Anything else is dropped on its own: one damaged board must never
 * take the cleared levels with it.
 */
function validSession(s: unknown, level: number): s is Session {
  try {
    const x = s as Session;
    if (!x || typeof x !== 'object' || x.level !== level) return false;
    const d = x.def;
    const st = x.state;
    if (!d || !st || !Array.isArray(d.cells) || !Array.isArray(st.vals) || !Array.isArray(st.frozen)) return false;
    if (!Number.isInteger(d.w) || !Number.isInteger(d.h) || d.cells.length !== d.w * d.h) return false;
    if (st.vals.length !== d.cells.length || !Array.isArray(x.undo)) return false;
    if (!DEF_LISTS.every((k) => Array.isArray(d[k]))) return false;
    return Number.isFinite(x.elapsedMs) && Number.isFinite(x.hintThresholdSec);
  } catch {
    return false;
  }
}

/**
 * For saves written before rule introductions were tracked: every rule on a
 * board the player has already cleared, plus the home rule of every world whose
 * rule card they have seen, counts as met.
 */
function rulesAlreadyMet(d: SaveData): RuleKey[] {
  const met = new Set<RuleKey>();
  for (const w of d.seenWorlds) {
    const r = WORLDS[w]?.rule;
    if (r && r !== 'remix') met.add(r);
  }
  for (const key of Object.keys(d.completed)) {
    const level = Number(key);
    if (!isValidLevel(level)) continue;
    const id = d.assignments[level] ?? level;
    if (!isValidLevel(id)) continue;
    for (const r of rulesInPlay(getPuzzle(id).def)) met.add(r);
  }
  return RULE_KEYS.filter((k) => met.has(k));
}

export class GameStore {
  private data: SaveData;
  private snap: Snapshot;
  private listeners = new Set<() => void>();
  private rulesCache: { def: LevelDef; rules: Rules } | null = null;
  private lastPersistSec = -1;
  private justUnlocked: number | null = null;
  private justFinishedWorld: number | null = null;
  private rev = 0;

  constructor(
    private storage: StorageLike | null,
    private metas: PuzzleMeta[] = puzzleMetas,
  ) {
    this.data = this.load();
    this.snap = this.makeSnap();
  }

  // ------------------------------------------------------------ plumbing
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getSnapshot = (): Snapshot => this.snap;

  private load(): SaveData {
    try {
      const raw = this.storage?.getItem(SAVE_KEY);
      if (!raw) return freshSave();
      const d = JSON.parse(raw) as Partial<SaveData>;
      if (!d || d.v !== 1) return freshSave();
      const base = freshSave();
      const out: SaveData = { ...base, ...d, settings: { ...base.settings, ...d.settings } } as SaveData;
      if (!out.completed || typeof out.completed !== 'object') out.completed = {};
      if (!out.assignments || typeof out.assignments !== 'object') out.assignments = {};
      out.history = Array.isArray(out.history) ? out.history.filter((r) => r && isValidLevel(r.level)) : [];
      if (!isValidLevel(out.unlocked)) delete out.unlocked;
      if (!Array.isArray(out.firstClearSecs)) out.firstClearSecs = [];
      if (!Number.isFinite(out.firstClears)) out.firstClears = 0;
      if (!Array.isArray(out.seenWorlds)) out.seenWorlds = [];
      out.sessions = {};
      const stored = d.sessions && typeof d.sessions === 'object' ? d.sessions : {};
      for (const [k, s] of Object.entries(stored)) if (validSession(s, Number(k))) out.sessions[Number(k)] = s;
      if (!SCREENS.includes(out.screen)) out.screen = 'home';
      if (out.active !== null && !out.sessions[out.active]) {
        out.active = null;
        if (out.screen === 'game') out.screen = 'map';
      }
      if (out.screen === 'finale') out.screen = 'map';
      if (out.mapView !== 'worlds' && out.mapView !== 'levels') out.mapView = 'worlds';
      out.mapWorld = Math.max(0, Math.min(WORLD_COUNT - 1, Number.isInteger(out.mapWorld) ? out.mapWorld : 0));
      out.clock = Number.isFinite(out.clock) ? Math.max(0, Math.floor(out.clock)) : 0;

      // Saves from the single-chain build have neither of these; work them out from what is there.
      if (!isValidLevel(out.last)) {
        const done = Object.keys(out.completed).map(Number).filter(isValidLevel);
        const frontier = out.unlocked; // where that build's "Continue" pointed
        out.last = isValidLevel(out.active)
          ? out.active
          : isValidLevel(frontier) && (frontier > 1 || done.length > 0)
            ? frontier
            : done.length
              ? Math.max(...done)
              : null;
      }
      out.seenRules = Array.isArray(d.seenRules)
        ? RULE_KEYS.filter((k) => (d.seenRules as unknown[]).includes(k))
        : rulesAlreadyMet(out);

      // A newer manifest keeps every opened level bound to the puzzle id it was given,
      // and in-flight sessions keep their own board snapshot.
      out.manifestVersion = MANIFEST_VERSION;
      return out;
    } catch {
      return freshSave();
    }
  }

  private persist() {
    try {
      this.storage?.setItem(SAVE_KEY, JSON.stringify(this.data));
    } catch {
      /* storage full or unavailable: keep playing in memory */
    }
  }

  private makeSnap(): Snapshot {
    const session = this.data.active !== null ? (this.data.sessions[this.data.active] ?? null) : null;
    let rules: Rules | null = null;
    if (session) {
      if (!this.rulesCache || this.rulesCache.def !== session.def) {
        this.rulesCache = { def: session.def, rules: compile(session.def) };
      }
      rules = this.rulesCache.rules;
    }
    return {
      data: this.data,
      session,
      rules,
      justUnlocked: this.justUnlocked,
      justFinishedWorld: this.justFinishedWorld,
      rev: ++this.rev,
    };
  }

  private emit(save = true) {
    this.data = { ...this.data };
    this.snap = this.makeSnap();
    if (save) this.persist();
    for (const l of this.listeners) l();
  }

  private setSession(s: Session) {
    this.data.sessions = { ...this.data.sessions, [s.level]: s };
  }

  private get session(): Session | null {
    return this.data.active !== null ? (this.data.sessions[this.data.active] ?? null) : null;
  }

  // ------------------------------------------------------------ navigation
  goto(screen: Screen) {
    if (screen !== 'game') this.pruneSessions();
    if (screen === 'game' && !this.session) screen = 'map';
    // the finale is for a finished atlas, whichever level finished it
    if (screen === 'finale' && !isAtlasComplete(this.data.completed)) screen = 'map';
    this.data.screen = screen;
    if (screen !== 'map') this.clearTransients();
    this.emit();
  }

  /**
   * The two flags are one-shot cues for the atlas: the world page plays the
   * unlock animation, the picker plays the world-complete stamp. Whichever
   * atlas view is on screen has had its turn, so its flag is used up as soon
   * as the player moves on. That way neither can replay on a later visit.
   */
  private consumeShownCue() {
    if (this.data.screen !== 'map') return;
    if (this.data.mapView === 'levels') this.justUnlocked = null;
    else this.justFinishedWorld = null;
  }

  /** Atlas, as the grid of all ten worlds. */
  showWorlds() {
    this.consumeShownCue();
    this.pruneSessions();
    this.data.screen = 'map';
    this.data.mapView = 'worlds';
    this.emit();
  }

  /** Atlas, opened on one world's levels. */
  showWorld(world: number) {
    this.consumeShownCue();
    this.pruneSessions();
    this.data.screen = 'map';
    this.data.mapView = 'levels';
    this.data.mapWorld = Math.max(0, Math.min(WORLD_COUNT - 1, Math.floor(world) || 0));
    this.emit();
  }

  private clearTransients() {
    this.justUnlocked = null;
    this.justFinishedWorld = null;
  }

  /** Called by the atlas once its unlock / world-complete animation has played. */
  clearJustUnlocked() {
    if (this.justUnlocked === null && this.justFinishedWorld === null) return;
    this.clearTransients();
    this.emit(false);
  }

  /** The world's rule card has been read; its home rule now counts as introduced. */
  markWorldSeen(w: number) {
    const rule = WORLDS[w]?.rule;
    const newRule = rule && rule !== 'remix' && !this.data.seenRules.includes(rule) ? rule : null;
    if (this.data.seenWorlds.includes(w) && !newRule) return;
    if (!this.data.seenWorlds.includes(w)) this.data.seenWorlds = [...this.data.seenWorlds, w];
    if (newRule) this.data.seenRules = [...this.data.seenRules, newRule];
    this.emit();
  }

  markRulesSeen(keys: RuleKey[]) {
    const add = keys.filter((k) => RULE_KEYS.includes(k) && !this.data.seenRules.includes(k));
    if (!add.length) return;
    this.data.seenRules = [...this.data.seenRules, ...add];
    this.emit();
  }

  /** Rules on a board that nothing has explained to this player yet. */
  unseenRules(def: LevelDef): RuleKey[] {
    return rulesInPlay(def).filter((k) => !this.data.seenRules.includes(k));
  }

  setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    this.data.settings = { ...this.data.settings, [key]: value };
    this.emit();
  }

  resetProgress() {
    const settings = this.data.settings;
    this.data = { ...freshSave(), settings };
    this.clearTransients();
    this.emit();
  }

  /**
   * Drops finished boards. Worlds are independent, so a player can have a board
   * on the go in every one of them: an unfinished board on a level not cleared
   * yet is always kept, whatever its level number. Only unfinished replays of
   * cleared levels are limited, to the most recently opened few.
   */
  private pruneSessions() {
    const byRecency = (a: Session, b: Session) => (b.seq ?? 0) - (a.seq ?? 0) || b.level - a.level;
    const open = Object.values(this.data.sessions).filter((s) => !s.cleared);
    const firstTime = open.filter((s) => !this.data.completed[s.level]).sort(byRecency);
    const replays = open.filter((s) => !!this.data.completed[s.level]).sort(byRecency);
    const keep: Record<number, Session> = {};
    for (const s of firstTime.slice(0, MAX_FIRST_TIME_SESSIONS)) keep[s.level] = s;
    for (const s of replays.slice(0, MAX_REPLAY_SESSIONS)) keep[s.level] = s;
    this.data.sessions = keep;
    if (this.data.active !== null && !keep[this.data.active]) this.data.active = null;
  }

  // ------------------------------------------------------------ levels
  /**
   * How one world is going: read from the player's last five first-time clears
   * in that world. Each world keeps its own record, because the worlds differ
   * a great deal in difficulty and can be played in any order: breezing through
   * Paper Garden says nothing about Ember Vault, and struggling in one must ease
   * that one, not whichever world happens to be opened next.
   */
  mood(world: number): Mood {
    return moodFrom(this.data.history.filter((r) => worldOf(r.level) === world));
  }

  /**
   * The mood used to deal a level. In the first ten levels of a world "tough"
   * falls back to the designed order: the three fixed teaching boards are easy
   * by design, and clearing them comfortably should not hand a newcomer to that
   * world its hardest early board next. "Gentle" applies everywhere.
   */
  moodFor(level: number): Mood {
    const m = this.mood(worldOf(level));
    return m === 'tough' && slotOf(level) < GROUP_SIZE ? 'neutral' : m;
  }

  /**
   * Open = first level of its world, or the level before it in that world is
   * cleared. Cleared levels stay open for replay, and nothing an older save had
   * open is ever locked.
   */
  isUnlocked(level: number): boolean {
    return isLevelOpen(this.data.completed, level, { allOpen: !!this.data.allOpen, floor: this.data.unlocked });
  }

  /**
   * Where "Continue" leads, or null when there is nothing in progress. The
   * screens call continueTarget() from progress.ts directly; this is the same
   * rule on the store, for tests and scripts.
   */
  continueLevel(): number | null {
    return continueTarget(this.data.completed, this.data.last);
  }

  /**
   * Opens (or resumes) a level. Binds its puzzle on first open.
   * `keepCues` is for replaying the board that was just cleared: the level or
   * world that clear opened has still not been shown on the atlas.
   */
  openLevel(level: number, keepCues = false): boolean {
    if (!this.isUnlocked(level)) return false;
    if (!keepCues) this.clearTransients();
    const seq = this.data.clock + 1;
    this.data.clock = seq;
    this.data.last = level;
    this.data.mapWorld = worldOf(level);
    this.data.mapView = 'levels';
    const existing = this.data.sessions[level];
    if (existing && !existing.cleared) {
      this.setSession({ ...existing, seq });
      this.data.active = level;
      this.data.screen = 'game';
      this.emit();
      return true;
    }
    const puzzleId = assignPuzzle(level, this.data.assignments, this.metas, this.moodFor(level));
    if (this.data.assignments[level] === undefined) {
      this.data.assignments = { ...this.data.assignments, [level]: puzzleId };
    }
    const p = getPuzzle(puzzleId);
    const s: Session = {
      level,
      puzzleId,
      kind: kindOfSlot(level),
      def: p.def,
      expect: p.expect,
      state: initialState(p.def),
      undo: [],
      moves: 0,
      elapsedMs: 0,
      hintThresholdSec: hintThresholdSec(this.data.firstClearSecs, this.data.firstClears),
      hintUnlocked: false,
      hintsUsed: 0,
      restarts: 0,
      cleared: false,
      firstTime: !this.data.completed[level],
      seq,
    };
    this.setSession(s);
    this.data.active = level;
    this.data.screen = 'game';
    this.lastPersistSec = -1;
    this.emit();
    return true;
  }

  // ------------------------------------------------------------ play
  /**
   * Commits a merge. This is the only place board state advances, and it
   * re-validates through the engine, so a move can never be applied twice or
   * applied to a board it was not validated against.
   */
  move(from: number, to: number): MoveEvents | null {
    const s = this.session;
    const rules = this.snap.rules;
    if (!s || !rules || s.cleared) return null;
    const r = applyMove(rules, s.state, { from, to });
    if (!r) return null;
    const next: Session = { ...s, state: r.state, undo: [...s.undo, s.state], moves: s.moves + 1 };
    if (r.events.win) {
      next.cleared = true;
      this.recordWin(next);
    }
    this.setSession(next);
    this.emit();
    return r.events;
  }

  private recordWin(s: Session) {
    const par = tileCount(initialState(s.def)) - 1;
    const prev = this.data.completed[s.level];
    // only announce the next level if this clear is what opens it
    const nextWasOpen = !isLastOfWorld(s.level) && this.isUnlocked(s.level + 1);
    const madePar = s.moves === par;
    this.data.completed = {
      ...this.data.completed,
      [s.level]: {
        moves: prev ? Math.min(prev.moves, s.moves) : s.moves,
        par: (prev?.par ?? false) || madePar,
        timeMs: prev ? Math.min(prev.timeMs, s.elapsedMs) : s.elapsedMs,
      },
    };
    if (!prev) {
      const secs = s.elapsedMs / 1000;
      const world = worldOf(s.level);
      const record: PerfRecord = {
        level: s.level,
        ratio: secs / Math.max(1, s.expect),
        restarts: s.restarts,
        hints: s.hintsUsed,
      };
      // the last five clears are kept per world (see mood)
      const sameWorld = (r: PerfRecord) => worldOf(r.level) === world;
      this.data.history = [
        ...this.data.history.filter((r) => !sameWorld(r)),
        ...[...this.data.history.filter(sameWorld), record].slice(-HISTORY_SIZE),
      ];
      this.data.firstClearSecs = [...this.data.firstClearSecs, secs].slice(-HINT_WINDOW);
      this.data.firstClears++;
      // A clear opens the next level of the same world and nothing else.
      this.justUnlocked = !isLastOfWorld(s.level) && !nextWasOpen ? s.level + 1 : null;
      this.justFinishedWorld = isWorldComplete(this.data.completed, world) ? world : null;
    }
  }

  undo(): boolean {
    const s = this.session;
    if (!s || s.cleared || !s.undo.length) return false;
    const undo = s.undo.slice();
    const state = undo.pop()!;
    this.setSession({ ...s, state, undo });
    this.emit();
    return true;
  }

  restart(): boolean {
    const s = this.session;
    if (!s) return false;
    if (s.cleared) {
      // replay after a clear: a brand new attempt
      const sessions = { ...this.data.sessions };
      delete sessions[s.level];
      this.data.sessions = sessions;
      return this.openLevel(s.level, true);
    }
    this.setSession({ ...s, state: initialState(s.def), undo: [], moves: 0, restarts: s.restarts + 1 });
    this.emit();
    return true;
  }

  /**
   * Adds active play time. The UI calls this only while the puzzle is open,
   * visible and not covered by a menu. Returns true when the hint just unlocked.
   */
  advanceTime(ms: number): boolean {
    const s = this.session;
    if (!s || s.cleared || !(ms > 0)) return false;
    const elapsedMs = s.elapsedMs + ms;
    const unlockNow = !s.hintUnlocked && elapsedMs >= s.hintThresholdSec * 1000;
    const next = { ...s, elapsedMs, hintUnlocked: s.hintUnlocked || unlockNow };
    this.setSession(next);
    const sec = Math.floor(elapsedMs / 1000);
    if (unlockNow) {
      this.lastPersistSec = sec;
      this.emit(); // the unlock is saved at once
    } else if (sec !== this.lastPersistSec) {
      this.lastPersistSec = sec;
      // The only thing on screen that follows the clock is the hint countdown, so a redraw is
      // needed once a second while the hint is locked and not at all afterwards. The save is
      // written every few seconds here; every move, and the page being hidden, write it exactly.
      const save = sec % CLOCK_SAVE_EVERY_SEC === 0;
      if (!s.hintUnlocked) this.emit(save);
      else if (save) this.persist();
    }
    // anything in between is kept in `data` only: no redraw, no storage write
    return unlockNow;
  }

  /** Forces the accumulated time to disk (called on backgrounding / unload). */
  flush() {
    this.persist();
  }

  hintRemaining(): number {
    const s = this.session;
    if (!s) return 0;
    return s.hintUnlocked ? 0 : hintRemainingSec(s.elapsedMs, s.hintThresholdSec);
  }

  /** A next move on a clear path, without spending anything. Used by the guided tutorial. */
  guideMove(): Move | null {
    const s = this.session;
    const rules = this.snap.rules;
    if (!s || !rules || s.cleared) return null;
    const r = solve(rules, s.state);
    return r.status === 'solved' && r.path.length ? r.path[0] : null;
  }

  /** True when the current board can no longer be cleared. */
  isDead(): boolean {
    const s = this.session;
    const rules = this.snap.rules;
    if (!s || !rules || s.cleared) return false;
    return solve(rules, s.state).status === 'dead';
  }

  /**
   * Whether the "no way to finish" panel should appear without being asked.
   * Ordinarily only when no merge is left at all, so working out that a line
   * is lost stays part of the puzzle (the Hint button says so on request). On a
   * guided board the player is still being taught, so it appears the moment
   * the board can no longer be cleared.
   */
  isStuck(guided: boolean): boolean {
    const s = this.session;
    if (!s || s.cleared) return false;
    return guided ? this.isDead() : !this.hasMoves();
  }

  hasMoves(): boolean {
    const s = this.session;
    const rules = this.snap.rules;
    if (!s || !rules) return false;
    return legalMoves(rules, s.state).length > 0;
  }

  /**
   * Hint button. A dead board is always explained straight away; a live board
   * reveals a move only once the timer has unlocked.
   */
  requestHint(): HintResult {
    const s = this.session;
    const rules = this.snap.rules;
    if (!s || !rules || s.cleared || isWin(rules, s.state)) return { kind: 'none' };
    const r = solve(rules, s.state);
    if (r.status === 'dead') return { kind: 'dead', reason: explainDead(rules, s.state) };
    if (!s.hintUnlocked) return { kind: 'locked', remainingSec: this.hintRemaining() };
    if (r.status !== 'solved' || !r.path.length) return { kind: 'none' };
    const move = r.path[0];
    this.setSession({ ...s, hintsUsed: s.hintsUsed + 1 });
    this.emit();
    return { kind: 'move', move, reason: explainMove(rules, s.state, move) };
  }

  // ------------------------------------------------------------ debug / tests
  /** Opens every level regardless of progress. For testing only. */
  debugUnlockAll() {
    this.data.allOpen = true;
    this.emit();
  }
  debugAssignments(): Record<number, number> {
    return { ...this.data.assignments };
  }
}
