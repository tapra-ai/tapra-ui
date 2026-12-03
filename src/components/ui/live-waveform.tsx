'use client';

import { useEffect, useRef, useState, type HTMLAttributes, type RefObject } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue, smoothToward } from '@/lib/voice-core';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * Real-time waveform driven by an injected analyser binding — the component
 * never opens a microphone itself (capture lifecycle belongs to the app; see
 * useMicrophoneStream + useStreamAnalyser).
 *
 * Modes:
 * - `scrolling`: amplitude history streaming right-to-left — newest on the
 *   right edge, in every locale (time is physical). Samples commit at a fixed
 *   wall-clock cadence and the tape slides CONTINUOUSLY between commits, so
 *   the scroll reads as a tape machine, not as bars teleporting one lane per
 *   frame (the ElevenLabs look). Committed values are the peak envelope of
 *   their window: a 10ms consonant between two commits still shows.
 * - `static`: mirrored spectrum around the vertical center — low frequencies
 *   at the center, highs toward the edges, symmetric like every voice-UI
 *   spectrum since Siri. Buckets are gamma-spaced (fine resolution where
 *   speech energy lives) and spike-preserving (the LOUDEST bin of the bucket
 *   wins — a formant must survive bucketing).
 *
 * Motion physics, shared by both modes and every transition:
 * - Asymmetric envelope followers in exact delta-time (the orb's contract):
 *   fast attack (50ms) so speech feels heard, smooth release (200ms) so
 *   silence decays like a meter. The envelope and the tape commits advance
 *   together in sub-steps of the 40ms cadence — honestly integrated in wall
 *   time even when paint runs slower than the tape, so a decaying release
 *   distributes its energy across the window it physically occupies instead
 *   of spiking the first commit of a batch.
 * - Perceptual loudness curve on the scrolling amplitude: quiet speech stays
 *   visible without loud speech pegging every bar at full height.
 * - A soft-knee noise gate floors out room tone and AGC hiss — and the knee
 *   TAPER fades across the band above it, so a voice hovering at the
 *   threshold crossfades instead of flapping the tape on and off.
 * - `processing` crossfades a deterministic wave-packet pattern in and out
 *   instead of snapping: one raised-cosine mass traveling the strip with a
 *   counter-echo moving the other way — busy machinery, never noise.
 * - Disconnecting the input fades the tape out in place over half a second;
 *   it never hard-cuts to flat.
 *
 * Bars are lit geometry, not paint: one vertical light-field gradient,
 * shared by every bar and keyed to the surface height, conducts brightness
 * from a dim rest at the center axis to full ink at maximum reach — so a
 * bar reads brighter exactly as far as it reaches, luminance-independent in
 * both themes, and loud-versus-quiet separation lives in the within-bar
 * value structure instead of per-bar opacity noise. The whole strip paints
 * as one batched path: one fillStyle, one fill(), zero state churn. A
 * hairline axis rail along the center line is the instrument's reference
 * at rest. Lane-fixed layers snap to the device-pixel grid (no shimmer);
 * the tape is exempt because antialiased fractional edges ARE its smoothness.
 *
 * Performance contract: one rAF loop, zero React renders per frame, zero
 * allocations per frame (ring buffer, reused typed arrays, brain-resident
 * batch scratch, cached gradients and colors), pauses when hidden/offscreen
 * — and self-parks entirely once the idle fade-out lands, because a silent
 * flat baseline is exact forever until input returns. Colors re-resolve
 * through the loop's theme epoch the frame after any theme flip, debounced
 * through the churn of per-frame ancestor custom-property writes.
 *
 * prefers-reduced-motion renders honestly, not frozen: with no signal the
 * strip is one composed frame at rest — but a live input or the processing
 * state owes DATA, so a stepped 400ms cadence advances the meter in discrete
 * jumps, wall-time exact, no continuous motion anywhere. The difference
 * between an instrument at rest and an instrument measuring is preserved.
 */

export interface LiveWaveformProps extends HTMLAttributes<HTMLDivElement> {
  /** The injected audio input. Null/absent renders the idle baseline. */
  binding?: AudioAnalyserBinding | null;
  /** Paint the synthetic "working" animation instead of audio data. */
  processing?: boolean;
  /** Layout mode. Default "scrolling". */
  mode?: 'scrolling' | 'static';
  /** Bar width in CSS px. 1-12, default 3. */
  barWidth?: number;
  /** Gap in CSS px. 0-12, default 1. */
  barGap?: number;
  /** Bar corner radius in CSS px. 0-6, default 1.5. */
  barRadius?: number;
  /** Minimum bar height in CSS px, so silence still reads as a waveform. Default 3. */
  minBarHeight?: number;
  /** Input gain before normalization. 0.1-8, default 1. */
  sensitivity?: number;
  /** Scrolling history length in samples (40ms each, so 120 ≈ 4.8s). 16-600, default 120. */
  historySize?: number;
  /** Fade edges into transparency. Default true. */
  fadeEdges?: boolean;
  /** Edge fade width in CSS px. Default 24. */
  fadeWidth?: number;
  /** Explicit bar color (any CSS color). Overrides `--waveform-color` and currentColor. */
  barColor?: string;
  /** Container height, number (px) or CSS length. Default 64. */
  height?: number | string;
  /** Seed for the deterministic processing animation. Default 0. */
  seed?: number;
  /** Accessible label. Default "Live audio level". */
  label?: string;
}

const MAX_DPR = 2;
/** Scrolling tape cadence: one amplitude sample every 40ms of wall time. */
const SAMPLE_SECONDS = 0.04;
/** Ring capacity — matches the historySize clamp ceiling exactly. */
const HISTORY_CAP = 600;
/** Envelope time constants: speech attacks fast, silence releases smooth
    but articulate — long enough to read as a meter, short enough that
    syllable gaps inside a phrase keep their contour instead of bridging
    into one flat mass. */
const ATTACK_SECONDS = 0.05;
const RELEASE_SECONDS = 0.2;
/** Input presence: quick to fade in when audio arrives, gentle fading out. */
const PRESENCE_IN_SECONDS = 0.18;
const PRESENCE_OUT_SECONDS = 0.5;
/** Processing crossfade: the state appears promptly but exits softer. */
const PROCESS_IN_SECONDS = 0.16;
const PROCESS_OUT_SECONDS = 0.35;
/** Soft noise gate on linear RMS: below this, the room is silent. */
const NOISE_GATE = 0.006;
/** Perceptual loudness exponent for the scrolling amplitude (sqrt-ish). */
const LOUDNESS_EXPONENT = 0.35;
/** Loudness scale: normal speech (RMS ~0.05) lands near half height. */
const LOUDNESS_SCALE = 1.5;
/** Spectrum bucket spacing: gamma < 2 keeps bass resolution fine, highs coarse. */
const SPECTRUM_GAMMA = 1.6;
/** Colors re-resolve from CSS at most this often (seconds) — never per frame.
    The net is wall-clock, not frame-count: frame-rate independent, and aligned
    to absolute windows so every live-waveform in a composition resolves in the
    same frame — the forced style recalculation (the dominant cost when playback
    paint keeps style perpetually dirty) is paid once per composition, not once
    per canvas. Tradeoff measured and accepted with the orb: sources invisible
    to every event channel (CSSOM insertRule, @property-animated tokens) can go
    stale up to this long; everything else invalidates through the epoch. */
const COLOR_RESOLVE_SECONDS = 4;
/**
 * Minimum interval between event-driven color re-resolutions. The epoch
 * flips on ANY class/style/data-theme mutation on the ancestor chain — which
 * includes per-frame imperative custom-property writes like the voice
 * button's --voice-level ring loop (a continuous write, exactly the wrong
 * cadence for a full computed-style re-resolution). Theme flips themselves
 * are discrete events, so a short gate costs nothing real: at most ~130ms of
 * staleness on a flip, in exchange for never paying a style recalc per
 * frame under a level-driven ancestor.
 */
const RESOLVE_MIN_SECONDS = 0.13;
/** Vertical headroom: peaks never quite touch the container edge. */
const HEIGHT_FILL = 0.92;
/**
 * The light field's rest alpha: the ink level of the center axis, which is
 * exactly what every baseline-height bar renders at. Low enough that speech
 * ignites against it, high enough that the resting strip reads as a live
 * instrument — never dead space, never noise.
 */
const REST_ALPHA = 0.52;

export type LoopControl = {
  pause: () => void;
  resume: () => void;
  /**
   * Theme epoch: increments whenever CSS inputs can have changed — class or
   * style mutations anywhere on the ancestor chain (every class-scoped theme
   * system: next-themes, shadcn `.dark`, per-instance wrappers), OS
   * dark-scheme flips, and tab re-visibility. Canvas painters key their color
   * caches to it, so a flipped theme re-resolves on the next frame instead of
   * whenever a frame counter happens to roll over — and a PARKED loop gets
   * its frozen frame repainted too, because a static frame painted in the
   * wrong theme is wrong forever. The epoch never re-reads colors itself:
   * resolution still happens at paint time from computed CSS.
   */
  epoch: number;
};

/**
 * One requestAnimationFrame loop that yields to visibility and viewport:
 * hidden tabs and offscreen canvases cost nothing. Runs the tick with the
 * element; prefers-reduced-motion renders exactly one frame and stops —
 * re-evaluated live when the preference changes. The returned facade is
 * stable: its methods are mutated in place, so callers may grab it on the
 * first render and `resume()` forever after (a resize or a prop edit under
 * reduced motion repaints through it).
 */
export function useCanvasLoop(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  tick: () => void
): LoopControl {
  const controlRef = useRef<LoopControl>({ pause: () => {}, resume: () => {}, epoch: 0 });
  const tickRef = useRef(tick);
  tickRef.current = tick;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let raf = 0;
    let running = false;
    let inView = true;
    let reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const loop = () => {
      tickRef.current();
      if (running) raf = requestAnimationFrame(loop);
    };
    const evaluate = () => {
      const shouldRun = !document.hidden && inView && !reduced;
      if (shouldRun && !running) {
        running = true;
        raf = requestAnimationFrame(loop);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
      // Reduced motion still gets one correct static frame.
      if (reduced) tickRef.current();
    };

    const observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      evaluate();
    });
    observer.observe(canvas);
    document.addEventListener('visibilitychange', evaluate);

    // A user flipping their OS motion preference mid-session is rare but
    // free to honor: the loop starts or settles on its single static frame.
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionPreference = (event: MediaQueryListEvent) => {
      reduced = event.matches;
      evaluate();
    };
    media.addEventListener('change', onMotionPreference);
    evaluate();

    // Mutate the facade in place: the object handed back on first render
    // must stay valid for the life of the component.
    controlRef.current.pause = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    controlRef.current.resume = () => {
      evaluate();
      // A parked loop (offscreen is rare but a hidden tab or a reduced-motion
      // user is not) must still repaint on demand: prop edits and resizes are
      // meaningless if the single displayed frame never updates.
      if (!running) tickRef.current();
    };

    // Theme invalidation: colors are read from computed CSS at paint time,
    // but a cached color is only as fresh as its last resolution. Any signal
    // that CSS inputs can have changed bumps the epoch so the next frame
    // re-resolves — and a parked loop, which has no next frame, is repainted
    // once on the spot. Watching a handful of ancestor attributes plus two
    // media features costs nothing per frame; a missed repaint costs
    // invisible bars on a flipped theme, so the cost choice is one-sided.
    const invalidate = () => {
      controlRef.current.epoch += 1;
      if (!running && !document.hidden) tickRef.current();
    };
    const themeObserver = new MutationObserver(invalidate);
    let ancestor: HTMLElement | null = canvas.parentElement;
    while (ancestor) {
      // data-theme is in the filter: data-attribute theme pipelines (the
      // orb contract's explicit case) must reach the epoch, not fall through
      // to the slow safety net. The filter cannot narrow further: paint is
      // still gated by the wall-clock resolve discipline at paint time.
      themeObserver.observe(ancestor, {
        attributes: true,
        attributeFilter: ['class', 'style', 'data-theme']
      });
      ancestor = ancestor.parentElement;
    }
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme']
    });
    // Media-driven themes (bare `@media (prefers-color-scheme)` stylesheets
    // with no class flip) mutate no attributes at all — only this listener
    // sees them.
    const scheme = window.matchMedia('(prefers-color-scheme: dark)');
    scheme.addEventListener('change', invalidate);
    const invalidateOnVisible = () => {
      if (!document.hidden) invalidate();
    };
    document.addEventListener('visibilitychange', invalidateOnVisible);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      themeObserver.disconnect();
      scheme.removeEventListener('change', invalidate);
      document.removeEventListener('visibilitychange', evaluate);
      document.removeEventListener('visibilitychange', invalidateOnVisible);
      media.removeEventListener('change', onMotionPreference);
    };
  }, [canvasRef]);

  return controlRef.current;
}

