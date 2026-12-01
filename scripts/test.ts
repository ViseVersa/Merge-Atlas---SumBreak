/**
 * Logic tests (no browser needed).
 *
 *   npm test
 *
 * Covers the rules engine, symmetry handling, the hint timer and play clock,
 * save / reload (including older and damaged saves), commit-once behaviour,
 * independent world progression, teaching rules, the finale, and adaptive
 * ordering across full simulated campaigns played in several world orders.
 */
import assert from 'node:assert/strict';
import {
  GameState,
  LevelDef,
  applyMove,
  compile,
  initialState,
  isWin,
  legalMoves,
  moveStatus,
  replay,
  solve,
  stateKey,
  strandedValue,
} from '../src/engine/engine';
import { analyze } from '../src/engine/analyze';
import { canonicalKey, transformLevel } from '../src/engine/symmetry';
import { getPuzzle, manifest, puzzleMetas } from '../src/campaign/campaign';
import { LEVEL_COUNT, kindOfSlot } from '../src/campaign/types';
import { GameStore, MAX_FIRST_TIME_SESSIONS, MAX_REPLAY_SESSIONS, SAVE_KEY, StorageLike } from '../src/game/store';
import {
  continueTarget,
  firstLevelOf,
  isAtlasComplete,
  isLastOfWorld,
  isLevelOpen,
  isWorldComplete,
  lastLevelOf,
  totalCleared,
  worldCleared,
  worldFrontier,
} from '../src/game/progress';
import { hintRemainingSec, hintThresholdSec } from '../src/game/hintTimer';
import { BoardInfo, introFor, introNeeded, isGuided, isNovice } from '../src/game/teaching';
import { PerfRecord, assignPuzzle, groupLevels, moodFrom } from '../src/game/ordering';

