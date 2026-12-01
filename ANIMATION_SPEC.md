# Merge Atlas: animation specification

Every animation the game ships, with its timeline. Times are milliseconds from the trigger (t = 0). Source of truth: [`src/ui/Board.tsx`](src/ui/Board.tsx) (move timeline, drag, effects), [`src/ui/GameScreen.tsx`](src/ui/GameScreen.tsx) (hints, undo, dead end, clear), [`src/styles.css`](src/styles.css) (keyframes).

## 0. Ground rules

**Three kinds of motion.**

| Kind | Examples | Can it delay input? |
|---|---|---|
| Gating | The 0–220 ms merge timeline | Yes, only board *moves*, only for 220 ms |
| State-bound | Selection ring, frost overlay, lit lantern, burnt seam | No. It is a rendering of committed state |
| Decorative | Rings, particles, sparks, confetti, banners | Never. `pointer-events: none`, removed by timer |

**One commit point.** Board state changes in exactly one place, `GameStore.move()`, which re-validates the move with the rules engine and returns `null` if it is not legal on the current board. The UI calls it from `finish(id)`, which is guarded by a per-move id: the first call clears the pending record, so a second call for the same move is a no-op. A move therefore commits zero or one times, never twice.

**Input lock.** Between t = 0 and t = 220 of a merge, a new *merge* is not started. One move may wait in a single-slot queue and runs at t = 220, re-validated at that moment. Selecting, deselecting, moving the keyboard cursor, starting a drag, Undo, Restart, Hint, Settings and navigation are never locked. A tile that is mid-flight ignores presses on itself.

**Flush.** Undo, Restart, Hint, leaving the screen, and the page being backgrounded call `flush()` first: if a merge is in flight it commits immediately (once), its remaining visuals are dropped, the queue is emptied and the lock is released. Leaving the screen by unmounting the board does the same commit without visuals.

**Refresh.** Only committed moves are saved, and the game always resumes from the last committed move. A normal refresh or tab close hides the page first, which counts as backgrounding: a merge in flight is committed and saved, so the reload shows it applied. If the page dies without that signal (crash, killed process) during t < 120, the reload shows the board from before that merge. Either way the move is applied zero or one times.

**Layers (low to high).** board plate · cells · portal links and constellation · tiles · corner badges · edge rules · keyboard cursor · hint overlay · world banner · effects layer (on `<body>`, viewport coordinates) · dialogs.

**Number legibility.** No animation rotates a number past 14° at rest, hides it for longer than the 120 ms flight, or covers it: badges sit on tile corners, edge rules sit in the gaps, the hint route is drawn in the gap between two numbers, dimming uses saturation rather than opacity, and frost keeps dark ink on a pale face.

**Reduced motion** (Settings → Reduced motion: System / On / Off; `System` follows `prefers-reduced-motion`). Sets `data-rm="1"` on `<html>`. All CSS animations and transitions are disabled, script-driven motion is skipped, and each event keeps a static or brightness-only cue listed under "RM" below. Game results are identical; merges commit at t = 0 instead of t = 120.

**Geometry.** Cell positions are percentages of the board box; every hit-test and effect position is measured from `getBoundingClientRect()` at the moment it is needed, so zoom, rotation and resize cannot desynchronise touch targets. Decorative effects already in the air keep the viewport coordinates they were created with and finish within 0.9 s.

---

## 1. Screens, menus, dialogs

### 1.1 Screen enter
- **Trigger** Home, Map, Game or Finale becomes the current screen. **Start** new screen at opacity 0, 10 px low.
- **Timeline** 0–240 opacity 0→1 and translateY 10→0, ease-out. The previous screen is removed at 0 (no exit animation).
- **State / commit** none. **Input** accepted from 0. **Cancel** navigating again replaces it. **RM** instant.
- **Focus** at 0 keyboard focus moves to the new screen (never on first page load, and never while a dialog is open, which keeps its own focus): the board on a level, the next-level button on a world's page, the screen's heading elsewhere. The page title changes with it. No motion is involved; a heading focused this way shows no ring.

### 1.2 Theme change
- **Trigger** the themed world changes (opening a level, opening a world from the atlas). **Timeline** 0–400 page background colour cross-fades; board colours switch at 0. **Input** unaffected. **RM** instant.

