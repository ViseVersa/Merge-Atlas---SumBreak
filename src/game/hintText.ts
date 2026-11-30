import {
  GameState,
  Move,
  Rules,
  applyMove,
  legalMoves,
  moveStatus,
  solve,
  strandedValue,
  tileCount,
} from '../engine/engine';

/** One short line saying why the suggested move helps. */
export function explainMove(rules: Rules, s: GameState, m: Move): string {
  const r = applyMove(rules, s, m);
  if (!r) return 'This merge keeps the board solvable.';
  const ev = r.events;
  const d = rules.def;
  if (ev.win) return d.goal >= 0 ? 'The last merge. It finishes on the goal.' : 'The last merge. It clears the board.';
  if (ev.star >= 0) return `Lands on star ${ev.star + 1}, the next one in the order.`;
  if (ev.relay >= 0) return 'Landing here lights a lantern you still need.';
  if (ev.thawed.length) return 'Landing here cracks the frost on the tile next door.';
  if (ev.burnt >= 0) return 'Spend this spark here. The other seams of its colour lead nowhere.';
  if (moveStatus(rules, s, m.to, m.from).ok) {
    const back = applyMove(rules, s, { from: m.to, to: m.from })!;
    if (solve(rules, back.state, 60000).status === 'dead')
      return `Direction matters: merged the other way, the new ${ev.value} is stranded.`;
  }
  for (const l of rules.links[m.to]) {
    if (l.to !== m.from && r.state.vals[l.to] === ev.value)
      return `The new ${ev.value} lands right beside another ${ev.value}.`;
  }
  if (ev.via === 'portal') return 'The portal is the only link between these two.';
  return 'This keeps every remaining pair within reach.';
}

/** One short line saying why the board cannot be finished any more. */
export function explainDead(rules: Rules, s: GameState): string {
  const d = rules.def;
  if (tileCount(s) === 1) {
    if (d.goal >= 0 && !(s.vals[d.goal] > 0)) return 'The last tile is not on the goal cell.';
    if (s.star !== d.stars.length) return 'The stars were not all claimed in order.';
    if (s.lit !== rules.allLit) return 'A lantern was never lit.';
  }
  const lone = strandedValue(s);
  if (lone) return `A lone ${lone} has no partner left to merge with.`;
  if (!legalMoves(rules, s).length) return 'No matching neighbours are left to merge.';
  if (d.goal >= 0) return 'The last tile can no longer finish on the goal cell.';
  if (d.stars.length && s.star < d.stars.length) return 'The remaining stars can no longer be reached in order.';
  if (d.relays.length && s.lit !== rules.allLit) return 'A lantern can no longer be lit.';
  return 'The remaining tiles can no longer all be brought together.';
}
