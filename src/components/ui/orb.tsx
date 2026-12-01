'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type MutableRefObject
} from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue, seededRandom, smoothToward } from '@/lib/voice-core';
import { useCanvasLoop } from '@/components/ui/live-waveform';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * The voice-agent presence: an organic, audio-reactive orb.
 *
 * Deliberate contrasts with every public orb implementation:
 *
 * - Canvas 2D, no WebGL. One orb costs one canvas context, so a voice picker
 *   can render a dozen without hitting the browser's ~16 WebGL context cap
 *   (the exact failure the ElevenLabs voice picker ships). No runtime CDN
 *   assets either — everything is procedural.
 * - Audio enters injected: volume getter functions, refs, or an analyser
 *   binding. The orb never touches a microphone or an SDK.
 * - Smoothing is exact exponential decay in delta-time: the motion feels
 *   identical at 30, 60 and 120 Hz (frame-count smoothing does not), and the
 *   follower is asymmetric — fast attack (~45ms) so speech feels heard, slow
 *   release (~280ms) so silence decays like a meter, not a switch.
 * - Two integrated clocks, not one wall clock: `driftTime` (speed-scaled)
 *   drives orbit drift and input ripples, `displayTime` (speed- AND
 *   energy-scaled) drives the surface wobble — the orb churns faster when the
 *   agent speaks. Because both clocks are INTEGRATED, the speed prop and the
 *   energy coupling modulate motion without a single positional jump, and
 *   speed 0 freezes cleanly.
 * - Every state is a motion SIGNATURE, not a level: idle is a calm symmetric
 *   breath, listening a slow smooth lean-in, connecting a fast symmetrical
 *   pulse, thinking asymmetric two-lobed prodding, speaking energetic fine
 *   detail, error a deadened faint one. Signatures crossfade over ~600ms —
 *   rapid state switching smears into continuous motion, never jumps.
 * - `seed` makes the organic deformation deterministic: the same state looks
 *   the same for every viewer, which demos, screenshots and tests rely on.
 * - Colors are parameters, never behavior: --orb-color-a/b CSS variables,
 *   `colors` prop override, fallback the theme's own --primary/--chart-2
 *   tokens — never a hard-coded brand. They interpolate toward new values
 *   over ~220ms, so a theme flip or a reactive color prop never snaps.
 *   Re-resolution is event-driven (attribute mutations on the ancestor
 *   chain — shadow boundaries crossed — stylesheet edits and loads in
 *   <head>, resize, prefers-color-scheme changes, visibility) plus an
 *   aligned multi-second wall-clock safety net for the sources no observer
 *   can see — never a per-frame poll. The observers only mark inputs dirty;
 *   resolution still happens at paint time from computed CSS.
 * - prefers-reduced-motion renders a deterministic poster frame per state:
 *   the state's signature frozen at a fixed pose, still legible as itself —
 *   never the live pose caught mid-breath, never a stale frame.
 */

export type OrbAgentState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error';

export interface OrbProps extends HTMLAttributes<HTMLDivElement> {
  /** The agent's state: sets the motion signature the audio rides on. */
  agentState?: OrbAgentState;
  /** Live input (user voice) level 0-1. Highest precedence of the volume inputs. */
  getInputVolume?: () => number;
  /** Live output (agent voice) level 0-1. */
  getOutputVolume?: () => number;
  /** Ref alternatives to the getters, for imperative audio pipelines. */
  inputVolumeRef?: MutableRefObject<number>;
  outputVolumeRef?: MutableRefObject<number>;
  /** Static volume values. Default 0. */
  inputVolume?: number;
  outputVolume?: number;
  /** An analyser binding: its level() drives input volume when nothing higher precedes it. */
  binding?: AudioAnalyserBinding | null;
  /** Color pair [base, accent]. Overrides the --orb-color-a/b CSS variables. */
  colors?: [string, string];
  /** Deterministic noise seed. Default 0. */
  seed?: number;
  /** Overall motion speed multiplier, 0-3. 0 freezes motion (still renders audio shape). Default 1. */
  speed?: number;
  /** Accessible label. Default "Voice agent". */
  label?: string;
}

const MAX_DPR = 2;

/**
 * Color parsing through a dedicated 1×1 probe canvas — never the live paint
 * context, whose fillStyle is stateful pipeline data. fillStyle assignment
 * normalizes hex/rgb/hsl/keywords into canonical form; anything the
 * normalizer cannot canonicalize (oklch, lab, color-mix) is sampled by
 * actually painting one pixel and reading it back. Returns srgb channels,
 * or null for invalid input so callers can fall down the precedence chain.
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

/**
 * Module-level cache of parsed color strings, shared across every orb. Two
 * costs hide in parsing: modern wide-gamut syntax (oklch, lab, color-mix —
 * the native output format of Tailwind v4 themes) survives fillStyle
 * assignment un-canonicalized, forcing a paint + getImageData readback —
 * and on some stacks that readback is a GPU flush, far more expensive than
 * the string parse it replaces. Orb colors cluster onto a handful of theme
 * tokens shared by every instance (a voice-picker grid resolves the same
 * two strings N times), so a small shared cache removes nearly all repeat
 * parsing. Keys are computed custom-property values, whose var() references
 * are already resolved: a cached entry stays valid until the string itself
 * changes, and re-resolution after a theme flip reads a DIFFERENT string —
 * cache entries cannot go stale. Null results are cached too (invalid input
 * stays invalid). Bounded: beyond 256 entries the whole map resets — color
 * diversity in practice is a handful of tokens, and an adversarial stream of
 * unique colors degrades to uncached parsing, never unbounded growth.
 */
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
  // Modern syntax the assignment kept as-is (oklch, color-mix, lab): paint
  // one pixel and read the resolved srgb channels back.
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