### 1.3 World transition banner
- **Trigger** a board opens in a different world from the last board shown and has nothing to introduce (no intro card, see 1.4). The worlds are independent and can be played in any order, so this plays whenever the player hops between worlds they already know.
- **Start** board entry (2.1) begins underneath at the same time.
- **Timeline** 0–270 banner (emblem, world name, "World N") wipes in left to right (clip-path) and fades in · 270–1170 holds · 1170–1500 wipes out to the right. Ease-in-out.
- **Input** never blocked; the banner ignores pointers and the board below is playable from 0. **Cancel** leaving the screen removes it. **Overlap** safe with board entry and with merges.
- **RM** shown static for 900 ms, then removed.

### 1.4 Intro card (first visit to a world, or a rule met for the first time)
- **Trigger** a board opens that has something to teach. Two forms, one motion. Either replaces 1.3 for that board.
  - *World card*: the first board opened in a world. Emblem, name, tagline and the world's rule. For a player who has never cleared a board and is starting outside the tutorial, a short "How to play" box comes first. If the board also carries a rule the player has not met in any world, those rules are listed below under "Also on this board". (Every world is open from the start, so Atlas Summit, or a goal ring in world 5, can be someone's first sight of a rule.)
  - *New-rule card*: a later board, in a world already visited, that brings in a rule the player has not met. Headed "New on this board", with each such rule's symbol and one full sentence. Not used on the three tutorial levels, whose guided text does the teaching.
- **Timeline** 0–180 scrim fades in · 0–220 card rises 18 px and scales 0.95→1 (overshoot curve) · 80–500 emblem spins in from −30° and 0.3 scale (world card only).
- **State** on close, the world and every rule the card listed are recorded as introduced; each rule is introduced once per save. The hint clock is paused while the card is open. **Input** board locked until "Begin" / "Got it", Escape or a tap outside; then 1.5.
- **RM** card appears instantly.

### 1.5 Dialog and sheet open / close (intro card, Settings, Level clear)
- **Open** 0–180 scrim opacity 0→1 · 0–220 card as 1.4. On screens ≤ 520 px wide, Settings and Level clear are bottom sheets: 0–220 translateY 100%→0.
- **Close** 0–140 scrim fades out, card drops 10 px and fades (sheets slide down). `onClose` runs at 140.
- **Input** focus moves into the dialog at 0 and is contained; it returns to the previous element on close. Close cannot be triggered twice. **RM** instant open and close.

### 1.6 Controls
- Buttons: press moves the button 2–3 px down in 90 ms and back on release. Toggle switch: thumb slides 22 px in 160 ms. Segmented control: instant. Hover (mouse only): brightness +6% in 120 ms. **RM** instant state change.

### 1.7 Home logo
- **Trigger** Home screen shown. **Timeline** 0–600 logo scales 0.6→1 and rotates −12°→0 with overshoot. **Input** unaffected. **RM** static.

### 1.8 Atlas: the world picker
- **Trigger** the atlas opens on its grid of ten worlds: "Choose a world" on the title screen, the back arrow on a world's page, "Choose another world" after a world's last level, "Back to the atlas" from the finale.
- **Start** all ten cards are in the layout and enabled from 0. No world is ever locked.
- **Timeline** 0–240 screen enter (1.1) · card *i* (0 to 9) starts at `35 × i` ms and runs 320 ms: opacity 0→1, rises 14 px, scale 0.96→1 with a slight overshoot. The last card finishes at 635.
- **Standing states (no motion)** each card wears its own world's colours and shows the world's rule, a difficulty rating (dots and a word) and progress. An accent outline and a "Last played" tag mark the world of the most recently opened level; Paper Garden, which holds the three tutorial boards, is tagged "Start here" for a player with no progress and "Tutorial" until those boards are cleared; a finished world carries a round tick stamp (7.5).
- **Press** the card sinks 3 px in 100 ms. Hover (mouse only): lifts 2 px and brightens 5% in 120 ms.
- **State / commit** none. **Input** cards are tappable from 0, including mid-entry. **Cancel** leaving the screen. **RM** all cards in place at 0, no press travel.

### 1.9 Atlas: opening a world, and stepping between worlds
- **Trigger** a world card is tapped, or the previous / next world links at the foot of a world's page.
- **Timeline** 0 theme switches to that world (1.2) · 0–240 screen enter · 0–260 the world panel (rule, next-level button, level grid) fades in, rising 10 px · 0 the grid scrolls so the world's next level is centred. The next-level button is sticky, so it stays in view above the scrolling grid.
- **State / commit** none. **Input** accepted from 0. **RM** instant.

---

## 2. Board lifecycle