let passed = 0;
const failures: string[] = [];
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL  ${name}\n      ${(e as Error).message.split('\n').join('\n      ')}`);
  }
}

class MemoryStorage implements StorageLike {
  map = new Map<string, string>();
  writes = 0;
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.writes++;
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

const blank = {
  goal: -1,
  oneWay: [] as [number, number][],
  portals: [] as [number, number][],
  frozen: [] as number[],
  relays: [] as number[],
  valueEdges: [] as [number, number, number][],
  onceEdges: [] as [number, number, number][],
  stars: [] as number[],
};
const level = (w: number, h: number, cells: number[], extra: Partial<LevelDef> = {}): LevelDef => ({
  ...blank,
  w,
  h,
  cells,
  ...extra,
});

console.log('\nengine');
test('merge writes the sum to the destination and empties the source', () => {
  const r = compile(level(2, 1, [2, 2]));
  const out = applyMove(r, initialState(r.def), { from: 0, to: 1 })!;
  assert.deepEqual(out.state.vals, [0, 4]);
  assert.equal(out.events.win, true);
});
test('direction decides where the sum lands', () => {
  const r = compile(level(3, 1, [2, 2, 4]));
  const s = initialState(r.def);
  assert.equal(solve(r, applyMove(r, s, { from: 0, to: 1 })!.state).status, 'solved');
  assert.equal(solve(r, applyMove(r, s, { from: 1, to: 0 })!.state).status, 'dead');
});
test('illegal merges are rejected and never applied', () => {
  const r = compile(level(3, 1, [2, 4, 2]));
  const s = initialState(r.def);
  assert.equal(applyMove(r, s, { from: 0, to: 1 }), null);
  assert.equal(applyMove(r, s, { from: 0, to: 2 }), null);
  assert.equal(applyMove(r, s, { from: 0, to: 0 }), null);
  const m = moveStatus(r, s, 0, 2);
  assert.ok(!m.ok && m.reason === 'not-linked');
});
test('a move cannot be committed twice', () => {
  const r = compile(level(3, 1, [2, 2, 4]));
  const a = applyMove(r, initialState(r.def), { from: 0, to: 1 })!;
  assert.equal(applyMove(r, a.state, { from: 0, to: 1 }), null);
});
test('goal cell must hold the last tile', () => {
  const r = compile(level(2, 2, [2, 2, 0, 4], { goal: 3 }));
  const s = initialState(r.def);
  const good = replay(r, s, [
    { from: 0, to: 1 },
    { from: 1, to: 3 },
  ])!;
  const bad = replay(r, s, [
    { from: 0, to: 1 },
    { from: 3, to: 1 },
  ])!;
  assert.equal(isWin(r, good), true);
  assert.equal(isWin(r, bad), false);
});
test('blocked and void cells link nothing', () => {
  const r = compile(level(3, 1, [2, -1, 2]));
  assert.equal(legalMoves(r, initialState(r.def)).length, 0);
  const v = compile(level(3, 1, [2, -2, 2]));
  assert.equal(legalMoves(v, initialState(v.def)).length, 0);
});
test('one-way edge allows a single direction', () => {
  const r = compile(level(2, 1, [2, 2], { oneWay: [[0, 1]] }));
  const s = initialState(r.def);
  assert.equal(moveStatus(r, s, 0, 1).ok, true);
  const back = moveStatus(r, s, 1, 0);
  assert.ok(!back.ok && back.reason === 'one-way');
});
test('portal pair links two distant cells both ways', () => {
  const r = compile(level(4, 1, [2, 0, 0, 2], { portals: [[0, 3]] }));
  const s = initialState(r.def);
  const a = applyMove(r, s, { from: 0, to: 3 })!;
  assert.equal(a.events.via, 'portal');
  assert.equal(moveStatus(r, s, 3, 0).ok, true);
});
test('frozen tile thaws only when a merge lands next to it', () => {
  const r = compile(level(4, 1, [2, 2, 4, 8], { frozen: [2] }));
  const s = initialState(r.def);
  const st = moveStatus(r, s, 2, 1);
  assert.deepEqual(s.frozen, [2]);
  assert.ok(!st.ok && st.reason !== 'frozen'); // values differ first
  const wrong = applyMove(r, s, { from: 1, to: 0 })!; // lands on cell 0, not adjacent to cell 2
  assert.deepEqual(wrong.state.frozen, [2]);
  const right = applyMove(r, s, { from: 0, to: 1 })!; // lands next to the frozen 4
  assert.deepEqual(right.events.thawed, [2]);
  assert.equal(moveStatus(r, right.state, 1, 2).ok, true);
  const r2 = compile(level(3, 1, [4, 4, 0], { frozen: [1] }));
  const blocked = moveStatus(r2, initialState(r2.def), 0, 1);
  assert.ok(!blocked.ok && blocked.reason === 'frozen');
});
test('relay lights on landing and is required to win', () => {
  const r = compile(level(2, 1, [2, 2], { relays: [0] }));
  const s = initialState(r.def);
  assert.equal(applyMove(r, s, { from: 0, to: 1 })!.events.win, false);
  const lit = applyMove(r, s, { from: 1, to: 0 })!;
  assert.equal(lit.events.relay, 0);
  assert.equal(lit.events.win, true);
});
test('value edge only passes its number', () => {
  const r = compile(level(2, 1, [2, 2], { valueEdges: [[0, 1, 4]] }));
  const st = moveStatus(r, initialState(r.def), 0, 1);
  assert.ok(!st.ok && st.reason === 'value-edge');
  const ok = compile(level(2, 1, [2, 2], { valueEdges: [[0, 1, 2]] }));
  assert.equal(moveStatus(ok, initialState(ok.def), 1, 0).ok, true);
});
test('ember seams of one colour share a single spark', () => {
  // 2 2 / 4 4 : seams (0-1) and (2-3) share colour 0
  const r = compile(
    level(2, 2, [2, 2, 4, 4], {
      onceEdges: [
        [0, 1, 0],
        [2, 3, 0],
      ],
    }),
  );
  const s = initialState(r.def);
  const a = applyMove(r, s, { from: 0, to: 1 })!;
  assert.equal(a.events.burnt, 0);
  const st = moveStatus(r, a.state, 2, 3);
  assert.ok(!st.ok && st.reason === 'burnt');
  assert.equal(moveStatus(r, a.state, 1, 3).ok, true); // other edges unaffected
});
test('stars are claimed only in order', () => {
  const r = compile(level(4, 1, [2, 2, 4, 8], { stars: [1, 2] }));
  const s = initialState(r.def);
  const a = applyMove(r, s, { from: 0, to: 1 })!;
  assert.equal(a.events.star, 0);
  const b = applyMove(r, a.state, { from: 1, to: 2 })!;
  assert.equal(b.events.star, 1);
  const r2 = compile(level(4, 1, [2, 2, 4, 8], { stars: [2, 1] }));
  const early = applyMove(r2, initialState(r2.def), { from: 0, to: 1 })!;
  assert.equal(early.events.star, -1, 'landing on star 2 early claims nothing');
  assert.equal(solve(r2, initialState(r2.def)).status, 'dead');
});
test('arithmetic prune never discards a solvable state (120 levels, exhaustive)', () => {
  let checked = 0;
  for (let id = 1; id <= LEVEL_COUNT; id += 8) {
    const def = getPuzzle(id).def;
    const rules = compile(def);
    const a = analyze(rules, initialState(def), 30000);
    if (!a) continue;
    const seen = new Set<string>();
    const walk = (s: GameState) => {
      const k = stateKey(s);
      if (seen.has(k)) return;
      seen.add(k);
      checked++;
      if (strandedValue(s)) assert.equal(a.solv.get(k), false, `level ${id}: pruned a solvable state`);
      for (const m of legalMoves(rules, s)) walk(applyMove(rules, s, m)!.state);
    };
    walk(initialState(def));
  }
  assert.ok(checked > 5000);
});
test('solver agrees with exhaustive analysis on every reachable start (60 levels)', () => {
  for (let id = 5; id <= LEVEL_COUNT; id += 17) {
    const def = getPuzzle(id).def;
    const rules = compile(def);
    const a = analyze(rules, initialState(def), 30000)!;
    let s = initialState(def);
    for (let step = 0; step < 4; step++) {
      const moves = legalMoves(rules, s);
      if (!moves.length) break;
      for (const m of moves) {
        const ns = applyMove(rules, s, m)!.state;
        const want = a.solv.get(stateKey(ns)) ? 'solved' : 'dead';
        assert.equal(solve(rules, ns).status, want, `level ${id}`);
      }
      s = applyMove(rules, s, moves[(id + step) % moves.length])!.state;
    }
  }
});

console.log('\nsymmetry');
test('all eight symmetries share one canonical key and stay solvable', () => {
  for (const id of [3, 150, 250, 350, 450, 550, 650, 750, 850, 950, 1000]) {
    const def = getPuzzle(id).def;
    const key = canonicalKey(def);
    for (let t = 0; t < 8; t++) {
      const d2 = transformLevel(def, t);
      assert.equal(canonicalKey(d2), key, `level ${id} transform ${t}`);
      assert.equal(solve(compile(d2), initialState(d2)).status, 'solved', `level ${id} transform ${t}`);
    }
  }
});
test('scaling every tile is treated as the same board', () => {
  const a = level(3, 1, [2, 2, 4]);
  const b = level(3, 1, [4, 2, 2].map((v) => v * 3).reverse());
  assert.notEqual(JSON.stringify(a), JSON.stringify(b));
  assert.equal(canonicalKey(a), canonicalKey(level(3, 1, [6, 6, 12])));
  assert.equal(canonicalKey(a), canonicalKey(level(3, 1, [4, 2, 2])));
});

console.log('\nhint timer');
test('45 s default before ten first-time clears', () => {
  assert.equal(hintThresholdSec([], 0), 45);
  assert.equal(hintThresholdSec(new Array(9).fill(5), 9), 45);
});
test('average of the last ten first-time clears after the tenth', () => {
  assert.equal(hintThresholdSec([40, 40, 40, 40, 40, 44, 44, 44, 44, 44], 10), 42);
  assert.equal(hintThresholdSec([1, 1, 1, ...new Array(10).fill(50)], 13), 50, 'only the last ten count');
  assert.equal(hintThresholdSec(new Array(10).fill(41.5), 10), 42, 'rounds to the nearest second');
  assert.equal(hintThresholdSec(new Array(10).fill(41.4), 10), 41);
});
test('clamped to 30 s and 60 s', () => {
  assert.equal(hintThresholdSec(new Array(10).fill(4), 10), 30);
  assert.equal(hintThresholdSec(new Array(10).fill(29.6), 10), 30);
  assert.equal(hintThresholdSec(new Array(10).fill(300), 10), 60);
  assert.equal(hintThresholdSec(new Array(10).fill(60.4), 10), 60);
});
test('countdown label maths', () => {
  assert.equal(hintRemainingSec(0, 45), 45);
  assert.equal(hintRemainingSec(12100, 45), 33);
  assert.equal(hintRemainingSec(44999, 45), 1);
  assert.equal(hintRemainingSec(45000, 45), 0);
});

const clearWith = (store: GameStore, secs: number, opts: { hint?: boolean; restarts?: number } = {}) => {
  const s = store.getSnapshot().session!;
  if (opts.restarts) for (let i = 0; i < opts.restarts; i++) store.restart();
  store.advanceTime(secs * 1000);
  if (opts.hint) {
    store.advanceTime(70000);
    assert.equal(store.requestHint().kind, 'move');
  }
  for (const [from, to] of getPuzzle(s.puzzleId).sol) assert.ok(store.move(from, to), 'solution move rejected');
  assert.equal(store.getSnapshot().session!.cleared, true);
};

console.log('\nstore: play, hints, persistence');
test('hint locks for 45 s of active play, then stays unlocked', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(1);
  assert.equal(store.getSnapshot().session!.hintThresholdSec, 45);
  assert.deepEqual(store.requestHint(), { kind: 'locked', remainingSec: 45 });
  assert.equal(store.advanceTime(44000), false);
  assert.deepEqual(store.requestHint(), { kind: 'locked', remainingSec: 1 });
  assert.equal(store.advanceTime(999), false);
  assert.equal(store.advanceTime(1), true, 'unlocks exactly at the threshold');
  const h = store.requestHint();
  assert.equal(h.kind, 'move');
  assert.equal(store.requestHint().kind, 'move', 'hints are unlimited once unlocked');
});
test('hinted move is legal and lies on a clear path', () => {
  const store = new GameStore(new MemoryStorage());
  store.debugUnlockAll();
  for (const lv of [2, 137, 266, 381, 444, 512, 690, 733, 877, 964, 1000]) {
    store.openLevel(lv);
    store.advanceTime(61000);
    for (let guard = 0; guard < 40 && !store.getSnapshot().session!.cleared; guard++) {
      const h = store.requestHint();
      assert.equal(h.kind, 'move', `level ${lv}`);
      if (h.kind !== 'move') break;
      assert.ok(h.reason.length > 8 && h.reason.length < 90, 'reason is one short line');
      assert.ok(store.move(h.move.from, h.move.to), `level ${lv}: hinted move was illegal`);
    }
    assert.equal(store.getSnapshot().session!.cleared, true, `level ${lv} not cleared by following hints`);
  }
});
test('dead board is explained immediately, even while the hint is locked', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(1);
  clearWith(store, 3);
  store.openLevel(2);
  assert.ok(store.move(1, 0)); // strands the 4s
  const h = store.requestHint();
  assert.equal(h.kind, 'dead');
  assert.equal(store.isDead(), true);
  assert.equal(store.undo(), true);
  assert.equal(store.isDead(), false);
  assert.equal(store.requestHint().kind, 'locked');
});
test('undo and restart keep earned time and the unlocked hint', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(1);
  clearWith(store, 3);
  store.openLevel(2);
  store.advanceTime(20000);
  store.move(0, 1);
  store.undo();
  assert.equal(store.getSnapshot().session!.elapsedMs, 20000);
  store.restart();
  assert.equal(store.getSnapshot().session!.elapsedMs, 20000);
  assert.equal(store.getSnapshot().session!.restarts, 1);
  store.advanceTime(25000);
  assert.equal(store.getSnapshot().session!.hintUnlocked, true);
  store.move(0, 1);
  store.undo();
  store.restart();
  assert.equal(store.getSnapshot().session!.hintUnlocked, true);
  assert.equal(store.undo(), false, 'repeated undo on an empty stack is a no-op');
  assert.equal(store.undo(), false);
});
test('time, board, undo stack and hint state survive a reload', () => {
  const mem = new MemoryStorage();
  const a = new GameStore(mem);
  a.openLevel(1);
  clearWith(a, 3);
  a.openLevel(2);
  a.advanceTime(31500);
  a.move(0, 1);
  a.advanceTime(700); // sub-second progress, not yet written by the tick
  a.flush(); // what the page does on visibilitychange / pagehide
  const b = new GameStore(mem);
  const s = b.getSnapshot().session!;
  assert.equal(b.getSnapshot().data.screen, 'game');
  assert.equal(s.level, 2);
  assert.deepEqual(s.state.vals, [0, 4, 4]);
  assert.equal(s.undo.length, 1);
  assert.equal(s.elapsedMs, 32200);
  assert.equal(s.hintThresholdSec, 45);
  assert.equal(b.advanceTime(12799), false);
  assert.equal(b.advanceTime(1), true, 'the clock resumes from the saved time');
  const c = new GameStore(mem);
  assert.equal(c.getSnapshot().session!.hintUnlocked, true);
});
test('time only moves when the page reports active play (backgrounding adds nothing)', () => {
  const mem = new MemoryStorage();
  const a = new GameStore(mem);
  a.openLevel(1);
  a.advanceTime(10000);
  a.flush();
  // tab hidden / menu open: the UI simply stops calling advanceTime
  const later = new GameStore(mem);
  assert.equal(later.getSnapshot().session!.elapsedMs, 10000);
  assert.equal(later.advanceTime(0), false);
  assert.equal(later.advanceTime(-500), false);
  assert.equal(later.getSnapshot().session!.elapsedMs, 10000);
});
test('threshold switches after the tenth first-time clear and is fixed per puzzle', () => {
  const store = new GameStore(new MemoryStorage());
  for (let lv = 1; lv <= 10; lv++) {
    store.openLevel(lv);
    assert.equal(store.getSnapshot().session!.hintThresholdSec, 45, `level ${lv} still uses the default`);
    clearWith(store, 38);
  }
  store.openLevel(11);
  assert.equal(store.getSnapshot().session!.hintThresholdSec, 38);
  // replaying an old level does not count as a first-time clear
  store.openLevel(3);
  clearWith(store, 2);
  store.openLevel(11);
  assert.equal(store.getSnapshot().session!.hintThresholdSec, 38, 'kept for the puzzle already open');
  clearWith(store, 58);
  store.openLevel(12);
  assert.equal(store.getSnapshot().session!.hintThresholdSec, 40); // (9*38 + 58) / 10
});
test('fast players bottom out at 30 s, slow players top out at 60 s', () => {
  const fast = new GameStore(new MemoryStorage());
  const slow = new GameStore(new MemoryStorage());
  for (let lv = 1; lv <= 10; lv++) {
    fast.openLevel(lv);
    clearWith(fast, 6);
    slow.openLevel(lv);
    clearWith(slow, 140);
  }
  fast.openLevel(11);
  slow.openLevel(11);
  assert.equal(fast.getSnapshot().session!.hintThresholdSec, 30);
  assert.equal(slow.getSnapshot().session!.hintThresholdSec, 60);
  assert.equal(fast.advanceTime(29999), false);
  assert.equal(fast.advanceTime(1), true);
  assert.equal(slow.advanceTime(59999), false);
  assert.equal(slow.advanceTime(1), true);
});
test('progress never depends on hints; locked levels stay locked', () => {
  const store = new GameStore(new MemoryStorage());
  assert.equal(store.openLevel(2), false);
  store.openLevel(1);
  clearWith(store, 4, { hint: true });
  assert.equal(store.isUnlocked(2), true);
  assert.equal(store.isUnlocked(3), false);
  assert.equal(store.getSnapshot().justUnlocked, 2);
  assert.equal(store.openLevel(2), true);
});
test('par needs a clean run; moves made count even when undone', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(1);
  clearWith(store, 2);
  store.openLevel(2);
  store.move(1, 0);
  store.undo();
  store.move(0, 1);
  store.move(1, 2);
  assert.equal(store.getSnapshot().data.completed[2].par, false);
  store.restart(); // replay after clear
  store.move(0, 1);
  store.move(1, 2);
  assert.equal(store.getSnapshot().data.completed[2].par, true);
});
test('corrupt or foreign save data falls back to a clean start', () => {
  const mem = new MemoryStorage();
  mem.setItem(SAVE_KEY, '{not json');
  const clean = new GameStore(mem);
  assert.equal(Object.keys(clean.getSnapshot().data.completed).length, 0);
  assert.equal(clean.isUnlocked(1), true);
  assert.equal(clean.isUnlocked(2), false);
  mem.setItem(SAVE_KEY, JSON.stringify({ v: 1, active: 5, screen: 'game', sessions: { 5: { level: 5 } }, unlocked: 9 }));
  const s = new GameStore(mem).getSnapshot();
  assert.equal(s.session, null);
  assert.equal(s.data.screen, 'map');
});

console.log('\nadaptive ordering');
const rec = (ratio: number, restarts = 0, hints = 0): PerfRecord => ({ level: 0, ratio, restarts, hints });
test('one slow solve is treated as normal', () => {
  assert.equal(moodFrom([rec(0.8), rec(0.9), rec(3.5)]), 'neutral');
  assert.equal(moodFrom([rec(3.5)]), 'neutral');
});
test('two struggles in the last three ask for a gentler puzzle', () => {
  assert.equal(moodFrom([rec(0.5), rec(2.4), rec(0.9, 0, 1)]), 'gentle');
  assert.equal(moodFrom([rec(0.5), rec(1.0, 2), rec(2.0)]), 'gentle');
});
test('three comfortable clears in a row ask for a tougher puzzle', () => {
  assert.equal(moodFrom([rec(2.5), rec(0.6), rec(0.9), rec(1.0)]), 'tough');
  assert.equal(moodFrom([rec(0.6), rec(0.9)]), 'neutral', 'needs three');
  assert.equal(moodFrom([rec(0.6), rec(0.9), rec(0.7, 1)]), 'neutral', 'a restart is not comfortable');
  assert.equal(moodFrom([rec(0.6), rec(0.9), rec(0.7, 0, 1)]), 'neutral', 'a hint is not comfortable');
});
test('fixed slots never move and assignment is stable', () => {
  const a: Record<number, number> = {};
  for (const lv of [1, 2, 3, 25, 50, 75, 100, 101, 102, 103, 901, 1000]) {
    assert.equal(assignPuzzle(lv, a, puzzleMetas, 'tough'), lv);
    assert.equal(assignPuzzle(lv, a, puzzleMetas, 'gentle'), lv);
  }
  const first = assignPuzzle(14, a, puzzleMetas, 'gentle');
  a[14] = first;
  assert.equal(assignPuzzle(14, a, puzzleMetas, 'tough'), first, 'an opened level keeps its puzzle');
});

type Profile = 'struggling' | 'fast' | 'steady';
function playCampaign(profile: Profile, mem: MemoryStorage, upTo = LEVEL_COUNT): GameStore {
  const store = new GameStore(mem);
  for (let lv = 1; lv <= upTo; lv++) {
    assert.equal(store.openLevel(lv), true, `level ${lv} should be unlocked`);
    const s = store.getSnapshot().session!;
    if (profile === 'struggling') clearWith(store, s.expect * 2.6, { hint: lv % 2 === 0, restarts: 2 });
    else if (profile === 'fast') clearWith(store, s.expect * 0.45);
    else clearWith(store, s.expect * 1.3);
    store.goto('map');
  }
  return store;
}
const orders: Partial<Record<Profile, Record<number, number>>> = {};
for (const profile of ['struggling', 'fast', 'steady'] as Profile[]) {
  test(`${profile} player is dealt all 1,000 puzzles exactly once`, () => {
    const mem = new MemoryStorage();
    const store = playCampaign(profile, mem);
    const a = store.debugAssignments();
    orders[profile] = a;
    const ids = Object.values(a);
    assert.equal(ids.length, LEVEL_COUNT);
    assert.equal(new Set(ids).size, LEVEL_COUNT, 'a puzzle was dealt twice');
    for (let lv = 1; lv <= LEVEL_COUNT; lv++) {
      assert.ok(groupLevels(lv).includes(a[lv]), `level ${lv} drew from outside its group`);
      if (kindOfSlot(lv) !== 'normal') assert.equal(a[lv], lv, `fixed level ${lv} moved`);
    }
    assert.equal(Object.keys(store.getSnapshot().data.completed).length, LEVEL_COUNT);
    // the order survives a reload
    const again = new GameStore(mem);
    assert.deepEqual(again.debugAssignments(), a);
  });
}
test('struggling and fast players get different upcoming orders', () => {
  const s = orders.struggling!;
  const f = orders.fast!;
  const n = orders.steady!;
  let diff = 0;
  let steadyCanonical = 0;
  for (let lv = 1; lv <= LEVEL_COUNT; lv++) {
    if (s[lv] !== f[lv]) diff++;
    if (n[lv] === lv) steadyCanonical++;
  }
  assert.ok(diff > 400, `only ${diff} levels differ`);
  assert.equal(steadyCanonical, LEVEL_COUNT, 'a steady player follows the designed order');
  // within a group: the struggling player meets easier puzzles first, the fast player harder ones
  let gentleFirst = 0;
  let toughFirst = 0;
  let groups = 0;
  for (let g = 1; g < 100; g++) {
    const free = groupLevels(g * 10 + 1).filter((l) => kindOfSlot(l) === 'normal');
    if (free.length < 8) continue;
    groups++;
    const half = Math.floor(free.length / 2);
    const mean = (o: Record<number, number>, ls: number[]) =>
      ls.reduce((t, l) => t + puzzleMetas[o[l] - 1].score, 0) / ls.length;
    if (mean(s, free.slice(0, half)) < mean(s, free.slice(half))) gentleFirst++;
    if (mean(f, free.slice(0, half)) > mean(f, free.slice(half))) toughFirst++;
  }
  assert.ok(gentleFirst > groups * 0.9, `gentle-first in ${gentleFirst}/${groups} groups`);
  assert.ok(toughFirst > groups * 0.6, `tough-first in ${toughFirst}/${groups} groups`);
  console.log(
    `      ${diff} of 1000 slots differ; easier-first for the struggling player in ${gentleFirst}/${groups} groups, harder-first for the fast player in ${toughFirst}/${groups}`,
  );
});
test('a level opened mid-campaign keeps its puzzle after reload and replay', () => {
  const mem = new MemoryStorage();
  const store = playCampaign('fast', mem, 46);
  store.openLevel(47);
  const id = store.getSnapshot().session!.puzzleId;
  const re = new GameStore(mem);
  assert.equal(re.getSnapshot().session!.puzzleId, id);
  re.goto('map');
  re.openLevel(47);
  assert.equal(re.getSnapshot().session!.puzzleId, id);
  clearWith(re, 5);
  re.restart();
  assert.equal(re.getSnapshot().session!.puzzleId, id, 'replay uses the same puzzle');
});

console.log('\nindependent worlds');
const FIRSTS = [1, 101, 201, 301, 401, 501, 601, 701, 801, 901];
const clearRun = (store: GameStore, from: number, to: number, secs = 3) => {
  for (let lv = from; lv <= to; lv++) {
    assert.equal(store.openLevel(lv), true, `level ${lv} should be open`);
    clearWith(store, secs);
  }
};

test('progress helpers: frontiers, counts and world edges', () => {
  assert.equal(firstLevelOf(0), 1);
  assert.equal(lastLevelOf(0), 100);
  assert.equal(firstLevelOf(9), 901);
  assert.equal(lastLevelOf(9), 1000);
  assert.equal(isLastOfWorld(100), true);
  assert.equal(isLastOfWorld(1000), true);
  assert.equal(isLastOfWorld(99), false);
  assert.equal(isLastOfWorld(101), false);
  const done = { 1: 1, 2: 1, 3: 1, 501: 1 };
  assert.equal(worldCleared(done, 0), 3);
  assert.equal(worldCleared(done, 5), 1);
  assert.equal(worldCleared(done, 1), 0);
  assert.equal(totalCleared(done), 4);
  assert.equal(worldFrontier(done, 0), 4);
  assert.equal(worldFrontier(done, 5), 502);
  assert.equal(worldFrontier(done, 9), 901);
  assert.equal(isLevelOpen(done, 4), true);
  assert.equal(isLevelOpen(done, 5), false);
  assert.equal(isLevelOpen(done, 502), true);
  assert.equal(isLevelOpen(done, 601), true, 'every world starts open');
  assert.equal(isLevelOpen(done, 602), false);
  assert.equal(isLevelOpen(done, 0), false);
  assert.equal(isLevelOpen(done, 1001), false);
  assert.equal(isLevelOpen(done, 2.5), false);
  assert.equal(isLevelOpen(done, 777, { allOpen: true }), true, 'debug override');
  assert.equal(isLevelOpen(done, 3), true, 'a cleared level is always open for replay');
  assert.equal(isLevelOpen({ 137: 1 }, 137), true, 'even when the level before it is not cleared');
  assert.equal(isLevelOpen({ 137: 1 }, 138), true);
  assert.equal(isLevelOpen({ 137: 1 }, 139), false);
  assert.equal(isLevelOpen({}, 9, { floor: 9 }), true, 'nothing an old save had open is locked');
  assert.equal(isLevelOpen({}, 10, { floor: 9 }), false);
  assert.equal(isLevelOpen({}, 10, { floor: 5000 }), false, 'a nonsense floor is ignored');
  assert.equal(continueTarget({}, null), null, 'nothing started');
  assert.equal(continueTarget({}, 701), 701, 'opened but not cleared');
  assert.equal(continueTarget(done, 501), 502, 'follows the world played last');
  assert.equal(continueTarget(done, null), 4, 'otherwise the unfinished world with most progress');
  assert.equal(continueTarget(done, 5000), 4, 'a nonsense value for last is ignored');
  assert.equal(isAtlasComplete(done), false);
  assert.equal(isWorldComplete(done, 0), false);
});

test('a fresh save opens the first level of every world and nothing else', () => {
  const store = new GameStore(new MemoryStorage());
  for (let lv = 1; lv <= LEVEL_COUNT; lv++) assert.equal(store.isUnlocked(lv), FIRSTS.includes(lv), `level ${lv}`);
  assert.equal(store.isUnlocked(0), false);
  assert.equal(store.isUnlocked(LEVEL_COUNT + 1), false);
  assert.equal(store.continueLevel(), null);
  for (const lv of FIRSTS) {
    assert.equal(store.openLevel(lv), true, `level ${lv}`);
    assert.equal(store.getSnapshot().data.mapWorld, (lv - 1) / 100);
    store.showWorlds();
  }
  assert.equal(store.openLevel(102), false);
  assert.equal(store.openLevel(1000), false);
});

test('a clear opens the next level of the same world only', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(601);
  clearWith(store, 5);
  assert.equal(store.getSnapshot().justUnlocked, 602);
  assert.equal(store.isUnlocked(602), true);
  assert.equal(store.isUnlocked(603), false);
  assert.equal(store.isUnlocked(2), false, 'world 1 is untouched');
  assert.equal(store.isUnlocked(702), false);
  clearRun(store, 301, 302);
  assert.equal(store.isUnlocked(303), true);
  assert.equal(store.isUnlocked(603), false, 'worlds do not advance each other');
  assert.equal(store.continueLevel(), 303, 'continue follows the world played last');
  store.openLevel(601); // replay
  assert.equal(store.getSnapshot().justUnlocked, null, 'opening a level moves on from the last unlock');
  clearWith(store, 5);
  assert.equal(store.getSnapshot().justUnlocked, null, 'a replay unlocks nothing new');
  assert.equal(store.continueLevel(), 602);
  assert.equal(Object.keys(store.getSnapshot().data.completed).length, 3);
});

test('finishing a world reports the world, opens nothing elsewhere, and is not the finale', () => {
  const store = new GameStore(new MemoryStorage());
  clearRun(store, 201, 299);
  assert.equal(store.getSnapshot().justUnlocked, 300);
  assert.equal(store.getSnapshot().justFinishedWorld, null);
  clearRun(store, 300, 300);
  const snap = store.getSnapshot();
  assert.equal(snap.justUnlocked, null, 'there is no level after the last of a world');
  assert.equal(snap.justFinishedWorld, 2);
  assert.equal(isWorldComplete(snap.data.completed, 2), true);
  assert.equal(worldFrontier(snap.data.completed, 2), null);
  assert.equal(store.isUnlocked(301), true);
  assert.equal(store.isUnlocked(302), false);
  assert.equal(store.isUnlocked(2), false);
  assert.equal(isAtlasComplete(snap.data.completed), false);
  assert.equal(store.continueLevel(), null, 'nothing else is in progress');
  store.showWorlds();
  assert.equal(store.getSnapshot().justFinishedWorld, 2, 'kept for the atlas animation');
  store.clearJustUnlocked();
  assert.equal(store.getSnapshot().justFinishedWorld, null);
  clearRun(store, 1, 2);
  store.openLevel(300); // replay in the finished world
  clearWith(store, 3);
  assert.equal(store.getSnapshot().justFinishedWorld, null, 'a replay does not finish the world again');
  assert.equal(store.continueLevel(), 3, 'falls back to the unfinished world with progress');
});

test('a save from the single-chain build loads with the same levels open', () => {
  // build a save the way the old build left it: one frontier, none of the newer fields
  const seed = new MemoryStorage();
  const before = new GameStore(seed);
  clearRun(before, 1, 27);
  before.openLevel(28);
  const first = getPuzzle(before.getSnapshot().session!.puzzleId).sol[0];
  assert.ok(before.move(first[0], first[1]));
  before.advanceTime(7000);
  before.flush();
  const old = JSON.parse(seed.getItem(SAVE_KEY)!);
  for (const k of ['last', 'seenRules', 'mapView', 'clock', 'allOpen']) delete old[k];
  for (const s of Object.values(old.sessions) as { seq?: number }[]) delete s.seq;
  old.unlocked = 28;
  old.seenWorlds = [0];
  const mem = new MemoryStorage();
  mem.setItem(SAVE_KEY, JSON.stringify(old));

  const store = new GameStore(mem);
  const snap = store.getSnapshot();
  assert.equal(Object.keys(snap.data.completed).length, 27);
  for (let lv = 1; lv <= 28; lv++) assert.equal(store.isUnlocked(lv), true, `level ${lv}`);
  assert.equal(store.isUnlocked(29), false);
  for (const lv of FIRSTS) assert.equal(store.isUnlocked(lv), true, `first level ${lv} is now open too`);
  assert.equal(store.isUnlocked(102), false);
  assert.equal(snap.data.screen, 'game');
  assert.equal(snap.session!.level, 28);
  assert.equal(snap.session!.moves, 1);
  assert.equal(snap.session!.elapsedMs, 7000);
  assert.equal(snap.data.last, 28);
  assert.equal(store.continueLevel(), 28);
  assert.equal(snap.data.mapView, 'worlds');
  assert.ok(snap.data.seenRules.includes('goal'), 'rules on boards already cleared count as met');
  assert.equal(snap.data.unlocked, 28, 'the legacy field is carried through for the old build');
  store.showWorlds();
  assert.equal(JSON.parse(mem.getItem(SAVE_KEY)!).unlocked, 28);
  // and the old save keeps working as the player moves on and into another world
  for (const [from, to] of getPuzzle(snap.session!.puzzleId).sol.slice(1)) assert.ok(store.move(from, to));
  assert.equal(store.getSnapshot().session!.cleared, true, 'the board in progress can be finished');
  assert.equal(store.getSnapshot().justUnlocked, 29);
  assert.equal(store.isUnlocked(29), true);
  clearRun(store, 501, 502);
  assert.equal(store.isUnlocked(503), true);
});

test('a save with no progress at all still gets a sensible start', () => {
  const mem = new MemoryStorage();
  mem.setItem(
    SAVE_KEY,
    JSON.stringify({ v: 1, unlocked: 1, completed: {}, sessions: {}, screen: 'map', mapWorld: 99, seenWorlds: 'x' }),
  );
  const store = new GameStore(mem);
  const d = store.getSnapshot().data;
  assert.equal(d.last, null);
  assert.deepEqual(d.seenRules, []);
  assert.deepEqual(d.seenWorlds, []);
  assert.equal(d.mapWorld, 9);
  assert.equal(d.mapView, 'worlds');
  assert.equal(store.continueLevel(), null);
  assert.equal(store.isUnlocked(901), true);
  assert.equal(store.isUnlocked(2), false);
});

test('unfinished boards in all ten worlds survive navigation and a reload', () => {
  const mem = new MemoryStorage();
  const store = new GameStore(mem);
  const boards: Record<number, { vals: string; moves: number }> = {};
  for (const lv of FIRSTS) {
    assert.equal(store.openLevel(lv), true);
    const sol = getPuzzle(store.getSnapshot().session!.puzzleId).sol;
    if (sol.length > 1) assert.ok(store.move(sol[0][0], sol[0][1])); // never the winning move
    store.advanceTime(4000 + lv);
    const s = store.getSnapshot().session!;
    assert.equal(s.cleared, false);
    boards[lv] = { vals: s.state.vals.join(','), moves: s.moves };
    store.showWorlds();
  }
  const check = (st: GameStore, when: string) => {
    for (const lv of FIRSTS) {
      const s = st.getSnapshot().data.sessions[lv];
      assert.ok(s, `the board in world ${(lv - 1) / 100 + 1} was dropped ${when}`);
      assert.equal(s.state.vals.join(','), boards[lv].vals);
      assert.equal(s.moves, boards[lv].moves);
      assert.equal(s.elapsedMs, 4000 + lv);
    }
  };
  check(store, 'after visiting every world');
  store.goto('home');
  store.showWorld(4);
  store.showWorlds();
  check(store, 'after moving around the atlas');
  const again = new GameStore(mem);
  check(again, 'after a reload');
  assert.equal(again.openLevel(501), true);
  assert.equal(again.getSnapshot().session!.elapsedMs, 4501, 'resumes, does not restart');
  assert.equal(again.getSnapshot().session!.undo.length, boards[501].moves);
});

test('a board in progress on an uncleared level is never dropped; only spare replays are', () => {
  const store = new GameStore(new MemoryStorage());
  // one first-time board per world, opened first, so they are the oldest sessions there are
  for (const lv of FIRSTS) {
    store.openLevel(lv);
    const sol = getPuzzle(store.getSnapshot().session!.puzzleId).sol;
    if (sol.length > 1) store.move(sol[0][0], sol[0][1]);
    store.showWorlds();
  }
  // then clear a run of levels and leave more unfinished replays lying around than are kept
  store.openLevel(1);
  clearWith(store, 3);
  clearRun(store, 2, MAX_REPLAY_SESSIONS + 4);
  store.openLevel(MAX_REPLAY_SESSIONS + 5); // Paper Garden's own next board, left unfinished
  store.showWorld(0);
  const replays = Array.from({ length: MAX_REPLAY_SESSIONS + 3 }, (_, i) => i + 1);
  for (const lv of replays) {
    store.openLevel(lv);
    store.showWorld(0);
  }
  let kept = Object.keys(store.getSnapshot().data.sessions).map(Number);
  for (const lv of FIRSTS.slice(1)) assert.ok(kept.includes(lv), `first-time board ${lv} must survive any number of replays`);
  assert.ok(kept.includes(MAX_REPLAY_SESSIONS + 5), 'and so must the frontier board of the world being replayed');
  const keptReplays = kept.filter((lv) => replays.includes(lv));
  assert.deepEqual(keptReplays.sort((a, b) => a - b), replays.slice(-MAX_REPLAY_SESSIONS), 'the most recent replays are kept');
  // touching an old replay makes it recent again
  store.openLevel(replays[3]);
  store.showWorld(0);
  store.openLevel(replays[0]);
  store.showWorld(0);
  kept = Object.keys(store.getSnapshot().data.sessions).map(Number);
  assert.ok(kept.includes(replays[3]) && kept.includes(replays[0]));
  assert.equal(kept.filter((lv) => replays.includes(lv)).length, MAX_REPLAY_SESSIONS);
  assert.ok(MAX_FIRST_TIME_SESSIONS >= 10, 'room for a first-time board in every world');
});

test('rules are introduced once, wherever the player first meets them', () => {
  const mem = new MemoryStorage();
  const store = new GameStore(mem);
  assert.deepEqual(store.getSnapshot().data.seenRules, []);
  store.debugUnlockAll();
  // level 425 is a fixed Frost Archive milestone that also has a goal ring: rules a newcomer has not met
  assert.ok(getPuzzle(425).def.goal >= 0 && getPuzzle(425).def.frozen.length > 0);
  store.openLevel(425);
  const def = store.getSnapshot().session!.def;
  const all = store.unseenRules(def);
  assert.ok(all.includes('frost') && all.includes('goal'), all.join());
  store.markWorldSeen(4); // the Frost Archive rule card teaches frost, and only frost
  const rest = all.filter((k) => k !== 'frost');
  assert.deepEqual(store.unseenRules(def), rest);
  assert.deepEqual(store.getSnapshot().data.seenWorlds, [4]);
  store.markRulesSeen(rest);
  store.markRulesSeen(rest);
  assert.deepEqual(store.unseenRules(def), []);
  const met = store.getSnapshot().data.seenRules;
  assert.deepEqual(met.slice().sort(), all.slice().sort(), 'each rule is recorded once');
  assert.deepEqual(new GameStore(mem).getSnapshot().data.seenRules.slice().sort(), all.slice().sort());
  store.markWorldSeen(9); // Atlas Summit has no rule of its own
  assert.deepEqual(store.getSnapshot().data.seenRules, met);
  // a world card read before rule tracking existed still counts for that world's rule
  const legacy = new MemoryStorage();
  legacy.setItem(SAVE_KEY, JSON.stringify({ v: 1, completed: {}, sessions: {}, seenWorlds: [6] }));
  assert.deepEqual(new GameStore(legacy).getSnapshot().data.seenRules, ['magnet']);
});

test('each world keeps its own record of how the player is doing', () => {
  const store = new GameStore(new MemoryStorage());
  const easy = (lv: number) => {
    store.openLevel(lv);
    clearWith(store, store.getSnapshot().session!.expect * 0.4);
  };
  const hard = (lv: number) => {
    store.openLevel(lv);
    clearWith(store, store.getSnapshot().session!.expect * 3, { hint: true });
  };
  for (let lv = 701; lv <= 706; lv++) hard(lv); // struggling in Ember Vault
  assert.equal(store.mood(7), 'gentle');
  assert.equal(store.mood(0), 'neutral', 'no record yet in Paper Garden');
  for (let lv = 1; lv <= 6; lv++) easy(lv); // then breezing through Paper Garden
  assert.equal(store.mood(0), 'tough');
  assert.equal(store.mood(7), 'gentle', 'easy clears elsewhere do not cancel a struggle here');
  // Ember Vault is still eased: the next level there gets the easiest board left in its group
  const dealt = new Set(Object.entries(store.debugAssignments()).filter(([l]) => +l > 700).map(([, id]) => id));
  const left = groupLevels(707).filter((l) => kindOfSlot(l) === 'normal' && !dealt.has(l));
  const easiest = left.slice().sort((a, b) => puzzleMetas[a - 1].score - puzzleMetas[b - 1].score || a - b)[0];
  store.openLevel(707);
  assert.equal(store.getSnapshot().session!.puzzleId, easiest);
  // five records per world, not five in all
  const perWorld = (w: number) => store.getSnapshot().data.history.filter((r) => Math.floor((r.level - 1) / 100) === w).length;
  assert.equal(perWorld(7), 5);
  assert.equal(perWorld(0), 5);
  assert.equal(store.getSnapshot().data.history.length, 10);
  assert.deepEqual(
    store.getSnapshot().data.history.filter((r) => r.level > 700).map((r) => r.level),
    [702, 703, 704, 705, 706],
    'oldest first within a world',
  );
});

test('the first ten levels of a world follow the designed order unless the player is struggling', () => {
  const store = new GameStore(new MemoryStorage());
  for (let lv = 501; lv <= 503; lv++) {
    store.openLevel(lv);
    clearWith(store, store.getSnapshot().session!.expect * 0.4);
  }
  assert.equal(store.mood(5), 'tough', 'three comfortable clears of the teaching boards');
  assert.equal(store.moodFor(504), 'neutral', 'but that does not harden the opening of the world');
  assert.equal(store.moodFor(510), 'neutral');
  assert.equal(store.moodFor(511), 'tough', 'from the eleventh level it does');
  store.openLevel(504);
  assert.equal(store.getSnapshot().session!.puzzleId, 504, 'dealt in its designed slot');
  assert.equal(store.moodFor(4), 'neutral', 'and another world starts from a clean record');
  // "gentle" still reaches the opening levels
  const slow = new GameStore(new MemoryStorage());
  for (let lv = 701; lv <= 703; lv++) {
    slow.openLevel(lv);
    clearWith(slow, slow.getSnapshot().session!.expect * 3, { hint: true });
  }
  assert.equal(slow.moodFor(704), 'gentle');
  slow.openLevel(704);
  const pool = groupLevels(704).filter((l) => kindOfSlot(l) === 'normal');
  const easiest = pool.slice().sort((a, b) => puzzleMetas[a - 1].score - puzzleMetas[b - 1].score || a - b)[0];
  assert.equal(slow.getSnapshot().session!.puzzleId, easiest);
});

test('old saves keep everything they could open, and cleared levels can always be replayed', () => {
  // a save that used the debug unlock in the old build: counter at 1000, one stray clear
  const debug = new MemoryStorage();
  debug.setItem(
    SAVE_KEY,
    JSON.stringify({ v: 1, unlocked: 1000, completed: { 137: { moves: 6, par: true, timeMs: 9000 } }, sessions: {}, screen: 'map' }),
  );
  const a = new GameStore(debug);
  for (const lv of [2, 137, 138, 266, 999, 1000]) assert.equal(a.isUnlocked(lv), true, `level ${lv} was open before`);
  a.openLevel(137);
  clearWith(a, 3);
  assert.equal(a.getSnapshot().justUnlocked, null, 'a level that was already open is not announced as new');
  assert.equal(a.restart(), true, 'replay after the clear works');
  assert.equal(a.getSnapshot().session!.level, 137);
  // a bare counter with no clears
  const bare = new MemoryStorage();
  bare.setItem(SAVE_KEY, JSON.stringify({ v: 1, unlocked: 9, completed: {}, sessions: {} }));
  const b = new GameStore(bare);
  for (let lv = 1; lv <= 9; lv++) assert.equal(b.isUnlocked(lv), true);
  assert.equal(b.isUnlocked(10), false);
  assert.equal(b.continueLevel(), 1, 'Continue still has somewhere to go');
  // a save sitting exactly on a world boundary continues into the next world, as it did
  const edge = new MemoryStorage();
  const completed: Record<number, unknown> = {};
  for (let lv = 1; lv <= 100; lv++) completed[lv] = { moves: 3, par: false, timeMs: 5000 };
  edge.setItem(SAVE_KEY, JSON.stringify({ v: 1, unlocked: 101, completed, sessions: {}, seenWorlds: [0] }));
  const c = new GameStore(edge);
  assert.equal(c.getSnapshot().data.last, 101);
  assert.equal(c.continueLevel(), 101);
  assert.equal(c.isUnlocked(102), false);
  // a stray clear without the level before it stays replayable under the new rule alone
  const stray = new MemoryStorage();
  stray.setItem(SAVE_KEY, JSON.stringify({ v: 1, completed: { 450: { moves: 9, par: false, timeMs: 1 } }, sessions: {} }));
  const d = new GameStore(stray);
  assert.equal(d.isUnlocked(450), true);
  assert.equal(d.isUnlocked(451), true);
  assert.equal(d.isUnlocked(449), false);
});

test('the finale screen cannot be reached before the atlas is complete', () => {
  const store = new GameStore(new MemoryStorage());
  clearRun(store, 901, 1000);
  store.goto('finale');
  assert.equal(store.getSnapshot().data.screen, 'map', 'clearing level 1000 first does not open it');
});

const roundRobin: number[] = [];
for (let s = 0; s < 100; s++) for (let w = 0; w < 10; w++) roundRobin.push(w * 100 + s + 1);
const summitFirst: number[] = [];
for (let w = 9; w >= 0; w--) for (let s = 0; s < 100; s++) summitFirst.push(w * 100 + s + 1);

function playInOrder(
  profile: Profile,
  mem: MemoryStorage,
  order: number[],
  onClear?: (store: GameStore, n: number) => void,
): GameStore {
  const store = new GameStore(mem);
  order.forEach((lv, i) => {
    assert.equal(store.openLevel(lv), true, `level ${lv} should be open at step ${i}`);
    const s = store.getSnapshot().session!;
    if (profile === 'struggling') clearWith(store, s.expect * 2.6, { hint: lv % 2 === 0, restarts: 2 });
    else if (profile === 'fast') clearWith(store, s.expect * 0.45);
    else clearWith(store, s.expect * 1.3);
    onClear?.(store, i + 1);
    if (i % 3 === 0) store.showWorlds();
    else store.showWorld(Math.floor((lv - 1) / 100));
  });
  return store;
}
function assertFullDeal(store: GameStore, label: string): Record<number, number> {
  const a = store.debugAssignments();
  const ids = Object.values(a);
  assert.equal(ids.length, LEVEL_COUNT, `${label}: every level was dealt a puzzle`);
  assert.equal(new Set(ids).size, LEVEL_COUNT, `${label}: a puzzle was dealt twice`);
  for (let lv = 1; lv <= LEVEL_COUNT; lv++) {
    assert.ok(groupLevels(lv).includes(a[lv]), `${label}: level ${lv} drew from outside its group`);
    if (kindOfSlot(lv) !== 'normal') assert.equal(a[lv], lv, `${label}: fixed level ${lv} moved`);
  }
  assert.equal(totalCleared(store.getSnapshot().data.completed), LEVEL_COUNT);
  return a;
}

test('hopping between worlds after every level still deals all 1,000 puzzles exactly once', () => {
  for (const profile of ['fast', 'struggling'] as Profile[]) {
    const mem = new MemoryStorage();
    const store = playInOrder(profile, mem, roundRobin);
    const a = assertFullDeal(store, `${profile}, round robin`);
    assert.deepEqual(new GameStore(mem).debugAssignments(), a, 'the order survives a reload');
    assert.equal(isAtlasComplete(store.getSnapshot().data.completed), true);
  }
});

test('playing the worlds backwards works, and only the last clear completes the atlas', () => {
  let completeAt = -1;
  let afterSummit = false;
  const finaleMem = new MemoryStorage();
  const store = playInOrder('steady', finaleMem, summitFirst, (st, n) => {
    if (n === 100) {
      st.goto('finale');
      assert.equal(st.getSnapshot().data.screen, 'map', 'no finale while 900 boards remain');
    }
    const done = st.getSnapshot().data.completed;
    if (n === 100) {
      afterSummit = true;
      assert.equal(st.getSnapshot().justFinishedWorld, 9);
      assert.equal(isAtlasComplete(done), false, 'clearing level 1000 first is not the end of the campaign');
      assert.equal(totalCleared(done), 100);
    }
    if (completeAt < 0 && isAtlasComplete(done)) completeAt = n;
  });
  assert.equal(afterSummit, true);
  assert.equal(completeAt, LEVEL_COUNT, 'complete exactly at the thousandth clear');
  const a = assertFullDeal(store, 'steady, Summit first');
  for (let lv = 1; lv <= LEVEL_COUNT; lv++) assert.equal(a[lv], lv, 'a steady player still gets the designed order');
  assert.equal(store.continueLevel(), null);
  for (let w = 0; w < 10; w++) assert.equal(worldFrontier(store.getSnapshot().data.completed, w), null);
  // the finale opens now, is not replayed by a reload, and replays are not first-time clears
  store.goto('finale');
  assert.equal(store.getSnapshot().data.screen, 'finale');
  const reloaded = new GameStore(finaleMem);
  assert.equal(reloaded.getSnapshot().data.screen, 'map', 'a reload lands on the atlas, not back in the finale');
  assert.equal(reloaded.openLevel(500), true);
  assert.equal(reloaded.getSnapshot().session!.firstTime, false, 'a replay after completion must not look like the completing clear');
  reloaded.goto('finale');
  assert.equal(reloaded.getSnapshot().data.screen, 'finale', 'and the finale can be watched again');
});

console.log('\nsave hardening');
const sampleCompletion = { moves: 3, par: true, timeMs: 4000 };

test('one damaged board in a save costs only that board, never the cleared levels', () => {
  const mem = new MemoryStorage();
  const seed = new GameStore(mem);
  clearRun(seed, 1, 5);
  seed.openLevel(6);
  seed.flush();
  const save = JSON.parse(mem.getItem(SAVE_KEY)!);
  const good = save.sessions[6];
  save.sessions[101] = { ...good, level: 101, def: { w: 2, h: 2 } }; // no cells at all
  save.sessions[201] = { ...good, level: 201, def: { ...good.def, cells: 'oops' } }; // cells is not a list
  save.sessions[301] = { ...good, level: 301, def: { ...good.def, portals: undefined } }; // a rule list is missing
  save.sessions[401] = { ...good, level: 401, state: null };
  save.sessions[501] = 'not an object';
  save.sessions[7] = { ...good, level: 999 }; // filed under the wrong level
  mem.setItem(SAVE_KEY, JSON.stringify(save));

  const store = new GameStore(mem);
  const d = store.getSnapshot().data;
  assert.equal(Object.keys(d.completed).length, 5, 'cleared levels survive');
  const kept = Object.keys(d.sessions).map(Number);
  assert.ok(kept.includes(6), 'the sound board is kept');
  for (const lv of [7, 101, 201, 301, 401, 501]) assert.ok(!kept.includes(lv), `damaged board ${lv} is dropped`);
  assert.equal(store.getSnapshot().session!.level, 6);
  assert.equal(store.isUnlocked(6), true);
  for (const lv of [101, 201, 301, 401, 501]) assert.equal(store.openLevel(lv), true, `level ${lv} opens on a fresh board`);
});

test('an unknown screen name in a save falls back to the title screen', () => {
  const mem = new MemoryStorage();
  mem.setItem(SAVE_KEY, JSON.stringify({ v: 1, completed: { 1: sampleCompletion }, sessions: {}, screen: 'shop' }));
  const store = new GameStore(mem);
  assert.equal(store.getSnapshot().data.screen, 'home');
  assert.equal(Object.keys(store.getSnapshot().data.completed).length, 1);
});

console.log('\natlas animations play once');
test('the unlock and world-complete flags are used up by the screen that shows them', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(601);
  clearWith(store, 3);
  store.showWorld(6); // the world page plays the unlock animation for 602
  assert.equal(store.getSnapshot().justUnlocked, 602);
  store.showWorlds(); // left that page before its own timer cleared the flag
  assert.equal(store.getSnapshot().justUnlocked, null, 'it must not replay on a later visit');
  store.showWorld(6);
  assert.equal(store.getSnapshot().justUnlocked, null);

  clearRun(store, 602, 700);
  assert.equal(store.getSnapshot().justFinishedWorld, 6);
  store.showWorlds(); // the picker plays the stamp
  assert.equal(store.getSnapshot().justFinishedWorld, 6);
  store.showWorld(2); // tapped another world straight away
  assert.equal(store.getSnapshot().justFinishedWorld, null);
  store.showWorlds();
  assert.equal(store.getSnapshot().justFinishedWorld, null, 'the stamp does not drop a second time');
});

test('pressing Replay straight after a clear does not lose the pending animation', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(301);
  clearWith(store, 3);
  assert.equal(store.getSnapshot().justUnlocked, 302);
  assert.equal(store.restart(), true); // "Replay" on the clear sheet
  assert.equal(store.getSnapshot().session!.cleared, false);
  assert.equal(store.getSnapshot().justUnlocked, 302, 'the level it opened is still announced');
  store.showWorld(3);
  assert.equal(store.getSnapshot().justUnlocked, 302);
  store.openLevel(302); // moving on to the new level does use it up
  assert.equal(store.getSnapshot().justUnlocked, null);

  const b = new GameStore(new MemoryStorage());
  clearRun(b, 801, 900);
  assert.equal(b.getSnapshot().justFinishedWorld, 8);
  b.restart();
  assert.equal(b.getSnapshot().justFinishedWorld, 8, 'the same holds for a world that was just finished');
});

console.log('\nteaching follows the player');
const boardOf = (store: GameStore): BoardInfo => {
  const s = store.getSnapshot().session!;
  return { kind: s.kind, cleared: s.cleared, def: s.def, world: Math.floor((s.level - 1) / 100) };
};

test('the first board anyone plays is guided, whichever world it is in', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(701);
  let data = store.getSnapshot().data;
  assert.equal(isGuided(data, boardOf(store)), true);
  assert.equal(isNovice(data, boardOf(store)), true);
  assert.ok(store.guideMove(), 'there is a move to show');
  assert.deepEqual(introFor(data, boardOf(store)), { firstVisit: true, newRules: [], novice: true }, 'the world card covers its own rule');
  store.markWorldSeen(7);
  clearWith(store, 3);
  assert.equal(isGuided(store.getSnapshot().data, boardOf(store)), false, 'a cleared board is not guided');

  store.openLevel(702);
  data = store.getSnapshot().data;
  assert.equal(isGuided(data, boardOf(store)), false, 'after one clear the guide is gone');
  assert.equal(isNovice(data, boardOf(store)), false);
  assert.deepEqual(introFor(data, boardOf(store)), { firstVisit: false, newRules: [], novice: false });
  assert.equal(introNeeded(introFor(data, boardOf(store))), false);
});

test('tutorial levels are always guided and never show a new-rule list', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(1);
  assert.equal(isGuided(store.getSnapshot().data, boardOf(store)), true);
  assert.equal(isNovice(store.getSnapshot().data, boardOf(store)), false, 'the tutorial text does the teaching');
  clearRun(store, 1, 2);
  store.openLevel(3); // the goal-ring tutorial, opened without ever closing the world card
  const data = store.getSnapshot().data;
  assert.ok(!data.seenRules.includes('goal'));
  assert.equal(isGuided(data, boardOf(store)), true, 'guided even after earlier clears');
  assert.deepEqual(introFor(data, boardOf(store)).newRules, []);
});

test('a board that mixes in rules from unvisited worlds lists exactly the unmet ones', () => {
  const summit = new GameStore(new MemoryStorage());
  summit.openLevel(901); // coral and a one-way gear, and Atlas Summit has no rule of its own
  assert.deepEqual(introFor(summit.getSnapshot().data, boardOf(summit)), {
    firstVisit: true,
    newRules: ['block', 'oneWay'],
    novice: true,
  });
  summit.markRulesSeen(['oneWay']);
  assert.deepEqual(introFor(summit.getSnapshot().data, boardOf(summit)).newRules, ['block']);

  const frost = new GameStore(new MemoryStorage());
  frost.debugUnlockAll();
  frost.markWorldSeen(4);
  frost.openLevel(425); // frost (its home rule) plus goal ring and coral
  const intro = introFor(frost.getSnapshot().data, boardOf(frost));
  assert.equal(intro.firstVisit, false);
  assert.ok(intro.newRules.includes('goal') && !intro.newRules.includes('frost'));
  assert.equal(introNeeded(intro), true);
});

test('a guided board says so the moment it is lost; an ordinary board only when no merge is left', () => {
  const store = new GameStore(new MemoryStorage());
  store.openLevel(501);
  assert.equal(store.isStuck(true), false);
  const g = store.guideMove()!;
  assert.ok(store.move(g.to, g.from), 'the guided merge made the wrong way round is legal');
  assert.equal(store.isDead(), true, 'and loses the board');
  assert.equal(store.hasMoves(), true, 'while other merges remain');
  assert.equal(store.isStuck(true), true, 'a guided board reports it');
  assert.equal(store.isStuck(false), false, 'an ordinary board would stay quiet');
  store.undo();
  assert.equal(store.isStuck(true), false);

  const plain = new GameStore(new MemoryStorage());
  clearRun(plain, 1, 1);
  plain.openLevel(2);
  plain.move(1, 0); // strands the 4s: nothing can merge
  assert.equal(plain.isStuck(false), true);
  assert.equal(plain.isStuck(true), true);
  // a board left stuck is still stuck when it is resumed or reloaded
  plain.showWorld(0);
  plain.openLevel(2);
  assert.equal(plain.isStuck(false), true, 'so the panel can be shown again on return');
});

console.log('\nclock');
test('the play clock does not rewrite the save or redraw the screen every second', () => {
  const mem = new MemoryStorage();
  const store = new GameStore(mem);
  store.openLevel(1);
  let redraws = 0;
  store.subscribe(() => redraws++);
  let writes = mem.writes;
  for (let i = 0; i < 44; i++) store.advanceTime(1000); // hint still locked: the countdown must tick
  assert.equal(redraws, 44, 'the countdown updates once a second while the hint is locked');
  assert.ok(mem.writes - writes <= 5, `${mem.writes - writes} writes in 44 s of thinking`);
  store.advanceTime(1000);
  assert.equal(new GameStore(mem).getSnapshot().session!.hintUnlocked, true, 'the unlock is saved at once, without waiting');

  writes = mem.writes;
  redraws = 0;
  for (let i = 0; i < 60; i++) store.advanceTime(1000);
  assert.equal(redraws, 0, 'once the hint is open nothing on screen depends on the clock');
  assert.ok(mem.writes - writes <= 7, `${mem.writes - writes} writes in the next 60 s`);
  assert.ok(mem.writes - writes >= 5, 'but the time is still saved every ten seconds or so');
  // the exact time is written whenever it matters: page hidden, or the next move
  store.flush();
  assert.equal(new GameStore(mem).getSnapshot().session!.elapsedMs, 105000);
  store.advanceTime(3500);
  store.move(0, 1);
  assert.equal(JSON.parse(mem.getItem(SAVE_KEY)!).sessions[1].elapsedMs, 108500);
  assert.equal(store.getSnapshot().session!.elapsedMs, 108500, 'and the clear sheet reads the true total');
});

console.log('\nfinale, reset and replay');
test('firstTime marks the first clear of a level and nothing after it', () => {
  const mem = new MemoryStorage();
  const store = new GameStore(mem);
  store.openLevel(1);
  assert.equal(store.getSnapshot().session!.firstTime, true);
  clearWith(store, 2);
  assert.equal(store.getSnapshot().session!.firstTime, true, 'still true on the cleared board, which is what the clear sheet reads');
  assert.equal(new GameStore(mem).getSnapshot().session!.firstTime, true, 'and after a reload on that sheet');
  store.restart();
  assert.equal(store.getSnapshot().session!.firstTime, false, 'Replay is not a first clear');
  clearWith(store, 2);
  store.showWorld(0);
  store.openLevel(1);
  assert.equal(store.getSnapshot().session!.firstTime, false, 'nor is reopening a cleared level');
  assert.equal(store.getSnapshot().data.firstClears, 1);
});

test('Replay is a brand-new attempt, and a worse replay never overwrites the best record', () => {
  const store = new GameStore(new MemoryStorage());
  clearRun(store, 1, 1);
  store.openLevel(2);
  store.advanceTime(50000); // long enough to unlock the hint
  assert.equal(store.getSnapshot().session!.hintUnlocked, true);
  store.move(0, 1);
  store.move(1, 2);
  const id = store.getSnapshot().session!.puzzleId;
  assert.deepEqual(store.getSnapshot().data.completed[2], { moves: 2, par: true, timeMs: 50000 });

  assert.equal(store.restart(), true); // "Replay" on the clear sheet
  const s = store.getSnapshot().session!;
  assert.equal(s.puzzleId, id, 'same puzzle');
  assert.deepEqual([s.elapsedMs, s.moves, s.restarts, s.hintsUsed, s.hintUnlocked, s.cleared], [0, 0, 0, 0, false, false]);
  store.advanceTime(90000);
  store.move(1, 0); // a wasted merge
  store.undo();
  store.move(0, 1);
  store.move(1, 2);
  assert.equal(store.getSnapshot().session!.moves, 3);
  assert.deepEqual(store.getSnapshot().data.completed[2], { moves: 2, par: true, timeMs: 50000 }, 'best moves, par and time are kept');
});

test('Reset progress erases everything except the settings', () => {
  const mem = new MemoryStorage();
  mem.setItem(SAVE_KEY, JSON.stringify({ v: 1, unlocked: 500, completed: { 1: sampleCompletion }, sessions: {}, seenWorlds: [0] }));
  const store = new GameStore(mem);
  assert.equal(store.isUnlocked(400), true, 'the old save had this open');
  store.setSetting('mute', true);
  store.debugUnlockAll();
  store.openLevel(101);
  const first = getPuzzle(store.getSnapshot().session!.puzzleId).sol[0];
  store.move(first[0], first[1]);
  store.markWorldSeen(1);

  store.resetProgress();
  const check = (st: GameStore, when: string) => {
    const d = st.getSnapshot().data;
    assert.deepEqual(d.completed, {}, when);
    assert.deepEqual(d.sessions, {}, when);
    assert.deepEqual([d.active, d.last, d.firstClears, d.clock], [null, null, 0, 0], when);
    assert.deepEqual([d.seenRules, d.seenWorlds, d.history, d.firstClearSecs, d.assignments], [[], [], [], [], {}], when);
    assert.equal(d.unlocked, undefined, `the old unlock floor is gone ${when}`);
    assert.ok(!d.allOpen, when);
    assert.deepEqual([d.screen, d.mapView, d.mapWorld], ['home', 'worlds', 0], when);
    assert.equal(d.settings.mute, true, `settings are kept ${when}`);
    assert.equal(st.getSnapshot().session, null, when);
    assert.equal(st.isUnlocked(2), false, when);
    assert.equal(st.isUnlocked(400), false, when);
    assert.equal(st.isUnlocked(901), true, when);
    assert.equal(st.continueLevel(), null, when);
    assert.deepEqual([st.getSnapshot().justUnlocked, st.getSnapshot().justFinishedWorld], [null, null], when);
  };
  check(store, 'straight after the reset');
  check(new GameStore(mem), 'after a reload');
});

test('opening a level points the atlas at its world; leaving for the title screen drops pending cues', () => {
  const mem = new MemoryStorage();
  const store = new GameStore(mem);
  assert.equal(store.getSnapshot().data.mapView, 'worlds');
  store.openLevel(601);
  assert.deepEqual([store.getSnapshot().data.mapView, store.getSnapshot().data.mapWorld], ['levels', 6]);
  const again = new GameStore(mem);
  assert.deepEqual([again.getSnapshot().data.screen, again.getSnapshot().data.mapView, again.getSnapshot().data.mapWorld], ['game', 'levels', 6]);
  clearWith(again, 3);
  assert.equal(again.getSnapshot().justUnlocked, 602);
  again.goto('home');
  assert.equal(again.getSnapshot().justUnlocked, null);
  assert.equal(again.getSnapshot().data.sessions[601], undefined, 'finished boards are not kept');
  again.showWorlds();
  assert.equal(again.getSnapshot().data.mapView, 'worlds');
  assert.equal(again.getSnapshot().justUnlocked, null, 'nothing left to replay on the atlas');
});

test('the spike guard stops a third hardest-first deal in a row', () => {
  // one synthetic group, levels 11 to 20: score rises with the id, nothing fixed, median score 16
  const metas = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, score: i + 1, fixed: false }));
  assert.equal(assignPuzzle(13, { 11: 20, 12: 19 }, metas, 'tough'), 13, 'two above-median boards in a row: back to the designed slot');
  assert.equal(assignPuzzle(13, { 11: 20, 12: 11 }, metas, 'tough'), 19, 'only one of the two was above the median: hardest left');
  assert.equal(assignPuzzle(13, { 11: 16, 12: 20 }, metas, 'tough'), 19, 'a board exactly at the median does not count as a spike');
  assert.equal(assignPuzzle(12, { 11: 20 }, metas, 'tough'), 19, 'one predecessor is not a streak');
  assert.equal(assignPuzzle(13, { 11: 20, 12: 19 }, metas, 'gentle'), 11, 'gentle is never held back');
  assert.equal(assignPuzzle(13, { 11: 20, 12: 19 }, metas, 'neutral'), 13);
});

console.log('\ncampaign data');
test('manifest is versioned and complete', () => {
  assert.equal(manifest.version, 1);
  assert.equal(manifest.levels.length, LEVEL_COUNT);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
