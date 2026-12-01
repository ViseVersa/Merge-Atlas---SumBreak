# Merge Atlas

A mobile-first number puzzle. Merge a tile onto a neighbour with the same number; the sum lands on the tile you merged into. Finish each board with a single tile. 1,000 verified levels across 10 worlds, each with its own rule, look, sound and signature animation. All ten worlds are open from the start and can be played in any order.

React + TypeScript + Vite. No backend; progress is saved in `localStorage`.

## Run it

Node.js 20.19+ or 22.12+ is required (the minimum for Vite 8). From the project folder:

```powershell
npm install
npm run dev
```

Then open http://localhost:5173.

No Node on your PATH? Unpack a portable Node into `.tools/node` (that folder is git-ignored) and put it on the PATH for the session first:

```powershell
$env:Path = "$PWD\.tools\node;$env:Path"
```

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve the production build |
| `npm run validate` | **Campaign validation**: re-checks all 1,000 levels |
| `npm test` | Logic tests: engine, hint timer, save/reload and older saves, world progression, teaching rules, adaptive order |
| `npm run typecheck` | Type-check only |
| `npm run generate` | Rebuild the campaign manifest from its seed (deterministic) |
| `npm run check` | Type-check + tests + validation |
| `npm run deploy` | Build and publish to GitHub Pages |

Add `?debug` to the URL to expose the game store as `window.__mergeAtlas` (for example `__mergeAtlas.debugUnlockAll()`).

## Play online

The production build is published with GitHub Pages at https://viseversa.github.io/Merge-Atlas---SumBreak/ and is served from the `gh-pages` branch. It works in a phone browser; use "Add to Home screen" for an app-style icon.

To publish a new version after changing the game, run `npm run deploy`. It rebuilds and replaces the contents of the `gh-pages` branch with the new `dist` folder. Progress is saved per site address, so the online copy and a local `npm run dev` copy keep separate saves.

## How to play

- **Pick any world.** The atlas shows all ten, each with its rule, a difficulty rating and your progress. Inside a world, clearing a level opens the next one. Nothing in one world gates another.
- **Tap** a tile, then tap a matching neighbour. Or **drag** one onto the other.
- **Keyboard**: arrows move the cursor, Enter/Space selects and merges, Shift+arrow merges the selected or focused tile in that direction, P jumps through a portal, Esc clears the selection. Z undo, R restart, H hint, M map.
- No timers, no lives. **Par** (clearing with no wasted merge) is an optional badge.
- **Hint** starts locked and unlocks after 30 to 60 seconds of active play on the current board (see below). A board that can no longer be finished is always explained immediately, with Undo and Restart offered.

## Progression: ten independent worlds

- **The rule.** The first level of every world (1, 101, 201 … 901) is open on a fresh save. Level N+1 opens when level N of the same world is cleared. That is all of it. It lives in [`src/game/progress.ts`](src/game/progress.ts) and is derived from the map of cleared levels, so there is no separate unlock counter that could drift.
- **Continue** on the title screen goes to the next uncleared level of the world you played last. A fresh save gets **Start** (Paper Garden, Level 1, the tutorial) next to **Choose a world**.
- **Unfinished boards** are kept per level. A board on a level you have not cleared yet is never dropped, so you can have one on the go in every world. Unfinished replays of cleared levels are kept too, the six most recent.
- **Teaching travels with the player.** The first board anyone plays, in any world, is guided move by move; outside the tutorial it also opens with a short how-to, and it says so at once if a merge loses the board. The first three levels of worlds 2 to 9 teach that world's rule alone, behind a rule card (Paper Garden's three are the tutorial; Atlas Summit's pair two rules each). Because worlds can be played in any order, a rule can turn up before its home world has been visited: goal rings appear in worlds 2 to 9, coral in worlds 3 to 9, and Atlas Summit mixes everything. The first time that happens a one-time "new rule" card explains it, and the legend under every board names each rule in play. These rules live in [`src/game/teaching.ts`](src/game/teaching.ts).
- **Difficulty rating.** Each world card shows 1 to 5, read from the mean difficulty score of that world's 100 boards: Paper Garden 1 · Glass Reef, Clockwork Foundry 2 · Cloud Circuit, Frost Archive 3 · Lantern District, Magnetic Caves, Ember Vault, Midnight Observatory 4 · Atlas Summit 5.
- **The finale** belongs to the whole atlas. It is offered by the clear that completes all 1,000 levels, whichever level that is. Clearing Level 1,000 earlier is a milestone ("Summit reached").
- **Older saves**, from the build where levels unlocked in one chain of 1,000, load unchanged: everything that was open stays open, and the first level of every other world opens as well.

## Worlds and exact rules

The rules live in one file, [`src/engine/engine.ts`](src/engine/engine.ts), and are used unchanged by tap, drag, keyboard, hints, the solver, the generator and the validator.

| World | Levels | Rule | Exact definition |
|---|---|---|---|
| Paper Garden | 1–100 | Goal ring | The last tile must rest on the ringed cell. |
| Glass Reef | 101–200 | Coral, shaped boards | Blocked and missing cells are not playable and link nothing. |
| Clockwork Foundry | 201–300 | One-way gear | A merge may cross the edge only from the gear's source side toward its arrow. |
| Cloud Circuit | 301–400 | Portal pair | The two ends of a pair count as neighbours, both ways. A cell belongs to at most one pair. Edge rules never sit on portal links. |
| Frost Archive | 401–500 | Frost | A frozen tile cannot be a source or a destination. It thaws for good when any merge **lands** on an orthogonally adjacent cell (a portal partner does not count). |
| Lantern District | 501–600 | Lantern | A lantern lights for good when a merge lands on its cell. All must be lit to win. |
| Magnetic Caves | 601–700 | Magnet edge | Only two tiles that each show the edge's number may merge across it, in either direction. |
| Ember Vault | 701–800 | Ember seam | Seams are grouped by colour and each colour holds one spark. The first merge across any seam of a colour spends it; every seam of that colour then blocks. |
| Midnight Observatory | 801–900 | Numbered stars | Star *k* is claimed when a merge lands on it while stars 1..*k*-1 are claimed. Landing early on a later star is legal but claims nothing. All must be claimed. |
| Atlas Summit | 901–1,000 | Remix | Two or three earlier rules together. Level 1,000 is a pyramid board with five rules and the goal at the peak. |