### 2.1 Board entry
- **Trigger** a level opens or resumes. **Start** committed board state is already loaded; everything is in place but invisible.
- **Timeline**
  - 0–300 board plate scales 0.94→1 and fades in.
  - Each cell: starts at `28 × (column + row)` ms, runs 280 ms, scale 0.4→1 with overshoot. A 5×5 board finishes its last cell at 504.
  - Each tile: starts 130 ms after its cell, runs 280 ms, drops from 30% above at scale 0.5.
  - 320–540 edge rules, badges and portal links fade in.
  - The `entering` flag is removed at `420 + 28 × (w + h)` ms.
- **State before / after** identical; nothing commits. **Input** accepted from 0: a tap during entry selects, and a merge during entry runs the normal timeline (tile entry is on the inner face, the flight is on the tile, so they compose).
- **Cancel** leaving the screen. **RM** board appears complete at 0.

### 2.2 Restart and Replay
- **Trigger** Restart button, R key, Restart in the dead-end panel; Replay in the clear sheet.
- **Timeline** 0 flush (see ground rules) · 0 board resets to the starting state, undo stack cleared, moves set to 0 · 0 onward: 2.1 replays in full on a fresh board element. Sound: three falling notes.
- **Restart of a board in play** restart count +1; earned time and the hint unlock are kept.
- **Replay of a cleared board** is a brand-new attempt at the same puzzle: time 0, the hint locked again with a threshold worked out at that moment, restart and hint counts 0. The level keeps its best record, and a level or world that the clear had just opened is still announced on the atlas afterwards (7.4, 7.5).
- **During the win delay** pressing Restart before the clear sheet has opened (7.2) cancels that sheet; it never opens over the new attempt.
- **Commit** the reset is applied at 0. **Input** accepted from 0. **RM** instant reset.

---

## 3. Selecting and dragging

### 3.1 Hover (mouse) and keyboard focus
- **Hover** tile rises 2% and brightens 7% over 120 ms; reverses on leave. Not applied to a selected, lifted or flying tile.
- **Keyboard focus** when the board has focus and the last input was a key, a dashed ring marks the cursor cell. It moves instantly with the arrow keys; the cell is announced to screen readers. **RM** identical (both are static states).

### 3.2 Tap select / deselect
- **Trigger** tap or Enter on a tile with nothing selected.
- **Timeline** 0 selection set (instant, in a ref the handlers read) · 0–120 tile scales to 1.06 with overshoot, ink-coloured ring appears, shadow deepens · 0 select blip, 8 ms haptic.
- **State** none. **Cancel** tap the tile again, tap empty space, Escape, or select another tile: reverses in 120 ms.
- **RM** ring and scale appear instantly.

### 3.3 Legal target preview
- **Trigger** a tile is selected or being dragged. Recomputed whenever selection or board changes.
- **Visuals, all starting at 0**
  - Legal destinations: accent ring that breathes (inset 0→3%, 900 ms loop).
  - Other tiles: saturation 50%, brightness 90% over 140 ms. Numbers keep full contrast.
  - Linked, matching tiles that a rule refuses: dashed ring in the secondary accent and a small × badge.
  - Gears: the gear on a usable edge rocks 0→45° (700 ms alternate); a gear facing the wrong way goes grey.
  - Magnets: an edge whose number equals the selected tile glows and swells to 1.14 (700 ms alternate), **the Magnetic Caves signature**; a non-matching edge fades to 55%.
  - Portals: the selected tile's portal link thickens and goes fully opaque.
- **Input** never blocked. **Cancel** on deselect, all revert within 160 ms. **RM** static rings and static glow, no breathing.

### 3.4 Drag pickup and follow
- **Trigger** pointer moves more than 8 px from where it pressed a tile. A second finger or a non-primary button never starts a competing gesture.
- **Timeline** 0 tile gets `lifted` (transitions off, top z-order), is selected, select blip · every pointer move: tile follows 1:1 at scale 1.1 with a long shadow; 3.3 is active.
- **State** none. **Frozen tiles do not lift**: 240 ms shake and the message "Frozen. Land a merge next to it first."
- **RM** the tile still follows the finger (direct manipulation), without the scale transition.

### 3.5 Target changes while the pointer moves
- **Trigger** the pointer enters or leaves a cell during a drag (hit-test against the live board rectangle on every move).
- **Entering a legal target** 0–120 that tile scales to 1.09, its ring thickens and stops breathing; a pill reading "= sum" pops in above it (scale 0.7→1, 120 ms).
- **Leaving** it returns to the breathing ring and the pill is removed at once. Illegal cells show no change.
- **RM** thick ring and pill appear instantly.