/**
 * Color parsing through a dedicated 1×1 probe canvas — the same contract the
 * orb and the matrix keep (never the live paint context, whose fillStyle is
 * pipeline state). Needed because the light-field gradient fades toward
 * transparency of the SAME color, and a canvas gradient stop requires
 * concrete channels. The parse cache is shared module-wide: bars cluster
 * onto a handful of theme tokens, and keys are computed custom-property
 * values whose var() references are already resolved — an entry cannot go
 * stale because a theme flip resolves a DIFFERENT string.
 */
let probe: { context: CanvasRenderingContext2D } | null = null;
function probeContext(): CanvasRenderingContext2D | null {
  if (probe) return probe.context;
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  probe = { context };
  return context;
}

const COLOR_PARSE_CACHE_LIMIT = 256;
const colorParseCache = new Map<string, [number, number, number] | null>();

function parseColorRGB(color: string): [number, number, number] | null {
  const value = color.trim();
  if (!value) return null;
  const cached = colorParseCache.get(value);
  if (cached !== undefined) return cached;
  const context = probeContext();
  if (!context) return null;
  const parsed = parseColorRGBUncached(context, value);
  if (colorParseCache.size >= COLOR_PARSE_CACHE_LIMIT) colorParseCache.clear();
  colorParseCache.set(value, parsed);
  return parsed;
}

