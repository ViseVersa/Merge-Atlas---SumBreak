import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LEVEL_COUNT, worldOf } from '../campaign/types';
import { RULE_HOME, RULE_INFO, RULE_INTRO, RuleKey, WORLDS, rulesInPlay, valueRank } from '../campaign/worlds';
import { BlockReason, Move, MoveEvents, initialState, tileCount } from '../engine/engine';
import { audio, buzz } from '../game/audio';
import { explainDead } from '../game/hintText';
import { hintRemainingSec } from '../game/hintTimer';
import { isAtlasComplete, isLastOfWorld, totalCleared } from '../game/progress';
import type { Snapshot } from '../game/store';
import { introFor, introNeeded, isGuided, isNovice } from '../game/teaching';
import { Board, BoardHandle } from './Board';
import { Dialog, useDialogClose } from './Dialog';
import {
  IcoBack,
  IcoCheck,
  IcoCog,
  IcoHint,
  IcoLock,
  IcoMap,
  IcoNext,
  IcoRestart,
  IcoUndo,
  MarkCoral,
  MarkFlame,
  MarkFrost,
  MarkGear,
  MarkGoal,
  MarkLantern,
  MarkMagnet,
  MarkStar,
  WorldEmblem,
} from './icons';
import { fmtTime, store } from './useStore';

const TUTORIAL: Record<number, string[]> = {
  1: ['Tap a 2, then tap the 2 beside it. Or drag one onto the other.'],
  2: [
    'The sum lands where you drop it. Merge the left 2 into the middle 2, so the new 4 sits beside the other 4.',
    'Now merge the two 4s. Either direction finishes the board.',
  ],
  3: [
    'The ringed cell is the goal: the last tile must end there. First make a 4 beside it.',
    'Now merge your 4 down into the 4 on the goal ring.',
  ],
};

/**
 * Worlds can be played in any order, so the first board someone ever plays may not be level 1.
 * Whatever board it is, it gets a guided move and this line.
 */
const BASICS =
  'Tap a tile, then tap a matching neighbour, or drag one onto the other. The sum lands on the tile you merge into, so direction matters.';

const INVALID_TEXT: Record<BlockReason | 'frozen-pick', string> = {
  'no-tile': 'There is no tile there to merge with.',
  'same-cell': '',
  'not-linked': 'Those two are not neighbours.',
  value: 'Only equal numbers merge.',
  frozen: 'Frozen. Land a merge next to it first.',
  'frozen-pick': 'Frozen. Land a merge next to it first.',
  'one-way': 'That gear only turns the other way.',
  'value-edge': 'That magnet edge passes a different number.',
  burnt: 'That colour’s spark is already spent.',
};

const RULE_ICON: Record<RuleKey, JSX.Element> = {
  goal: <MarkGoal />,
  block: <MarkCoral />,
  oneWay: <MarkGear />,
  portal: <span className="portal-letter">A</span>,
  frost: <MarkFrost />,
  relay: <MarkLantern />,
  magnet: <MarkMagnet />,
  ember: <MarkFlame />,
  star: <MarkStar />,
};

/** World of the board shown most recently, to decide when a world transition plays. */
let lastWorldShown: number | null = null;

interface Props {
  snap: Snapshot;
  reduced: boolean;
  menuOpen: boolean;
  openSettings: () => void;
}

interface Msg {
  text: string;
  tone: 'info' | 'hint' | 'bad';
  seq: number;
}

