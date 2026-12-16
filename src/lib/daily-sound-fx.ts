/**
 * Zero-dependency Web Audio API synthesizer for Peak Trillion (Krillion-inspired pacing).
 * Respects the global Peakconomics mute toggle via `isSoundMuted()`.
 */

import { isSoundMuted } from '@/lib/sound-fx';
import type { DailyTierPoints } from '@/lib/types';

let dailyCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined' || isSoundMuted()) return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!dailyCtx) {
    dailyCtx = new Ctor();
  }
  if (dailyCtx.state === 'suspended') {
    void dailyCtx.resume().catch(() => {});
  }
  return dailyCtx;
}

function playTone(
  ctx: AudioContext,
  opts: {
    freq: number;
    endFreq?: number;
    start: number;
    dur: number;
    gain: number;
    type?: OscillatorType;
  }
) {
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.freq, opts.start);
  if (opts.endFreq && opts.endFreq !== opts.freq) {
    osc.frequency.exponentialRampToValueAtTime(opts.endFreq, opts.start + opts.dur);
  }
  amp.gain.setValueAtTime(0.0001, opts.start);
  amp.gain.exponentialRampToValueAtTime(opts.gain, opts.start + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.dur);

  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(opts.start);
  osc.stop(opts.start + opts.dur + 0.02);
}

/** Crisp marimba / woodblock countdown tap (step 1 pitched a fifth higher for "Go!"). */
export function playPreviewTick(step: 3 | 2 | 1): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const baseFreq = step === 1 ? 783.99 : 523.25; // G5 on Go, C5 on 3/2
    playTone(ctx, { freq: baseFreq, start: now, dur: 0.11, gain: 0.09, type: 'triangle' });
    playTone(ctx, { freq: baseFreq * 2, start: now, dur: 0.05, gain: 0.025, type: 'sine' });
  } catch {
    // ignore audio errors
  }
}

/** Subtle escapement clock tick during the final 5 seconds of the 25s answer clock. */
export function playUrgentTick(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    playTone(ctx, { freq: 1120, endFreq: 840, start: now, dur: 0.045, gain: 0.055, type: 'triangle' });
  } catch {
    // ignore
  }
}

/** Quick low muted double-tap when a guess is rejected and the player can immediately retry. */
export function playTryAgainBuzz(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    playTone(ctx, { freq: 210, endFreq: 185, start: now, dur: 0.055, gain: 0.065, type: 'triangle' });
    playTone(ctx, { freq: 185, endFreq: 155, start: now + 0.068, dur: 0.065, gain: 0.06, type: 'triangle' });
  } catch {
    // ignore
  }
}

/** Punchy mechanical vault stamp + crisp metallic coin clack on submit. */
export function playLockIn(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    playTone(ctx, { freq: 190, endFreq: 95, start: now, dur: 0.09, gain: 0.11, type: 'sine' });
    playTone(ctx, { freq: 1680, endFreq: 1420, start: now + 0.025, dur: 0.07, gain: 0.045, type: 'triangle' });
  } catch {
    // ignore
  }
}

/** Smooth 320ms filtered sweep building anticipation before the tier card flips. */
export function playRevealRiser(): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.31);

    filter.type = 'bandpass';
    filter.Q.setValueAtTime(3.2, now);
    filter.frequency.setValueAtTime(420, now);
    filter.frequency.exponentialRampToValueAtTime(1900, now + 0.31);

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.exponentialRampToValueAtTime(0.055, now + 0.24);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.33);

    osc.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.35);
  } catch {
    // ignore
  }
}

/** Distinct Krillion-inspired sonic payoff for every rarity tier (0..100). */
export function playTierChime(tier: DailyTierPoints): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;

    switch (tier) {
      case 0: {
        // Soft muted low descending double-thud
        playTone(ctx, { freq: 175, endFreq: 130, start: now, dur: 0.12, gain: 0.085, type: 'sine' });
        playTone(ctx, { freq: 138, endFreq: 98, start: now + 0.12, dur: 0.16, gain: 0.085, type: 'sine' });
        break;
      }
      case 10: {
        // Pocket Change: single flat metallic coin clink
        playTone(ctx, { freq: 1046.5, start: now, dur: 0.14, gain: 0.065, type: 'triangle' });
        playTone(ctx, { freq: 2093, start: now, dur: 0.08, gain: 0.025, type: 'sine' });
        break;
      }
      case 15: {
        // Too Clever: cheeky playful pitch-bend "wah-wah / boing" wobble
        const osc = ctx.createOscillator();
        const amp = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(415, now);
        osc.frequency.exponentialRampToValueAtTime(340, now + 0.14);
        osc.frequency.exponentialRampToValueAtTime(465, now + 0.26);
        osc.frequency.exponentialRampToValueAtTime(295, now + 0.44);

        amp.gain.setValueAtTime(0.0001, now);
        amp.gain.exponentialRampToValueAtTime(0.095, now + 0.02);
        amp.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

        osc.connect(amp);
        amp.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.48);
        break;
      }
      case 30: {
        // Textbook: clean crisp two-note interval chime (C5 -> E5)
        playTone(ctx, { freq: 523.25, start: now, dur: 0.2, gain: 0.08, type: 'sine' });
        playTone(ctx, { freq: 659.25, start: now + 0.09, dur: 0.26, gain: 0.085, type: 'sine' });
        break;
      }
      case 60: {
        // Blue Chip: bright 3-note cash-register bell + shimmer (C5 -> E5 -> G5)
        const notes = [523.25, 659.25, 783.99];
        notes.forEach((f, idx) => {
          playTone(ctx, { freq: f, start: now + idx * 0.075, dur: 0.28, gain: 0.085, type: 'sine' });
          playTone(ctx, { freq: f * 2, start: now + idx * 0.075, dur: 0.14, gain: 0.024, type: 'triangle' });
        });
        break;
      }
      case 85: {
        // Deep Cut: rich ascending 4-note major-7th arpeggio + sparkle
        const notes = [523.25, 659.25, 783.99, 987.77];
        notes.forEach((f, idx) => {
          playTone(ctx, { freq: f, start: now + idx * 0.07, dur: 0.34, gain: 0.09, type: 'sine' });
          playTone(ctx, { freq: f * 2, start: now + idx * 0.07, dur: 0.18, gain: 0.026, type: 'triangle' });
        });
        break;
      }
      case 100: {
        // One in a Trillion: cascading golden coin chimes + triumphant major-9th chord!
        const cascade = [523.25, 659.25, 783.99, 987.77, 1174.66]; // C5 E5 G5 B5 D6
        cascade.forEach((f, idx) => {
          playTone(ctx, { freq: f, start: now + idx * 0.065, dur: 0.52, gain: 0.095, type: 'sine' });
          playTone(ctx, { freq: f * 2, start: now + idx * 0.065, dur: 0.26, gain: 0.03, type: 'triangle' });
        });
        // Final sparkling golden coin shimmer
        playTone(ctx, { freq: 2093.0, start: now + 0.34, dur: 0.38, gain: 0.04, type: 'sine' });
        break;
      }
    }
  } catch {
    // ignore
  }
}
