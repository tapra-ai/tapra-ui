'use client';

import { useEffect, useMemo, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, seededRandom, smoothToward } from '@/lib/voice-core';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';
import { useCanvasLoop, type LoopControl } from '@/components/ui/live-waveform';

/**
 * Spectrum-bar visualizer with agent-state awareness.
 *
 * Audio enters injected (an analyser binding or explicit band values); without
 * input the component falls back to per-state synthetic motion, so agent UIs
 * can drop one visual in before any audio plumbing exists. Bars are
 * canvas-painted — thirty DOM nodes animating height per frame cost a layout
 * pass per frame (the ElevenLabs design); canvas costs a paint, and paint is
 * cheap.
 *
 * Deliberate contrasts with the ElevenLabs bar visualizer:
 *
 * - Their "frequency bands" slice FFT bin INDICES 100-200 linearly — no
 *   relation to speech frequencies, and half the spectrum is never shown.
 *   Here bins collapse through log-spaced contiguous bands (matching pitch
 *   perception) inside the voice window, so every bar maps to a frequency
 *   range honestly and no energy is silently dropped between bands.
 * - Their volume path commits React state up to 30 times a second per
 *   visualizer. Here nothing per frame touches React: the loop writes to
 *   canvas, React state commits on discrete events only.
 * - Their smoothing is the analyser's own smoothingTimeConstant plus a
 *   linear-decay fallback. Here every bar follows an exact exponential
 *   follower in delta-time — fast attack (~45ms) so speech feels heard,
 *   slow release (~280ms) so silence decays like a meter, identical motion
 *   at 30, 60 and 120 Hz.
 * - Their state animations are index-highlight sequences fighting the
 *   volume data for control of the same bars. Here state IS the fallback:
 *   with no audio input each state paints its own deterministic, seeded
 *   motion — a converging sweep for connecting, a center-weighted breath
 *   for listening, slow interference for thinking, bass-tilted bursts for
 *   speaking — and live audio simply replaces it.
 *
 * Sampling honesty (shared with the waveform): collapsing explicit band data
 * down keeps the LOUDEST band of each bucket — a spike must survive
 * downsampling — and upsampling interpolates instead of stepping.
 *
 * Geometry: bars stretch their stride to cover the full width edge-to-edge
 * at any container size, so the gap rhythm is uniform and never leaves a
 * ragged right margin. Resize mid-stream never restarts motion: displayed
 * heights resample across the count change instead of collapsing to zero.
 *
 * The instrument contract, shared with the waveform: bars are LIT, not
 * painted. Alpha carries magnitude on the family's super-linear curve —
 * quiet material recedes into dimness, the midrange separates instead of
 * clustering into one gray, and loud moments burn at full strength. Every
 * bar edge snaps to hardware pixels at the current DPR: a thin bar is
 * exactly N device pixels wide, never N-and-a-half smeared across N+1,
 * which is the difference between a crisp instrument and shimmer.
 *
 * Peak-hold caps: with a live binding every bar carries a thin cap that
 * registers the bar's recent peak — the classic meter grammar. It pins
 * instantly (registration is measurement, not animation), holds four
 * hundred milliseconds so the eye can catch it, then falls at a fixed
 * linear rate until it lands on the bar and disappears into it. Caps are
 * meter artifacts and measure the input, so they belong to measured input
 * only: explicit band snapshots are already settled frames (no motion to
 * remember) and synthetic state motion is choreography, not a measurement —
 * neither wears a cap, because a cap there would imply information the
 * display does not carry.
 *
 * The animation loop is the shared useCanvasLoop (live-waveform): it tracks
 * prefers-reduced-motion live, pauses hidden/offscreen, and its resume()
 * repaints a parked loop — so static frames never freeze stale when props
 * or sizes change. Explicit band arrays are snapshots, so once the followers
 * settle on them the loop self-parks entirely: a static spectrum costs zero
 * CPU until the next render, resize, theme flip or scroll into view. Colors
 * re-resolve through the loop's theme epoch the frame after any theme flip.
 */

export type VisualizerAgentState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