### 3.6 Invalid drop
- **Trigger** release over a tile that cannot be merged with.
- **Timeline** 0 selection cleared · 0–210 dragged tile returns home with overshoot (`cubic-bezier(.3,1.6,.5,1)`) · 0–240 the target tile shakes ±7% horizontally · 0 two low buzzes, 10-40-10 ms haptic, helper line states the reason for 3.2 s.
- **State** unchanged. **Input** accepted from 0. **RM** tile snaps home; the target gets a 260 ms outline flash instead of a shake.

### 3.7 Drag cancel and tile return
- **Trigger** release outside the board, on the tile's own cell, on an empty cell; `pointercancel`; lost pointer capture; a dialog opening; the dragged tile leaving the board.
- **Timeline** 0–150 tile returns home, ease-out, no sound, no shake · 0 selection and target preview cleared.
- **State** unchanged. **RM** snap home.

### 3.8 Refused tap
- **Trigger** with a tile selected, tapping a linked matching tile that a rule blocks (frozen, wrong-way gear, wrong magnet number, spent ember).
- **Timeline** as 3.6 without the return. Selection is kept.

---

## 4. Merging

### 4.1 Standard merge (the gating timeline)

| t | What happens |
|---|---|
| 0 | Move validated against the store's current board. Source and target cell rectangles measured. Selection cleared. The move gets a fresh id. |
| 0–120 | The source tile element animates to the target cell, scale 1.06→0.9 (or from its released drag position and scale), `cubic-bezier(.35,0,.75,.35)`. The board has **not** changed. Presses on the flying tile are ignored. |
| 120 | **Commit, exactly once**: `store.move()` applies the merge and saves. Source tile unmounts, destination shows the sum. Merge note pitched by tile rank, 12 ms haptic. Screen-reader announcement. |
| 120–220 | Settle: the destination face plays the world's signature (4.3) and the world accent (4.4) starts. Mechanic effects (section 5) start here too. |
| 220 | The next board move is accepted; a queued move starts now. |
| 220+ | Accents and mechanic effects finish on their own (longest: 760 ms). They cannot intercept input. |

- **Board before / after** before: both tiles present with value v. After: source cell empty, destination 2v, plus any rule effects (thaw, lit lantern, spent spark, claimed star).
- **Cancel / skip** `flush()` at any t < 120 jumps straight to the commit and drops the rest. If the engine rejects the move at 120 (cannot happen through the UI, since nothing else may commit in between), the flight is cancelled and the tile returns.
- **RM** 0 validate and commit · 0–240 destination face brightness flash · input accepted at 0. No flight, no particles.

### 4.2 Portal merge
- As 4.1, except 0–120 the source tile shrinks to 0.15 and fades in place while a white dot with a coloured glow travels the portal link from source to destination in 240 ms; at 120 the commit happens and dotted rings spin out of both portal cells (480 ms); the link's dashes flow for 560 ms. **This pulse between portal ends is the Cloud Circuit signature.**
- **RM** as 4.1 RM; the two portal badges and the link stay visible as the static cue.

### 4.3 Settle signatures (destination face, starts at 120)

| World | Signature | Duration | Motion |
|---|---|---|---|
| Paper Garden | **Fold** | 280 | Face hinges from the top edge: rotateX −92° → 14° → 0, darkening then lightening like a sheet folding flat |
| Glass Reef | Bubble | 300 | Scale 0.84→1.07→1, corners soften then firm |
| Clockwork Foundry | Tick | 260 | Rotates from −24° to 0 in four discrete steps |
| Cloud Circuit | Puff | 300 | Scale 0.7→1.06→1, 3 px blur clearing |
| Frost Archive | Glint | 320 | Scale 0.92→1, white flash fading |
| Lantern District | Flare | 380 | Scale 0.9→1, bright bloom fading |
| Magnetic Caves | Snap | 240 | Squashed 1.18 × 0.82, springs square |
| Ember Vault | Smoulder | 420 | Scale 0.9→1.04→1, over-bright cooling |
| Midnight Observatory | Twinkle | 340 | Scale 0.6→1 with a −40° turn |
| Atlas Summit | Facet | 320 | Scale 0.86→1.05→1, 6° turn, hue shift fading |

The number is readable from the first frame of every signature except Fold, where it is edge-on for the first ~60 ms. **RM** all replaced by one 240 ms brightness flash.

