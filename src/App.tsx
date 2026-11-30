import { useEffect, useState } from 'react';
import { worldOf } from './campaign/types';
import { WORLDS } from './campaign/worlds';
import { audio, setHaptics } from './game/audio';
import { continueTarget } from './game/progress';
import { GameScreen } from './ui/GameScreen';
import { Finale, Home, MapScreen, SettingsDialog } from './ui/Screens';
import { store, useReducedMotion, useSnap } from './ui/useStore';

export function App() {
  const snap = useSnap();
  const { data, session } = snap;
  const reduced = useReducedMotion(data.settings.reducedMotion);
  const [settings, setSettings] = useState(false);

  const screen = data.screen === 'game' && !session ? 'map' : data.screen;
  // Screens that are not about one world wear the colours of the world the player would continue in.
  const homeWorld = worldOf(continueTarget(data.completed, data.last) ?? data.last ?? 1);
  const themeWorld =
    screen === 'game' && session
      ? worldOf(session.level)
      : screen === 'map' && data.mapView === 'levels'
        ? data.mapWorld
        : screen === 'finale'
          ? 9
          : homeWorld;
  const theme = WORLDS[themeWorld];

  // Theme and motion flags live on <html> so portalled effects and dialogs inherit them.
  useEffect(() => {
    const root = document.documentElement;
    const c = theme.colors;
    const vars: Record<string, string> = {
      '--bg': c.bg,
      '--bg2': c.bg2,
      '--ink': c.ink,
      '--soft': c.soft,
      '--panel': c.panel,
      '--board': c.board,
      '--cell': c.cell,
      '--edge': c.edge,
      '--accent': c.accent,
      '--accent2': c.accent2,
      '--on-accent': c.onAccent,
    };
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    root.dataset.world = String(themeWorld);
    root.dataset.dark = theme.dark ? '1' : '0';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', c.bg);
  }, [theme, themeWorld]);

  useEffect(() => {
    document.documentElement.dataset.rm = reduced ? '1' : '0';
  }, [reduced]);

  useEffect(() => {
    audio.muted = data.settings.mute;
    setHaptics(data.settings.haptics);
  }, [data.settings.mute, data.settings.haptics]);

  useEffect(() => {
    audio.world = themeWorld;
  }, [themeWorld]);

  // Debug / test hooks, only on demand (?debug) or in dev builds.
  useEffect(() => {
    if (import.meta.env.DEV || new URLSearchParams(location.search).has('debug')) {
      (window as unknown as { __mergeAtlas: unknown }).__mergeAtlas = store;
    }
  }, []);

  return (
    <div className={`app screen-${screen}`}>
      {screen === 'home' && <Home snap={snap} openSettings={() => setSettings(true)} />}
      {screen === 'map' && <MapScreen snap={snap} openSettings={() => setSettings(true)} />}
      {screen === 'game' && session && (
        <GameScreen
          key={`${session.level}:${session.puzzleId}`}
          snap={snap}
          reduced={reduced}
          menuOpen={settings}
          openSettings={() => setSettings(true)}
        />
      )}
      {screen === 'finale' && <Finale snap={snap} />}
      {settings && <SettingsDialog snap={snap} inGame={screen === 'game'} onClose={() => setSettings(false)} />}
    </div>
  );
}