export interface BarVisualizerProps extends HTMLAttributes<HTMLDivElement> {
  /** Injected audio input. */
  binding?: AudioAnalyserBinding | null;
  /** Explicit band magnitudes in [0,1], low-to-high frequency. Wins over binding. An empty array is intentional silence. */
  bands?: number[];
  /** Agent state for synthetic fallback motion and data-state styling. */
  state?: VisualizerAgentState;
  /** Number of bars. 3-128, or omit for width-adaptive count. */
  barCount?: number;
  /** Bar width in CSS pixels. 1-16, default 4. */
  barWidth?: number;
  /** Gap between bars in CSS pixels. 0-12, default 3. */
  barGap?: number;
  /** Corner radius per bar in CSS pixels, 0-8. Omit for full pills (half the bar width). */
  barRadius?: number;
  /** Minimum bar height as a fraction of the track, 0-0.5. Default 0.08. */
  minHeight?: number;
  /** Input gain. 0.1-8, default 1. Applies to analyser input only, never to explicit bands. */
  sensitivity?: number;
  /** Spectrum resolution: analyser bins collapse into this many log-spaced bands before resampling into bars. 8-256, default 48. */
  fftBands?: number;
  /** Vertically center bars instead of bottom-aligning. Default true. */
  centerAlign?: boolean;
  /** Deterministic seed for synthetic motion. Default 0. */
  seed?: number;
  /** Accessible label. Default "Audio visualizer". */
  label?: string;
}

const MAX_DPR = 2;
/** Vertical headroom: peaks never quite touch the container edge. */
const HEIGHT_FILL = 0.92;
/** Volume-follow time constants: speech attacks fast, silence releases slow. */
const ATTACK_SECONDS = 0.045;
const RELEASE_SECONDS = 0.28;
/**
 * Peak-cap discipline. Registration is instant — a cap exists to catch a
 * transient, and a transient cannot wait. The hold is long enough for the
 * eye to register the mark (beyond persistence of vision, short enough to
 * stay current), then the cap falls at a fixed linear rate: a held peak
 * clears a full-height track in under two seconds, slow enough to read as
 * memory, fast enough to never lie about the present. Falling is physical,
 * pinning is not — the asymmetry IS the grammar.
 */
const PEAK_HOLD_SECONDS = 0.22;
const PEAK_FALL_PER_SECOND = 1.6;
/** A cap only shows while meaningfully clear of its bar — hairline separation is noise, not memory. */
const PEAK_SHOW_GAP = 0.02;
/**
 * The voice window as fractions of the analyser's bin span. Byte frequency
 * data covers 0..Nyquist; for a 48kHz stream that is 24kHz while speech
 * energy lives almost entirely below 8kHz. Bars outside the window would
 * sit dead at the noise floor — the right half of the ElevenLabs display.
 */
const SPECTRUM_LO = 0.01;
const SPECTRUM_HI = 0.42;
/** Colors re-resolve from CSS at most this often — never per frame.
    Wall-clock and window-aligned: multiplexed canvases resolve in the same
    frame, paying the forced style recalculation once per composition (the
    measured dominant cost). The epoch remains the real invalidation. */
const COLOR_RESOLVE_SECONDS = 4;