A grid edge carries at most one of gear, magnet or ember. Winning always requires exactly one tile, plus every objective on the board (goal, lanterns, stars).

**Why Ember Vault differs from the brief.** The brief says "certain edges can be crossed only once". In this game a cell that a tile leaves stays empty forever, so no edge can ever be crossed twice and a per-edge limit would never change anything. Sharing one spark between seams of a colour keeps the idea (a crossing is spent, the used seam glows and goes dark) and makes it a real decision. The validator rejects any ember colour with a single seam for this reason.

Each mechanic is introduced alone in the first three levels of its world (fixed slots, checked by the validator). Beyond its own rule, a world before Atlas Summit may use only goal rings (worlds 2 to 9) and coral or shaped boards (worlds 3 to 9). Those two are therefore the only rules a player can meet outside their home world before the Summit, and the new-rule card covers both.

## Campaign generation and verification

- [`scripts/generate.ts`](scripts/generate.ts) builds every board **backwards from a known clear path** (start from the final tile and repeatedly un-merge into free linked cells), decorates it with rules that keep that path legal, then **replays the path on the live engine** and runs an exhaustive, bounded analysis of every reachable state.
- Search is bounded: at most 900 seeded attempts per slot and at most 25,000 reachable states per board (120,000 for the finale). In practice the largest shipped board has about 18,000 states, so the in-game solver always answers exactly.
- A board is rejected if it duplicates another under any of the 8 rotations/mirrors (rules turn with the board) or by scaling every tile, if its featured rule never constrains play anywhere in the reachable space, or if it has no decision point.
- **Difficulty score** = solution depth + 2.5 × decision points (steps where some legal move loses) + 8 × trap density + 0.8 × log2(reachable states) + 0.5 × rules in play. Expected solve time is derived from the same factors.
- The result is the versioned manifest [`src/campaign/manifest.v1.json`](src/campaign/manifest.v1.json) (seed `merge-atlas-2026`, version 1). The game only reads this file, so a refresh or redeploy cannot change a puzzle. A board in play is also snapshotted into the save.
- `npm run validate` re-derives all of it from the manifest: structure, the stored path, an independent solver run, objective enforcement, state counts, scores, duplicates, mechanic gating per world, and pacing.

## Adaptive difficulty

Inside each group of ten levels the same verified puzzles can be dealt in a different order ([`src/game/ordering.ts`](src/game/ordering.ts)).

- The last five first-time clears in each world are kept, each with: active time ÷ expected time, restarts, hints used.
- **Struggle** = a hint, two or more restarts, or more than 1.75× expected time. **Comfortable** = at or under expected time with no hints and no restarts.
- Two struggles in the last three (or three in five): the next new level gets the **easiest** remaining puzzle of its group. Three comfortable clears in a row: the **hardest** remaining, unless the previous two were both above the group median (spike guard). Otherwise, including after a single slow solve: the designed order.
- Each world keeps its own record (its last five first-time clears), because the worlds differ a lot in difficulty and can be played in any order: breezing through Paper Garden does not harden Ember Vault, and struggling in one world eases that world.
- In the first ten levels of a world *tough* falls back to the designed order, so three easy teaching boards never hand a newcomer that world's hardest early board. *Gentle* applies everywhere.
- Tutorials, the three introduction levels of every world, milestones (every 25th level) and Level 1,000 never move.
- A puzzle is bound to a level the first time that level is opened and saved; it never changes afterwards, including on replay. Each group is dealt without replacement, so every puzzle is used exactly once.

## Hint timing

[`src/game/hintTimer.ts`](src/game/hintTimer.ts): 45 seconds until the player has ten first-time clears; after that, the average active solve time of the last ten first-time clears, rounded and clamped to 30–60 seconds. The threshold is fixed when a puzzle opens. The clock counts only while the board is open, visible and not covered by a menu or dialog. The running time is written to storage every ten seconds, on every move, the moment the hint unlocks, and whenever the page is hidden. Undo and restart keep the time. Once unlocked, hints are unlimited for that puzzle and never affect progress.

## Accessibility

- Fully playable from the keyboard (see How to play). Focus follows the screen: it lands on the board when a level opens, on the next-level button on a world's page, and otherwise on the screen's heading.
- Moves, refused moves and their reasons, hints, lanterns, stars and dead ends are announced through a live region. Tiles, cells, world cards and level nodes have full text names.
- Text meets 4.5:1 contrast in all ten palettes; the values were computed from the palettes rather than judged by eye.
- Reduced motion (Settings, or the system preference) removes movement and keeps a static cue for every event.
- Not yet tested with a real screen reader or on a physical phone.

## Layout

```
src/engine/      rules, solver, exhaustive analysis, symmetry (no rendering)
src/campaign/    manifest, level kinds, world themes
src/game/        store (saves, sessions, commits), progression rules, adaptive order, hint timer and text, audio
src/ui/          React screens, board, dialogs, icons
scripts/         generate.ts, validate.ts, test.ts, deploy.mjs
ANIMATION_SPEC.md  every shipped animation, with timelines
```