function parseColorRGBUncached(
  context: CanvasRenderingContext2D,
  value: string
): [number, number, number] | null {
  // Sentinel round-trip: an invalid color leaves fillStyle unchanged.
  context.fillStyle = '#010203';
  context.fillStyle = value;
  const normalized = context.fillStyle;
  if (normalized === '#010203') return null;
  if (normalized.startsWith('#')) {
    const hex = normalized.slice(1);
    if (hex.length === 6) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16)
      ];
    }
  }
  const rgbMatch = normalized.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (rgbMatch) {
    return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  }
  // Modern syntax the assignment kept as-is (oklch, color-mix, lab — the
  // native output of Tailwind v4 themes): paint one pixel and read the
  // resolved srgb channels back.
  try {
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const data = context.getImageData(0, 0, 1, 1).data;
    if (data[3] === 0 && !/alpha|0%/.test(value)) return null;
    return [data[0], data[1], data[2]];
  } catch {
    return null;
  }
}

/** Neutral zinc — the orb's contract: never a brand, reachable only outside any theme. */
const FALLBACK_RGB: [number, number, number] = [63, 63, 70];

/**
 * Resolve the bar color once per cache window: prop → var → currentColor →
 * foreground token. Returns the winning RGB triple: the light-field gradient
 * needs concrete channels, so candidates that do not parse (invalid input)
 * fall DOWN the precedence chain rather than poisoning the paint.
 */
function resolveBarColor(
  canvas: HTMLCanvasElement,
  explicit: string | undefined
): [number, number, number] {
  const computed = getComputedStyle(canvas);
  const candidates = [
    explicit ?? '',
    computed.getPropertyValue('--waveform-color').trim(),
    computed.color ?? '',
    computed.getPropertyValue('--foreground').trim()
  ];
  for (const candidate of candidates) {
    const parsed = candidate ? parseColorRGB(candidate) : null;
    if (parsed) return parsed;
  }
  return FALLBACK_RGB;
}

/**
 * The deterministic synthetic "thinking" pattern — deliberate work, not
 * noise. A single wave packet (a raised-cosine lobe) travels across the
 * strip end to end and re-enters, like a thought passing through the
 * machine; two slow incommensurate sines ride underneath so the passage is
 * never exactly repeatable, and a global breath swells the whole frame in
 * and out. Center-weighted so the edges stay calmer than the middle — the
 * inverse of the loud-speech scatter a real spectrum shows, which is what
 * makes processing legible as a different sentence at a glance. Pure in
 * (bar, count, time, seed) and wall-clock driven: same moment, same frame,
 * for every viewer — and every instance sharing a seed in a composition
 * moves as ONE instrument, because the pattern's clock is the wall, not a
 * private accumulator.
 */
