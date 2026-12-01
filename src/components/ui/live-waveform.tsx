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
 *   fast attack so speech feels heard, slow release so silence decays like a
 *   meter. Frame-rate independent by construction.
 * - Perceptual loudness curve on the scrolling amplitude: quiet speech stays
 *   visible without loud speech pegging every bar at full height.
 * - A soft noise gate floors out room tone and AGC hiss, so silence reads as
 *   a calm flat baseline instead of nervous static.
 * - `processing` crossfades a deterministic synthetic pattern in and out
 *   instead of snapping (ElevenLabs crossfades too, but allocates four arrays
 *   per frame and restarts a separate rAF loop per state change).
 * - Disconnecting the input fades the tape out in place over half a second;
 *   it never hard-cuts to flat.
 *
 * Performance contract: one rAF loop, zero React renders per frame, zero
 * allocations per frame (ring buffer, reused typed arrays, cached gradients
 * and colors), pauses when hidden/offscreen, freezes to a static frame under
 * prefers-reduced-motion. State transitions (active/processing) are the only
 * React writes.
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
  /** Bar corner radius in CSS px. 0-6, default 0 (Tapra rectangular); raise up to 6 for rounded bars. */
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
/** Envelope time constants: speech attacks fast, silence releases slow. */
const ATTACK_SECONDS = 0.05;
const RELEASE_SECONDS = 0.26;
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
/** Colors re-resolve from CSS at most this often (frames) — never per frame. */
const COLOR_RESOLVE_FRAMES = 30;
/** Vertical headroom: peaks never quite touch the container edge. */
const HEIGHT_FILL = 0.92;

type LoopControl = { pause: () => void; resume: () => void };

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
  const controlRef = useRef<LoopControl>({ pause: () => {}, resume: () => {} });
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

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', evaluate);
      media.removeEventListener('change', onMotionPreference);
    };
  }, [canvasRef]);

  return controlRef.current;
}

/** Resolve the bar color once per cache window: prop → var → currentColor → foreground token. */
function resolveBarColor(canvas: HTMLCanvasElement, explicit: string | undefined): string {
  if (explicit) return explicit;
  const computed = getComputedStyle(canvas);
  const custom = computed.getPropertyValue('--waveform-color').trim();
  if (custom) return custom;
  if (computed.color) return computed.color;
  return computed.getPropertyValue('--foreground').trim() || '#000000';
}

/**
 * The deterministic synthetic "thinking" pattern. Three traveling waves sum
 * under a center-weighted envelope and a slow global breath, so the motion
 * reads as deliberate work — edges calmer than the middle, direction visible
 * in the drift. Pure in (bar, count, time, seed): same moment, same frame,
 * for every viewer.
 */
export function processingMagnitude(
  bar: number,
  barCount: number,
  time: number,
  seed: number
): number {
  if (barCount <= 0) return 0;
  const center = (bar - (barCount - 1) / 2) / Math.max(1, barCount / 2);
  const weight = 1 - Math.min(1, Math.abs(center)) * 0.45;
  const phase = bar * 0.32 + seed * 1.7;
  const wave =
    Math.sin(time * 2.3 + phase) * 0.3 +
    Math.sin(time * 3.9 - phase * 1.6) * 0.22 +
    Math.sin(time * 1.1 + phase * 0.4) * 0.18;
  const breath = 0.82 + 0.18 * Math.sin(time * 0.9 + seed);
  return Math.max(0.06, clamp01((0.3 + wave) * weight * breath));
}