function clampNumber(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (value === undefined || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Resolve the bar color: `--visualizer-color` → currentColor → foreground.
 * Canvas fillStyle cannot parse `var()` — assigning one is silently
 * DROPPED, leaving whatever paint the previous operation set. A custom
 * property read back from getComputedStyle arrives fully resolved, but a
 * var() chain written into it (`--visualizer-color: var(--primary)`) does
 * not resolve through this lookup alone. So any candidate carrying `var(`
 * is resolved through the hidden probe element inside the container:
 * assigning the candidate to its color and reading the computed value back
 * performs the full CSS variable resolution in the component's own
 * inheritance context — nested vars, theme-scoped tokens, all of it.
 */
function resolveBarColor(canvas: HTMLCanvasElement, probe: HTMLElement | null): string {
  const computed = getComputedStyle(canvas);
  const candidate =
    computed.getPropertyValue('--visualizer-color').trim() ||
    computed.color ||
    computed.getPropertyValue('--foreground').trim() ||
    '#000000';
  if (!candidate.includes('var(') || !probe) return candidate;
  probe.style.color = '';
  probe.style.color = candidate;
  return getComputedStyle(probe).color || candidate;
}

/**
 * Collapse `bins` FFT magnitudes (0-255) inside the voice window into
 * `bandCount` log-spaced, contiguous bands, writing normalized [0,1] means
 * into `out` with zero allocation. Log spacing matches pitch perception —
 * narrow bands in the bass where speech carries its energy, wide bands in
 * the treble. Contiguity means every bin lands in exactly one band: skipping
 * or overlapping edges (the naive pow-per-edge version) silently drops or
 * double-counts energy.
 */
function collapseSpectrum(
  data: ArrayLike<number>,
  bins: number,
  bandCount: number,
  out: number[]
): void {
  const from = Math.max(1, Math.floor(bins * SPECTRUM_LO));
  const to = Math.max(from + 1, Math.floor(bins * SPECTRUM_HI));
  const ratio = Math.pow(to / from, 1 / bandCount);
  let previousEdge = from;
  for (let band = 0; band < bandCount; band += 1) {
    const ideal = Math.round(from * Math.pow(ratio, band + 1));
    const edge = Math.max(previousEdge + 1, Math.min(ideal, to));
    let sum = 0;
    let count = 0;
    for (let index = previousEdge; index < edge; index += 1) {
      sum += data[index] ?? 0;
      count += 1;
    }
    out[band] = count ? sum / count / 255 : 0;
    previousEdge = edge;
    if (previousEdge >= to) {
      for (let rest = band + 1; rest < bandCount; rest += 1) out[rest] = 0;
      return;
    }
  }
}

/**
 * Resample `length` source magnitudes into `count` bar targets, in place and
 * allocation-free. Downsampling keeps the LOUDEST source of each bucket (a
 * spike must survive — picking one index per bucket drops exactly the
 * moments a visualizer exists to show); upsampling interpolates linearly so
 * a sparse array reads as a smooth envelope instead of blocky steps.
 */
function sampleBands(
  source: ArrayLike<number>,
  length: number,
  count: number,
  out: number[]
): void {
  if (length === 0) {
    for (let bar = 0; bar < count; bar += 1) out[bar] = 0;
    return;
  }
  if (length === 1) {
    for (let bar = 0; bar < count; bar += 1) out[bar] = clamp01(source[0] ?? 0);
    return;
  }
  if (length <= count) {
    const span = Math.max(1, count - 1);
    for (let bar = 0; bar < count; bar += 1) {
      const position = (bar / span) * (length - 1);
      const low = Math.floor(position);
      const high = Math.min(length - 1, low + 1);
      const mix = position - low;
      const lowValue = clamp01(source[low] ?? 0);
      out[bar] = lowValue + (clamp01(source[high] ?? 0) - lowValue) * mix;
    }
    return;
  }
  for (let bar = 0; bar < count; bar += 1) {
    const fromBucket = Math.floor((bar / count) * length);
    const toBucket = Math.min(
      length,
      Math.max(fromBucket + 1, Math.ceil(((bar + 1) / count) * length))
    );
    let max = 0;
    for (let index = fromBucket; index < toBucket; index += 1) {
      max = Math.max(max, clamp01(source[index] ?? 0));
    }
    out[bar] = max;
  }
}

export function BarVisualizer({
  binding = null,
  bands,
  state = 'idle',
  barCount,
  barWidth,
  barGap,
  barRadius,
  minHeight = 0.08,
  sensitivity = 1,
  fftBands = 48,
  centerAlign = true,
  seed = 0,
  label = 'Audio visualizer',
  className,
  style,
  ...props
}: BarVisualizerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ width: 0, height: 0 });

  const widthBar = clampNumber(barWidth, 4, 1, 16);
  const widthGap = clampNumber(barGap, 3, 0, 12);
  const radiusBar = barRadius === undefined ? undefined : clampNumber(barRadius, 1, 0, 8);
  const minRatio = clampNumber(minHeight, 0.08, 0, 0.5);
  const gain = clampNumber(sensitivity, 1, 0.1, 8);
  const resolution = Math.round(clampNumber(fftBands, 48, 8, 256));
  const explicitCount =
    barCount === undefined ? undefined : Math.round(clampNumber(barCount, 15, 3, 128));

  // Deterministic phase offsets from the seed: same seed, same motion.
  const phases = useMemo(() => {
    const random = seededRandom(seed);
    return [random() * Math.PI * 2, random() * Math.PI * 2, random() * Math.PI * 2];
  }, [seed]);

  // Everything per-frame lives behind refs: prop changes are observed next
  // frame, never rebuild the loop.
  const inputsRef = useRef({
    binding,
    bands,
    state,
    explicitCount,
    widthBar,
    widthGap,
    radiusBar,
    minRatio,
    gain,
    resolution,
    centerAlign,
    phases
  });
  inputsRef.current = {
    binding,
    bands,
    state,
    explicitCount,
    widthBar,
    widthGap,
    radiusBar,
    minRatio,
    gain,
    resolution,
    centerAlign,
    phases
  };

  /** Displayed bar heights, resampled across count changes — never reset. */
  const heightsRef = useRef<number[]>([]);
  /** Peak-cap positions per bar in follower-value units, plus the hang time
      left before the fall resumes. Parallel arrays, resampled with heights.
      Live-measurement only: zeroed out the moment input leaves. */
  const peaksRef = useRef<number[]>([]);
  const peakHoldsRef = useRef<number[]>([]);
  /** The var() resolution probe: display:none inside the container, so
      custom properties resolve in exactly the inheritance context the bars
      paint in. It is a resolver, never a render. */
  const probeRef = useRef<HTMLElement | null>(null);
  /** Scratch: explicit/analyser targets in bar space. Reused every frame. */
  const targetsRef = useRef<number[]>([]);
  /** Scratch: collapsed spectrum bands. Reused every frame. collapseSpectrum
      rewrites every entry in [0, resolution) per frame, so it never goes stale. */
  const collapsedRef = useRef<number[]>(Array.from({ length: 256 }, () => 0));
  const frequencyRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(2048) as Uint8Array<ArrayBuffer>
  );
  const colorRef = useRef({ lastResolve: -1, value: '', epoch: -1 });
  const lastFrameRef = useRef(0);
  const loopBox = useRef<LoopControl>({ pause: () => {}, resume: () => {}, epoch: 0 });
  // Reduced motion is read inside the paint, per frame: the loop already
  // parks motion, but a parked frame must still be a COMPOSED frame — the
  // state or the measurement at full honesty — not whatever transitional
  // moment the first frame happened to catch.
  const reducedMotionRef = useRef<MediaQueryList | null>(null);
  if (reducedMotionRef.current === null && typeof window !== 'undefined') {
    reducedMotionRef.current = window.matchMedia('(prefers-reduced-motion: reduce)');
  }

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;

    const now = performance.now();
    // Delta-time in seconds, clamped: a background-tab pause must not jump motion.
    const dt = Math.min(0.1, Math.max(0.001, (now - (lastFrameRef.current || now)) / 1000));
    lastFrameRef.current = now;

    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(height * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    // Too small to read as anything but noise: stay empty rather than smear.
    if (width < 3 || height < 3) return;

    const inputs = inputsRef.current;

    // Colors resolve from CSS: the loop's theme epoch invalidates the cache
    // the instant an ancestor class, the OS scheme or tab visibility changes
    // — a theme flip costs one frame of staleness, never seconds. The aligned
    // wall-clock net is only a backstop for exotic CSS-variable writes.
    const colorCache = colorRef.current;
    const colorNow = performance.now();
    const netMs = COLOR_RESOLVE_SECONDS * 1000;
    if (
      !colorCache.value ||
      Math.floor(colorNow / netMs) > Math.floor(colorCache.lastResolve / netMs) ||
      colorCache.epoch !== loopBox.current.epoch
    ) {
      colorCache.lastResolve = colorNow;
      colorCache.epoch = loopBox.current.epoch;
      colorCache.value = resolveBarColor(canvas, probeRef.current);
    }
    const color = colorCache.value;

    /* ---- geometry: edge-to-edge coverage at any width -------------------- */
    // Explicit counts rule; adaptive mode fits as many bars as the rhythm
    // allows. Bars tile their stride from the leading edge — the stride is
    // measured bar-edge to bar-edge — so lane 0 starts at x=0 and the last
    // bar ENDS exactly on the right edge: truly edge-to-edge coverage, the
    // gap rhythm uniform, never a ragged margin. Bars narrower than their
    // stride leave the rest as gap; wider requests clamp to a touching grid
    // rather than overlap.
    const gap = inputs.widthGap;
    const fitted = Math.max(1, Math.floor((width + gap) / (inputs.widthBar + gap)));
    const count = inputs.explicitCount ?? fitted;
    const stride = count > 1 ? (width - Math.min(inputs.widthBar, width)) / (count - 1) : width;
    const drawnWidth = Math.max(0.5, Math.min(inputs.widthBar, stride, width));

    /* ---- count changes resample heights, never reset them ---------------- */
    // Resizing mid-stream (or a barCount prop change) must not collapse the
    // display to zero and rebuild: the motion continues from where it was.
    // The caps resample on the same interpolation: a resize never makes a
    // peak jump or vanish — it was measured, and the measurement travels.
    if (heightsRef.current.length !== count) {
      const old = heightsRef.current;
      const next: number[] = Array.from({ length: count }, () => 0);
      for (let bar = 0; bar < count; bar += 1) {
        if (old.length === 0) {
          next[bar] = 0;
          continue;
        }
        const position = (bar / Math.max(1, count - 1)) * (old.length - 1);
        const low = Math.floor(position);
        const high = Math.min(old.length - 1, low + 1);
        const mix = position - low;
        next[bar] = (old[low] ?? 0) + ((old[high] ?? 0) - (old[low] ?? 0)) * mix;
      }
      heightsRef.current = next;
    }
    if (peaksRef.current.length !== count) {
      const old = peaksRef.current;
      const next: number[] = Array.from({ length: count }, () => 0);
      for (let bar = 0; bar < count; bar += 1) {
        if (old.length === 0) {
          next[bar] = 0;
          continue;
        }
        const position = (bar / Math.max(1, count - 1)) * (old.length - 1);
        const low = Math.floor(position);
        const high = Math.min(old.length - 1, low + 1);
        const mix = position - low;
        next[bar] = (old[low] ?? 0) + ((old[high] ?? 0) - (old[low] ?? 0)) * mix;
      }
      peaksRef.current = next;
      peakHoldsRef.current = Array.from({ length: count }, () => 0);
    }
    if (targetsRef.current.length !== count) {
      targetsRef.current = Array.from({ length: count }, () => 0);
    }
    const targets = targetsRef.current;

    /* ---- targets: explicit bands > binding spectrum > synthetic ---------- */
    const explicit = inputs.bands;
    const analyser = inputs.binding?.node ? inputs.binding : null;

    if (explicit !== undefined) {
      sampleBands(explicit, explicit.length, count, targets);
    } else if (analyser) {
      const bins = analyser.readFrequency(frequencyRef.current);
      const collapsed = collapsedRef.current;
      if (bins > 0) {
        collapseSpectrum(
          frequencyRef.current,
          Math.min(bins, frequencyRef.current.length),
          inputs.resolution,
          collapsed
        );
        sampleBands(collapsed, inputs.resolution, count, targets);
        for (let bar = 0; bar < count; bar += 1) {
          targets[bar] = clamp01((targets[bar] ?? 0) * inputs.gain);
        }
      } else {
        for (let bar = 0; bar < count; bar += 1) targets[bar] = 0;
      }
    } else {
      // Synthetic state motion: deterministic, seeded, distinct per state.
      // These are TARGETS — the asymmetric follower below still shapes them,
      // so a state switch smears into continuous motion instead of jumping.
      const time = now / 1000;
      const [p0, p1, p2] = inputs.phases;
      for (let bar = 0; bar < count; bar += 1) {
        const phase = count > 1 ? bar / (count - 1) : 0.5;
        switch (inputs.state) {
          case 'connecting': {
            // Two beams ping-pong in opposite phase — they cross at the
            // center and merge at the edges: a handshake searching for its peer.
            const cycle = (time * 0.4 + p0 / (Math.PI * 2)) % 2;
            const sweep = cycle < 1 ? cycle : 2 - cycle;
            const distance = Math.min(Math.abs(phase - sweep), Math.abs(phase - (1 - sweep)));
            targets[bar] = 0.06 + 0.8 * Math.pow(Math.max(0, 1 - distance * 5), 1.5);
            break;
          }
          case 'listening': {
            // Attention concentrated at the center, breathing slowly; a faint
            // ripple travels outward so the surface stays alive at the edges.
            const centered = (phase - 0.5) * (phase - 0.5);
            const envelope = Math.exp(-centered / 0.055);
            const breath = 0.55 + 0.3 * Math.sin(time * 2.1 + p0);
            const ripple = 0.06 + 0.05 * Math.sin(time * 3.4 - phase * 9 + p1);
            targets[bar] = clamp01(ripple + envelope * breath * 0.85);
            break;
          }
          case 'thinking': {
            // Slow interference of two counter-propagating waves: irregular
            // and non-repeating, but spatially coherent — mulling, not noise.
            const waveA = Math.sin(time * 1.5 + phase * 4.2 + p0);
            const waveB = Math.sin(time * 1.06 - phase * 6.3 + p1);
            targets[bar] = clamp01(
              0.3 + 0.28 * waveA * waveB + 0.06 * Math.sin(time * 0.62 + phase * 2 + p2)
            );
            break;
          }
          case 'speaking': {
            // Syllabic bursts over a bass-tilted envelope: a global energy
            // gate wanders non-periodically, per-bar voice terms shimmer,
            // and low bars carry more weight like a real speech spectrum.
            const gate = 0.55 + 0.45 * Math.sin(time * 2.2 + Math.sin(time * 0.83 + p0) * 1.7 + p0);
            const voice =
              Math.abs(Math.sin(time * 3.6 + bar * 0.55 + p1)) *
              Math.abs(Math.sin(time * 1.35 + phase * 3.4 + p2));
            const tilt = 1 - phase * 0.45;
            targets[bar] = clamp01(0.1 + gate * voice * tilt * 0.85);
            break;
          }
          case 'error': {
            // Nearly flat, barely alive: the meaning is carried by the
            // data-state styling, the motion just says "not dead".
            targets[bar] = 0.05 + 0.02 * Math.sin(time * 0.5 + phase * 2 + p2);
            break;
          }
          default: {
            // idle: a slow low swell, calm presence without a demand.
            targets[bar] =
              0.08 +
              0.04 * Math.sin(time * 0.9 + phase * 2.6 + p0) +
              0.02 * Math.sin(time * 0.53 + phase * 5.2 + p1);
          }
        }
      }
    }

    /* ---- asymmetric follower + paint -------------------------------------- */
    // Exact exponential in delta-time: fast attack so speech feels heard,
    // slow release so silence decays like a meter — identical at any frame rate.
    const attackRetain = Math.exp(-dt / ATTACK_SECONDS);
    const releaseRetain = Math.exp(-dt / RELEASE_SECONDS);
    const heights = heightsRef.current;
    const peaks = peaksRef.current;
    const holds = peakHoldsRef.current;
    // Caps measure real input only: a band snapshot is already its own
    // settled frame, and the state choreography is a signifier, not a
    // measurement — pinning peaks onto it would lie.
    const capsLive = Boolean(analyser);

    const reduced = reducedMotionRef.current?.matches ?? false;

    context.fillStyle = color;
    for (let bar = 0; bar < count; bar += 1) {
      const target = targets[bar] ?? 0;
      const current = heights[bar] ?? 0;
      // Reduced motion is not a degraded mode: the follower snaps to its
      // target, so the single composed frame IS the state or the
      // measurement — the information never lived in the travel.
      const next = reduced
        ? target
        : smoothToward(current, target, target > current ? attackRetain : releaseRetain);
      heights[bar] = next;

      // The cap: pin on the way up (registration is measurement, not
      // animation), hold so the eye catches it, then fall at a fixed linear
      // rate. It never falls THROUGH the bar — landing on it is the settle.
      if (capsLive) {
        const peak = peaks[bar] ?? 0;
        if (reduced) {
          // Memory is motion: a static frame carries no transient to recall,
          // and a frozen cap would lie about both. The cap IS the bar.
          peaks[bar] = next;
          holds[bar] = 0;
        } else if (next >= peak) {
          peaks[bar] = next;
          holds[bar] = PEAK_HOLD_SECONDS;
        } else if ((holds[bar] ?? 0) > 0) {
          holds[bar] = Math.max(0, (holds[bar] ?? 0) - dt);
        } else {
          peaks[bar] = Math.max(next, peak - PEAK_FALL_PER_SECOND * dt);
        }
      } else if ((peaks[bar] ?? 0) > 0) {
        // Input gone or turned synthetic: the measurement is void, the caps
        // clear — a stale cap over state motion would keep claiming recall.
        peaks[bar] = 0;
        holds[bar] = 0;
      }

      const magnitude = Math.max(inputs.minRatio, next);
      const barHeight = magnitude * height * HEIGHT_FILL;
      // Bars tile their lane from its leading edge: the first bar starts at
      // x=0 and the last ends exactly on the right edge. A lone bar centers
      // instead — no edge rhythm exists to align to.
      const x =
        count === 1
          ? Math.max(0, (width - drawnWidth) / 2)
          : Math.min(width - drawnWidth, bar * stride);
      const y = inputs.centerAlign ? (height - barHeight) / 2 : height - barHeight;

      // Device-pixel snapping: every edge lands on a hardware pixel
      // boundary, so thin bars render at full contrast instead of smearing
      // their energy across two pixels at half strength each — the aliasing
      // shimmer thin geometry otherwise carries. Edges are rounded, not
      // origins, so width and height survive quantization intact; motion is
      // follower-continuous within half a device pixel, so the quantization
      // never reads as stepping. The vertical mirror keeps center-aligned
      // bars exactly symmetric about the middle.
      const x0 = Math.round(x * dpr) / dpr;
      const x1 = Math.round((x + drawnWidth) * dpr) / dpr;
      const w = Math.max(1 / dpr, x1 - x0);
      const y0 = Math.round(y * dpr) / dpr;
      const y1 = Math.round((y + barHeight) * dpr) / dpr;
      const h = Math.max(1 / dpr, y1 - y0);

      const radius = Math.min(inputs.radiusBar ?? w / 2, w / 2, h / 2);
      // Light, not paint: alpha carries magnitude on the family's super-linear
      // curve (the waveform's own) — quiet material recedes into dimness,
      // the midrange separates instead of clustering into one gray, and loud
      // moments burn at full strength. Height carries the floor; alpha
      // answers the measured value alone, so the resting floor reads as
      // presence, never as loudness.
      context.globalAlpha = 0.32 + Math.pow(clamp01(next), 1.25) * 0.68;
      if (radius > 0 && typeof context.roundRect === 'function') {
        context.beginPath();
        context.roundRect(x0, y0, w, h, radius);
        context.fill();
      } else {
        context.fillRect(x0, y0, w, h);
      }

      // The cap: one crisp device pixel, never rounded — the cap is the
      // measurement edge, not part of the bar's body. It inherits the same
      // alpha curve at its own (higher) value: a peak from a loud moment
      // burns bright, a barely-lifted one stays dim — the memory scales with
      // the energy it remembers, never outshining the bars themselves. One
      // cap per bar, always: center-aligned bars are symmetric, but the cap
      // is a reading instrument, not part of the symmetry — one edge carries
      // the fact, the mirror would only double the noise.
      const peak = peaks[bar] ?? 0;
      if (peak - next > PEAK_SHOW_GAP) {
        const capMagnitude = Math.max(inputs.minRatio, peak) * HEIGHT_FILL;
        const capThickness = 1 / dpr;
        context.globalAlpha = 0.32 + Math.pow(clamp01(peak), 1.25) * 0.68;
        const capTop = inputs.centerAlign
          ? height / 2 - (capMagnitude * height) / 2
          : height - capMagnitude * height;
        const cy = Math.round(capTop * dpr) / dpr;
        context.fillRect(x0, cy, w, capThickness);
      }
    }
    context.globalAlpha = 1;

    /* ---- self-parking -------------------------------------------------------
       Explicit band arrays are snapshots: once the followers land on them the
       frame is exact forever, and repainting it sixty times a second buys
       nothing. The loop then stops entirely — zero paints, zero CPU — until
       resume() re-wakes it (every React render, every resize, every theme
       flip, every scroll back into view). The matrix sets this precedent:
       inputs are props, and a prop change IS a render. A live binding or the
       synthetic state motion never parks by construction — both are owed
       continuous motion. The final painted frame IS the settled state, so
       parking never freezes a mid-transition frame. */
    if (explicit !== undefined && !analyser) {
      let settled = true;
      for (let bar = 0; bar < count; bar += 1) {
        if (Math.abs((targets[bar] ?? 0) - (heights[bar] ?? 0)) > 0.0005) {
          settled = false;
          break;
        }
      }
      if (settled) loopBox.current.pause();
    }
  };

  const loopControl = useCanvasLoop(canvasRef, paint);
  loopBox.current = loopControl;

  // Discrete prop changes repaint the parked frame: under reduced motion (or
  // any parked loop) a state flip must never leave the canvas stale. This
  // runs after every render — cheap when the loop is already running,
  // essential when parked: a new bands array, a state change, a geometry
  // edit must repaint even though nothing in the canvas knows React happened.
  useEffect(() => {
    loopControl.resume();
  });

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    // The var() resolution probe rides inside the container: custom
    // properties resolve in exactly the inheritance context the bars paint
    // in. display:none — it is a resolver, never a render.
    const probe = document.createElement('span');
    probe.style.display = 'none';
    probe.setAttribute('aria-hidden', 'true');
    container.appendChild(probe);
    probeRef.current = probe;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      sizeRef.current = { width: rect.width, height: rect.height };
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      // A parked loop (reduced motion) still owes its static frame the new size.
      loopControl.resume();
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      probe.remove();
      probeRef.current = null;
    };
  }, [loopControl]);

  // Mount fade-in rides a CSS transition, not the rAF loop: compositor-cheap,
  // interruptible, and instant under prefers-reduced-motion.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Input-presence styling hook. Cheap state, changes rarely — the binding
  // object identity is stable, so parents re-render when the graph connects.
  const [live, setLive] = useState(false);
  useEffect(() => {
    setLive(bands !== undefined || Boolean(binding?.node));
  }, [binding, binding?.node, bands]);

  // Frequency is physical: lows on the left, highs on the right in every
  // locale. dir='ltr' documents that contract — there is no RTL spectrum.
  return (
    <div
      data-slot='bar-visualizer'
      data-state={state}
      data-active={live || undefined}
      ref={containerRef}
      role='img'
      aria-label={label}
      dir='ltr'
      className={cn(
        'relative h-16 w-full',
        // Error is the one state whose meaning is semantic, not energetic:
        // motion alone cannot carry "something is wrong", so the surface
        // itself mutates. The hook rides data-state — restyle or strip freely.
        'data-[state=error]:opacity-60 data-[state=error]:saturate-50 data-[state=error]:transition-none transition-[opacity,filter] duration-500',
        className
      )}
      style={style}
      {...props}
    >
      <canvas
        ref={canvasRef}
        aria-hidden='true'
        className={cn(
          'block h-full w-full transition-opacity duration-700 ease-out motion-reduce:transition-none',
          entered ? 'opacity-100' : 'opacity-0'
        )}
      />
    </div>
  );
}
