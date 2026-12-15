/**
 * Zero-dependency Web Audio API synthesizer for subtle, refined verdict feedback.
 * Sound preference is persisted in localStorage (`pkc_sound_muted_v1`).
 */

const SOUND_MUTE_KEY = 'pkc_sound_muted_v1';
const SOUND_EVENT = 'pkc-sound-pref-change';

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function isSoundMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SOUND_MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_MUTE_KEY, muted ? '1' : '0');
    window.dispatchEvent(new CustomEvent(SOUND_EVENT, { detail: { muted } }));
  } catch {
    // ignore storage errors
  }
}

export function subscribeSoundPref(cb: (muted: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (e: Event) => {
    const detail = (e as CustomEvent<{ muted: boolean }>).detail;
    cb(Boolean(detail?.muted));
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === SOUND_MUTE_KEY) cb(e.newValue === '1');
  };
  window.addEventListener(SOUND_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SOUND_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}

/** Clean two-note rising harmonic chime ("ding") for Accepted / Correct verdicts. */
export function playCorrectChime(): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const notes = [
      { freq: 523.25, start: now, dur: 0.24, gain: 0.085 }, // C5
      { freq: 783.99, start: now + 0.085, dur: 0.34, gain: 0.095 }, // G5 (pure fifth)
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const amp = ctx.createGain();
      const overAmp = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.freq, n.start);

      overtone.type = 'triangle';
      overtone.frequency.setValueAtTime(n.freq * 2, n.start);

      amp.gain.setValueAtTime(0.0001, n.start);
      amp.gain.exponentialRampToValueAtTime(n.gain, n.start + 0.015);
      amp.gain.exponentialRampToValueAtTime(0.0001, n.start + n.dur);

      overAmp.gain.setValueAtTime(0.0001, n.start);
      overAmp.gain.exponentialRampToValueAtTime(n.gain * 0.16, n.start + 0.012);
      overAmp.gain.exponentialRampToValueAtTime(0.0001, n.start + n.dur * 0.7);

      osc.connect(amp);
      overtone.connect(overAmp);
      amp.connect(ctx.destination);
      overAmp.connect(ctx.destination);

      osc.start(n.start);
      overtone.start(n.start);
      osc.stop(n.start + n.dur + 0.02);
      overtone.stop(n.start + n.dur + 0.02);
    }
  } catch {
    // Never break UI if audio context fails
  }
}

/** Soft, muted low double-pulse thud for Wrong Answer verdicts (never harsh). */
export function playWrongThud(): void {
  if (isSoundMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const pulses = [
      { freqStart: 168, freqEnd: 132, start: now, dur: 0.11 },
      { freqStart: 138, freqEnd: 108, start: now + 0.115, dur: 0.14 },
    ];

    for (const p of pulses) {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const amp = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freqStart, p.start);
      osc.frequency.exponentialRampToValueAtTime(p.freqEnd, p.start + p.dur);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(340, p.start);

      amp.gain.setValueAtTime(0.0001, p.start);
      amp.gain.exponentialRampToValueAtTime(0.08, p.start + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, p.start + p.dur);

      osc.connect(filter);
      filter.connect(amp);
      amp.connect(ctx.destination);

      osc.start(p.start);
      osc.stop(p.start + p.dur + 0.02);
    }
  } catch {
    // ignore
  }
}