export function LiveWaveform({
  binding = null,
  processing = false,
  mode = 'scrolling',
  barWidth = 3,
  barGap = 1,
  barRadius = 0,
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
    frames: number;
    color: string;
    colorExplicit: string | undefined;
    gradient: CanvasGradient | null;
    gradientKey: string;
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
      frames: 0,
      color: '',
      colorExplicit: undefined,
      gradient: null,
      gradientKey: ''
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
    // Delta-time in seconds, clamped: a background-tab pause must not jump
    // the envelopes or skip half the tape.
    const dt = Math.min(0.1, Math.max(0.001, (now - (lastFrameRef.current || now)) / 1000));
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

    /* ---- colors: resolve rarely, cache always --------------------------- */
    brain.frames += 1;
    if (
      !brain.color ||
      brain.frames % COLOR_RESOLVE_FRAMES === 0 ||
      inputs.barColor !== brain.colorExplicit
    ) {
      brain.colorExplicit = inputs.barColor;
      brain.color = resolveBarColor(canvas, inputs.barColor);
    }
    const color = brain.color;

    // Coverage-first lane geometry, computed once per frame and shared by the
    // spectrum analysis above and the drawing below — one source of truth.
    const stride = inputs.widthBar + inputs.widthGap;
    const fitted = Math.max(1, Math.floor((width + inputs.widthGap) / stride));
    const strideCover = width / fitted;
    const drawnWidth = Math.min(inputs.widthBar, strideCover);
    const laneX = (bar: number) =>
      bar * strideCover + Math.max(0, (strideCover - inputs.widthBar) / 2);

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
        // Gate → gain → perceptual curve: quiet speech lifts, loud speech
        // compresses, room tone disappears.
        const gated = Math.max(0, rms - NOISE_GATE);
        const instant = clamp01(Math.pow(gated * inputs.gain, LOUDNESS_EXPONENT) * LOUDNESS_SCALE);

        // Continuous envelope: the follower runs at frame rate even though
        // the tape commits at 40ms, so a transient inside the window is
        // captured by the fast attack and carried into the commit.
        const retain =
          instant > brain.envelope
            ? Math.exp(-dt / ATTACK_SECONDS)
            : Math.exp(-dt / RELEASE_SECONDS);
        brain.envelope = smoothToward(brain.envelope, instant, retain);
        brain.windowPeak = Math.max(brain.windowPeak, brain.envelope);

        // Fixed-cadence commits in wall time: the tape scrolls at the same
        // speed on a 30Hz laptop and a 120Hz screen.
        brain.sampleAccum += dt;
        while (brain.sampleAccum >= SAMPLE_SECONDS) {
          brain.ring[brain.writeIndex] = brain.windowPeak;
          brain.writeIndex = (brain.writeIndex + 1) % HISTORY_CAP;
          brain.sampleCount = Math.min(HISTORY_CAP, brain.sampleCount + 1);
          brain.windowPeak = 0;
          brain.sampleAccum -= SAMPLE_SECONDS;
        }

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
            brain.pairMax[pair] = clamp01((loudest / 255) * inputs.gain);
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
    const presenceTarget = active ? 1 : 0;
    brain.presence = smoothToward(
      brain.presence,
      presenceTarget,
      Math.exp(-dt / (presenceTarget > brain.presence ? PRESENCE_IN_SECONDS : PRESENCE_OUT_SECONDS))
    );
    const processTarget = inputs.processing ? 1 : 0;
    brain.processMix = smoothToward(
      brain.processMix,
      processTarget,
      Math.exp(-dt / (processTarget > brain.processMix ? PROCESS_IN_SECONDS : PROCESS_OUT_SECONDS))
    );
    const presence = brain.presence;
    const processMix = brain.processMix;
    const time = now / 1000;

    /* ---- drawing ----------------------------------------------------------- */
    const centerY = heightCss / 2;

    const drawBar = (x: number, drawnWidth: number, magnitude: number) => {
      const clamped = clamp01(magnitude);
      const barHeight = Math.max(inputs.heightMin, clamped * heightCss * HEIGHT_FILL);
      const y = centerY - barHeight / 2;
      context.fillStyle = color;
      context.globalAlpha = 0.35 + clamped * 0.65;
      const radius = Math.min(inputs.radiusBar, drawnWidth / 2, barHeight / 2);
      if (radius > 0 && typeof context.roundRect === 'function') {
        context.beginPath();
        context.roundRect(x, y, drawnWidth, barHeight, radius);
        context.fill();
      } else {
        context.fillRect(x, y, drawnWidth, barHeight);
      }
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
      const visible = Math.min(brain.sampleCount, inputs.historyLength, laneCount);
      for (let age = active ? -1 : 0; age < visible; age += 1) {
        // age -1 is the in-flight sample: the live envelope slides in from
        // offscreen-right and lands exactly on the lane its commit will
        // occupy — no pop-in, no seam, a true tape machine.
        const value =
          age < 0
            ? brain.envelope
            : (brain.ring[(brain.writeIndex - 1 - age + HISTORY_CAP * 2) % HISTORY_CAP] ?? 0);
        const x = width - stride * (age + fraction) - inputs.widthBar;
        if (x + inputs.widthBar < 0) break;
        if (x >= width) continue;
        drawBar(x, inputs.widthBar, value * presence * (1 - processMix));
      }
      if (processMix > 0) {
        for (let bar = 0; bar < fitted; bar += 1) {
          drawBar(
            laneX(bar),
            drawnWidth,
            processingMagnitude(bar, fitted, time, inputs.seed) * processMix
          );
        }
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
        drawBar(laneX(bar), drawnWidth, magnitude);
      }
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
  };

  const control = useCanvasLoop(canvasRef, paint);

  // Prop edits never restart the loop — but under prefers-reduced-motion the
  // loop isn't running, so every render nudges one repaint of the new state.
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
