import { CSSProperties, useEffect, useRef, useState } from 'react';
import { DIFFICULTY_WORDS, worldDifficulty } from '../campaign/campaign';
import { LEVELS_PER_WORLD, LEVEL_COUNT, WORLD_COUNT, kindOfSlot, worldOf } from '../campaign/types';
import { RULE_COUNT, WORLDS, WorldTheme } from '../campaign/worlds';
import { audio } from '../game/audio';
import {
  continueTarget,
  firstLevelOf,
  isAtlasComplete,
  lastLevelOf,
  totalCleared,
  worldCleared,
  worldFrontier,
} from '../game/progress';
import type { Settings, Snapshot } from '../game/store';
import { Dialog, useDialogClose } from './Dialog';
import { IcoBack, IcoCheck, IcoCog, IcoLock, IcoMap, IcoNext, IcoSound, Logo, WorldEmblem } from './icons';
import { store } from './useStore';

const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');

/** Runs a navigation from a tap: wakes audio (it needs a user gesture) and clicks. */
const tap = (fn: () => void) => () => {
  audio.unlock();
  audio.play('ui');
  fn();
};

/** Five dots; the label next to them carries the meaning for assistive tech. */
export function Pips({ n }: { n: number }) {
  return (
    <span className="pips" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={i <= n ? 'on' : ''} />
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- home
export function Home({ snap, openSettings }: { snap: Snapshot; openSettings: () => void }) {
  const done = snap.data.completed;
  const total = totalCleared(done);
  const target = continueTarget(done, snap.data.last);
  const allDone = isAtlasComplete(done);
  // Nothing cleared and nothing opened: offer the gentlest way in, next to the free choice.
  const fresh = target === null && total === 0;
  return (
    <main className="screen home">
      <div className="home-top">
        <button className="icon-btn" onClick={openSettings} aria-label="Settings">
          <IcoCog />
        </button>
      </div>
      <div className="home-mark">
        <Logo />
        <h1 tabIndex={-1}>Merge Atlas</h1>
        <p>One thousand merging puzzles across ten worlds. Every world is open. No timers, no lives.</p>
      </div>
      <div className="home-actions">
        {target !== null ? (
          <button className="btn btn-primary btn-big" onClick={tap(() => store.openLevel(target))}>
            <span className="btn-two">
              Continue
              <small>
                {WORLDS[worldOf(target)].name} · Level {target}
              </small>
            </span>
            <IcoNext />
          </button>
        ) : (
          fresh && (
            <button className="btn btn-primary btn-big" onClick={tap(() => store.openLevel(1))}>
              <span className="btn-two">
                Start
                <small>{WORLDS[0].name} · Level 1</small>
              </span>
              <IcoNext />
            </button>
          )
        )}
        <button className={cx('btn btn-big', target === null && !fresh && 'btn-primary')} onClick={tap(() => store.showWorlds())}>
          <IcoMap /> {allDone ? 'Open the atlas' : 'Choose a world'}
        </button>
      </div>
      <div className="home-progress">
        <div className="bar">
          <span style={{ width: `${(total / LEVEL_COUNT) * 100}%` }} />
        </div>
        <span>
          {total} / {LEVEL_COUNT} cleared
        </span>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------- atlas
export function MapScreen(props: { snap: Snapshot; openSettings: () => void }) {
  return props.snap.data.mapView === 'levels' ? <WorldPage {...props} /> : <WorldPicker {...props} />;
}

const cardVars = (wd: WorldTheme): CSSProperties =>
  ({
    '--c-panel': wd.colors.panel,
    '--c-board': wd.colors.board,
    '--c-ink': wd.colors.ink,
    '--c-soft': wd.colors.soft,
    '--c-accent': wd.colors.accent,
    '--c-on': wd.colors.onAccent,
    '--c-edge': wd.colors.edge,
    '--i': wd.index,
  }) as CSSProperties;

/** The grid of ten worlds. All of them are open; the player picks. */
function WorldPicker({ snap, openSettings }: { snap: Snapshot; openSettings: () => void }) {
  const done = snap.data.completed;
  const total = totalCleared(done);
  const lastWorld = snap.data.last !== null ? worldOf(snap.data.last) : null;
  const finished = snap.justFinishedWorld;
  const newcomer = total === 0 && snap.data.last === null;

  useEffect(() => {
    if (finished === null) return;
    audio.play('unlock');
    const t = window.setTimeout(() => store.clearJustUnlocked(), 1800);
    return () => window.clearTimeout(t);
  }, [finished]);

  return (
    <main className="screen map atlas">
      <header className="map-head">
        <button className="icon-btn" onClick={tap(() => store.goto('home'))} aria-label="Back to title">
          <IcoBack />
        </button>
        <div className="map-title">
          <h1 tabIndex={-1}>The Atlas</h1>
          <span>
            {total} / {LEVEL_COUNT} cleared
          </span>
        </div>
        <button className="icon-btn" onClick={openSettings} aria-label="Settings">
          <IcoCog />
        </button>
      </header>
      <p className="atlas-lede">Ten worlds, all open. Start with any of them and switch whenever you like.</p>

      <ul className="world-grid" aria-label="Worlds">
        {WORLDS.map((wd) => {
          const n = worldCleared(done, wd.index);
          const complete = n === LEVELS_PER_WORLD;
          const diff = worldDifficulty[wd.index];
          const word = DIFFICULTY_WORDS[diff - 1];
          const isLast = lastWorld === wd.index && !complete;
          // Paper Garden holds the three tutorial boards; say so until they are done.
          const tagText = complete
            ? null
            : isLast
              ? 'Last played'
              : wd.index === 0 && !done[3]
                ? newcomer
                  ? 'Start here'
                  : 'Tutorial'
                : null;
          const status = complete ? 'Complete' : n > 0 ? `${n} of ${LEVELS_PER_WORLD} cleared` : 'Not started';
          return (
            <li key={wd.key}>
              <button
                className={cx('world-card', isLast && 'last', complete && 'done', finished === wd.index && 'stamped')}
                style={cardVars(wd)}
                aria-label={`World ${wd.index + 1}: ${wd.name}. ${wd.ruleTitle}. Difficulty ${diff} of 5, ${word}. ${status}.${
                  tagText ? ` ${tagText}.` : ''
                }`}
                onClick={tap(() => store.showWorld(wd.index))}
              >
                <span className="wc-top">
                  <span className="wc-emblem">
                    <WorldEmblem world={wd.index} />
                  </span>
                  {tagText && <span className="wc-tag">{tagText}</span>}
                </span>
                <span className="wc-num">World {wd.index + 1}</span>
                <span className="wc-name">{wd.name}</span>
                <span className="wc-rule">{wd.ruleTitle}</span>
                <span className="wc-diff">
                  <Pips n={diff} /> {word}
                </span>
                <span className="wc-prog">
                  <span className="wc-bar">
                    <i style={{ width: `${n}%` }} />
                  </span>
                  {n}/{LEVELS_PER_WORLD}
                </span>
                {complete && (
                  <span className="wc-stamp">
                    <IcoCheck />
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>

      {isAtlasComplete(done) && (
        <button className="btn atlas-finale" onClick={tap(() => store.goto('finale'))}>
          Watch the finale <IcoNext />
        </button>
      )}
    </main>
  );
}

/** One world: its rule, a button for the next level, and all hundred levels. */
function WorldPage({ snap, openSettings }: { snap: Snapshot; openSettings: () => void }) {
  const world = snap.data.mapWorld;
  const theme = WORLDS[world];
  const done = snap.data.completed;
  const cleared = worldCleared(done, world);
  const frontier = worldFrontier(done, world);
  const diff = worldDifficulty[world];
  const just = snap.justUnlocked !== null && worldOf(snap.justUnlocked) === world ? snap.justUnlocked : null;
  const gridRef = useRef<HTMLDivElement>(null);
  const inPlay = frontier !== null && !!snap.data.sessions[frontier] && !snap.data.sessions[frontier].cleared;

  useEffect(() => {
    // Bring the next level into view, but only if it is out of sight: a first visit should open
    // on the world's rule, not scrolled past it. Then let the unlock animation play once.
    const target = gridRef.current?.querySelector<HTMLElement>('.node.current');
    const panel = gridRef.current?.closest<HTMLElement>('.world-panel');
    if (target && panel) {
      const p = panel.getBoundingClientRect();
      const t = target.getBoundingClientRect();
      const bar = panel.querySelector<HTMLElement>('.world-cta')?.getBoundingClientRect().height ?? 0;
      if (t.top < p.top + bar || t.bottom > p.bottom) target.scrollIntoView({ block: 'center', behavior: 'auto' });
    }
    if (just !== null) {
      audio.play('unlock');
      const t = window.setTimeout(() => store.clearJustUnlocked(), 1400);
      return () => window.clearTimeout(t);
    }
  }, [world, just]);

  return (
    <main className="screen map">
      <header className="map-head">
        <button className="icon-btn" onClick={tap(() => store.showWorlds())} aria-label="All worlds">
          <IcoBack />
        </button>
        <div className="map-title">
          <h1 tabIndex={-1}>{theme.name}</h1>
          <span>
            World {world + 1} of {WORLD_COUNT} · {cleared} / {LEVELS_PER_WORLD} cleared
          </span>
        </div>
        <button className="icon-btn" onClick={openSettings} aria-label="Settings">
          <IcoCog />
        </button>
      </header>

      <section className="world-panel" key={world} aria-label={`${theme.name} levels`}>
        <div className="world-info">
          <span className="world-emblem-big">
            <WorldEmblem world={world} />
          </span>
          <div>
            <p className="eyebrow">
              Levels {firstLevelOf(world)}–{lastLevelOf(world)}
            </p>
            <p className="world-tagline">{theme.tagline}</p>
            <p className="world-diff">
              <Pips n={diff} />
              <span>
                <span className="sr-only">Difficulty {diff} of 5: </span>
                {DIFFICULTY_WORDS[diff - 1]}
              </span>
            </p>
          </div>
        </div>
        <div className="rule-box">
          <b>{theme.ruleTitle}</b>
          <span>{theme.ruleText}</span>
          {theme.rule === 'remix' && (
            <span className="rule-met">
              {snap.data.seenRules.length >= RULE_COUNT
                ? `You have met all ${RULE_COUNT} rules.`
                : `You have met ${snap.data.seenRules.length} of the ${RULE_COUNT} rules so far.`}
            </span>
          )}
        </div>

        {frontier !== null ? (
          <div className="world-cta">
            <button className="btn btn-primary btn-big" data-autofocus onClick={tap(() => store.openLevel(frontier))}>
              {inPlay ? 'Resume' : cleared === 0 ? 'Start' : 'Continue'} · Level {frontier} <IcoNext />
            </button>
          </div>
        ) : (
          <p className="world-done">
            <IcoCheck /> World complete. Replay any level below.
          </p>
        )}

        <div className="level-grid" ref={gridRef}>
          {Array.from({ length: LEVELS_PER_WORLD }, (_, i) => {
            const level = firstLevelOf(world) + i;
            const clearedLevel = done[level];
            const open = store.isUnlocked(level);
            const kind = kindOfSlot(level);
            const current = open && !clearedLevel;
            const playing = !!snap.data.sessions[level] && !snap.data.sessions[level].cleared;
            const label = `Level ${level}${kind === 'milestone' ? ', milestone' : kind === 'finale' ? ', summit' : ''}${
              clearedLevel
                ? clearedLevel.par
                  ? ', cleared at par'
                  : ', cleared'
                : open
                  ? playing
                    ? ', in progress'
                    : ', ready'
                  : ', locked until the level before it is cleared'
            }`;
            return (
              <button
                key={level}
                className={cx(
                  'node',
                  clearedLevel && 'done',
                  current && 'current',
                  !open && 'locked',
                  (kind === 'milestone' || kind === 'finale') && 'mile',
                  just === level && 'just',
                )}
                disabled={!open}
                aria-label={label}
                onClick={tap(() => store.openLevel(level))}
              >
                <span className="node-num">{level}</span>
                {clearedLevel && (
                  <span className={cx('node-mark', clearedLevel.par && 'par')}>
                    <IcoCheck />
                  </span>
                )}
                {!open && (
                  <span className="node-lock">
                    <IcoLock />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <nav className="world-nav" aria-label="Other worlds">
          {world > 0 ? (
            <button className="link" onClick={tap(() => store.showWorld(world - 1))}>
              <IcoBack /> {WORLDS[world - 1].name}
            </button>
          ) : (
            <span />
          )}
          {world < WORLD_COUNT - 1 ? (
            <button className="link" onClick={tap(() => store.showWorld(world + 1))}>
              {WORLDS[world + 1].name} <IcoNext />
            </button>
          ) : (
            <span />
          )}
        </nav>
      </section>
    </main>
  );
}

// ---------------------------------------------------------------- finale
export function Finale({ snap }: { snap: Snapshot }) {
  const total = totalCleared(snap.data.completed);
  const pars = Object.values(snap.data.completed).filter((c) => c.par).length;
  useEffect(() => {
    audio.world = 9;
    const t = window.setTimeout(() => audio.play('finale'), 300);
    return () => window.clearTimeout(t);
  }, []);
  const R = 38;
  const pts = WORLDS.map((_, i) => {
    const a = (Math.PI * 2 * i) / 10 - Math.PI / 2;
    return { x: 50 + Math.cos(a) * R, y: 50 + Math.sin(a) * R };
  });
  return (
    <main className="screen finale">
      <div className="finale-ring" aria-hidden="true">
        <svg viewBox="0 0 100 100" className="finale-lines">
          {pts.map((p, i) => {
            const q = pts[(i + 3) % 10];
            return <line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y} pathLength={1} style={{ animationDelay: `${1400 + i * 110}ms` }} />;
          })}
          <circle cx="50" cy="50" r={R} pathLength={1} />
        </svg>
        {WORLDS.map((wd, i) => (
          <span
            key={wd.key}
            className="finale-emblem"
            style={{
              left: `${pts[i].x}%`,
              top: `${pts[i].y}%`,
              background: wd.colors.panel,
              color: wd.colors.accent,
              borderColor: wd.colors.accent,
              animationDelay: `${200 + i * 120}ms`,
            }}
          >
            <WorldEmblem world={i} />
          </span>
        ))}
        <span className="finale-core">
          <Logo />
        </span>
      </div>
      <h1 tabIndex={-1}>The atlas is complete</h1>
      <p>
        Ten worlds, {total} boards cleared, {pars} of them at par. Every page is yours to revisit.
      </p>
      <div className="home-actions">
        <button className="btn btn-primary btn-big" data-autofocus onClick={tap(() => store.showWorlds())}>
          <IcoMap /> Back to the atlas
        </button>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------- settings
export function SettingsDialog({ snap, inGame, onClose }: { snap: Snapshot; inGame: boolean; onClose: () => void }) {
  return (
    <Dialog title="Settings" onClose={onClose} variant="sheet" className="settings">
      <SettingsBody snap={snap} inGame={inGame} />
    </Dialog>
  );
}

function SettingsBody({ snap, inGame }: { snap: Snapshot; inGame: boolean }) {
  const close = useDialogClose();
  const s = snap.data.settings;
  const [confirm, setConfirm] = useState(false);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => {
    store.setSetting(k, v);
    audio.muted = k === 'mute' ? (v as boolean) : audio.muted;
    audio.play('ui');
  };
  return (
    <>
      <h2>{inGame ? 'Paused' : 'Settings'}</h2>
      {inGame && <p className="quiet">The hint clock is paused while this is open.</p>}
      <div className="set-row">
        <span>
          <IcoSound off={s.mute} /> Sound
        </span>
        <button className={`switch ${s.mute ? '' : 'on'}`} role="switch" aria-checked={!s.mute} aria-label="Sound" onClick={() => set('mute', !s.mute)}>
          <i />
        </button>
      </div>
      <div className="set-row">
        <span>Haptics</span>
        <button className={`switch ${s.haptics ? 'on' : ''}`} role="switch" aria-checked={s.haptics} aria-label="Haptics" onClick={() => set('haptics', !s.haptics)}>
          <i />
        </button>
      </div>
      <div className="set-row set-col">
        <span id="rm-label">Reduced motion</span>
        <div className="seg" role="radiogroup" aria-labelledby="rm-label">
          {(['system', 'on', 'off'] as const).map((v) => (
            <button key={v} role="radio" aria-checked={s.reducedMotion === v} className={s.reducedMotion === v ? 'on' : ''} onClick={() => set('reducedMotion', v)}>
              {v === 'system' ? 'System' : v === 'on' ? 'On' : 'Off'}
            </button>
          ))}
        </div>
      </div>
      <details className="howto">
        <summary>How to play</summary>
        <ul>
          <li>Merge a tile onto a neighbour with the same number. The sum lands on the tile you merge into.</li>
          <li>Finish with a single tile. Each world adds one rule, shown on the board and in the legend under it.</li>
          <li>All ten worlds are open. Inside a world, clearing a level opens the next one.</li>
          <li>Tap then tap, or drag. Keyboard: arrows move, Enter selects and merges, Shift + arrow merges that way.</li>
          <li>Z undo · R restart · H hint · M map · P jump through a portal.</li>
        </ul>
      </details>
      <div className="set-actions">
        <button className="btn btn-primary" onClick={close} data-autofocus>
          {inGame ? 'Resume' : 'Done'}
        </button>
        {inGame && snap.session && (
          <button
            className="btn"
            onClick={() => {
              const w = worldOf(snap.session!.level);
              close();
              store.showWorld(w);
            }}
          >
            <IcoMap /> Map
          </button>
        )}
      </div>
      <div className="danger">
        {confirm ? (
          <>
            <span>Erase all progress on this device?</span>
            <button
              className="btn btn-danger"
              onClick={() => {
                store.resetProgress();
                store.goto('home');
                close();
              }}
            >
              Erase
            </button>
            <button className="btn" onClick={() => setConfirm(false)}>
              Keep
            </button>
          </>
        ) : (
          <button className="link" onClick={() => setConfirm(true)}>
            Reset progress…
          </button>
        )}
      </div>
    </>
  );
}