/**
 * The motion signature of an agent state. Every field is continuous and
 * crossfaded numerically on transitions — states never jump, they morph:
 * - energy:     baseline activity the live audio rides on (drives size+wobble)
 * - pulseAmt/   rhythmic energy oscillation — connecting's impatient throb,
 *   pulseRate   listening's slow breath
 * - wobbleAmt:  deformation depth of the silhouette
 * - churn:      baseline speed of the surface noise
 * - h2/h3/h5:   harmonic weights of the deformation — the state's SHAPE.
 *   Two harmonics read as asymmetric lobes (thinking), three as smooth
 *   organic (listening), five as fine energetic detail (speaking).
 */
interface OrbSignature {
  energy: number;
  pulseAmt: number;
  pulseRate: number;
  wobbleAmt: number;
  churn: number;
  h2: number;
  h3: number;
  h5: number;
}

const SIGNATURES: Record<OrbAgentState, OrbSignature> = {
  idle: {
    energy: 0.2,
    pulseAmt: 0.04,
    pulseRate: 1.1,
    wobbleAmt: 0.55,
    churn: 0.75,
    h2: 0.42,
    h3: 0.4,
    h5: 0.18
  },
  connecting: {
    energy: 0.22,
    pulseAmt: 0.14,
    pulseRate: 5.4,
    wobbleAmt: 0.4,
    churn: 1.5,
    h2: 0.3,
    h3: 0.52,
    h5: 0.18
  },
  listening: {
    energy: 0.32,
    pulseAmt: 0.1,
    pulseRate: 2.9,
    wobbleAmt: 0.5,
    churn: 0.85,
    h2: 0.2,
    h3: 0.66,
    h5: 0.14
  },
  thinking: {
    energy: 0.3,
    pulseAmt: 0.05,
    pulseRate: 0.9,
    wobbleAmt: 1.3,
    churn: 0.55,
    h2: 0.74,
    h3: 0.2,
    h5: 0.06
  },
  speaking: {
    energy: 0.52,
    pulseAmt: 0.09,
    pulseRate: 3.6,
    wobbleAmt: 0.68,
    churn: 1.3,
    h2: 0.2,
    h3: 0.44,
    h5: 0.36
  },
  error: {
    energy: 0.07,
    pulseAmt: 0,
    pulseRate: 1,
    wobbleAmt: 0.22,
    churn: 0.35,
    h2: 0.36,
    h3: 0.42,
    h5: 0.22
  }
};

const SIGNATURE_KEYS = [
  'energy',
  'pulseAmt',
  'pulseRate',
  'wobbleAmt',
  'churn',
  'h2',
  'h3',
  'h5'
] as const;

/** Poster pose: the frozen clocks a reduced-motion frame evaluates at. */
const POSTER_DRIFT = 2.3;
const POSTER_DISPLAY = 4.1;

/**
 * Paint layers, outermost first. The accent halo rings the silhouette in the
 * second color; the opaque base body covers its center so the two never mix
 * into mud. Geometry rules that keep the glow soft instead of a hard ring:
 * gradients fade to the transparent version of their OWN color (fading to
 * rgba(0,0,0,0) passes through black at the midpoint and dims every edge
 * toward gray), and the gradient's outer radius is clamped inside the canvas
 * — a fade that outruns the visible surface clips at partial opacity, which
 * is the hard-edged sticker look this construction exists to avoid.
 */
const LAYERS = [
  { scale: 1.22, orbit: 0.09, alpha: 0.55, mirror: -1, wobble: 0.55, solid: 0.3 },
  { scale: 1, orbit: 0, alpha: 0.97, mirror: 1, wobble: 1, solid: 0.8 }
] as const;

/** Ripple ring phases — module-level so the paint loop allocates nothing. */
const RIPPLE_PHASES = [0, 0.45] as const;

