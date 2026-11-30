/**
 * Tiny synthesised sound set. Every world has its own texture (wave shape,
 * scale, filter and tail). No audio files; falls back to silence wherever
 * Web Audio or vibration is unavailable.
 */

export type Sfx =
  | 'select'
  | 'merge'
  | 'invalid'
  | 'undo'
  | 'restart'
  | 'hint'
  | 'hintUnlock'
  | 'special'
  | 'dead'
  | 'clear'
  | 'milestone'
  | 'unlock'
  | 'ui'
  | 'finale';

interface Texture {
  wave: OscillatorType;
  /** Semitone offsets of the world's scale. */
  scale: number[];
  root: number;
  attack: number;
  release: number;
  filter: number;
  /** Second voice interval in semitones (0 = none). */
  layer: number;
  noise: number;
}

const TEXTURES: Texture[] = [
  { wave: 'triangle', scale: [0, 2, 4, 7, 9], root: 392, attack: 0.004, release: 0.16, filter: 2600, layer: 0, noise: 0.22 }, // paper: soft tick + rustle
  { wave: 'sine', scale: [0, 3, 5, 7, 10], root: 330, attack: 0.012, release: 0.34, filter: 1800, layer: 12, noise: 0 }, // reef: round bubbles
  { wave: 'square', scale: [0, 2, 3, 7, 8], root: 196, attack: 0.002, release: 0.11, filter: 1500, layer: 7, noise: 0.1 }, // foundry: clicks
  { wave: 'sine', scale: [0, 2, 4, 7, 11], root: 440, attack: 0.03, release: 0.5, filter: 3200, layer: 7, noise: 0 }, // cloud: airy fifths
  { wave: 'triangle', scale: [0, 2, 5, 7, 9], root: 587, attack: 0.002, release: 0.42, filter: 5200, layer: 19, noise: 0 }, // frost: glassy bells
  { wave: 'sawtooth', scale: [0, 2, 4, 7, 9], root: 294, attack: 0.003, release: 0.26, filter: 1300, layer: 0, noise: 0 }, // lantern: plucks
  { wave: 'sine', scale: [0, 1, 5, 7, 8], root: 147, attack: 0.006, release: 0.3, filter: 900, layer: 12, noise: 0 }, // caves: low hum
  { wave: 'sawtooth', scale: [0, 3, 5, 6, 10], root: 220, attack: 0.002, release: 0.2, filter: 1100, layer: 0, noise: 0.3 }, // ember: crackle
  { wave: 'sine', scale: [0, 4, 7, 11, 14], root: 523, attack: 0.008, release: 0.7, filter: 4200, layer: 12, noise: 0 }, // observatory: long bells
  { wave: 'triangle', scale: [0, 4, 7, 9, 12], root: 349, attack: 0.006, release: 0.4, filter: 3000, layer: 7, noise: 0.05 }, // summit: bright chord
];

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  muted = false;
  world = 0;

  /** Must be called from a user gesture at least once. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return;
    }
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 0.3);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    } catch {
      this.ctx = null;
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => {});
  }

  private tone(freq: number, when: number, gain: number, tex: Texture, release = tex.release, wave = tex.wave) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = tex.filter;
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + tex.attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + tex.attack + release);
    osc.connect(f).connect(g).connect(this.master!);
    osc.start(t);
    osc.stop(t + tex.attack + release + 0.05);
  }

  private noise(when: number, gain: number, dur: number, freq: number) {
    const ctx = this.ctx!;
    if (!this.noiseBuf) return;
    const t = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  private note(tex: Texture, step: number): number {
    const oct = Math.floor(step / tex.scale.length);
    const semi = tex.scale[((step % tex.scale.length) + tex.scale.length) % tex.scale.length] + 12 * oct;
    return tex.root * Math.pow(2, semi / 12);
  }

  play(kind: Sfx, rank = 0) {
    if (this.muted || !this.ctx || !this.master || this.ctx.state !== 'running') return;
    try {
      const tex = TEXTURES[this.world] ?? TEXTURES[0];
      const n = (s: number) => this.note(tex, s);
      switch (kind) {
        case 'select':
          this.tone(n(2), 0, 0.12, tex, 0.07);
          break;
        case 'merge': {
          const step = Math.min(9, rank);
          this.tone(n(step), 0, 0.22, tex);
          if (tex.layer) this.tone(n(step) * Math.pow(2, tex.layer / 12), 0.03, 0.09, tex);
          if (tex.noise) this.noise(0, tex.noise * 0.5, 0.09, tex.filter);
          break;
        }
        case 'invalid':
          this.tone(n(0) / 2, 0, 0.14, tex, 0.09, 'square');
          this.tone(n(0) / 2.12, 0.07, 0.12, tex, 0.09, 'square');
          break;
        case 'undo':
          this.tone(n(3), 0, 0.12, tex, 0.08);
          this.tone(n(1), 0.06, 0.12, tex, 0.1);
          break;
        case 'restart':
          [4, 2, 0].forEach((s, i) => this.tone(n(s), i * 0.05, 0.11, tex, 0.09));
          break;
        case 'hint':
          this.tone(n(4), 0, 0.12, tex, 0.2, 'sine');
          this.tone(n(6), 0.14, 0.12, tex, 0.3, 'sine');
          break;
        case 'hintUnlock':
          this.tone(n(5), 0, 0.08, tex, 0.25, 'sine');
          break;
        case 'special':
          this.tone(n(5 + (rank % 4)), 0.02, 0.14, tex, tex.release * 1.4);
          this.tone(n(7 + (rank % 4)), 0.1, 0.1, tex, tex.release * 1.6);
          break;
        case 'dead':
          this.tone(n(1) / 2, 0, 0.14, tex, 0.3, 'triangle');
          this.tone(n(0) / 2, 0.16, 0.14, tex, 0.4, 'triangle');
          break;
        case 'clear':
          [0, 2, 4, 5].forEach((s, i) => this.tone(n(s + 5), i * 0.08, 0.16, tex, 0.35));
          break;
        case 'milestone':
          [0, 2, 4, 5, 7, 9].forEach((s, i) => this.tone(n(s + 5), i * 0.09, 0.16, tex, 0.5));
          this.tone(n(0), 0.5, 0.14, tex, 0.9);
          break;
        case 'unlock':
          this.tone(n(4), 0, 0.1, tex, 0.2);
          this.tone(n(7), 0.09, 0.1, tex, 0.3);
          break;
        case 'finale':
          [0, 2, 4, 5, 7, 9, 10, 12].forEach((s, i) => this.tone(n(s), i * 0.11, 0.15, tex, 0.8));
          break;
        case 'ui':
          this.tone(n(3), 0, 0.07, tex, 0.05);
          break;
      }
    } catch {
      /* never let sound break play */
    }
  }
}

export const audio = new AudioEngine();

let hapticsOn = true;
export const setHaptics = (on: boolean) => {
  hapticsOn = on;
};
/** Vibration where supported (mostly Android); a silent no-op elsewhere. */
export function buzz(pattern: number | number[]) {
  if (!hapticsOn) return;
  try {
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    // browsers reject vibration before a real touch; skip quietly instead of logging an intervention
    const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    if (ua && !ua.hasBeenActive) return;
    navigator.vibrate(pattern);
  } catch {
    /* unsupported */
  }
}