export function processingMagnitude(
  bar: number,
  barCount: number,
  time: number,
  seed: number
): number {
  if (barCount <= 0) return 0;
  // u in [-1,1], center 0: the lobe position and the weighting share it.
  const u = barCount > 1 ? (bar / (barCount - 1)) * 2 - 1 : 0;
  // The packet: center travels the strip at 0.3 sweeps/s — slow enough to
  // read as motion WITH direction, fast enough never to be mistaken for a
  // parked animation. The raised cosine is finite-support, so the passage
  // has a clean front and a clean tail, never a smear.
  const scan = ((time * 0.3 + seed * 0.618) % 1.4) * 2.8 - 1.4;
  const distance = Math.abs(u - scan) / 0.42;
  // Shoulder-widened raised cosine: the packet reads as a mass moving, not
  // a pinprick sweeping — pow(0.65) broadens the crest without touching the
  // finite support, so the passage keeps its clean front and tail.
  const lobeRaw = distance < 1 ? 0.5 + 0.5 * Math.cos(distance * Math.PI) : 0;
  const lobe = Math.pow(lobeRaw, 0.65);
  // The counter-echo: a smaller packet traveling the OPPOSITE direction at a
  // golden-ratio-detuned rate — interference with the primary keeps the
  // strip composed rather than metronomic, and two passes in view at once
  // reads as busy machinery instead of a lone ping.
  const scanEcho = 1.4 - ((time * 0.486 + seed * 0.37) % 1.4) * 2.8;
  const distanceEcho = Math.abs(u - scanEcho) / 0.3;
  const echoRaw = distanceEcho < 1 ? 0.5 + 0.5 * Math.cos(distanceEcho * Math.PI) : 0;
  const echo = Math.pow(echoRaw, 0.7);
  // Undercurrent: two slow incommensurate sines — movement everywhere, but
  // calm; the packets carry the intent. Kept subordinate: the eye must find
  // the traveling things, never a field of noise.
  const phase = bar * 0.24 + seed * 1.7;
  const undercurrent =
    0.095 + 0.065 * Math.sin(time * 1.9 + phase) + 0.044 * Math.sin(time * 3.1 - phase * 1.62);
  const weight = 1 - Math.min(1, Math.abs(u)) * 0.28;
  const breath = 0.86 + 0.14 * Math.sin(time * 0.8 + seed * 2.4);
  // The 1.4 drive: the pattern lives in the upper half of the strip — a
  // working machine reads occupied, not faint. Crests compress into the
  // clamp as deliberate plateaus rather than clipping into noise.
  return Math.max(
    0.07,
    clamp01((undercurrent + lobe * 0.85 + echo * 0.38) * weight * breath * 1.4)
  );
}