/** Volume-follow time constants: speech attacks fast, silence releases slow. */
const ATTACK_SECONDS = 0.045;
const RELEASE_SECONDS = 0.28;
/** Signature crossfade when agentState changes. */
const STATE_BLEND_SECONDS = 0.6;
/** Color interpolation speed: fast enough to feel live, slow enough to read. */
const COLOR_SECONDS = 0.22;
/**
 * Wall-clock safety net for color re-resolution, in seconds. Pure event-driven
 * re-resolution is NOT achievable: three color sources no observer can see —
 * CSSOM `insertRule`/`deleteRule` edits on a live sheet (zero mutation
 * events), `@media`-dependent token definitions (viewport-width themes flip
 * with no class change), and `@property`-animated custom properties (which
 * are continuous by definition — every net is a sampling of them). A net is
 * therefore mandatory, and its length is the staleness bound for exactly
 * those exotic sources.
 *
 * Why it can be LONG now: everything the net used to cover in practice is
 * covered event-driven — class/style/attribute mutations on the whole
 * ancestor chain (shadow boundaries crossed), `<style>` text edits and
 * `<link>` swaps in <head>, async stylesheet loads, prefers-color-scheme,
 * and window resize. Those resolve on the next frame, so the net only ever
 * serves the invisible sources, where seconds of staleness are acceptable:
 * a theme system driving tokens through stylesheet surgery is already an
 * edge case, and animated custom properties were undersampled even at the
 * old 0.5s cadence.
 *
 * Why length was the right lever: the cost driver is not parsing (cached
 * module-wide) but getComputedStyle itself. It forces style recalculation,
 * and the transcript's playback paint keeps the tree perpetually dirty with
 * data-status writes — every resolution pays a full-document recalc, which
 * measured at ~6% of samples in a composed voice-call profile at the old
 * 2-per-second cadence. At 4s the cadence cost drops ~8×, and because the
 * poll is aligned to absolute windows (`floor(now/NET)`), every orb in a
 * multiplexed grid resolves in the SAME frame: the per-document recalc is
 * paid once for the grid, not once per orb. Time-based, never frame-counted:
 * the cadence is identical at any frame rate.
 */
const COLOR_RESOLVE_SECONDS = 4;

/**
 * The last-resort color pair when nothing in the chain resolves — neither
 * the colors prop, nor --orb-color-a/b, nor the theme's --primary/--chart-2.
 * Neutral zinc, never a brand pair: registry components carry no Tapra look,
 * and --primary exists in every shadcn theme, so this pair is reachable only
 * on a bare canvas outside any theme system.
 */
const FALLBACK_A: [number, number, number] = [63, 63, 70];
const FALLBACK_B: [number, number, number] = [161, 161, 170];