export function GameScreen({ snap, reduced, menuOpen, openSettings }: Props) {
  const session = snap.session!;
  const rules = snap.rules!;
  const def = session.def;
  const level = session.level;
  const world = worldOf(level);
  const theme = WORLDS[world];
  const milestone = session.kind === 'milestone' || session.kind === 'finale';
  const board = { kind: session.kind, cleared: session.cleared, def, world };
  // Guided moves: always on the three tutorial levels, and on the first board of a player who started elsewhere.
  const guided = isGuided(snap.data, board);
  const basics = isNovice(snap.data, board);

  const boardRef = useRef<BoardHandle>(null);
  const [hint, setHint] = useState<Move | null>(null);
  const [hintSeq, setHintSeq] = useState(0);
  const [msg, setMsg] = useState<Msg | null>(null);
  // A board can already be stuck when it is opened: left that way earlier, or reloaded.
  const [dead, setDead] = useState<string | null>(() => (store.isStuck(guided) ? explainDead(rules, session.state) : null));
  const [deadSeq, setDeadSeq] = useState(0);
  const [undoFx, setUndoFx] = useState<{ cells: number[]; seq: number } | null>(null);
  const [entrySeq, setEntrySeq] = useState(0);
  const [showClear, setShowClear] = useState(session.cleared);
  const [hintPulse, setHintPulse] = useState(false);
  const [lockNudge, setLockNudge] = useState(0);
  const [live, setLive] = useState('');
  const liveFlip = useRef(false);
  /** Speaks a message. A live region stays silent if its text does not change, so repeats get an invisible nudge. */
  const announce = useCallback((text: string) => {
    liveFlip.current = !liveFlip.current;
    setLive(liveFlip.current ? text : `${text}\u00a0`);
  }, []);
  // What this board has to introduce: the world itself on a first visit, plus any rule the player has
  // not met in whichever worlds they have played. Captured once, so marking them seen cannot change the card mid-read.
  const [intro] = useState(() => introFor(snap.data, board));
  const [introOpen, setIntroOpen] = useState(() => introNeeded(intro));
  const [banner, setBanner] = useState(() => lastWorldShown !== world && !introOpen);
  const msgTimer = useRef(0);
  const clearTimer = useRef(0);
  const seq = useRef(0);

  const start = useMemo(() => initialState(def), [def]);
  const base = useMemo(() => Math.min(...def.cells.filter((v) => v > 0)), [def]);
  const par = useMemo(() => tileCount(start) - 1, [start]);
  const left = tileCount(session.state);
  const rulesHere = useMemo(() => rulesInPlay(def), [def]);
  const lastOfWorld = isLastOfWorld(level);
  const boardsLeft = LEVEL_COUNT - totalCleared(snap.data.completed);
  // The finale belongs to the whole atlas: it is offered by whichever clear completes all 1,000.
  const atlasDone = session.cleared && session.firstTime && isAtlasComplete(snap.data.completed);

  const paused = menuOpen || showClear || introOpen || session.cleared;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  // ------------------------------------------------------------ world transition
  useEffect(() => {
    lastWorldShown = world;
    audio.world = world;
    if (!banner) return;
    const t = window.setTimeout(() => setBanner(false), reduced ? 900 : 1500);
    return () => window.clearTimeout(t);
  }, [world, banner, reduced]);

  // ------------------------------------------------------------ active-play clock
  useEffect(() => {
    let last = performance.now();
    const tick = () => {
      const now = performance.now();
      const dt = Math.min(1000, now - last); // a sleeping tab can never add more than one tick
      last = now;
      if (document.visibilityState !== 'visible' || pausedRef.current) return;
      if (store.advanceTime(dt)) {
        setHintPulse(true);
        audio.play('hintUnlock');
        window.setTimeout(() => setHintPulse(false), 900);
      }
    };
    const id = window.setInterval(tick, 250);
    const onVis = () => {
      last = performance.now();
      if (document.visibilityState !== 'visible') {
        boardRef.current?.flush(); // a merge in flight lands before the app is backgrounded
        store.flush();
        audio.suspend();
      } else audio.unlock();
    };
    const onHide = () => store.flush();
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onHide);
      store.flush();
    };
  }, []);

  // ------------------------------------------------------------ messages
  const say = useCallback((text: string, tone: Msg['tone'], sticky = false) => {
    window.clearTimeout(msgTimer.current);
    setMsg({ text, tone, seq: ++seq.current });
    if (!sticky) msgTimer.current = window.setTimeout(() => setMsg(null), 3200);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(msgTimer.current);
      window.clearTimeout(clearTimer.current);
    },
    [],
  );

  // Any board change clears the hint highlight and re-checks for a stuck board.
  const stateRef = useRef(session.state);
  const deadRef = useRef(dead);
  deadRef.current = dead;
  useEffect(() => {
    if (stateRef.current === session.state) return;
    stateRef.current = session.state;
    setHint(null);
    setMsg((m) => (m && m.tone === 'hint' ? null : m));
    if (store.isStuck(guided)) {
      setDead(explainDead(rules, session.state));
      if (deadRef.current === null) {
        // announce it once; stepping back through further lost positions stays quiet
        setDeadSeq((n) => n + 1);
        audio.play('dead');
        buzz([20, 60, 20]);
      }
    } else setDead(null);
  }, [session.state, session.cleared, rules, guided]);

  // ------------------------------------------------------------ commit
  const commit = useCallback(
    (from: number, to: number): MoveEvents | null => {
      const ev = store.move(from, to);
      if (!ev) return null;
      audio.play('merge', valueRank(ev.value, base));
      buzz(ev.win ? [14, 40, 30] : 12);
      const special = ev.relay >= 0 || ev.star >= 0 || ev.thawed.length > 0 || ev.burnt >= 0 || ev.via === 'portal' || ev.oneWay;
      if (special) audio.play('special', valueRank(ev.value, base));
      const extra = [
        ev.thawed.length ? 'Frost cleared.' : '',
        ev.relay >= 0 ? 'Lantern lit.' : '',
        ev.star >= 0 ? `Star ${ev.star + 1} claimed.` : '',
        ev.burnt >= 0 ? 'Ember spark spent.' : '',
      ]
        .filter(Boolean)
        .join(' ');
      const n = tileCount(store.getSnapshot().session!.state);
      announce(ev.win ? `Merged into ${ev.value}. Level clear.` : `Merged into ${ev.value}. ${n} tiles left. ${extra}`);
      if (ev.win) {
        // the clear that finishes all 1,000 boards is a milestone wherever it happens
        const completesAtlas = session.firstTime && isAtlasComplete(store.getSnapshot().data.completed);
        const big = session.kind === 'milestone' || session.kind === 'finale' || completesAtlas;
        window.setTimeout(() => audio.play(big ? 'milestone' : 'clear'), 160);
        clearTimer.current = window.setTimeout(() => setShowClear(true), reduced ? 250 : big ? 1500 : world === 9 ? 1200 : 850);
      }
      return ev;
    },
    [base, reduced, session.kind, session.firstTime, world],
  );

  const peek = useCallback(() => store.getSnapshot().session?.state ?? stateRef.current, []);

  // ------------------------------------------------------------ controls
  const doUndo = useCallback(() => {
    if (pausedRef.current) return;
    boardRef.current?.flush();
    const before = store.getSnapshot().session?.state;
    if (!before || !store.undo()) return;
    const after = store.getSnapshot().session!.state;
    const cells: number[] = [];
    after.vals.forEach((v, c) => {
      if (v !== before.vals[c]) cells.push(c);
    });
    setUndoFx({ cells, seq: ++seq.current });
    audio.play('undo');
    buzz(8);
    announce('Move undone.');
  }, []);

  const doRestart = useCallback(() => {
    boardRef.current?.flush();
    if (!store.restart()) return;
    window.clearTimeout(clearTimer.current); // a clear sheet still on its way belongs to the board being replaced
    setShowClear(false);
    setUndoFx(null);
    setDead(null);
    setHint(null);
    setMsg(null);
    setEntrySeq((n) => n + 1);
    audio.play('restart');
    announce('Board restarted.');
  }, []);

  const doHint = useCallback(() => {
    if (pausedRef.current) return;
    boardRef.current?.flush();
    const r = store.requestHint();
    if (r.kind === 'locked') {
      setLockNudge((n) => n + 1);
      say(`Hint unlocks after ${r.remainingSec}s more play.`, 'info');
      announce(`Hint unlocks after ${r.remainingSec} seconds more play.`);
    } else if (r.kind === 'dead') {
      setDead(r.reason);
      setDeadSeq((n) => n + 1);
      audio.play('dead');
    } else if (r.kind === 'move') {
      boardRef.current?.clearSelection();
      setHint(r.move);
      setHintSeq((n) => n + 1);
      say(r.reason, 'hint', true);
      audio.play('hint');
      announce(`Hint: ${r.reason}`);
    }
  }, [say, announce]);

  const toMap = useCallback(() => {
    boardRef.current?.flush();
    audio.play('ui');
    store.showWorld(world);
  }, [world]);

  const next = useCallback(() => {
    audio.play('ui');
    if (atlasDone) store.goto('finale');
    else if (lastOfWorld) store.showWorlds(); // nothing follows a world's last level: back to the picker
    else if (!store.openLevel(level + 1)) store.showWorld(world);
  }, [atlasDone, lastOfWorld, level, world]);

  const onInvalid = useCallback(
    (reason: BlockReason | 'frozen-pick') => {
      audio.play('invalid');
      buzz([10, 40, 10]);
      const t = INVALID_TEXT[reason];
      if (t) {
        say(t, 'bad');
        announce(t); // the reason is shown; say it too
      }
    },
    [say, announce],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pausedRef.current || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (k === 'z' || k === 'u' || e.key === 'Backspace') {
        e.preventDefault();
        doUndo();
      } else if (e.ctrlKey) return;
      else if (k === 'r') doRestart();
      else if (k === 'h') doHint();
      else if (k === 'm') toMap();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doUndo, doRestart, doHint, toMap]);

  // ------------------------------------------------------------ guidance text
  const guide = useMemo(
    () => (guided ? store.guideMove() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [guided, session.state],
  );
  const stepsDone = par - (left - 1);
  let helper = '';
  if (session.kind === 'tutorial' && guide) helper = TUTORIAL[level]?.[Math.min(stepsDone, (TUTORIAL[level]?.length ?? 1) - 1)] ?? '';
  else if (basics && guide) helper = BASICS;
  else if (session.kind === 'intro' && session.moves === 0) helper = theme.ruleText;

  const remaining = session.hintUnlocked ? 0 : hintRemainingSec(session.elapsedMs, session.hintThresholdSec);
  const kindLabel =
    session.kind === 'finale' ? 'Finale' : session.kind === 'milestone' ? 'Milestone' : session.kind === 'tutorial' ? 'Tutorial' : session.kind === 'intro' ? 'New rule' : '';

  return (
    <main className="screen game">
      <header className="game-head">
        <button className="icon-btn" onClick={toMap} aria-label="Back to the atlas map">
          <IcoBack />
        </button>
        <div className="game-title">
          <span className="game-world">
            <WorldEmblem world={world} />
            {theme.name}
          </span>
          <h1 tabIndex={-1}>
            Level {level}
            {kindLabel && <em className="kind-tag">{kindLabel}</em>}
          </h1>
        </div>
        <button className="icon-btn" onClick={openSettings} aria-label="Settings and pause">
          <IcoCog />
        </button>
      </header>

      <div className="objectives" role="group" aria-label="Objectives">
        <span className="chip" key={`left-${left}`}>
          <b className="tick">{left}</b>
          <span>{left === 1 ? 'tile' : 'tiles'} → 1</span>
        </span>
        {def.goal >= 0 && (
          <span className={`chip chip-goal ${session.cleared ? 'done' : ''}`}>
            <i className="chip-ico">
              <MarkGoal />
            </i>
            <span>End on goal</span>
            {session.cleared && <IcoCheck />}
          </span>
        )}
        {def.relays.length > 0 && (
          <span className="chip" role="img" aria-label={`Lanterns lit: ${def.relays.filter((_, i) => session.state.lit & (1 << i)).length} of ${def.relays.length}`}>
            {def.relays.map((_, i) => (
              <i key={i} data-objective={`relay-${i}`} className={`pip pip-lantern ${session.state.lit & (1 << i) ? 'on' : ''}`}>
                <MarkLantern />
              </i>
            ))}
          </span>
        )}
        {def.stars.length > 0 && (
          <span className="chip" role="img" aria-label={`Stars claimed: ${session.state.star} of ${def.stars.length}`}>
            {def.stars.map((_, i) => (
              <i key={i} data-objective={`star-${i}`} className={`pip pip-star ${i < session.state.star ? 'on' : ''} ${i === session.state.star ? 'next' : ''}`}>
                <MarkStar />
                <b>{i + 1}</b>
              </i>
            ))}
          </span>
        )}
        <span className={`chip chip-par ${session.moves > par ? 'over' : ''}`} title="Optional challenge: clear the board without a wasted merge.">
          <span>
            Moves <b>{session.moves}</b> · par {par}
          </span>
        </span>
      </div>

      <div className={`board-area ${dead ? 'is-dead' : ''}`}>
        <Board
          ref={boardRef}
          world={world}
          rules={rules}
          state={session.state}
          base={base}
          locked={paused}
          reduced={reduced}
          hint={hint}
          hintSeq={hintSeq}
          guide={hint ? null : guide}
          undoFx={undoFx}
          entrySeq={entrySeq}
          deadSeq={deadSeq}
          cleared={session.cleared}
          milestone={milestone}
          peek={peek}
          commit={commit}
          onInvalid={onInvalid}
          announce={announce}
        />
        {banner && (
          <div className="world-banner" aria-hidden="true">
            <WorldEmblem world={world} />
            <strong>{theme.name}</strong>
            <span>World {world + 1}</span>
          </div>
        )}
      </div>

      <div className="below">
        {dead ? (
          <div className="dead-panel" role="alert" key={`dead-${deadSeq}`}>
            <p>
              <strong>No way to finish from here.</strong> {dead}
            </p>
            <div className="dead-actions">
              <button className="btn" onClick={doUndo} disabled={!session.undo.length}>
                <IcoUndo /> Undo
              </button>
              <button className="btn" onClick={doRestart}>
                <IcoRestart /> Restart
              </button>
            </div>
          </div>
        ) : (
          <p className={`helper ${msg ? `tone-${msg.tone}` : helper ? 'tone-guide' : 'empty'}`} key={msg ? msg.seq : helper}>
            {msg ? msg.text : helper}
          </p>
        )}

        {rulesHere.length > 0 && (
          <ul className="legend" aria-label="Rules on this board">
            {rulesHere.map((k) => (
              <li key={k}>
                <button
                  className="legend-chip"
                  onClick={() => say(`${RULE_INFO[k].label}: ${RULE_INFO[k].text}`, 'info')}
                  aria-label={`${RULE_INFO[k].label}: ${RULE_INFO[k].text}`}
                >
                  <i className={`legend-ico legend-${k}`}>{RULE_ICON[k]}</i>
                  <span>
                    <b>{RULE_INFO[k].label}</b>
                    {rulesHere.length <= 2 && <> {RULE_INFO[k].text}</>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="controls">
        <button className="ctl" onClick={doUndo} disabled={!session.undo.length || session.cleared} aria-keyshortcuts="Z">
          <IcoUndo />
          <span>Undo</span>
        </button>
        <button className="ctl" onClick={doRestart} disabled={session.moves === 0 && !session.cleared} aria-keyshortcuts="R">
          <IcoRestart />
          <span>Restart</span>
        </button>
        <button
          className={`ctl ctl-hint ${session.hintUnlocked ? 'open' : 'locked'} ${hintPulse ? 'pulse' : ''}`}
          onClick={doHint}
          disabled={session.cleared}
          aria-keyshortcuts="H"
          aria-label={session.hintUnlocked ? 'Hint' : `Hint, locked. Unlocks in ${remaining} seconds of play.`}
        >
          <span className="hint-ico" key={`nudge-${lockNudge}`}>
            {session.hintUnlocked ? <IcoHint /> : <IcoLock />}
          </span>
          <span className="hint-label">
            Hint
            {!session.hintUnlocked && <small className="countdown"> in {remaining}s</small>}
            {hintPulse && <small className="countdown leaving"> in 0s</small>}
          </span>
        </button>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {live}
      </div>

      {introOpen && !showClear && (
        <Dialog
          title={intro.firstVisit ? `World ${world + 1}: ${theme.name}` : 'New on this board'}
          onClose={() => {
            setIntroOpen(false);
            if (intro.firstVisit) store.markWorldSeen(world);
            store.markRulesSeen(intro.newRules);
            boardRef.current?.focus();
          }}
          className="intro-card"
        >
          <IntroBody world={world} firstVisit={intro.firstVisit} newRules={intro.newRules} novice={intro.novice} />
        </Dialog>
      )}

      {showClear && (
        <Dialog title="Level clear" onClose={() => setShowClear(false)} variant="sheet" dismissable={false} className={milestone || atlasDone ? 'clear-card big' : 'clear-card'}>
          <div className="clear-emblem">
            <WorldEmblem world={world} />
          </div>
          <h2>
            {atlasDone
              ? 'Atlas complete'
              : session.kind === 'finale'
                ? 'Summit reached'
                : lastOfWorld
                  ? 'World complete'
                  : milestone
                    ? 'Milestone clear'
                    : 'Clear'}
          </h2>
          <p className="clear-sub">
            {theme.name} · Level {level}
          </p>
          <dl className="clear-stats">
            <div>
              <dt>Moves</dt>
              <dd>
                {session.moves}
                <small> / par {par}</small>
              </dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>{fmtTime(session.elapsedMs)}</dd>
            </div>
            <div>
              <dt>Hints</dt>
              <dd>{session.hintsUsed}</dd>
            </div>
          </dl>
          {session.moves === par && <p className="par-badge">Clean run: par matched</p>}
          {atlasDone ? (
            <p className="clear-note">That was the last board in the atlas. All ten worlds are finished.</p>
          ) : (
            lastOfWorld &&
            boardsLeft > 0 && (
              <p className="clear-note">
                {theme.name} is finished. {boardsLeft} {boardsLeft === 1 ? 'board is' : 'boards are'} waiting in the other worlds.
              </p>
            )
          )}
          <div className="clear-actions">
            <button className="btn btn-primary" onClick={next} data-autofocus>
              {atlasDone ? 'See the finale' : lastOfWorld ? 'Choose another world' : 'Next level'} <IcoNext />
            </button>
            <button className="btn" onClick={doRestart}>
              <IcoRestart /> Replay
            </button>
            <button className="btn" onClick={toMap}>
              <IcoMap /> Map
            </button>
          </div>
        </Dialog>
      )}
    </main>
  );
}

/**
 * The card that opens a board with something to teach. On a first visit to a world it presents the
 * world and its rule; any other rule on the board that the player has not met yet is listed too. On a
 * later board that brings in a rule from another world, it is just that list.
 */
function IntroBody({
  world,
  firstVisit,
  newRules,
  novice,
}: {
  world: number;
  firstVisit: boolean;
  newRules: RuleKey[];
  novice: boolean;
}) {
  const close = useDialogClose();
  const theme = WORLDS[world];
  const howTo = novice && (
    <div className="rule-box howto-box">
      <b>How to play</b>
      <span>
        Merge a tile onto a neighbour with the same number. The sum lands on the tile you merge into. Finish with a
        single tile. This first board shows you each move.
      </span>
    </div>
  );
  const list = newRules.length > 0 && (
    <ul className="new-rules">
      {newRules.map((k) => (
        <li key={k}>
          <i className={`legend-ico legend-${k}`}>{RULE_ICON[k]}</i>
          <span>
            <b>{RULE_INFO[k].label}</b>
            {RULE_INTRO[k]}
            {RULE_HOME[k] !== world && <small>Taught step by step in {WORLDS[RULE_HOME[k]].name}.</small>}
          </span>
        </li>
      ))}
    </ul>
  );
  if (!firstVisit) {
    return (
      <>
        <p className="eyebrow">New on this board</p>
        <h2>{newRules.length === 1 ? RULE_INFO[newRules[0]].label : 'New rules'}</h2>
        {howTo}
        {list}
        <button className="btn btn-primary" onClick={close} data-autofocus>
          Got it
        </button>
      </>
    );
  }
  return (
    <>
      <div className="world-card-emblem">
        <WorldEmblem world={world} />
      </div>
      <p className="eyebrow">World {world + 1} of 10</p>
      <h2>{theme.name}</h2>
      <p>{theme.tagline}</p>
      {howTo}
      <div className="rule-box">
        <b>{theme.ruleTitle}</b>
        <span>{theme.ruleText}</span>
      </div>
      {list && (
        <>
          <p className="eyebrow">Also on this board</p>
          {list}
        </>
      )}
      <button className="btn btn-primary" onClick={close} data-autofocus>
        Begin
      </button>
    </>
  );
}