export function LiveWaveform({
  binding = null,
  processing = false,
  mode = 'scrolling',
  barWidth = 3,
  barGap = 1,
  barRadius = 1.5,
  minBarHeight = 3,
  sensitivity = 1,
  historySize = 120,
  fadeEdges = true,
  fadeWidth = 24,
  barColor,
  height = 64,
  seed = 0,
  label = 'Live audio level',
  className,
  style,
  ...props
}: LiveWaveformProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const widthBar = clampValue(barWidth, 1, 12);
  const widthGap = clampValue(barGap, 0, 12);
  const radiusBar = clampValue(barRadius, 0, 6);
  const heightMin = clampValue(minBarHeight, 0, 32);
  const gain = clampValue(sensitivity, 0.1, 8);
  const historyLength = Math.round(clampValue(historySize, 16, HISTORY_CAP));
  const widthFade = clampValue(fadeWidth, 0, 200);

  // Everything the loop reads lives behind refs: prop changes never rebuild
  // the audio path or restart the loop, they are simply observed next frame.
  const inputsRef = useRef({
    binding,
    processing,
    mode,
    widthBar,
    widthGap,
    radiusBar,
    heightMin,
    gain,
    historyLength,
    fadeEdges,
    widthFade,
    barColor,
    seed
  });
  inputsRef.current = {
    binding,
    processing,
    mode,
    widthBar,
    widthGap,
    radiusBar,
    heightMin,
    gain,
    historyLength,
    fadeEdges,
    widthFade,
    barColor,
    seed
  };

  /**
   * The persistent animation brain. Nothing in here allocates per frame:
   * - ring/writeIndex/sampleCount: the scrolling tape, a fixed ring buffer
   * - envelope + windowPeak + sampleAccum: the loudness follower and the
   *   spike-preserving commit window
   * - pairEnv/pairMax/edges: static-mode spectrum scratch, grown never shrunk
   * - presence/processMix: the two crossfade gains
   * - color/gradient caches: keyed, rebuilt on change never per frame
   */
  const brainRef = useRef<{
    ring: Float32Array;
    writeIndex: number;
    sampleCount: number;
    sampleAccum: number;
    envelope: number;
    windowPeak: number;
    bins: number;
    pairEnv: Float32Array;
    pairMax: Float32Array;
    edges: Uint16Array;
    edgesKey: string;
    presence: number;
    processMix: number;
    lastColorResolve: number;
    color: [number, number, number];
    colorExplicit: string | undefined;
    colorEpoch: number;
    gradient: CanvasGradient | null;
    gradientKey: string;
    field: CanvasGradient | null;
    fieldKey: string;
    batch: { x: number[]; w: number[]; h: number[]; count: number };
  } | null>(null);
  if (brainRef.current === null) {
    brainRef.current = {
      ring: new Float32Array(HISTORY_CAP),
      writeIndex: 0,
      sampleCount: 0,
      sampleAccum: 0,
      envelope: 0,
      windowPeak: 0,
      bins: 0,
      pairEnv: new Float32Array(0),
      pairMax: new Float32Array(0),
      edges: new Uint16Array(0),
      edgesKey: '',
      presence: 0,
      processMix: processing ? 1 : 0,
      lastColorResolve: -1,
      color: [...FALLBACK_RGB],
      colorExplicit: undefined,
      colorEpoch: -1,
      gradient: null,
      gradientKey: '',
      field: null,
      fieldKey: '',
      batch: { x: [], w: [], h: [], count: 0 }
    };
  }

  const timeDomainRef = useRef<Float32Array<ArrayBuffer> | null>(null);
  if (timeDomainRef.current === null) {
    timeDomainRef.current = new Float32Array(2048) as Float32Array<ArrayBuffer>;
  }
  const frequencyRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  if (frequencyRef.current === null) {
    frequencyRef.current = new Uint8Array(1024) as Uint8Array<ArrayBuffer>;
  }
  const sizeRef = useRef({ width: 0, height: 0 });
  const lastFrameRef = useRef(0);

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const brain = brainRef.current;
    if (!brain) return;
    const { width, height: heightCss } = sizeRef.current;
    if (width <= 0 || heightCss <= 0) return;

    const now = performance.now();
    // Wall-time delta, honestly integrated: the tape's commit cadence and
    // the envelope constants are physical units, so data must advance by
    // real time even when paint runs at a reduced cadence (the reduced-
    // motion instrument path) — a clamped dt would silently slow every
    // meter constant there. The 2s ceiling is the re-wake rule: a hidden
    // tab owes no catch-up fast-forward, it rejoins with a small coherent
    // batch instead of hundreds of stale commits.
    const dt = Math.min(2, Math.max(0.001, (now - (lastFrameRef.current || now)) / 1000));
    lastFrameRef.current = now;

    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(heightCss * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, heightCss);

    const inputs = inputsRef.current;
    const analyser = inputs.binding?.node ? inputs.binding : null;
    const active = Boolean(analyser);

    /* ---- colors: resolve rarely, cache always ---------------------------
       The wall-clock net is only a backstop for sources no event channel can
       see: real invalidation is the loop's theme epoch, which flips the
       instant an ancestor class, the OS scheme or tab visibility changes — a
       theme flip costs one frame of staleness, never seconds. Windows are
       absolute so multiplexed canvases resolve in the same frame. */
    const colorNow = performance.now();
    const netMs = COLOR_RESOLVE_SECONDS * 1000;
    const firstResolve = brain.lastColorResolve < 0;
    const netDue =
      Math.floor(colorNow / netMs) > Math.floor(brain.lastColorResolve / netMs);
    const epochStale = brain.colorEpoch !== controlBox.current.epoch;
    const explicitChanged = inputs.barColor !== brain.colorExplicit;
    const gateOpen = colorNow - brain.lastColorResolve >= RESOLVE_MIN_SECONDS * 1000;
    // A gated-out epoch change retries next frame automatically: the epoch
    // comparison keeps disagreeing until a resolution actually runs, so the
    // flip is never lost — only debounced through the churn.
    if (firstResolve || netDue || ((epochStale || explicitChanged) && gateOpen)) {
      brain.lastColorResolve = colorNow;
      brain.colorExplicit = inputs.barColor;
      brain.colorEpoch = controlBox.current.epoch;
      brain.color = resolveBarColor(canvas, inputs.barColor);
    }

    // Coverage-first lane geometry, computed once per frame and shared by the
    // spectrum analysis and the lane-fixed drawing below — one source of
    // truth. Bars tile their stride from the leading edge: lane 0 starts at
    // x=0 and the last bar ENDS exactly on the right edge — edge-to-edge
    // coverage at any width, the same contract the static waveform keeps.
    const stride = inputs.widthBar + inputs.widthGap;
    const fitted = Math.max(1, Math.floor((width + inputs.widthGap) / stride));
    const strideCover =
      fitted > 1 ? (width - Math.min(inputs.widthBar, width)) / (fitted - 1) : width;
    const drawnWidth = Math.min(inputs.widthBar, strideCover, width);
    const laneX = (bar: number) =>
      fitted === 1
        ? Math.max(0, (width - drawnWidth) / 2)
        : Math.min(width - drawnWidth, bar * strideCover);

    /* ---- audio read: once per frame, both domains -------------------------
       Reading both regardless of the visible mode costs two small copies and
       keeps both models warm: a mode switch mid-stream never starts cold. */
    if (analyser) {
      const timeDomain = timeDomainRef.current;
      const frequency = frequencyRef.current;
      if (timeDomain && frequency) {
        const length = analyser.readTimeDomain(timeDomain);
        let power = 0;
        for (let index = 0; index < length; index += 1) {
          const sample = timeDomain[index] ?? 0;
          power += sample * sample;
        }
        const rms = length ? Math.sqrt(power / length) : 0;
        // Soft-knee noise gate: room tone below the floor is silence exactly,
        // but the knee TAPER fades across a wider band above it — the same
        // shape the spectrum keys on — so a voice hovering at the threshold
        // crossfades in and out instead of flapping the tape on and off.
        const knee = clamp01((rms - NOISE_GATE) / (NOISE_GATE * 3));
        const gated = Math.max(0, rms - NOISE_GATE) * knee;
        const instant = clamp01(Math.pow(gated * inputs.gain, LOUDNESS_EXPONENT) * LOUDNESS_SCALE);

        // The envelope and the commits advance together in sub-steps of the
        // 40ms tape cadence, never in whole-frame jumps. This matters exactly
        // where paint runs slower than the tape — the reduced-motion
        // instrument path and re-wake catch-up: the instantaneous level is
        // held constant across the batch (it is the only measurement the
        // frame has — honest approximation), but the ENVELOPE keeps evolving
        // through it, so a fast attack still registers its transient and a
        // decaying release distributes its energy across the window it
        // physically occupies. A naive batch (integrate once, then commit in
        // a loop) commits the full envelope into the first slot and zeros
        // into the rest — a comb of spikes instead of a meter reading.
        brain.sampleAccum += dt;
        while (brain.sampleAccum >= SAMPLE_SECONDS) {
          const stepRetain =
            instant > brain.envelope
              ? Math.exp(-SAMPLE_SECONDS / ATTACK_SECONDS)
              : Math.exp(-SAMPLE_SECONDS / RELEASE_SECONDS);
          brain.envelope = smoothToward(brain.envelope, instant, stepRetain);
          brain.windowPeak = Math.max(brain.windowPeak, brain.envelope);
          brain.ring[brain.writeIndex] = brain.windowPeak;
          brain.writeIndex = (brain.writeIndex + 1) % HISTORY_CAP;
          brain.sampleCount = Math.min(HISTORY_CAP, brain.sampleCount + 1);
          brain.windowPeak = 0;
          brain.sampleAccum -= SAMPLE_SECONDS;
        }
        // The inter-commit remainder evolves the live envelope for the
        // in-flight preview lane. Same asymmetric follower, same wall-time
        // honesty — at 60fps this is the whole path, at reduced cadence it
        // is the tail of the batch.
        const remainRetain =
          instant > brain.envelope
            ? Math.exp(-brain.sampleAccum / ATTACK_SECONDS)
            : Math.exp(-brain.sampleAccum / RELEASE_SECONDS);
        brain.envelope = smoothToward(brain.envelope, instant, remainRetain);
        brain.windowPeak = Math.max(brain.windowPeak, brain.envelope);

        brain.bins = analyser.readFrequency(frequency);

        // Spectrum pair envelopes: computed every frame in every mode.
        const bins = brain.bins;
        const pairCount = Math.max(1, Math.ceil(fitted / 2));
        if (brain.pairEnv.length < pairCount) {
          const nextEnv = new Float32Array(pairCount);
          nextEnv.set(brain.pairEnv);
          brain.pairEnv = nextEnv;
          brain.pairMax = new Float32Array(pairCount);
        }
        // The same noise gate the tape uses, but scaled by the overall
        // loudness: byte-frequency data has no honest per-bin floor (the
        // analyser's dB window compresses room tone into visible noise), so
        // the spectrum keys off the time-domain RMS instead. Silence then
        // reads as the same calm flat baseline in both modes, and the gate
        // never flaps — it fades linearly across the knee.
        const loudnessWeight = clamp01((rms - NOISE_GATE) / (NOISE_GATE * 3));
        if (bins > 0) {
          const from = Math.floor(bins * 0.05);
          const to = Math.max(from + 2, Math.floor(bins * 0.4));
          const edgesKey = `${pairCount}:${from}:${to}`;
          if (brain.edgesKey !== edgesKey) {
            brain.edgesKey = edgesKey;
            const edges = new Uint16Array(pairCount + 1);
            for (let edge = 0; edge <= pairCount; edge += 1) {
              edges[edge] = Math.min(
                to,
                from + Math.round((to - from) * Math.pow(edge / pairCount, SPECTRUM_GAMMA))
              );
            }
            brain.edges = edges;
          }
          // The loudest bin of the bucket wins: a formant is exactly a narrow
          // spike, and mean-bucketing is how spectra go limp.
          for (let pair = 0; pair < pairCount; pair += 1) {
            const a = Math.min(brain.edges[pair] ?? from, to - 1);
            const b = Math.max(a + 1, Math.min(brain.edges[pair + 1] ?? to, to));
            let loudest = 0;
            for (let bin = a; bin < b; bin += 1) {
              loudest = Math.max(loudest, frequency[bin] ?? 0);
            }
            brain.pairMax[pair] = clamp01((loudest / 255) * inputs.gain) * loudnessWeight;
          }
        } else {
          brain.pairMax.fill(0);
        }
        const pairCountNow = Math.min(pairCount, brain.pairEnv.length);
        for (let pair = 0; pair < pairCountNow; pair += 1) {
          const targetPair = brain.pairMax[pair] ?? 0;
          const currentPair = brain.pairEnv[pair] ?? 0;
          const pairRetain =
            targetPair > currentPair
              ? Math.exp(-dt / ATTACK_SECONDS)
              : Math.exp(-dt / RELEASE_SECONDS);
          brain.pairEnv[pair] = smoothToward(currentPair, targetPair, pairRetain);
        }
      }
    } else {
      // No input: envelopes release toward silence so a reconnect never
      // inherits stale energy — the tape itself just stops advancing.
      brain.envelope = smoothToward(brain.envelope, 0, Math.exp(-dt / RELEASE_SECONDS));
      brain.windowPeak = 0;
      for (let pair = 0; pair < brain.pairEnv.length; pair += 1) {
        brain.pairEnv[pair] = smoothToward(
          brain.pairEnv[pair] ?? 0,
          0,
          Math.exp(-dt / RELEASE_SECONDS)
        );
      }
    }

    /* ---- crossfades ------------------------------------------------------- */
    const presenceBefore = brain.presence;
    const presenceTarget = active ? 1 : 0;
    brain.presence = smoothToward(
      brain.presence,
      presenceTarget,
      Math.exp(-dt / (presenceTarget > brain.presence ? PRESENCE_IN_SECONDS : PRESENCE_OUT_SECONDS))
    );
    const processBefore = brain.processMix;
    const processTarget = inputs.processing ? 1 : 0;
    brain.processMix = smoothToward(
      brain.processMix,
      processTarget,
      Math.exp(-dt / (processTarget > brain.processMix ? PROCESS_IN_SECONDS : PROCESS_OUT_SECONDS))
    );
    const presence = brain.presence;
    const processMix = brain.processMix;
    const time = now / 1000;

    /* ---- the light field: bars as lit geometry, not paint --------------
       One vertical gradient shared by every bar, keyed to the container
       height: ink lives at dim rest near the center axis and brightens
       continuously toward the tips, normalized so a bar at its maximum
       (HEIGHT_FILL) reaches full strength exactly at its end. The physical
       reading is light CONDUCTION — a bar that reaches further from the
       resting axis reaches further into the field, so energy reads through
       value structure instead of a per-bar opacity layer. Bars never render
       darker at the root than the rest floor: the baseline the strip idles
       on IS the field's floor, continuous by construction. Luminance-
       independent, no theme branching anywhere: the same channels read as
       glow on dark surfaces and as ink on light ones. Because one shared
       fill carries every bar, the whole strip batches into ONE path and one
       fill() per layer — roundRect path segments, zero state churn, zero
       allocation beyond the path itself. */
    const centerY = heightCss / 2;
    const rgb = brain.color;
    const fieldKey = `${heightCss}|${rgb[0]},${rgb[1]},${rgb[2]}`;
    if (!brain.field || brain.fieldKey !== fieldKey) {
      brain.fieldKey = fieldKey;
      const gradient = context.createLinearGradient(0, 0, 0, heightCss);
      const channel = (alpha: number) =>
        `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${Math.round(alpha * 100) / 100})`;
      // Piecewise-linear interpolation of pow(x, 0.85) between rest and
      // full reach. The calibration lesson, measured: alpha IS the value
      // structure here because it samples the substrate itself — but alpha
      // in the 0.4-0.7 band over a light surface reads as washed salmon,
      // not as ink. So the field keeps its working range HIGH: the floor is
      // the visibility of the resting axis, the tips ignite to full ink,
      // and loud-versus-quiet separation rides the WITHIN-bar gradient —
      // a tall bar's saturated tips over its dim root — rather than a pale
      // mid-band everywhere. x is normalized distance from the center axis
      // in units of maximum reach.
      const shape = (x: number) => {
        const lift = Math.pow(x, 0.85);
        return REST_ALPHA + (1 - REST_ALPHA) * lift;
      };
      for (const x of [0, 0.2, 0.45, 0.7, 1]) {
        const alpha = shape(x);
        const stop = 0.5 - x * 0.5 * HEIGHT_FILL;
        gradient.addColorStop(stop, channel(alpha));
        gradient.addColorStop(1 - stop, channel(alpha));
      }
      brain.field = gradient;
    }

    /* The axis rail: one hairline along the center line, in the same ink at
       a whisper of alpha. It is the instrument's reference line — the
       surface the bars depart from — so the resting strip reads as a
       measuring instrument at rest rather than a row of dashes floating in
       a void. Baseline bars at minBarHeight overlap it exactly (same center,
       same color family), so loud passages never double-paint, and the
       rail's contribution disappears behind the bars it crosses. */
    if (heightCss >= 14) {
      context.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.12)`;
      context.fillRect(0, centerY - 0.5, width, 1);
    }

    // Lane-fixed layers snap their x/width to the device-pixel grid: a bar
    // that never moves horizontally must never shimmer — edges land crisp at
    // any DPR. The tape is exempt: its positions are continuous wall-time
    // motion, and antialiased fractional edges ARE the smoothness.
    const snapLane = (x: number, barW: number): [number, number] => {
      const device = 1 / dpr;
      const x0 = Math.round(x * dpr) * device;
      const x1 = Math.round((x + barW) * dpr) * device;
      return [x0, Math.max(device, x1 - x0)];
    };

    // Batched bar pass: one path, one fill. Parallel brain-resident scratch
    // arrays — no tuples, no push() growth — so the steady-state frame
    // allocates nothing here either. `magnitude` maps through the shared
    // geometry contract: minBarHeight floor, HEIGHT_FILL ceiling, radius
    // clamped into the actual bar so small bars never invert.
    const batch = brain.batch;
    const paintBars = () => {
      if (!batch.count) return;
      // The field is built in the same frame before any bar lands in the
      // batch — captured once here so the closure stays honest about the
      // type instead of leaning on narrowing the compiler cannot see.
      const field = brain.field;
      if (!field) {
        batch.count = 0;
        return;
      }
      context.beginPath();
      for (let index = 0; index < batch.count; index += 1) {
        const x = batch.x[index] ?? 0;
        const barW = batch.w[index] ?? 1;
        const barH = batch.h[index] ?? 1;
        const y = centerY - barH / 2;
        const radius = Math.min(inputs.radiusBar, barW / 2, barH / 2);
        if (radius > 0.01 && typeof context.roundRect === 'function') {
          context.roundRect(x, y, barW, barH, radius);
        } else {
          context.rect(x, y, barW, barH);
        }
      }
      context.fillStyle = field;
      context.fill();
      batch.count = 0;
    };
    const barAt = (x: number, barW: number, magnitude: number, snap: boolean) => {
      const barHeight = Math.max(
        inputs.heightMin,
        clamp01(magnitude) * heightCss * HEIGHT_FILL
      );
      const index = batch.count;
      if (index >= batch.x.length) {
        // Grow in coarse steps — capacity tracks the lane count, which only
        // grows with the canvas width.
        batch.x.length = index + 64;
        batch.w.length = index + 64;
        batch.h.length = index + 64;
      }
      if (snap) {
        const [sx, sw] = snapLane(x, barW);
        batch.x[index] = sx;
        batch.w[index] = sw;
      } else {
        batch.x[index] = x;
        batch.w[index] = barW;
      }
      batch.h[index] = barHeight;
      batch.count = index + 1;
    };

    // The synthetic layer paints on the coverage-first lane grid computed
    // above — the same geometry static mode uses — so the processing pattern
    // looks identical in both modes, and lanes never leave a ragged margin.
    if (inputs.mode === 'scrolling') {
      // Tape physics: bars sit on a continuous offset that advances in wall
      // time; at each commit the offset wraps exactly one lane, so positions
      // are seamless and the newest sample slides in at the physical right
      // edge — in every locale. The tape layer and the processing layer are
      // drawn as two passes and crossfade by magnitude: the tape cannot blend
      // per-bar with the synth because the tape's positions are continuous
      // and the synth's are lane-fixed.
      const laneCount = Math.max(1, Math.ceil(width / stride) + 2);
      // The fraction never resets: when input leaves, accumulation stops with
      // it, so the tape freezes mid-slide instead of snapping back one lane.
      const fraction = clamp01(brain.sampleAccum / SAMPLE_SECONDS);
      const committed = Math.min(brain.sampleCount, inputs.historyLength, laneCount);
      // The tape never paints blank: lanes beyond the committed history draw
      // at zero — minimum-height bars — so a silent or never-connected input
      // reads as a calm flat baseline, not an empty void. Baselines are the
      // tape's zero state and stay constant across the presence crossfade;
      // only real sample lanes fade in and out with input.
      for (let age = active ? -1 : 0; age < laneCount; age += 1) {
        // age -1 is the in-flight sample: the live envelope slides in from
        // offscreen-right and lands exactly on the lane its commit will
        // occupy — no pop-in, no seam, a true tape machine.
        const isSample = age < committed;
        const value = isSample
          ? age < 0
            ? brain.envelope * presence
            : (brain.ring[(brain.writeIndex - 1 - age + HISTORY_CAP * 2) % HISTORY_CAP] ?? 0) *
              presence
          : 0;
        const x = width - stride * (age + fraction) - inputs.widthBar;
        if (x + inputs.widthBar < 0) break;
        if (x >= width) continue;
        barAt(x, inputs.widthBar, value * (1 - processMix), false);
      }
      paintBars();
      if (processMix > 0) {
        for (let bar = 0; bar < fitted; bar += 1) {
          barAt(
            laneX(bar),
            drawnWidth,
            processingMagnitude(bar, fitted, time, inputs.seed) * processMix,
            true
          );
        }
        paintBars();
      }
    } else {
      // Static: coverage-first layout, mirrored spectrum pairs — center bars
      // are the lowest frequencies, edges the highest. Here the blend CAN be
      // per-bar: spectrum and synth share the exact same lanes.
      const pairCount = Math.max(1, Math.ceil(fitted / 2));
      for (let bar = 0; bar < fitted; bar += 1) {
        const edgeDistance = Math.min(bar, fitted - 1 - bar);
        const pair = pairCount - 1 - edgeDistance;
        const spectrum = (brain.pairEnv[pair] ?? 0) * presence;
        const magnitude =
          processMix <= 0
            ? spectrum
            : spectrum * (1 - processMix) +
              processingMagnitude(bar, fitted, time, inputs.seed) * processMix;
        barAt(laneX(bar), drawnWidth, magnitude, true);
      }
      paintBars();
    }
    context.globalAlpha = 1;

    /* ---- edge fade ----------------------------------------------------------
       Cached per width/fadeWidth: ElevenLabs rebuilds this gradient every
       frame, and a gradient is not a cheap object. */
    if (inputs.fadeEdges && inputs.widthFade > 0 && width > inputs.widthFade * 2) {
      const gradientKey = `${width}:${inputs.widthFade}`;
      if (!brain.gradient || brain.gradientKey !== gradientKey) {
        const fadeRatio = Math.min(0.25, inputs.widthFade / width);
        const gradient = context.createLinearGradient(0, 0, width, 0);
        gradient.addColorStop(0, 'rgba(0,0,0,1)');
        gradient.addColorStop(fadeRatio, 'rgba(0,0,0,0)');
        gradient.addColorStop(1 - fadeRatio, 'rgba(0,0,0,0)');
        gradient.addColorStop(1, 'rgba(0,0,0,1)');
        brain.gradient = gradient;
        brain.gradientKey = gradientKey;
      }
      context.globalCompositeOperation = 'destination-out';
      context.fillStyle = brain.gradient;
      context.fillRect(0, 0, width, heightCss);
      context.globalCompositeOperation = 'source-over';
    }

    /* ---- self-parking -------------------------------------------------------
       With no input connected and nothing processing, the frame is pure
       baseline the moment the fade-outs land. From then on the loop costs
       zero — no paints, no audio reads — until resume() re-wakes it (every
       React render, every resize, every theme flip, every scroll back into
       view). A live binding never parks by construction: the tape always
       owes motion. The final frame IS the settled state, so parking never
       freezes a mid-fade frame. */
    const fadeDelta = Math.max(
      Math.abs(brain.presence - presenceBefore),
      Math.abs(brain.processMix - processBefore)
    );
    if (!active && !inputs.processing && fadeDelta < 0.0005) {
      controlBox.current.pause();
    }
  };

  const controlBox = useRef<LoopControl>({ pause: () => {}, resume: () => {}, epoch: 0 });
  const control = useCanvasLoop(canvasRef, paint);
  controlBox.current = control;

  // Discrete prop changes re-wake the parked loop. Runs after every render —
  // cheap when the loop is already running, essential when parked or frozen
  // under reduced motion: a binding connecting, a processing flip, a geometry
  // edit must repaint even though nothing in the canvas knows React happened.
  useEffect(() => {
    control.resume();
  });

  // Size observation: the loop reads sizeRef, so resize never re-subscribes.
  // The resume nudge keeps the single static frame correct under reduced
  // motion, where no loop iteration would notice the new size.
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      sizeRef.current = { width: rect.width, height: rect.height };
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      control.resume();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [control]);

  // The reduced-motion instrument: under prefers-reduced-motion the loop
  // parks after its single frame — correct for anything that is pure
  // motion, but the tape is DATA. A live input whose history can never
  // advance renders as a dead-flat line while audio flows, which is not a
  // composed static frame, it is a lie. So when (and only when) real signal
  // exists — a connected binding or the processing state — a 400ms
  // interval drives a stepped repaint: no continuous motion anywhere, no
  // eases, just the metered truth updating in discrete steps, exactly how
  // reduced-motion hardware meters behave. Integration is wall-time honest
  // (see the dt rule in paint), so the tape advances its true distance per
  // step and silence decays at the real release rate. Idle instruments
  // never tick: a silent strip costs nothing.
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    let interval = 0;
    const apply = () => {
      window.clearInterval(interval);
      interval = 0;
      const owesSignal = Boolean(binding?.node) || processing;
      if (media.matches && owesSignal) {
        interval = window.setInterval(() => control.resume(), 400);
      }
    };
    apply();
    media.addEventListener('change', apply);
    return () => {
      window.clearInterval(interval);
      media.removeEventListener('change', apply);
    };
  }, [control, binding, binding?.node, processing]);

  // Idle-state track for aria + styling hooks. `active` here means "binding
  // has a live graph" — cheap state, changes rarely.
  const [live, setLive] = useState(false);
  useEffect(() => {
    setLive(Boolean(binding?.node));
  }, [binding, binding?.node]);

  // Canonical state vocabulary across the library: processing is "thinking",
  // a live input is "listening", otherwise idle. Time on this surface is
  // physical: dir='ltr' after the spread is a hard force, because a mirrored
  // tape is a wrong answer, not an adaptation.
  const state = processing ? 'thinking' : live ? 'listening' : 'idle';

  return (
    <div
      data-slot='live-waveform'
      data-state={state}
      data-active={live || undefined}
      data-processing={processing || undefined}
      ref={containerRef}
      role='img'
      aria-label={label}
      className={cn('relative', className)}
      style={{ height: typeof height === 'number' ? `${height}px` : height, ...style }}
      {...props}
      dir='ltr'
    >
      <canvas ref={canvasRef} aria-hidden='true' className='block h-full w-full' />
    </div>
  );
}
