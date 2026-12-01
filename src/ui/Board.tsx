import {
  CSSProperties,
  KeyboardEvent as RKeyboardEvent,
  PointerEvent as RPointerEvent,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  BLOCK,
  BlockReason,
  GameState,
  Move,
  MoveEvents,
  Rules,
  edgeKey,
  moveStatus,
  targetsFrom,
} from '../engine/engine';
import { tileColor, valueRank } from '../campaign/worlds';
import { audio, buzz } from '../game/audio';
import { MarkCoral, MarkFlame, MarkFrost, MarkGear, MarkGoal, MarkLantern, MarkMagnet, MarkStar } from './icons';

/** Timeline constants, mirrored in ANIMATION_SPEC.md. */
export const T_FLY = 120;
export const T_SETTLE = 100;
const DRAG_SLOP = 8;

export interface BoardHandle {
  /** Resolves any merge that is mid-flight (commits it once) and drops queued input. */
  flush(): void;
  clearSelection(): void;
  focus(): void;
}

export interface BoardProps {
  world: number;
  rules: Rules;
  state: GameState;
  /** Smallest starting tile, for colour ranking. */
  base: number;
  /** No board input (cleared board, open dialog). */
  locked: boolean;
  reduced: boolean;
  hint: Move | null;
  hintSeq: number;
  guide: Move | null;
  undoFx: { cells: number[]; seq: number } | null;
  entrySeq: number;
  deadSeq: number;
  cleared: boolean;
  milestone: boolean;
  /** The committed board right now (the store's truth, which can be newer than the last render). */
  peek: () => GameState;
  /** Commits through the store. Returns null if the engine rejects the move. */
  commit: (from: number, to: number) => MoveEvents | null;
  onInvalid: (reason: BlockReason | 'frozen-pick') => void;
  announce: (text: string) => void;
}