export function Orb({
  agentState = 'idle',
  getInputVolume,
  getOutputVolume,
  inputVolumeRef,
  outputVolumeRef,
  inputVolume,
  outputVolume,
  binding,
  colors,
  seed = 0,
  speed = 1,
  label = 'Voice agent',
  className,
  style,
  ...props
}: OrbProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ width: 0, height: 0 });

  // Mount fade-in rides a CSS transition, not the rAF loop: compositor-cheap,
  // interruptible, and instant under prefers-reduced-motion — where a
  // frame-counted fade would strand the orb invisible on its single paint.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // Everything per-frame lives behind refs: prop changes are observed next
  // frame, never rebuild the loop.
  const inputsRef = useRef({
    agentState,
    getInputVolume,
    getOutputVolume,
    inputVolumeRef,
    outputVolumeRef,
    inputVolume,
    outputVolume,
    binding,
    colors,
    speed
  });
  inputsRef.current = {
    agentState,
    getInputVolume,
    getOutputVolume,
    inputVolumeRef,
    outputVolumeRef,
    inputVolume,
    outputVolume,
    binding,
    colors,
    speed
  };

  // Deterministic phase offsets from the seed: same seed, same orb.
  const phases = useMemo(() => {
    const random = seededRandom(seed);
    return [random() * Math.PI * 2, random() * Math.PI * 2, random() * Math.PI * 2];
  }, [seed]);

  /**
   * The animation brain, persistent across frames:
   * - driftTime/displayTime: the two integrated clocks (see the file header)
   * - state signature crossfade: the from-snapshot + blend progress; `eff`
   *   holds the blended live signature, written per frame, never reallocated
   * - liveIn/liveOut: the asymmetric audio followers
   * - energySlow: extra-smoothed energy the halo lags behind with
   * - animRate: energy-modulated wobble speed
   * - colorA/colorB: displayed (interpolated) and target rgb channels,
   *   re-resolved event-driven plus a slow wall-clock safety net
   */
  const animRef = useRef({
    driftTime: POSTER_DRIFT,
    displayTime: POSTER_DISPLAY,
    state: agentState as OrbAgentState,
    blend: 1,
    from: { ...SIGNATURES[agentState] },
    eff: { ...SIGNATURES[agentState] },
    liveIn: 0,
    liveOut: 0,
    energySlow: 0,
    animRate: 0.75,
    colorKey: '',
    colorsDirty: true,
    lastColorResolve: -1,
    dispA: null as [number, number, number] | null,
    dispB: null as [number, number, number] | null,
    targetA: [...FALLBACK_A] as [number, number, number],
    targetB: [...FALLBACK_B] as [number, number, number],
    rgbA: '',
    rgbB: '',
    transparentA: '',
    transparentB: '',
    rgbKey: ''
  });
  const lastFrameRef = useRef(0);

  // Reduced motion is observed live: a parked orb renders its deterministic
  // poster frame, and a mid-session preference flip switches modes cleanly.
  const reducedRef = useRef(false);
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    reducedRef.current = media.matches;
    const onChange = (event: MediaQueryListEvent) => {
      reducedRef.current = event.matches;
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;

    const now = performance.now();
    const rawDt = lastFrameRef.current ? (now - lastFrameRef.current) / 1000 : 0;
    // Delta-time in seconds, clamped: a background tab pause must not jump the motion.
    const dt = Math.min(0.1, Math.max(0.001, rawDt || 0.016));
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

    const inputs = inputsRef.current;
    const anim = animRef.current;
    const speedFactor = clampValue(inputs.speed, 0, 3);
    const reduced = reducedRef.current;

    /* ---- state signature, crossfaded on transitions --------------------- */
    if (inputs.agentState !== anim.state) {
      Object.assign(anim.from, anim.eff);
      anim.state = inputs.agentState;
      anim.blend = 0;
    }
    const target = SIGNATURES[anim.state];
    if (reduced) {
      // A poster frame IS the state, exactly: no half-blended pose can ever
      // survive as the single visible frame.
      anim.blend = 1;
      Object.assign(anim.eff, target);
    } else {
      anim.driftTime += dt * speedFactor;
      if (anim.blend < 1) {
        // Catch-up: a crossfade the user could not have watched (a parked
        // loop, a hidden tab) completes instantly instead of replaying.
        anim.blend = Math.min(1, anim.blend + Math.max(dt, rawDt) / STATE_BLEND_SECONDS);
        // smoothstep weight: the crossfade eases in and out instead of lurching.
        const weight = anim.blend * anim.blend * (3 - 2 * anim.blend);
        for (const key of SIGNATURE_KEYS) {
          anim.eff[key] = anim.from[key] + (target[key] - anim.from[key]) * weight;
        }
      } else {
        Object.assign(anim.eff, target);
      }
    }
    const sig = anim.eff;

    /* ---- levels: live audio, asymmetric follow ------------------------- */
    // Precedence: getter > ref > static prop > analyser binding. The binding
    // feeds INPUT: it is the user's microphone, and input is what a bare
    // binding semantically is everywhere else in the library.
    const liveInput =
      inputs.getInputVolume?.() ??
      inputs.inputVolumeRef?.current ??
      inputs.inputVolume ??
      inputs.binding?.level() ??
      null;
    const liveOutput =
      inputs.getOutputVolume?.() ?? inputs.outputVolumeRef?.current ?? inputs.outputVolume ?? null;

    const attackRetain = Math.exp(-dt / ATTACK_SECONDS);
    const releaseRetain = Math.exp(-dt / RELEASE_SECONDS);
    const inputTarget = liveInput !== null ? clamp01(liveInput) : 0;
    const outputTarget = liveOutput !== null ? clamp01(liveOutput) : 0;
    anim.liveIn = smoothToward(
      anim.liveIn,
      inputTarget,
      inputTarget > anim.liveIn ? attackRetain : releaseRetain
    );
    anim.liveOut = smoothToward(
      anim.liveOut,
      outputTarget,
      outputTarget > anim.liveOut ? attackRetain : releaseRetain
    );

    // Live volumes RIDE the signature baseline: audio adds energy over the
    // state motion, output weighing more than input (the agent's own voice
    // is the dominant speaker of the orb).
    const time = reduced ? POSTER_DISPLAY : anim.displayTime;
    const pulse =
      1 + sig.pulseAmt * Math.sin((reduced ? POSTER_DRIFT : anim.driftTime) * sig.pulseRate);
    const baseEnergy = sig.energy * pulse;
    const energy = clamp01(baseEnergy + anim.liveIn * 0.4 + anim.liveOut * 0.5);
    const totalOutput = clamp01(baseEnergy + anim.liveOut * 0.9);
    anim.energySlow = smoothToward(anim.energySlow, energy, reduced ? 0 : Math.exp(-dt / 0.9));

    /* ---- clocks: wobble churn speeds up with the agent's voice ---------- */
    const rateTarget = sig.churn * (0.7 + totalOutput * 1.1);
    anim.animRate = smoothToward(anim.animRate, rateTarget, reduced ? 0 : Math.exp(-dt / 0.5));
    if (!reduced) anim.displayTime += dt * speedFactor * anim.animRate;

    /* ---- colors: event-driven re-resolution, interpolation always --------
       Re-resolution happens when a theme input can have changed (mutation /
       media / visibility handlers set colorsDirty), when the colors prop key
       changes, or on the slow wall-clock safety net — never per frame. The
       net poll is aligned to absolute windows so every orb in a multiplexed
       grid resolves in the same frame and the forced style recalculation —
       the dominant cost, since the transcript's playback paint keeps style
       perpetually dirty — is paid once per grid, not once per orb. */
    const colorKey = `${inputs.colors?.[0] ?? ''}|${inputs.colors?.[1] ?? ''}`;
    const netMs = COLOR_RESOLVE_SECONDS * 1000;
    if (
      anim.colorsDirty ||
      colorKey !== anim.colorKey ||
      Math.floor(now / netMs) > Math.floor(anim.lastColorResolve / netMs) ||
      !anim.dispA
    ) {
      anim.colorsDirty = false;
      anim.colorKey = colorKey;
      anim.lastColorResolve = now;
      const computed = getComputedStyle(canvas);
      // Precedence: colors prop → component-scoped variables → the theme's
      // own semantic tokens → the neutral hard pair. The token step is the
      // voice-theme-tokens contract in reverse: that item aliases
      // --orb-color-a to var(--primary) and --orb-color-b to
      // var(--chart-2) precisely because they are what an un-aliased orb
      // should resolve — the consumer's brand, never Tapra's.
      anim.targetA =
        (inputs.colors?.[0] ? parseColorRGB(inputs.colors[0]) : null) ??
        parseColorRGB(computed.getPropertyValue('--orb-color-a')) ??
        parseColorRGB(computed.getPropertyValue('--primary')) ??
        FALLBACK_A;
      anim.targetB =
        (inputs.colors?.[1] ? parseColorRGB(inputs.colors[1]) : null) ??
        parseColorRGB(computed.getPropertyValue('--orb-color-b')) ??
        parseColorRGB(computed.getPropertyValue('--chart-2')) ??
        FALLBACK_B;
      if (!anim.dispA) {
        // First frame: snap, do not sweep in from some other hue.
        anim.dispA = [...anim.targetA];
        anim.dispB = [...(anim.targetB as [number, number, number])];
      }
    }
    // Interpolation converges on wall time: when a repaint is the first frame
    // after seconds of parking (reduced motion, hidden tab), the color jump
    // the user never watched is already complete — never a stale-hue poster.
    const colorRetain = reduced || rawDt > COLOR_SECONDS ? 0 : Math.exp(-dt / COLOR_SECONDS);
    const dispA = anim.dispA!;
    const dispB = anim.dispB!;
    for (let channel = 0; channel < 3; channel += 1) {
      dispA[channel] = smoothToward(dispA[channel], anim.targetA[channel], colorRetain);
      dispB[channel] = smoothToward(dispB[channel], anim.targetB[channel], colorRetain);
    }
    // Color strings are cached on the quantized channels: steady-state frames
    // allocate nothing here, and a mid-crossfade frame allocates exactly what
    // changed.
    const qA0 = Math.round(dispA[0]);
    const qA1 = Math.round(dispA[1]);
    const qA2 = Math.round(dispA[2]);
    const qB0 = Math.round(dispB[0]);
    const qB1 = Math.round(dispB[1]);
    const qB2 = Math.round(dispB[2]);
    const rgbKey = `${qA0},${qA1},${qA2}|${qB0},${qB1},${qB2}`;
    if (rgbKey !== anim.rgbKey) {
      anim.rgbKey = rgbKey;
      anim.rgbA = `rgb(${qA0}, ${qA1}, ${qA2})`;
      anim.rgbB = `rgb(${qB0}, ${qB1}, ${qB2})`;
      anim.transparentA = `rgba(${qA0}, ${qA1}, ${qA2}, 0)`;
      anim.transparentB = `rgba(${qB0}, ${qB1}, ${qB2}, 0)`;
    }
    const rgbA = anim.rgbA;
    const rgbB = anim.rgbB;
    const transparentA = anim.transparentA;
    const transparentB = anim.transparentB;

    /* ---- geometry -------------------------------------------------------- */
    const centerX = width / 2;
    const centerY = height / 2;
    const halfMin = Math.min(width, height) / 2;
    const baseRadius = Math.min(width, height) * 0.34;

    /**
     * Radius modulation as a sum of INTEGER harmonics of the angle. This is
     * the one correct approach: integer harmonics are periodic over the
     * circle, so the path closes exactly and neighboring control points stay
     * neighbors — the silhouette is a smooth organic wobble at every energy
     * level. Per-point random phases (the tempting shortcut) are independent
     * noise: point N and point N+1 disagree arbitrarily, and the edge reads
     * as jagged fur rather than liquid. Time enters the harmonics' phases,
     * so the shape breathes without ever breaking continuity. The harmonic
     * WEIGHTS are the state's signature: normalized so amplitude means the
     * same thing for every shape.
     */
    const harmonicSum = sig.h2 + sig.h3 + sig.h5 || 1;
    const w2 = sig.h2 / harmonicSum;
    const w3 = sig.h3 / harmonicSum;
    const w5 = sig.h5 / harmonicSum;
    const deform = (angle: number, amplitude: number, rate: number, mirror: number) => {
      return (
        amplitude *
        (Math.sin(2 * angle + time * rate * mirror + phases[0]) * w2 +
          Math.sin(3 * angle - time * rate * 1.4 * mirror + phases[1]) * w3 +
          Math.sin(5 * angle + time * rate * 0.8 * mirror + phases[2]) * w5)
      );
    };

    let bodyRadius = baseRadius;
    for (let layerIndex = 0; layerIndex < LAYERS.length; layerIndex += 1) {
      const layer = LAYERS[layerIndex];
      const isHalo = layer.mirror < 0;
      // The halo trails the body: it swells after speech arrives and keeps
      // glowing after speech stops — bloom, not a sticker. At pip sizes it
      // pulls in tighter: a halo wider than the orb itself reads as blur.
      const layerEnergy = isHalo ? anim.energySlow : energy;
      const sizeTighten = isHalo ? clamp01((baseRadius - 12) / 26) : 1;
      const haloScale = isHalo ? 1.06 + (layer.scale - 1.06) * sizeTighten : layer.scale;
      // The pulse modulates the RADIUS directly: at ±0.4·pulseAmt of the
      // radius even a calm breath is legible, where the same swing routed
      // through energy was diluted below perception by the coupling chain.
      const layerRadius =
        baseRadius * haloScale * (1 + layerEnergy * 0.3) * (1 + (pulse - 1) * 0.4);
      if (!isHalo) bodyRadius = layerRadius;
      // Orbit drift runs on driftTime — constant-rate; only the surface
      // churn is energy-coupled.
      const orbitClock = reduced ? POSTER_DRIFT : anim.driftTime;
      const orbitAngle = orbitClock * 0.5 * layer.mirror + seed;
      const orbitRadius = baseRadius * layer.orbit * (0.7 + layerEnergy * 0.6);
      const centerOffsetX = Math.cos(orbitAngle) * orbitRadius;
      const centerOffsetY = Math.sin(orbitAngle) * orbitRadius;
      const layerCenterX = centerX + centerOffsetX;
      const layerCenterY = centerY + centerOffsetY;

      const color = isHalo ? rgbB : rgbA;
      const transparent = isHalo ? transparentB : transparentA;

      // Silhouette resolution scales with size: a 48px pip needs 48 points,
      // a 400px hero needs hundreds — one constant reads angular at hero size.
      const steps = Math.max(48, Math.min(260, Math.round(layerRadius * 1.5)));
      // Deformation depth rides energy hard enough to be SEEN: the state's
      // harmonic signature is meaningless if the silhouette never leaves the
      // circle. Capped so a pegged meter never turns the orb into mush.
      const amplitude = Math.min(0.22, layer.wobble * sig.wobbleAmt * (0.35 * layerEnergy + 0.015));

      context.save();
      context.beginPath();
      for (let step = 0; step <= steps; step += 1) {
        const angle = (step / steps) * Math.PI * 2;
        const radius = layerRadius * (1 + deform(angle, amplitude, 1.6, layer.mirror));
        const x = layerCenterX + Math.cos(angle) * radius;
        const y = layerCenterY + Math.sin(angle) * radius;
        if (step === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.closePath();

      if (isHalo) {
        // The halo is pure glow: a radial fade in its own color. The fade
        // must COMPLETE inside the canvas — unclamped, a high-energy halo
        // outruns the surface and clips at partial opacity, a hard straight
        // edge slicing the glow. Bulging rim points beyond the fade simply
        // dissolve, which is exactly what a glow should do.
        const distanceToEdge =
          halfMin - Math.max(Math.abs(centerOffsetX), Math.abs(centerOffsetY)) - baseRadius * 0.04;
        const naturalEnd = layerRadius * 1.04;
        const fadeEnd = Math.max(layerRadius * 0.86, Math.min(naturalEnd, distanceToEdge));
        const gradient = context.createRadialGradient(
          layerCenterX,
          layerCenterY,
          layerRadius * 0.1,
          layerCenterX,
          layerCenterY,
          fadeEnd
        );
        gradient.addColorStop(0, color);
        gradient.addColorStop(layer.solid, color);
        gradient.addColorStop(1, transparent);
        context.globalAlpha = layer.alpha;
        context.fillStyle = gradient;
        context.fill();
      } else {
        // The body is a SOLID silhouette: the deformed path IS the orb, so
        // the state's shape reads at full strength instead of dissolving
        // into a radial fade. Depth comes from interior shading painted on
        // top, clipped to this same silhouette — never from a fuzzy edge.
        context.globalAlpha = layer.alpha;
        context.fillStyle = color;
        context.fill();
      }

      if (!isHalo) {
        // Interior shading, clipped to the silhouette. Lighting is physical,
        // not logical: it does not flip in RTL, like sunlight.
        context.clip();
        context.globalAlpha = 1;

        // Accent swirl: a counter-orbiting ellipse of the SECOND color inside
        // the base body — the interior complexity the reference shader gets
        // from its noise ovals. It never touches the rim (the falloff dies
        // inside the silhouette), it churns with the wobble clock, and it
        // strengthens with output volume: the agent's voice stirring inside
        // the orb. Kept translucent: saturated, it reads as a smudge.
        const swirlStrength = 0.09 + totalOutput * 0.13;
        const swirlAngle = orbitClock * 0.35 + seed * 1.7;
        const swirlDistance = baseRadius * (0.3 + 0.1 * Math.sin(time * 0.6 + phases[1]));
        const swirlX = layerCenterX + Math.cos(swirlAngle) * swirlDistance;
        const swirlY = layerCenterY + Math.sin(swirlAngle) * swirlDistance;
        context.save();
        context.translate(swirlX, swirlY);
        context.rotate(swirlAngle + Math.PI / 3);
        context.scale(1, 0.6 + 0.2 * Math.sin(time * 0.9 + phases[2]));
        const swirlRadius = baseRadius * 0.72;
        const swirl = context.createRadialGradient(0, 0, 0, 0, 0, swirlRadius);
        const swirlAlpha = Math.round(swirlStrength * 100) / 100;
        swirl.addColorStop(0, `rgba(${qB0}, ${qB1}, ${qB2}, ${swirlAlpha})`);
        swirl.addColorStop(
          0.55,
          `rgba(${qB0}, ${qB1}, ${qB2}, ${Math.round(swirlAlpha * 0.4 * 100) / 100})`
        );
        swirl.addColorStop(1, transparentB);
        context.fillStyle = swirl;
        context.fillRect(-swirlRadius, -swirlRadius, swirlRadius * 2, swirlRadius * 2);
        context.restore();

        // Sphere shading: a diagonal light wash (bright top-left, shadowed
        // bottom-right) plus an offset specular that sharpens with output
        // volume — the "voice" of the orb. On the solid silhouette these
        // carry all the dimension, so they run slightly stronger than a
        // gradient body would need.
        const wash = context.createLinearGradient(
          layerCenterX - layerRadius * 0.7,
          layerCenterY - layerRadius * 0.7,
          layerCenterX + layerRadius * 0.8,
          layerCenterY + layerRadius * 0.8
        );
        wash.addColorStop(0, `rgba(255, 255, 255, ${0.17 + totalOutput * 0.06})`);
        wash.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
        wash.addColorStop(1, 'rgba(0, 0, 0, 0.16)');
        context.fillStyle = wash;
        context.fillRect(
          layerCenterX - layerRadius * 1.3,
          layerCenterY - layerRadius * 1.3,
          layerRadius * 2.6,
          layerRadius * 2.6
        );

        // Rim depth: a hair of inner shadow at the silhouette edge, heavier
        // toward the bottom-right — the sphere cue a flat fill cannot give.
        // Drawn with an even-odd ring: full minus a shrunken inner circle.
        const rim = context.createRadialGradient(
          layerCenterX + layerRadius * 0.14,
          layerCenterY + layerRadius * 0.18,
          layerRadius * 0.45,
          layerCenterX + layerRadius * 0.14,
          layerCenterY + layerRadius * 0.18,
          layerRadius * 1.05
        );
        rim.addColorStop(0, 'rgba(0, 0, 0, 0)');
        rim.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
        context.fillStyle = rim;
        context.fillRect(
          layerCenterX - layerRadius * 1.3,
          layerCenterY - layerRadius * 1.3,
          layerRadius * 2.6,
          layerRadius * 2.6
        );

        const specularX = layerCenterX - layerRadius * 0.32;
        const specularY = layerCenterY - layerRadius * 0.38;
        const specular = context.createRadialGradient(
          specularX,
          specularY,
          0,
          specularX,
          specularY,
          layerRadius * 0.55
        );
        const specularStrength = Math.min(0.5, 0.15 + totalOutput * 0.3);
        specular.addColorStop(0, `rgba(255, 255, 255, ${specularStrength})`);
        specular.addColorStop(1, 'rgba(255, 255, 255, 0)');
        context.fillStyle = specular;
        context.fillRect(
          layerCenterX - layerRadius * 1.3,
          layerCenterY - layerRadius * 1.3,
          layerRadius * 2.6,
          layerRadius * 2.6
        );
      }
      context.restore();
    }

    /* ---- input ripples: the user voice reaching the orb ------------------
       Outward-expanding rings in the accent color, driven by the LIVE input
       channel only (never the baseline — a resting orb in listening state
       stays ringless). The cycle rides the drift clock, not the energy-scaled
       wobble clock: ripple rate is the user's speech, never the agent's. */
    if (!reduced && anim.liveIn > 0.02) {
      const cycleTime = anim.driftTime * 0.9;
      for (const phase of RIPPLE_PHASES) {
        const cycle = (cycleTime + phase) % 1;
        const rippleRadius = Math.min(bodyRadius * (1.04 + cycle * 0.34), halfMin * 0.96);
        const alpha = (1 - cycle) * (1 - cycle) * anim.liveIn * 0.4;
        if (alpha < 0.01) continue;
        context.globalAlpha = 1;
        context.strokeStyle = `rgba(${qB0}, ${qB1}, ${qB2}, ${alpha})`;
        context.lineWidth = Math.max(1, baseRadius * 0.025);
        context.beginPath();
        context.arc(centerX, centerY, rippleRadius, 0, Math.PI * 2);
        context.stroke();
      }
    }
    context.globalAlpha = 1;
  };

  const control = useCanvasLoop(canvasRef, paint);

  // Prop edits never restart the loop — but under prefers-reduced-motion the
  // loop isn't running, so every render nudges one repaint of the new state.
  useEffect(() => {
    control.resume();
  });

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
      // A parked loop (reduced motion) must still repaint at the new size:
      // without the nudge the resize is a blurry upscale, never re-rendered.
      control.resume();
    });
    observer.observe(container);

    // Colors resolve at paint time from CSS, and paint is re-SCHEDULED when
    // CSS inputs can have changed — the same cost contract the static
    // waveform keeps. The triggers, all cheap:
    // - visibilitychange: a theme switched while the tab was hidden;
    // - attribute mutation anywhere on the ancestor chain — every class- or
    //   attribute-scoped theme system flips tokens this way: shadcn `.dark`,
    //   next-themes, `data-theme` pipelines (the reason the filter cannot
    //   narrow to class+style: a `data-theme` flip must never fall through
    //   to the safety net). The walk crosses shadow boundaries through the
    //   host chain — a plain parentElement walk stops dead at the first
    //   shadow root and strands every orb inside a web component;
    // - `<style>` text edits and `<link>` swaps in <head> (childList +
    //   characterData): runtime stylesheet rewriting (HMR, CSS-in-JS that
    //   writes text, atomic CSS runtimes) mutates no element attribute;
    // - load events captured from <link> nodes: a stylesheet's RULES apply
    //   when it finishes loading, and the load is not a mutation;
    // - window resize (debounced): tokens defined behind viewport-width
    //   media queries flip with no DOM change at all;
    // - prefers-color-scheme changes, for token themes driven by the media
    //   query with no class flip at all.
    // What remains invisible to ALL of this is the safety net's whole job:
    // CSSOM insertRule/deleteRule edits on a live sheet and @property-animated
    // custom properties. The observer never reads or sniffs colors: it only
    // marks the inputs dirty, and resolution still happens at paint time from
    // computed CSS. Watching a handful of elements costs nothing per frame; a
    // missed repaint strands a parked orb in the wrong theme forever, so the
    // cost choice is one-sided.
    const markColorsDirty = () => {
      animRef.current.colorsDirty = true;
      control.resume();
    };
    const repaintOnVisible = () => {
      if (!document.hidden) markColorsDirty();
    };
    document.addEventListener('visibilitychange', repaintOnVisible);

    const themeObserver = new MutationObserver(() => {
      if (!document.hidden) markColorsDirty();
    });
    let ancestor: HTMLElement | null = container;
    while (ancestor) {
      themeObserver.observe(ancestor, { attributes: true });
      const parent: HTMLElement | null = ancestor.parentElement;
      if (parent) {
        ancestor = parent;
      } else {
        // Cross the shadow boundary: inside a shadow root the top element's
        // parentElement is null, but theme flips live on the host chain.
        const root = ancestor.getRootNode();
        ancestor = root instanceof ShadowRoot ? (root.host as HTMLElement) : null;
      }
    }

    // Runtime stylesheet rewriting: style text edits, style/link insertion
    // and removal. One observer on <head> covers every document-level sheet
    // swap an element-attribute walk cannot see.
    const sheetObserver = new MutationObserver(() => {
      if (!document.hidden) markColorsDirty();
    });
    if (document.head) {
      sheetObserver.observe(document.head, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    // A linked stylesheet's rules apply when it finishes loading — not a
    // mutation. load does not bubble, so capture it at the document.
    const onLinkLoad = (event: Event) => {
      if (event.target instanceof HTMLLinkElement) markColorsDirty();
    };
    document.addEventListener('load', onLinkLoad, true);

    // Viewport-media token themes: flip with no DOM change whatsoever.
    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(markColorsDirty, 150);
    };
    window.addEventListener('resize', onResize);

    const schemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
    schemeMedia.addEventListener('change', markColorsDirty);

    return () => {
      observer.disconnect();
      themeObserver.disconnect();
      sheetObserver.disconnect();
      document.removeEventListener('load', onLinkLoad, true);
      window.removeEventListener('resize', onResize);
      window.clearTimeout(resizeTimer);
      document.removeEventListener('visibilitychange', repaintOnVisible);
      schemeMedia.removeEventListener('change', markColorsDirty);
    };
  }, [control]);

  return (
    <div
      data-slot='orb'
      data-state={agentState}
      ref={containerRef}
      role='img'
      aria-label={label}
      className={cn(
        'relative aspect-square w-full',
        // Error is the one state whose meaning is semantic, not energetic:
        // motion alone cannot carry "something is wrong", so the surface
        // itself mutates. The styling hook rides data-state — a consumer can
        // restyle it in pure CSS, or strip this line and keep motion only.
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
