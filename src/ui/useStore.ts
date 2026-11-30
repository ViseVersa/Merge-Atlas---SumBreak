import { useEffect, useState, useSyncExternalStore } from 'react';
import { GameStore, StorageLike } from '../game/store';

function safeStorage(): StorageLike | null {
  try {
    const k = '__merge_atlas_probe__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    return window.localStorage;
  } catch {
    return null; // private mode / blocked storage: play continues in memory
  }
}

export const store = new GameStore(safeStorage());

export function useSnap() {
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

export function useReducedMotion(setting: 'system' | 'on' | 'off'): boolean {
  const [system, setSystem] = useState(() =>
    typeof window !== 'undefined' && 'matchMedia' in window ? window.matchMedia('(prefers-reduced-motion: reduce)').matches : false,
  );
  useEffect(() => {
    if (!('matchMedia' in window)) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setSystem(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return setting === 'on' || (setting === 'system' && system);
}

export const fmtTime = (ms: number): string => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