const cx = (...xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(' ');
const PORTAL_LETTERS = ['A', 'B', 'C', 'D'];
const EMBER_PIPS = ['I', 'II', 'III', 'IV'];

interface Pending {
  id: number;
  from: number;
  to: number;
  timer: number;
  anim: Animation | null;
  el: HTMLElement | null;
}

export const Board = forwardRef<BoardHandle, BoardProps>(function Board(props, ref) {
  const { world, rules, state, base, locked, reduced, hint, guide, undoFx, cleared } = props;
  const def = rules.def;
  const { w, h } = def;

  const boardRef = useRef<HTMLDivElement>(null);
  const fxRef = useRef<HTMLDivElement>(null);
  const tileEls = useRef(new Map<number, HTMLElement>());

  const [selected, setSelected] = useState<number | null>(null);
  /** Selection as the handlers see it: updated at once, not on the next render. */
  const selRef = useRef<number | null>(null);
  const setSel = useCallback((v: number | null) => {
    selRef.current = v;
    setSelected(v);
  }, []);
  const [dragCell, setDragCell] = useState<number | null>(null);
  const [flyCell, setFlyCell] = useState<number | null>(null);
  const [hover, setHover] = useState(-1);
  const [cursor, setCursor] = useState<number>(() => {
    const first = state.vals.findIndex((v) => v > 0);
    return first >= 0 ? first : 0;
  });
  const [kbd, setKbd] = useState(false);
  const [lastMove, setLastMove] = useState<(MoveEvents & { seq: number }) | null>(null);
  const [entering, setEntering] = useState(true);

  // Live values for handlers that outlive a render.
  const live = useRef({ rules, state, locked, reduced, props });
  live.current = { rules, state, locked, reduced, props };

  const pending = useRef<Pending | null>(null);
  const queued = useRef<Move | null>(null);
  const busyUntil = useRef(0);
  const settleTimer = useRef(0);
  const moveId = useRef(0);
  const drag = useRef<{ id: number; cell: number; sx: number; sy: number; moved: boolean; el: HTMLElement; hover: number } | null>(
    null,
  );
  const timers = useRef<number[]>([]);

  // ------------------------------------------------------------ geometry
  const cellStyle = (c: number): CSSProperties => ({
    left: `${((c % w) / w) * 100}%`,
    top: `${(((c / w) | 0) / h) * 100}%`,
    width: `${100 / w}%`,
    height: `${100 / h}%`,
  });
  /** Client rect of a cell, measured now, so zoom / resize can never desync hit-testing. */
  const cellRect = useCallback(
    (c: number) => {
      const r = boardRef.current!.getBoundingClientRect();
      const cw = r.width / w;
      const ch = r.height / h;
      return { x: r.left + (c % w) * cw, y: r.top + ((c / w) | 0) * ch, w: cw, h: ch };
    },
    [w, h],
  );
  const cellAt = useCallback(
    (clientX: number, clientY: number): number => {
      const el = boardRef.current;
      if (!el) return -1;
      const r = el.getBoundingClientRect();
      if (clientX < r.left || clientY < r.top || clientX >= r.right || clientY >= r.bottom) return -1;
      const x = Math.min(w - 1, Math.floor(((clientX - r.left) / r.width) * w));
      const y = Math.min(h - 1, Math.floor(((clientY - r.top) / r.height) * h));
      const c = y * w + x;
      return def.cells[c] >= 0 ? c : -1;
    },
    [w, h, def],
  );

  // ------------------------------------------------------------ transient fx
  const later = (fn: () => void, ms: number) => {
    const t = window.setTimeout(fn, ms);
    timers.current.push(t);
    return t;
  };
  const fx = useCallback((cls: string, x: number, y: number, size: number, life: number, vars?: Record<string, string>) => {
    const layer = fxRef.current;
    if (!layer) return null;
    const el = document.createElement('div');
    el.className = `fx ${cls}`;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.setProperty('--s', `${size}px`);
    if (vars) for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
    layer.appendChild(el);
    window.setTimeout(() => el.remove(), life);
    return el;
  }, []);
  const center = (c: number) => {
    const r = cellRect(c);
    return { x: r.x + r.w / 2, y: r.y + r.h / 2, s: r.w };
  };
  const bits = (c: number, n: number, cls: string, spread = 0.9) => {
    const p = center(c);
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.6;
      const d = p.s * (0.45 + Math.random() * spread * 0.5);
      fx(`fx-bit ${cls}`, p.x, p.y, p.s * 0.12, 700, {
        '--dx': `${Math.cos(a) * d}px`,
        '--dy': `${Math.sin(a) * d}px`,
        '--r': `${Math.round(Math.random() * 360)}deg`,
      });
    }
  };
  const travel = (cls: string, ax: number, ay: number, bx: number, by: number, size: number, ms: number) => {
    const el = fx(`fx-dot ${cls}`, ax, ay, size, ms + 80);
    el?.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.6)', opacity: 0.2 },
        { transform: `translate(calc(-50% + ${(bx - ax) / 2}px), calc(-50% + ${(by - ay) / 2}px)) scale(1.2)`, opacity: 1, offset: 0.5 },
        { transform: `translate(calc(-50% + ${bx - ax}px), calc(-50% + ${by - ay}px)) scale(0.7)`, opacity: 0.9 },
      ],
      { duration: ms, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' },
    );
  };

  /** Everything that plays after a commit. Never blocks input. */
  const playMoveFx = useCallback(
    (ev: MoveEvents) => {
      if (live.current.reduced || !boardRef.current) return;
      const p = center(ev.to);
      fx(`fx-ring w${world}`, p.x, p.y, p.s, 520);
      if (world === 0) bits(ev.to, 5, 'paper');
      else if (world === 1) later(() => fx(`fx-ring w1 second`, p.x, p.y, p.s, 620), 90);
      else if (world === 2) bits(ev.to, 5, 'sparkbit');
      else if (world === 4) bits(ev.to, 4, 'glint', 0.4);
      else if (world === 7) bits(ev.to, 6, 'emberbit');
      else if (world === 8) fx('fx-twinkle', p.x, p.y, p.s, 600);
      else if (world === 9) fx('fx-facet', p.x, p.y, p.s, 600);

      if (ev.via === 'portal') {
        const a = center(ev.from);
        fx('fx-ring portal', a.x, a.y, a.s, 520);
        fx('fx-ring portal', p.x, p.y, p.s, 520);
      }
      if (ev.relay >= 0) {
        const pip = document.querySelector<HTMLElement>(`[data-objective="relay-${rules.relayIdx.get(ev.relay)}"]`);
        if (pip) {
          const r = pip.getBoundingClientRect();
          travel('spark', p.x, p.y, r.left + r.width / 2, r.top + r.height / 2, p.s * 0.22, 460);
        }
        fx('fx-glow', p.x, p.y, p.s, 700);
      }
      if (ev.star >= 0) {
        bits(ev.to, 6, 'starbit', 0.7);
        const pip = document.querySelector<HTMLElement>(`[data-objective="star-${ev.star}"]`);
        if (pip) {
          const r = pip.getBoundingClientRect();
          travel('starlight', p.x, p.y, r.left + r.width / 2, r.top + r.height / 2, p.s * 0.18, 420);
        }
      }
      for (const c of ev.thawed) bits(c, 7, 'shard', 0.8);
      if (ev.burnt >= 0) {
        const a = center(ev.from);
        fx('fx-glow ember', (a.x + p.x) / 2, (a.y + p.y) / 2, p.s * 0.8, 700);
      }
      if (ev.win) {
        later(() => {
          fx(`fx-ring win w${world}`, p.x, p.y, p.s * 1.6, 900);
          bits(ev.to, live.current.props.milestone ? 18 : 10, 'confetti', 1.6);
        }, 120);
        if (live.current.props.milestone) later(() => bits(ev.to, 14, 'confetti', 2.4), 420);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [world, rules, fx, cellRect],
  );

  // ------------------------------------------------------------ move timeline
  const settleDone = useCallback(() => {
    settleTimer.current = 0;
    const q = queued.current;
    queued.current = null;
    if (q) attemptRef.current(q.from, q.to);
  }, []);

  /** t = 120 ms: the single commit point. Guarded by the pending id, so it can only run once per move. */
  const finish = useCallback(
    (id: number, withFx: boolean) => {
      const p = pending.current;
      if (!p || p.id !== id) return;
      pending.current = null;
      window.clearTimeout(p.timer);
      setFlyCell(null);
      const ev = live.current.props.commit(p.from, p.to);
      if (!ev) {
        p.anim?.cancel();
        p.el?.classList.remove('flying');
        return;
      }
      setLastMove({ ...ev, seq: id });
      setCursor(ev.to);
      if (withFx) playMoveFx(ev);
      busyUntil.current = performance.now() + (live.current.reduced || !withFx ? 0 : T_SETTLE);
      if (settleTimer.current) window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(settleDone, live.current.reduced || !withFx ? 0 : T_SETTLE);
    },
    [playMoveFx, settleDone],
  );

  const shake = (c: number) => {
    const el = tileEls.current.get(c);
    if (!el) return;
    if (live.current.reduced) {
      el.classList.add('flash-bad');
      later(() => el.classList.remove('flash-bad'), 260);
      return;
    }
    el.animate(
      [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-7%)' },
        { transform: 'translateX(6%)' },
        { transform: 'translateX(-4%)' },
        { transform: 'translateX(0)' },
      ],
      { duration: 240, easing: 'ease-out' },
    );
  };

  const attempt = useCallback(
    (from: number, to: number, startTransform?: string) => {
      const L = live.current;
      if (L.locked) return;
      if (pending.current || performance.now() < busyUntil.current) {
        // one move may wait for the board to accept input again; it is re-validated when it runs
        queued.current = { from, to };
        return;
      }
      // t = 0: validate against the live board
      const st = moveStatus(L.rules, L.props.peek(), from, to);
      if (!st.ok) {
        shake(to);
        L.props.onInvalid(st.reason);
        return;
      }
      setSel(null);
      const id = ++moveId.current;
      const el = tileEls.current.get(from) ?? null;
      if (L.reduced || !el || !boardRef.current) {
        pending.current = { id, from, to, timer: 0, anim: null, el: null };
        finish(id, true);
        return;
      }
      const a = cellRect(from);
      const b = cellRect(to);
      const start = startTransform ?? 'translate(0px, 0px) scale(1.06)';
      el.style.transform = '';
      el.classList.add('flying');
      setFlyCell(from);
      const frames =
        st.via === 'portal'
          ? [
              { transform: start, opacity: 1 },
              { transform: 'translate(0px, 0px) scale(0.15)', opacity: 0 },
            ]
          : [{ transform: start }, { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(0.9)` }];
      let anim: Animation | null = null;
      try {
        anim = el.animate(frames, { duration: T_FLY, easing: 'cubic-bezier(.35,0,.75,.35)', fill: 'forwards' });
      } catch {
        anim = null;
      }
      if (st.via === 'portal') {
        const pa = center(from);
        const pb = center(to);
        travel('portal', pa.x, pa.y, pb.x, pb.y, pa.s * 0.26, T_FLY + 120);
      }
      const timer = window.setTimeout(() => finish(id, true), T_FLY);
      pending.current = { id, from, to, timer, anim, el };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [finish, cellRect],
  );
  const attemptRef = useRef(attempt);
  attemptRef.current = attempt;

  const flush = useCallback(() => {
    queued.current = null;
    if (settleTimer.current) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = 0;
    }
    const p = pending.current;
    if (p) finish(p.id, false);
    busyUntil.current = 0;
    queued.current = null;
  }, [finish]);

  useImperativeHandle(
    ref,
    () => ({
      flush,
      clearSelection: () => setSel(null),
      focus: () => boardRef.current?.focus({ preventScroll: true }),
    }),
    [flush],
  );

  // Leaving the screen mid-flight: the validated merge still lands exactly once; visuals are dropped.
  useEffect(() => {
    const tm = timers.current;
    return () => {
      const p = pending.current;
      if (p) {
        pending.current = null;
        window.clearTimeout(p.timer);
        live.current.props.commit(p.from, p.to);
      }
      if (settleTimer.current) window.clearTimeout(settleTimer.current);
      tm.forEach((t) => window.clearTimeout(t));
    };
  }, []);

  // Board entry runs once per mount / restart.
  useEffect(() => {
    setEntering(true);
    const t = window.setTimeout(() => setEntering(false), reduced ? 0 : 420 + (w + h) * 28);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.entrySeq]);

  // Dead-end feedback: one short shake of the whole board (the panel explains why).
  useEffect(() => {
    if (!props.deadSeq || reduced) return;
    try {
      boardRef.current?.animate(
        [
          { transform: 'translateX(0)' },
          { transform: 'translateX(-6px)' },
          { transform: 'translateX(5px)' },
          { transform: 'translateX(-3px)' },
          { transform: 'translateX(0)' },
        ],
        { duration: 360, easing: 'ease-out' },
      );
    } catch {
      /* no WAAPI */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.deadSeq]);

  // The tile under a held finger was merged away or reset: end that gesture cleanly.
  useEffect(() => {
    const d = drag.current;
    if (d && !d.el.isConnected) {
      drag.current = null;
      setDragCell(null);
      setHover(-1);
    }
  });

  // Selection cannot outlive its tile; an undo / restart also clears the last-move accents.
  useEffect(() => {
    if (selected !== null && !(state.vals[selected] > 0)) setSel(null);
  }, [state, selected]);
  useEffect(() => {
    if (undoFx) setLastMove(null);
  }, [undoFx]);
  useEffect(() => {
    setLastMove(null);
    setSel(null);
  }, [props.entrySeq]);
  useEffect(() => {
    if (locked) {
      setSel(null);
      cancelDrag(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked]);

  // ------------------------------------------------------------ selection
  const select = (c: number) => {
    const L = live.current;
    if (L.props.peek().frozen.includes(c)) {
      shake(c);
      L.props.onInvalid('frozen-pick');
      return;
    }
    setSel(c);
    audio.play('select');
    buzz(8);
  };

  const tap = (c: number) => {
    const L = live.current;
    if (L.locked) return;
    const now = L.props.peek();
    const sel = selRef.current !== null && now.vals[selRef.current] > 0 ? selRef.current : null;
    if (!(now.vals[c] > 0)) {
      setSel(null);
      return;
    }
    if (sel === null) return select(c);
    if (sel === c) return setSel(null);
    const st = moveStatus(L.rules, now, sel, c);
    if (st.ok) return attempt(sel, c);
    if (st.reason === 'not-linked' || st.reason === 'value' || st.reason === 'no-tile') return select(c);
    shake(c);
    L.props.onInvalid(st.reason);
  };

  // ------------------------------------------------------------ pointer / drag
  const returnTile = (el: HTMLElement, quiet: boolean) => {
    const from = el.style.transform;
    el.style.transform = '';
    el.classList.remove('lifted');
    if (live.current.reduced || !from) return;
    try {
      el.animate([{ transform: from }, { transform: 'translate(0px, 0px) scale(1)' }], {
        duration: quiet ? 150 : 210,
        easing: quiet ? 'ease-out' : 'cubic-bezier(.3,1.6,.5,1)',
      });
    } catch {
      /* no WAAPI: snap back */
    }
  };
  function cancelDrag(quiet: boolean) {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    try {
      d.el.releasePointerCapture(d.id);
    } catch {
      /* already released */
    }
    if (d.moved) returnTile(d.el, quiet);
    setDragCell(null);
    setHover(-1);
  }

  const onPointerDown = (e: RPointerEvent<HTMLElement>, c: number) => {
    audio.unlock();
    setKbd(false);
    if (live.current.locked) return;
    // a gesture whose tile has since left the board can no longer finish: drop it
    if (drag.current && !drag.current.el.isConnected) drag.current = null;
    // a second finger / button never starts a competing gesture
    if (drag.current || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (pending.current?.from === c) return;
    const el = e.currentTarget;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
    drag.current = { id: e.pointerId, cell: c, sx: e.clientX, sy: e.clientY, moved: false, el, hover: -1 };
    setCursor(c);
  };
  const onPointerMove = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < DRAG_SLOP) return;
      if (live.current.props.peek().frozen.includes(d.cell)) {
        // frozen tiles do not lift
        drag.current = null;
        shake(d.cell);
        live.current.props.onInvalid('frozen-pick');
        return;
      }
      d.moved = true;
      d.el.classList.add('lifted');
      setSel(d.cell);
      setDragCell(d.cell);
      audio.play('select');
      buzz(8);
    }
    d.el.style.transform = `translate(${dx}px, ${dy}px) scale(1.1)`;
    const over = cellAt(e.clientX, e.clientY);
    if (over !== d.hover) {
      d.hover = over;
      setHover(over);
    }
  };
  const onPointerUp = (e: RPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    try {
      d.el.releasePointerCapture(d.id);
    } catch {
      /* already released */
    }
    setDragCell(null);
    setHover(-1);
    if (!d.moved) {
      tap(d.cell);
      return;
    }
    const L = live.current;
    const now = L.props.peek();
    const target = cellAt(e.clientX, e.clientY);
    d.el.classList.remove('lifted');
    if (target < 0 || target === d.cell || !(now.vals[target] > 0)) {
      // dropped outside the board, back home, or on an empty cell: a quiet cancel
      returnTile(d.el, true);
      setSel(null);
      return;
    }
    const st = moveStatus(L.rules, now, d.cell, target);
    if (!st.ok || pending.current || performance.now() < busyUntil.current) {
      returnTile(d.el, st.ok);
      if (!st.ok) {
        setSel(null);
        shake(target);
        L.props.onInvalid(st.reason);
      } else attempt(d.cell, target);
      return;
    }
    attempt(d.cell, target, d.el.style.transform);
  };
  const onPointerCancel = (e: RPointerEvent<HTMLElement>) => {
    if (drag.current && e.pointerId === drag.current.id) {
      cancelDrag(true);
      setSel(null);
    }
  };

  // ------------------------------------------------------------ keyboard
  const describe = (c: number): string => {
    const L = live.current;
    const v = L.state.vals[c];
    const parts = [`Row ${((c / w) | 0) + 1}, column ${(c % w) + 1}`];
    parts.push(v > 0 ? `tile ${v}` : 'empty');
    if (L.state.frozen.includes(c)) parts.push('frozen');
    if (def.goal === c) parts.push('goal cell');
    if (def.relays.includes(c)) parts.push(L.state.lit & (1 << rules.relayIdx.get(c)!) ? 'lantern, lit' : 'lantern, unlit');
    const si = def.stars.indexOf(c);
    if (si >= 0) parts.push(`star ${si + 1}${si < L.state.star ? ', claimed' : ''}`);
    const pi = def.portals.findIndex((p) => p.includes(c));
    if (pi >= 0) parts.push(`portal ${PORTAL_LETTERS[pi]}`);
    const sel = selRef.current;
    if (sel !== null && sel !== c && moveStatus(L.rules, L.state, sel, c).ok) parts.push('legal target');
    return parts.join(', ');
  };

  const stepCursor = (dx: number, dy: number) => {
    let x = cursor % w;
    let y = (cursor / w) | 0;
    for (let i = 0; i < Math.max(w, h); i++) {
      x += dx;
      y += dy;
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const c = y * w + x;
      if (def.cells[c] >= 0) {
        setCursor(c);
        props.announce(describe(c));
        return;
      }
    }
  };

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const dirs: Record<string, [number, number]> = {
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
    };
    const L = live.current;
    if (dirs[e.key]) {
      e.preventDefault();
      setKbd(true);
      audio.unlock();
      const [dx, dy] = dirs[e.key];
      if (e.shiftKey && !L.locked) {
        // Shift + arrow: merge the selected (or focused) tile straight in that direction
        const from = selRef.current ?? cursor;
        const x = (from % w) + dx;
        const y = ((from / w) | 0) + dy;
        if (x >= 0 && y >= 0 && x < w && y < h && L.props.peek().vals[from] > 0) attempt(from, y * w + x);
        return;
      }
      stepCursor(dx, dy);
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setKbd(true);
      audio.unlock();
      tap(cursor);
      return;
    }
    if (e.key === 'Escape' && selRef.current !== null) {
      e.preventDefault();
      e.stopPropagation();
      setSel(null);
      return;
    }
    if ((e.key === 'p' || e.key === 'P') && rules.portalOf.has(cursor)) {
      e.preventDefault();
      setKbd(true);
      const other = rules.portalOf.get(cursor)!;
      setCursor(other);
      props.announce(describe(other));
    }
  };

  // ------------------------------------------------------------ derived view state
  const active = dragCell ?? selected;
  const targets = useMemo(
    () => (active !== null && !locked ? targetsFrom(rules, state, active) : []),
    [active, rules, state, locked],
  );
  /** Linked, same-value tiles a rule currently refuses, with the reason. */
  const refused = useMemo(() => {
    const m = new Map<number, BlockReason>();
    if (active === null || locked) return m;
    for (const l of rules.links[active]) {
      const st = moveStatus(rules, state, active, l.to);
      if (!st.ok && (st.reason === 'frozen' || st.reason === 'one-way' || st.reason === 'value-edge' || st.reason === 'burnt'))
        m.set(l.to, st.reason);
    }
    return m;
  }, [active, rules, state, locked]);

  const activeValue = active !== null ? state.vals[active] : 0;
  const finalCell = cleared ? state.vals.findIndex((v) => v > 0) : -1;
  const ringOf = (c: number) =>
    finalCell < 0 ? 0 : Math.abs((c % w) - (finalCell % w)) + Math.abs(((c / w) | 0) - ((finalCell / w) | 0));
  const mid = (a: number, b: number) => ({
    left: `${(((a % w) + (b % w)) / 2 + 0.5) * (100 / w)}%`,
    top: `${((((a / w) | 0) + ((b / w) | 0)) / 2 + 0.5) * (100 / h)}%`,
  });
  const axis = (a: number, b: number) => (((a / w) | 0) === ((b / w) | 0) ? 'h' : 'v');
  const cxy = (c: number) => ({ x: (c % w) + 0.5, y: ((c / w) | 0) + 0.5 });
  const show = hint ?? guide;
  // The route is drawn in the gap between the two numbers so neither is covered.
  const hintLen = show ? Math.hypot((show.to % w) - (show.from % w), ((show.to / w) | 0) - ((show.from / w) | 0)) : 1;
  const hintSpan: [number, number] = [0.34 / hintLen, 1 - 0.4 / hintLen];

  const playable: number[] = [];
  for (let c = 0; c < def.cells.length; c++) if (def.cells[c] !== -2) playable.push(c);

  return (
    <div
      className={cx('board', `board-w${world}`, entering && !reduced && 'entering', cleared && 'cleared', kbd && 'kbd', active !== null && 'has-active')}
      ref={boardRef}
      style={{ '--w': w, '--h': h } as CSSProperties}
      tabIndex={0}
      data-autofocus
      role="group"
      aria-label={`Puzzle board, ${h} rows by ${w} columns. Arrow keys move, Enter selects or merges, Shift plus arrow merges in that direction.`}
      onKeyDown={onKeyDown}
      onPointerDown={(e) => {
        audio.unlock();
        if (!(e.target as HTMLElement).closest('.tile')) setSel(null);
      }}
      key={`board-${props.entrySeq}`}
    >
      {/* cells */}
      {playable.map((c) => {
        const blocked = def.cells[c] === BLOCK;
        const pi = def.portals.findIndex((p) => p.includes(c));
        return (
          <div
            key={`c${c}`}
            className={cx(
              'cell',
              blocked && 'coral',
              def.goal === c && 'goal',
              pi >= 0 && `portal portal-${pi}`,
              cleared && 'fin',
              cleared && ringOf(c) % 2 === 1 && 'fin-alt',
              blocked && lastMove && `ripple`,
            )}
            style={
              {
                ...cellStyle(c),
                '--d': (c % w) + ((c / w) | 0),
                '--ring': ringOf(c),
                '--rd': lastMove ? Math.abs((c % w) - (lastMove.to % w)) + Math.abs(((c / w) | 0) - ((lastMove.to / w) | 0)) : 0,
              } as CSSProperties
            }
          >
            <span className="cell-face" />
            {blocked && (
              <>
                <MarkCoral />
                {lastMove && !reduced && (
                  <svg key={lastMove.seq} className="coral-trace" viewBox="0 0 100 100" aria-hidden="true">
                    <rect x="8" y="8" width="84" height="84" rx="20" pathLength={100} />
                  </svg>
                )}
              </>
            )}
            {def.goal === c && <span className={cx('goal-ring', lastMove?.to === c && 'pulse')} key={lastMove?.to === c ? lastMove.seq : 'g'} />}
            {pi >= 0 && <span className="portal-ring" />}
          </div>
        );
      })}

      {/* portal links and constellation */}
      <svg className="links" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
        {def.portals.map(([a, b], i) => {
          const A = cxy(a);
          const B = cxy(b);
          const used = lastMove?.via === 'portal' && ((lastMove.from === a && lastMove.to === b) || (lastMove.from === b && lastMove.to === a));
          return (
            <line
              key={`p${i}-${used ? lastMove!.seq : ''}`}
              className={cx('portal-link', `portal-${i}`, used && 'used', (active === a || active === b) && 'live')}
              x1={A.x}
              y1={A.y}
              x2={B.x}
              y2={B.y}
            />
          );
        })}
        {def.stars.slice(1).map((c, i) => {
          if (i + 1 >= state.star) return null;
          const A = cxy(def.stars[i]);
          const B = cxy(c);
          const fresh = lastMove?.star === i + 1;
          return (
            <line
              key={`s${i}-${fresh ? lastMove!.seq : ''}`}
              className={cx('const-line', fresh && 'fresh')}
              x1={A.x}
              y1={A.y}
              x2={B.x}
              y2={B.y}
              pathLength={1}
            />
          );
        })}
      </svg>

      {/* tiles */}
      {playable.map((c) => {
        const v = state.vals[c];
        if (!(v > 0)) return null;
        const col = tileColor(world, valueRank(v, base));
        const frozen = state.frozen.includes(c);
        const isTarget = targets.includes(c);
        const landed = lastMove?.to === c;
        const thawing = lastMove?.thawed.includes(c);
        const why = refused.get(c);
        return (
          <button
            key={`t${c}`}
            type="button"
            tabIndex={-1}
            ref={(el) => {
              if (el) tileEls.current.set(c, el);
              else tileEls.current.delete(c);
            }}
            className={cx(
              'tile',
              selected === c && 'selected',
              dragCell === c && 'dragging lifted',
              flyCell === c && 'flying',
              isTarget && 'target',
              isTarget && hover === c && 'hot',
              why && 'refused',
              frozen && 'frozen',
              active !== null && active !== c && !isTarget && 'dim',
              undoFx?.cells.includes(c) && 'undone',
              show?.from === c && 'hint-from',
              show?.to === c && 'hint-to',
              cleared && 'final',
            )}
            style={
              {
                ...cellStyle(c),
                '--tile-bg': col.bg,
                '--tile-ink': col.ink,
                '--tile-rim': col.rim,
                '--d': (c % w) + ((c / w) | 0),
              } as CSSProperties
            }
            aria-label={describe(c)}
            aria-pressed={selected === c}
            data-cell={c}
            onPointerDown={(e) => onPointerDown(e, c)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onLostPointerCapture={onPointerCancel}
            onClick={(e) => {
              // assistive-technology activation arrives as a click with no pointer sequence
              if (e.detail === 0) tap(c);
            }}
          >
            <span
              className={cx('face', landed && `settle settle-w${world}`, undoFx?.cells.includes(c) && 'rewind')}
              key={landed ? `m${lastMove!.seq}` : undoFx?.cells.includes(c) ? `u${undoFx.seq}` : 'f'}
            >
              <span className="num" data-len={String(v).length}>
                {v}
              </span>
            </span>
            {frozen && (
              <span className="frost">
                <MarkFrost />
              </span>
            )}
            {thawing && !reduced && <span className="thaw" key={`th${lastMove!.seq}`} />}
            {isTarget && hover === c && <span className="sum-preview">{v * 2}</span>}
            {why && <span className="refuse-badge" title={why} />}
          </button>
        );
      })}

      {/* corner badges sit above tiles so a tile never hides a rule */}
      {playable.map((c) => {
        const relay = rules.relayIdx.get(c);
        const si = def.stars.indexOf(c);
        const pi = def.portals.findIndex((p) => p.includes(c));
        if (relay === undefined && si < 0 && pi < 0 && def.goal !== c) return null;
        const lit = relay !== undefined && !!(state.lit & (1 << relay));
        return (
          <div key={`b${c}`} className="badges" style={cellStyle(c)} aria-hidden="true">
            {def.goal === c && (
              <span className="badge badge-goal">
                <MarkGoal />
              </span>
            )}
            {relay !== undefined && (
              <span className={cx('badge badge-lantern', lit && 'lit', lit && lastMove?.relay === c && 'fresh')}>
                <MarkLantern />
              </span>
            )}
            {si >= 0 && (
              <span className={cx('badge badge-star', si < state.star && 'claimed', si === state.star && 'next', lastMove?.star === si && 'fresh')}>
                <MarkStar />
                <b>{si + 1}</b>
              </span>
            )}
            {pi >= 0 && <span className={`badge badge-portal portal-${pi}`}>{PORTAL_LETTERS[pi]}</span>}
          </div>
        );
      })}

      {/* edge rules */}
      {def.oneWay.map(([from, to], i) => {
        const dx = (to % w) - (from % w);
        const dy = ((to / w) | 0) - ((from / w) | 0);
        const rot = dx === 1 ? 0 : dy === 1 ? 90 : dx === -1 ? 180 : 270;
        const crossed = lastMove?.oneWay && edgeKey(lastMove.from, lastMove.to) === edgeKey(from, to);
        const ready = active === from && targets.includes(to);
        const wrong = active === to && refused.get(from) === 'one-way';
        return (
          <div
            key={`ow${i}-${crossed ? lastMove!.seq : ''}`}
            className={cx('edge edge-gear', crossed && 'turn', ready && 'ready', wrong && 'wrong')}
            data-axis={axis(from, to)}
            style={{ ...mid(from, to), '--rot': `${rot}deg` } as CSSProperties}
            aria-hidden="true"
          >
            <span className="edge-icon">
              <MarkGear />
            </span>
          </div>
        );
      })}
      {def.valueEdges.map(([a, b, v], i) => {
        const near = active === a || active === b;
        const crossed = lastMove?.valueEdge && edgeKey(lastMove.from, lastMove.to) === edgeKey(a, b);
        return (
          <div
            key={`ve${i}-${crossed ? lastMove!.seq : ''}`}
            className={cx('edge edge-magnet', near && activeValue === v && 'match', near && activeValue !== v && 'mismatch', crossed && 'crossed')}
            data-axis={axis(a, b)}
            style={mid(a, b) as CSSProperties}
            aria-hidden="true"
          >
            <span className="edge-icon">
              <MarkMagnet />
              <b>{v}</b>
            </span>
          </div>
        );
      })}
      {def.onceEdges.map(([a, b, g], i) => {
        const spent = !!(state.burnt & (1 << g));
        const usedNow = lastMove?.burnt === g && edgeKey(lastMove.from, lastMove.to) === edgeKey(a, b);
        const freshDark = lastMove?.burnt === g && !usedNow;
        return (
          <div
            key={`oe${i}-${usedNow || freshDark ? lastMove!.seq : ''}`}
            className={cx('edge edge-ember', `ember-${g}`, spent && 'spent', usedNow && 'used', freshDark && 'snuffed')}
            data-axis={axis(a, b)}
            style={mid(a, b) as CSSProperties}
            aria-hidden="true"
          >
            <span className="edge-icon">
              <MarkFlame />
              <b>{EMBER_PIPS[g]}</b>
            </span>
          </div>
        );
      })}

      {/* hint / tutorial guide: source first, then the route, then the destination */}
      {show && state.vals[show.from] > 0 && state.vals[show.to] > 0 && (
        <svg
          key={`h${props.hintSeq}-${show.from}-${show.to}-${hint ? 'h' : 'g'}`}
          className={cx('hint-layer', hint ? 'is-hint' : 'is-guide')}
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <defs>
            <marker id="hint-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="3.2" markerHeight="3.2" orient="auto-start-reverse">
              <path d="M1 1 9 5 1 9Z" className="hint-head" />
            </marker>
          </defs>
          <rect className="hint-src" x={(show.from % w) + 0.06} y={((show.from / w) | 0) + 0.06} width="0.88" height="0.88" rx="0.2" pathLength={1} />
          <line
            className="hint-path"
            x1={cxy(show.from).x + (cxy(show.to).x - cxy(show.from).x) * hintSpan[0]}
            y1={cxy(show.from).y + (cxy(show.to).y - cxy(show.from).y) * hintSpan[0]}
            x2={cxy(show.from).x + (cxy(show.to).x - cxy(show.from).x) * hintSpan[1]}
            y2={cxy(show.from).y + (cxy(show.to).y - cxy(show.from).y) * hintSpan[1]}
            pathLength={1}
            markerEnd="url(#hint-arrow)"
          />
          <rect className="hint-dst" x={(show.to % w) + 0.06} y={((show.to / w) | 0) + 0.06} width="0.88" height="0.88" rx="0.2" pathLength={1} />
        </svg>
      )}

      {kbd && <div className="cursor-ring" style={cellStyle(cursor)} aria-hidden="true" />}
      {/* effects live on <body> in viewport coordinates, so they can reach the objective strip */}
      {createPortal(<div className="fx-layer" ref={fxRef} aria-hidden="true" />, document.body)}
    </div>
  );
});