### 4.4 World accents (effects layer, start at 120)
Ring from the destination cell, scale 0.55→1.45, fading, 480 ms unless noted: Paper dashed rounded square + 5 paper scraps · Reef thin ring 600 ms plus a second ring at +90 ms · Foundry dotted ring + 5 sparks · Cloud soft blurred disc · Frost square ring + 4 glints · Lantern warm glow disc · Caves dashed ring rotating 120° · Ember glow disc + 6 embers (820 ms) · Observatory thin glowing ring + four-point twinkle (560 ms) · Summit rounded square rotating + diamond flash. Particles fly 0.45–0.9 cells outward over 640 ms. **RM** none.

### 4.5 Queued move
- **Trigger** a merge is requested while another is in 0–220. **Timeline** stored (replacing any earlier queued move) · at 220 of the current merge it is validated against the then-current board and runs 4.1 from its own t = 0, or 3.6 if it is no longer legal. **Cancel** flush empties the queue.

---

## 5. World mechanics

All of these start at the commit (t = 120 of 4.1) unless they are previews. None blocks input. Several can play together; see section 9.

### 5.1 Goal ring (taught in Paper Garden, used in every world)
- **Trigger** a merge lands on the goal cell. **Timeline** 0–520 the ring throws a second ring outward to 0.3 cells, fading. **State** none (the goal counts only at the end). **RM** brightness flash on the ring.

### 5.2 Coral ripple: Glass Reef signature
- **Trigger** any merge on a board that has coral.
- **Timeline** for each coral cell, starting at `60 + 70 × (Manhattan distance to the landing cell)` ms: a bright dash covering 28% of the cell's outline runs one full lap **around the obstacle** in 640 ms, fading in over the first 12% and out over the last 15%. Nearer coral lights first, so the ripple visibly travels away from the merge and around each block.
- **State** none. **Overlap** restarts cleanly if the next merge lands first. **RM** not shown; the coral cell itself is the static cue.

### 5.3 One-way gear: Clockwork Foundry signature
- **Preview** see 3.3 (usable gear rocks, wrong-way gear greys out).
- **Trigger** a merge crosses the gear. **Timeline** 0–560 the gear teeth make a half turn (−180°→0) with overshoot while the arrow stays pointing the allowed way. **State** none. **RM** gear and arrow static.

### 5.4 Portals
- See 3.3 (preview) and 4.2 (merge).

### 5.5 Frost thaw: Frost Archive signature
- **Trigger** a merge lands orthogonally next to a frozen tile.
- **State before / after** the tile is frozen (pale face, snowflake badge, cannot be picked up) → thawed and mergeable from the commit at 0.
- **Timeline** 0 frost styling and badge removed, tile shows its real colour · 0–160 an ice sheet with three crack lines sits over the tile and swells to 1.03 · 160–460 the sheet shrinks inward and fades (**frost cracks and clears**) · 0–640 seven ice shards fly outward.
- **Input** the thawed tile is usable at 0 (the overlay ignores pointers). **RM** frost styling is simply removed at 0.

### 5.6 Lantern: Lantern District signature
- **Trigger** a merge lands on an unlit lantern cell.
- **State** lantern bit set at the commit.
- **Timeline** 0–420 the cell's lantern badge pops 0.4→1.5→1 and turns gold with a glow · 0–680 warm glow disc over the cell · 0–460 **a spark runs from the landing cell to that lantern's pip in the objective strip** (scale 0.6→1.2→0.7) · 380–800 the pip pops and colours in as the spark arrives.
- **RM** badge and pip switch to lit with a 240 ms brightness flash; no spark.

### 5.7 Magnet edge crossing
- **Preview** see 3.3 (**matching edge glows during preview**). **Trigger** a merge crosses the edge. **Timeline** 0–420 the edge chip flashes with an 8 px accent halo and settles from scale 1.3. **RM** static.

### 5.8 Ember seam: Ember Vault signature
- **Trigger** a merge crosses a live seam. **State** that colour's spark is spent at the commit; every seam of the colour now blocks.
- **Timeline**
  - Used seam: 0 brightness 2.2×, 5 px ring and 34 px glow, scale 1.35 (**the used edge glows**) · 0–420 cools to 1.5× · 420–760 fades to grey at 55% brightness (**then goes dark**).
  - Other seams of the colour: hold their glow 0–260, then 260–780 fade to the same dark state.
  - 0–700 orange glow disc at the crossed edge.
- **RM** all seams of the colour switch to the dark state at 0.

### 5.9 Stars and constellation: Midnight Observatory signature
- **Idle** the next star's badge pulses to 1.14 on a 1.2 s loop and has an accent halo.
- **Trigger** a merge lands on the next unclaimed star. **State** star index +1 at the commit.
- **Timeline** 0–460 badge pops and turns gold · 0–640 six star bits fly out · 0–420 a point of light travels to that star's pip, which pops at 380–800 · 160–620 a line draws from the previous claimed star to this one (**completed points connect into a constellation**); lines stay for the rest of the level.
- **RM** badge and pip turn gold with a brightness flash; the line appears complete at 0.

### 5.10 Finishing pattern: Atlas Summit signature
- **Trigger** the winning merge on any Summit board.
- **Timeline** from 200 ms after the commit, each cell starts at `200 + 90 × (distance from the final tile)` ms and runs 700 ms: scale 1→1.12→1 with a 6° turn, ending in one of two tints by ring parity. The board is left showing alternating contour rings around the last tile (**the board reveals a finishing pattern**).
- **RM** the rings are shown immediately, without the wave.

---

## 6. Hints and guidance

### 6.1 Locked Hint press
- **Trigger** Hint pressed before it unlocks, on a solvable board. **Timeline** 0–280 the lock icon wobbles −14° / +10° · 0 helper line: "Hint unlocks after Ns more play." for 3.2 s. **State** none. **RM** text only.

### 6.2 Hint unlock
- **Trigger** active play time on the puzzle reaches its threshold.
- **Timeline** 0 the button changes from the quiet locked style to the accent style and the lock icon becomes a compass · 0–320 **the countdown text fades out** and lifts 6 px · 0–720 **one pulse**: scale 1→1.05→1 with a ring expanding to 14 px and fading · 0 one soft note.
- **State** `hintUnlocked` saved; it stays unlocked for this puzzle across undo, restart and reload. **Input** never blocked. **RM** style switches instantly and the button shows a static outline for 900 ms; no pulse.

### 6.3 Hint reveal
- **Trigger** Hint pressed while unlocked on a solvable board. Flushes any flight first.
- **Timeline** 0 selection cleared, helper line shows the one-line reason, two rising notes · 0–260 **the source tile's outline draws itself first** · 220–540 **the route traces** from source toward destination with an arrowhead, in the gap between the two numbers · 500–740 the destination's dashed outline fades in · 760 onward it breathes (opacity 1↔0.55, 1.3 s loop).
- **State** hint count +1; the board is unchanged. **Both tiles stay fully visible and the board accepts input from 0**: the overlay ignores pointers.
- **Cancel** removed the moment the board changes (any merge, undo, restart). Pressing Hint again replays it for the current board.
- **RM** **static outlines and a directional arrow**, all shown at 0.

### 6.4 Guided moves (tutorial levels 1–3, and anyone's first board)
- **Trigger** always on while the board is solvable on the three tutorial levels. Also on the very first board a player ever plays when that is not a tutorial level: the worlds are independent, so it can be the first level of any of them. That guide ends with the player's first clear. Neither needs a hint unlock. Same overlay as 6.3 in a looping form: both outlines breathe, the route redraws every 900 ms. Updates after every merge. **RM** static outlines and arrow.

### 6.5 Helper line
- **Trigger** its text changes (tutorial step, hint reason, invalid-move reason, rule description from a legend chip). **Timeline** 0–180 fades in, rising 4 px. Transient messages clear after 3.2 s; hint reasons stay until the board changes. **RM** instant.

### 6.6 Undo
- **Trigger** Undo button, Z, U or Backspace, Undo in the dead-end panel.
- **Timeline** 0 flush: a merge in flight commits first, then is the move that gets undone · 0 previous board restored (undo stack −1; move count and earned time are not refunded) · 0–220 both affected tiles play Rewind: scale 1.25→1, rotate 8°→0, opacity 0.2→1 · 0 two falling notes, 8 ms haptic · last-move accents and the dead-end panel are cleared.
- **Input** accepted from 0. Undo with an empty stack does nothing. Repeated presses step back one move each. **RM** board restored instantly with a brightness flash on the two tiles.

### 6.7 Dead end
- **Trigger** (a) a merge leaves no legal move on an unfinished board; (b) on a guided board (6.4), a merge leaves the board unable to be cleared, even if other merges remain; (c) Hint is pressed, locked or not, on a board the solver proves cannot be finished; (d) a board that is already stuck is opened, resumed or reloaded.
- **Timeline** 0–360 the board shakes horizontally (−6, +5, −3 px) · 0 tiles desaturate to 35% and stay that way · 0–260 a panel rises 12 px into place under the board: "No way to finish from here." plus a one-line reason, with Undo and Restart buttons · 0 two low notes, 20-60-20 ms haptic.
- **State** none; the board still accepts moves if any exist. **Cancel** Undo or Restart removes the panel and restores colour.
- **Quiet cases** for (d) the panel and the desaturation are simply present when the board appears: no shake, no sound. Stepping back with Undo from one lost position to another keeps the panel in place and updates its reason without repeating the shake or the sound.
- **RM** no shake; desaturation, an outline on the board, and the panel appear instantly.

---

## 7. Progress and rewards

### 7.1 Goal progress in the objective strip
- **Tiles left** the count re-enters from above (translateY −60%, scale 1.3→1) in 240 ms on every merge.
- **Lantern and star pips** see 5.6 and 5.9. **Goal chip** gains an accent outline and a tick at the win.
- **Moves / par** the move count turns to the secondary accent once it exceeds par. No motion. **RM** numbers and colours change instantly.

### 7.2 Level clear
- **Trigger** the committed merge satisfies every objective (t = 120 of 4.1; call this c = 0).
- **Timeline** c+0 board locked for moves, completion and unlock saved · c+0–100 normal settle and accents · c+120–980 a 5 px ring 1.6 cells wide expands from the last tile, with 10 confetti pieces (900 ms) · c+160 four rising notes · c+200 onward a wave crosses the cells by distance from the last tile (620 ms each, 70 ms per ring) · c+300 onward the last tile bobs gently (1.4 s loop) · c+850 the clear sheet opens (1.5): emblem spins in, moves against par, time, hints, and a "Clean run" line at par.
- **Input** Undo is disabled after a clear. The sheet's main button, Replay and Map are live as soon as it opens; the main button has focus. The main button reads "Next level", with two exceptions: after the last level of a world nothing follows, so it reads "Choose another world" and returns to the picker (1.8, 7.5); and on the clear that completes all 1,000 levels it reads "See the finale" (7.6).
- **RM** sheet opens at c+250; no ring, confetti, wave or bob.

### 7.3 Milestone win (every 25th level, and the clear that completes the atlas)
- As 7.2, with 18 confetti pieces at c+120 and 14 more at c+420 thrown up to 2.4 cells, a six-note phrase with a held root, the sheet opening at c+1500, and a larger emblem with a breathing double halo (1.6 s loop). The title is "Milestone clear", "World complete" (the last level of a world) or "Summit reached" (Level 1,000).
- The clear that completes all 1,000 levels is titled "Atlas complete" on whichever level it falls. If that level is not itself a milestone it keeps the ordinary confetti of 7.2 but takes the milestone phrase, the c+1500 sheet and the large haloed emblem.
- **RM** as 7.2 RM with the larger static emblem.

### 7.4 Map unlock (inside a world)
- **Trigger** a world's page is shown after a first-time clear opened the next level of that world. A clear never opens anything in another world, and a world's last level opens nothing (see 7.5).
- **Timeline** 0 the grid scrolls to that level · 250–1150 its node pops 0.5→1.22→1 from grey to colour while a ring expands 18 px and fades · 0 two-note chime · after 1400 the node keeps the standing "current" look: an accent border breathing on a 1.6 s loop.
- **Input** never blocked; the node and the sticky next-level button are tappable at 0. **Cancel** the cue is used up once: opening a level, or leaving this page for any other atlas view, drops it, so it cannot replay on a later visit. **RM** the node appears in its final state.

### 7.5 World complete (atlas stamp)
- **Trigger** the world picker is shown after the first-time clear of a world's last level ("Choose another world" on that clear sheet).
- **Timeline** cards enter as 1.8 · 300–1020 a round tick stamp drops onto that world's card: scale 2.6→0.9→1, rotation −30°→−8°, opacity 0→1, overshoot curve · 300–1200 an accent ring expands 16 px from the card and fades · 0 two-note chime · the trigger flag clears at 1800. The stamp itself stays for good.
- **State** none; the world was recorded complete at the commit. **Input** never blocked. **Cancel** the cue is used up once: tapping a world card, or leaving the picker, drops it, so the stamp does not drop a second time. **RM** the stamp is simply present.

### 7.6 Campaign finale
- **Trigger** "See the finale" on the clear sheet of the clear that completes all 1,000 levels. The worlds are independent, so that can be any level; clearing Level 1,000 before the rest is a milestone (7.3), not the finale. Once the atlas is complete, "Watch the finale" on the world picker replays it.
- **Timeline** 0–240 screen enter · 200–1600 the outer circle draws · 200 + 120 × i for i = 0..9: each world's emblem pops onto the ring in order (520 ms, overshoot) · 1400 + 110 × i: ten chords draw between emblems three apart (700 ms each), forming a ten-point star · 300 an eight-note rising scale · 1900–2800 the logo spins up in the centre · 2400–3000 the title rises in · 2700–3300 the summary line · 3000–3600 the "Back to the atlas" button.
- **State** none. **Input** the button is in the layout and operable from 0 even while still fading in. **RM** the finished ring, title and button are shown at 0.

---

## 8. Reduced-motion summary

| Event | Full motion | Reduced motion |
|---|---|---|
| Merge | 120 ms flight, commit at 120, input at 220 | Commit and input at 0; 240 ms brightness flash on the result |
| World signature and accents | Fold, ripple, sparks… | Flash only |
| Select / targets | Scale, breathing rings | Static rings |
| Drag | Follows finger, springs home | Follows finger, snaps home |
| Invalid move | Shake | Outline flash + message |
| Frost / lantern / star / ember | Crack, spark, constellation draw, glow-then-dark | Final state at once (+ flash on badge and pip) |
| Coral ripple, portal pulse, gear turn | Shown | Not shown; symbols stay as static cues |
| Hint | Outline, traced route, breathing target | Static outlines and arrow |
| Hint unlock | Countdown fade, one pulse | Style switch, static outline for 900 ms |
| Undo / restart / board entry | Rewind, staggered entry | Instant (+ flash on undone tiles) |
| Dead end | Shake, sliding panel | Desaturation, outline, panel |
| Clear / milestone / unlock / finale | Confetti, waves, pops, drawing lines | Final states, shorter delay before the sheet |
| World picker and world page | Cards stagger in, panel rises | Shown in place |
| World complete | Stamp drops onto the card, ring expands | Stamp present |
| Dialogs and screens | Fade, rise, slide | Instant |

Sound and haptics are independent of this setting and have their own switches.

---

## 9. Order and safe overlap

**Playback order for one merge that triggers several things** (for example a portal merge that thaws a tile, lights a lantern, claims a star and wins):

1. t = 0 flight (and portal pulse) starts.
2. t = 120 commit. In the same frame: settle signature, world accent, gear / magnet / ember reaction on the crossed edge, goal-ring pulse, coral ripple, frost crack, lantern pop + spark, star pop + light + (at +160) constellation line, tiles-left tick.
3. t = 240 win ring and confetti. t = 280 clear chime.
4. t = 320 onward finishing wave or pattern.
5. t = 220 input for moves reopens (irrelevant after a win, where the board locks).
6. t = 970 (or 1320 Summit, 1620 milestone) clear sheet.

**What may overlap**

- Any number of decorative effects, with each other and with the next merge's flight. They live on a separate layer, ignore pointers, and remove themselves.
- Board entry with selection, drag and merges.
- Hint overlay with selection and drag preview; it is removed by the commit, not by the gesture.
- World banner with board entry and play.
- The hint-unlock pulse with anything.

**What may not overlap**

- Two gating timelines. A second merge waits in the queue (one slot) and starts at t = 220.
- A flight with Undo, Restart, Hint, navigation or backgrounding: those flush it first, so they always act on a settled board.
- Two pointer gestures: only the first primary pointer is tracked until it ends.
- A dialog with board input: the board is locked while the intro card (1.4), Settings or the clear sheet is open, and an active drag is cancelled when one opens.

**Interruptions resolve like this**

| Interruption | Before commit (t < 120) | After commit |
|---|---|---|
| Undo | Merge commits now, then is undone: net board unchanged, move count +1 | Normal undo |
| Restart | Merge commits now, then the board resets | Normal restart |
| Hint | Merge commits now; hint is for the new board | Normal hint |
| Leave screen | Merge commits (no visuals); saved | Nothing pending |
| App backgrounded | Merge commits; time and board saved | Time saved |
| Refresh / tab close | Page is hidden first, so the merge commits and is saved: resumes after it | Saved: resumes after it |
| Crash / killed tab | Not saved: resumes before the merge | Saved: resumes after it |
| Resize / rotate | Flight target was measured at t = 0 and may land a few pixels off for the remaining ms; the commit and all later layout are exact | No effect |
