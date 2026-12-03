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
 * - Light is the material, not paint. The halo is EMISSION: composited
 *   additively in its own accent color, in two shells — a wide faint bloom
 *   and a concentrated inner core — so dark themes read as light sources and
 *   light themes read as chromatic atmosphere instead of the muddy shadow a
 *   plain alpha fade produces. The body is lit as a sphere: a diagonal key
 *   wash, a chromatic rim light in the SECOND color rising against the key,
 *   an occlusion rim inside the silhouette edge, a tightened specular with a
 *   hard glint core, and an accent emission at the center that ignites with
 *   the agent's voice. Every layer is luminance-independent — no theme
 *   branching anywhere, only physics that reads in both.
 * - Every state is a motion SIGNATURE, not a level. Idle is a slow pure
 *   breath on an almost-circle. Connecting is a sharp rectified thump —
 *   machine-regular, impatient. Listening sways wide and low, leaning in.
 *   Thinking prods itself with two incommensurate oscillators into a deep
 *   two-lobed asymmetry — visible deformation even at rest. Speaking runs a
 *   fast shallow churn with fine surface detail. Error is the one wrongness:
 *   the deformation collapses to a tight shiver (high-frequency tremor, not
 *   wobble) over a deadened body. Signatures crossfade over ~600ms numerically
 *   — the pulse waveform itself is parameterized continuously (sharpness and
 *   chaos are numbers, not modes), so even the heart's rhythm morphs instead
 *   of cutting.
 * - The deformation field PRECESSES: harmonics rotate rigidly through the
 *   silhouette while their phases drift at incommensurate rates, so the
 *   surface never repeats yet never breaks continuity. Error adds a
 *   deterministic high-frequency tremor — spatial noise, not silhouette
 *   noise — which freezes into a legible still pose under reduced motion.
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
 * - pulseAmt/   rhythmic size oscillation — the heart. pulseRate is angular
 *   pulseRate   (rad/s, not Hz), so a 0.9 idle breath cycles in ~7s.
 * - pulseSharp: waveform sharpening of the pulse — 0 is a pure sine breath,
 *   toward 1 the peaks rectify into machine thumps (connecting) or the
 *   arrhythmic flutter of error. Continuous, so the crossfade reshapes the
 *   beat instead of cutting it.
 * - pulseChaos: incommensurate interference — how much a second oscillator
 *   at golden-ratio frequency contaminates the beat. Thinking's uncertain
 *   prodding lives here; idle keeps none.
 * - depth:      resting deformation amplitude as a fraction of the radius —
 *   the SHAPE identity of the state, decoupled from energy so thinking is
 *   visibly lobed even in silence and idle stays a breathing near-circle.
 * - wobbleAmt:  how strongly live energy deepens the deformation on top.
 * - churn:      baseline speed of the surface noise.
 * - tremor:     high-frequency spatial jitter — nonzero only in error.
 * - depthMod:   how far the pulse rides the DEFORMATION depth, not just the
 *   size — connecting's reach-and-release thump, listening's breathing sway.
 * - squash:     directional pulse — the positive half of the heartbeat
 *   compresses the whole organism vertically while it bulges horizontally,
 *   volume roughly conserved: the thump you can SEE in silhouette at any
 *   size, which a radial swell never gives. Continuous, so crossfades morph
 *   it in and out like everything else.
 * - prod:       aperiodic prodding — a golden-ratio-gated second rhythm that
 *   pushes the surface out in uneven bursts. Thinking's restlessness.
 * - sizeBase:   resting size multiplier — error shrinks, presence withdraws.
 * - h2/h3/h5:   harmonic weights of the deformation — the state's geometry.
 *   Two harmonics read as asymmetric lobes (thinking), three as smooth
 *   organic (listening), five as fine energetic detail (speaking).
 */
interface OrbSignature {
  energy: number;
  pulseAmt: number;
  pulseRate: number;
  pulseSharp: number;
  pulseChaos: number;
  depth: number;
  wobbleAmt: number;
  churn: number;
  tremor: number;
  depthMod: number;
  squash: number;
  prod: number;
  sizeBase: number;
  h2: number;
  h3: number;
  h5: number;
}

const SIGNATURES: Record<OrbAgentState, OrbSignature> = {
  idle: {
    energy: 0.16,
    pulseAmt: 0.04,
    pulseRate: 0.9,
    pulseSharp: 0,
    pulseChaos: 0,
    depth: 0.011,
    wobbleAmt: 0.45,
    churn: 0.45,
    tremor: 0,
    depthMod: 0.12,
    squash: 0,
    prod: 0,
    sizeBase: 1,
    h2: 0.36,
    h3: 0.46,
    h5: 0.18
  },
  connecting: {
    energy: 0.24,
    pulseAmt: 0.075,
    pulseRate: 5.0,
    pulseSharp: 0.62,
    pulseChaos: 0.22,
    depth: 0.034,
    wobbleAmt: 0.45,
    churn: 2.1,
    tremor: 0,
    depthMod: 1.0,
    squash: 0.068,
    prod: 0,
    sizeBase: 1.02,
    h2: 0.3,
    h3: 0.52,
    h5: 0.18
  },
  listening: {
    energy: 0.3,
    pulseAmt: 0.06,
    pulseRate: 2.2,
    pulseSharp: 0.1,
    pulseChaos: 0.15,
    depth: 0.042,
    wobbleAmt: 0.55,
    churn: 0.75,
    tremor: 0,
    depthMod: 0.55,
    squash: 0.02,
    prod: 0,
    sizeBase: 1.04,
    h2: 0.2,
    h3: 0.66,
    h5: 0.14
  },
  thinking: {
    energy: 0.28,
    pulseAmt: 0.042,
    pulseRate: 1.15,
    pulseSharp: 0.15,
    pulseChaos: 0.7,
    depth: 0.07,
    wobbleAmt: 0.66,
    churn: 0.8,
    tremor: 0,
    depthMod: 0.3,
    squash: 0,
    prod: 0.8,
    sizeBase: 0.99,
    h2: 0.62,
    h3: 0.28,
    h5: 0.1
  },
  speaking: {
    energy: 0.5,
    pulseAmt: 0.038,
    pulseRate: 4.4,
    pulseSharp: 0.3,
    pulseChaos: 0.3,
    depth: 0.04,
    wobbleAmt: 0.48,
    churn: 1.5,
    tremor: 0,
    depthMod: 0.35,
    squash: 0.025,
    prod: 0.15,
    sizeBase: 1.03,
    h2: 0.2,
    h3: 0.44,
    h5: 0.36
  },
  error: {
    energy: 0.06,
    pulseAmt: 0.018,
    pulseRate: 2.6,
    pulseSharp: 0.8,
    pulseChaos: 0.9,
    depth: 0.012,
    wobbleAmt: 0.25,
    churn: 0.35,
    tremor: 0.017,
    depthMod: 0.2,
    squash: 0.04,
    prod: 0.3,
    sizeBase: 0.92,
    h2: 0.36,
    h3: 0.42,
    h5: 0.22
  }
};

const SIGNATURE_KEYS = [
  'energy',
  'pulseAmt',
  'pulseRate',
  'pulseSharp',
  'pulseChaos',
  'depth',
  'wobbleAmt',
  'churn',
  'tremor',
  'depthMod',
  'squash',
  'prod',
  'sizeBase',
  'h2',
  'h3',
  'h5'
] as const;

/** Poster pose: the frozen clocks a reduced-motion frame evaluates at. */
const POSTER_DRIFT = 2.3;
const POSTER_DISPLAY = 4.1;

/**
 * Paint layers, outermost first. The two halo shells are pure emission:
 * composited additively ('lighter') in the accent color — light, not shadow.
 * The wide bloom reaches furthest at a whisper of intensity; the core shell
 * concentrates brightness near the body so the rim reads as a lit edge.
 * Their fade radii are clamped inside the canvas in every case: a fade that
 * outruns the visible surface clips at partial opacity, the hard-edged
 * sticker look this construction exists to avoid.
 */
/**
 * The halo's two emission shells, each in one constant physics model.
 * `hot` is whitened accent composited ADDITIVELY: over a dark page it
 * accumulates toward emission — the orb as a light source. `shade` is
 * darkened accent composited with plain alpha: over a light page it reads
 * as chromatic atmosphere — the glow's answer to a contact shadow. Neither
 * branches on the theme: both layers always render, and the composite math
 * itself decides which one carries — additive fades to nothing against a
 * bright substrate exactly the way emission dies in daylight, and the alpha
 * shell is too faint to register against dark. No color DECISION happens in
 * JS: the transforms are fixed rendering constants of the emission model,
 * like the key light's fixed azimuth.
 */
const HALO_SHELLS = [
  { reach: 1.56, intensity: 0.16, solid: 0.08, model: 'hot' },
  { reach: 1.24, intensity: 0.42, solid: 0.3, model: 'hot' },
  { reach: 1.4, intensity: 0.26, solid: 0.14, model: 'shade' }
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

/**
 * The heartbeat waveform, continuously parameterized so crossfades reshape
 * the beat instead of cutting it. `sharp` exponent-shapes the peaks (an odd
 * power keeps the sign: 0 is a pure sine, high values rectify toward thumps);
 * `chaos` mixes in a golden-ratio-detuned oscillator, which aperiodicizes the
 * rhythm — two incommensurate sines never repeat, which is exactly what
 * "uncertain prodding" and "arrhythmic flutter" are made of. The amplitude
 * normalization keeps mixed waveforms inside the same envelope so amt means
 * the same thing for every state.
 */
function pulseWave(time: number, rate: number, sharp: number, chaos: number): number {
  const primary = Math.sin(time * rate);
  const mixed = primary + chaos * 0.65 * Math.sin(time * rate * 2.618 + 1.3);
  const norm = 1 + chaos * 0.65;
  const unit = mixed / norm;
  const exponent = 1 + sharp * 2.4;
  // Peak amplitude is preserved by construction (|unit| peaks at 1), so the
  // exponent reshapes the waveform without rescaling the envelope.
  return Math.sign(unit) * Math.pow(Math.abs(unit), exponent);
}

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
    glowB: [255, 255, 255] as [number, number, number],
    emberB: [255, 255, 255] as [number, number, number],
    shadeB: [100, 100, 100] as [number, number, number],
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
    // The squash pass: composited below as geometry, applied here as canvas
    // transform so the ENTIRE organism — halo, body, light, ripples — thumps
    // as one. See the geometry section for the factor computation; the
    // transform is patched in there because it needs the live signature.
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
    const driftClock = reduced ? POSTER_DRIFT : anim.driftTime;
    const pulse =
      1 + sig.pulseAmt * pulseWave(driftClock, sig.pulseRate, sig.pulseSharp, sig.pulseChaos);
    const baseEnergy = sig.energy * pulse;
    const energy = clamp01(baseEnergy + anim.liveIn * 0.4 + anim.liveOut * 0.5);
    const totalOutput = clamp01(baseEnergy + anim.liveOut * 0.9);
    anim.energySlow = smoothToward(anim.energySlow, energy, reduced ? 0 : Math.exp(-dt / 0.9));

    /* ---- clocks: wobble churn speeds up with the agent's voice ---------- */
    const rateTarget = sig.churn * (0.7 + totalOutput * 1.1);
    anim.animRate = smoothToward(anim.animRate, rateTarget, reduced ? 0 : Math.exp(-dt / 0.5));
    if (!reduced) anim.displayTime += dt * speedFactor * anim.animRate;

    /* ---- the squash: directional pulse as organism transform -------------
       Bipolar, the way a bouncing mass moves: the positive half of the
       heartbeat compresses vertically while the horizontal bulges, and the
       negative half elongates vertically while the horizontal narrows —
       impact and recoil, volume roughly conserved by the inverse square
       root either way. Applied as a canvas transform around the center, so
       every layer below — halo, body, interior light, ripples — thumps as
       ONE organism instead of each smearing independently. The recoil half
       is what keeps the signature legible in a frozen poster: a connecting
       poster caught mid-recoil reads as stretched, mid-impact as squashed,
       and neither is ever the round of idle. Zero-cost when the signature
       carries none: the check short-circuits to the identity. */
    const squashWave = clampValue((pulse - 1) / Math.max(sig.pulseAmt, 0.001), -1, 1);
    const squashSigned =
      squashWave >= 0 ? squashWave * sig.squash : squashWave * sig.squash * 0.55;
    if (Math.abs(squashSigned) > 0.0005) {
      const scaleY = 1 - squashSigned;
      const scaleX = 1 / Math.sqrt(scaleY);
      context.translate(width / 2, height / 2);
      context.scale(scaleX, scaleY);
      context.translate(-width / 2, -height / 2);
    }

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
      // The emission model's constant transforms of the accent. `glow`
      // SPREADS the channels away from their mean — saturation without hue
      // shift, which is what light through air does to a color — because
      // raw accent at additive alpha reads as gray fog; `shade` sinks
      // toward black, the atmosphere tint; `ember` is the accent at low
      // luminous intensity, for interior heat. All are fixed channel
      // arithmetic, part of the light model — never a theme decision.
      const meanB = (qB0 + qB1 + qB2) / 3;
      anim.glowB = [
        Math.round(clampValue(meanB + (qB0 - meanB) * 1.9, 0, 255)),
        Math.round(clampValue(meanB + (qB1 - meanB) * 1.9, 0, 255)),
        Math.round(clampValue(meanB + (qB2 - meanB) * 1.9, 0, 255))
      ];
      anim.shadeB = [Math.round(qB0 * 0.55), Math.round(qB1 * 0.55), Math.round(qB2 * 0.55)];
      // Ember: the accent at 30% luminous intensity for interior additive
      // work — saturated heat that tints toward fire instead of bleaching
      // the base color's channels toward cream. The core insight of the
      // exposure model: additive light carries color only while it is DIM
      // enough not to saturate the channels it lands on.
      anim.emberB = [Math.round(qB0 * 0.55), Math.round(qB1 * 0.55), Math.round(qB2 * 0.55)];
    }
    const rgbA = anim.rgbA;
    const transparentB = anim.transparentB;
    const shadeB = anim.shadeB;

    /* ---- geometry -------------------------------------------------------- */
    const centerX = width / 2;
    const centerY = height / 2;
    const halfMin = Math.min(width, height) / 2;
    const baseRadius = Math.min(width, height) * 0.305;

    /**
     * Radius modulation as a sum of INTEGER harmonics of the angle. This is
     * the one correct approach: integer harmonics are periodic over the
     * circle, so the path closes exactly and neighboring control points stay
     * neighbors — the silhouette is a smooth organic wobble at every energy
     * level. Per-point random phases (the tempting shortcut) are independent
     * noise: point N and point N+1 disagree arbitrarily, and the edge reads
     * as jagged fur rather than liquid. Time enters the harmonics' phases,
     * so the shape breathes without ever breaking continuity. On top the
     * whole field PRECESSES — sampled at a slowly rotating angle, the shape
     * turns rigidly through the silhouette while the per-harmonic phase
     * drift keeps it non-repeating. The harmonic WEIGHTS are the state's
     * signature: normalized so amplitude means the same thing for every
     * shape.
     */
    const harmonicSum = sig.h2 + sig.h3 + sig.h5 || 1;
    const w2 = sig.h2 / harmonicSum;
    const w3 = sig.h3 / harmonicSum;
    const w5 = sig.h5 / harmonicSum;
    // The precession: the deformation field rotates rigidly at a fraction of
    // the churn, opposite directions per layer (the halo counter-rotates).
    const precession = time * 0.11;
    const deform = (angle: number, amplitude: number, rate: number, mirror: number) => {
      const a = angle + precession * mirror;
      return (
        amplitude *
        (Math.sin(2 * a + time * rate * mirror + phases[0]) * w2 +
          Math.sin(3 * a - time * rate * 1.4 * mirror + phases[1]) * w3 +
          Math.sin(5 * a + time * rate * 0.8 * mirror + phases[2]) * w5 +
          // Micro-relief: fine viscous texture, present exactly in proportion
          // to the state's fine-detail weight — speaking's surface ripples,
          // idle's stays glassy. 8th order is high enough to read as texture
          // rather than lobes, low enough to stay smooth per vertex.
          Math.sin(8 * a - time * rate * 2.1 * mirror + phases[0] * 2) * w5 * 0.4)
      );
    };
    /**
     * The error tremor: high-frequency spatial jitter — a shiver, not a
     * wobble. Two prime-order angular modes at incommensurate fast temporal
     * rates stay smooth around the circle (integer orders close the path)
     * while reading as surface noise. Deterministic at any fixed clock, so
     * the reduced-motion poster freezes into the same composed pose.
     */
    const tremorAt = (angle: number) => {
      if (sig.tremor <= 0) return 0;
      return (
        sig.tremor *
        (Math.sin(7 * angle + time * 23.7 + phases[0]) * 0.6 +
          Math.sin(11 * angle - time * 31.1 + phases[1]) * 0.4)
      );
    };

    /* ---- the halo: emission, not shadow ----------------------------------
       Two additive shells in the accent color. Additive compositing is the
       whole point: over a dark page the shells accumulate toward white-hot
       at the core (the orb reads as a light source), over a light page they
       tint toward the accent without ever darkening — the muddy gray-green
       smudge of a plain alpha fade is physically impossible in additive.
       Intensity breathes with the lagged energy so the glow swells after
       speech arrives and decays after it stops — bloom, not a sticker. */
    const orbitClock = driftClock;
    const orbitAngle = orbitClock * 0.5 * -1 + seed;
    const haloOrbitRadius = baseRadius * 0.09 * (0.7 + anim.energySlow * 0.6);
    const haloCenterX = centerX + Math.cos(orbitAngle) * haloOrbitRadius;
    const haloCenterY = centerY + Math.sin(orbitAngle) * haloOrbitRadius;

    // The halo's deformation echoes the body's at reduced depth — the glow
    // belongs to the organism, not to a circular sticker behind it. Reach is
    // measured straight in body-radius units: the bloom shell breathes well
    // past the silhouette, the core shell hugs it.
    const bodyRadius = baseRadius * sig.sizeBase * (1 + energy * 0.26) * pulse;
    // The deformation depth itself breathes and prods: `depthMod` ties it
    // to the heartbeat (connecting's reach-release), `prod` adds a
    // golden-ratio-gated second rhythm — bursts that arrive unevenly and
    // decay, the visible restlessness of thought. Both multiply, never add:
    // silence cannot manufacture deformation the state doesn't own.
    const prodWave = Math.max(
      0,
      Math.sin(driftClock * sig.pulseRate * 1.618 + 0.9) *
        Math.sin(driftClock * sig.pulseRate * 0.62 + 2.4)
    );
    const amplitude = Math.min(
      0.17,
      (sig.depth + sig.wobbleAmt * 0.3 * energy + 0.005) *
        (1 + sig.depthMod * (pulse - 1) * 10 + sig.prod * prodWave * 1.4)
    );
    const haloAmplitude = amplitude * 0.55;
    const haloSteps = Math.max(48, Math.min(160, Math.round(bodyRadius * 1.2)));

    // Each shell paints in its own composite: hot shells accumulate light,
    // shade shells lay atmosphere — both always render and the substrate
    // itself decides which reads (see the HALO_SHELLS contract above).
    // Error withdraws the ACCENT light first: while the body keeps its
    // color, everything the accent emits — halo, core, rim, ripples —
    // desaturates toward cold gray. The weight is continuous (the tremor
    // amplitude normalized), so the crossfade into error drains the glow
    // exactly as the shiver arrives — one organism losing its warmth, never
    // a recolored sprite. This is the organism's own light biology, a
    // rendering continuous, not a theme decision.
    const errorness = clamp01(sig.tremor / 0.017);
    const desatK = errorness * 0.8;
    // Scalar channels, never arrays: zero allocation per frame — the loop's
    // steady state allocates nothing but the gradient strings it must.
    const desat = (channel: number, mean: number) => channel + (mean - channel) * desatK;
    const meanGlow = (anim.glowB[0] + anim.glowB[1] + anim.glowB[2]) / 3;
    const meanShade = (shadeB[0] + shadeB[1] + shadeB[2]) / 3;
    const meanEmber = (anim.emberB[0] + anim.emberB[1] + anim.emberB[2]) / 3;

    for (const shell of HALO_SHELLS) {
      // Small orbs pull the outer bloom in: a halo wider than the orb
      // itself reads as blur, not light.
      const tighten = clamp01((baseRadius - 12) / 26);
      const reach =
        bodyRadius * (1 + (shell.reach - 1) * (0.55 + 0.45 * tighten) + anim.energySlow * 0.1);
      const intensity =
        shell.intensity * (0.55 + anim.energySlow * 0.75) * (0.8 + (pulse - 1) * 2);
      if (intensity < 0.015) continue;

      const shellBase = shell.model === 'hot' ? anim.glowB : shadeB;
      const shellMean = shell.model === 'hot' ? meanGlow : meanShade;
      const sR = Math.round(desat(shellBase[0], shellMean));
      const sG = Math.round(desat(shellBase[1], shellMean));
      const sBc = Math.round(desat(shellBase[2], shellMean));

      context.save();
      context.globalCompositeOperation = shell.model === 'hot' ? 'lighter' : 'source-over';
      context.beginPath();
      for (let step = 0; step <= haloSteps; step += 1) {
        const angle = (step / haloSteps) * Math.PI * 2;
        const radius = reach * (1 + deform(angle, haloAmplitude, 1.6, -1));
        const x = haloCenterX + Math.cos(angle) * radius;
        const y = haloCenterY + Math.sin(angle) * radius;
        if (step === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.closePath();

      // The fade must COMPLETE inside the canvas — unclamped, a high-energy
      // shell outruns the surface and clips at partial opacity, a hard
      // straight edge slicing the glow.
      const distanceToEdge =
        halfMin - Math.max(Math.abs(haloCenterX - centerX), Math.abs(haloCenterY - centerY));
      const fadeEnd = Math.min(reach * 1.02, distanceToEdge * 0.98);
      if (fadeEnd <= reach * 0.2) {
        context.restore();
        continue;
      }
      const gradient = context.createRadialGradient(
        haloCenterX,
        haloCenterY,
        reach * 0.06,
        haloCenterX,
        haloCenterY,
        Math.max(fadeEnd, reach * 0.3)
      );
      const peak = Math.min(1, intensity);
      gradient.addColorStop(0, `rgba(${sR}, ${sG}, ${sBc}, ${Math.round(peak * 100) / 100})`);
      gradient.addColorStop(
        shell.solid,
        `rgba(${sR}, ${sG}, ${sBc}, ${Math.round(peak * 0.55 * 100) / 100})`
      );
      gradient.addColorStop(1, `rgba(${sR}, ${sG}, ${sBc}, 0)`);
      context.globalAlpha = 1;
      context.fillStyle = gradient;
      context.fill();
      context.restore();
    }

    /* ---- the body: a lit sphere ------------------------------------------
       Resting depth carries the state's SHAPE even in silence; live energy
       deepens it on top. Capped so a pegged meter never turns the orb to
       mush. Body radius and amplitude are computed above, before the halo:
       the glow needs the body's scale to know how far to breathe. */

    context.save();
    context.beginPath();
    const steps = Math.max(56, Math.min(280, Math.round(bodyRadius * 1.6)));
    for (let step = 0; step <= steps; step += 1) {
      const angle = (step / steps) * Math.PI * 2;
      const radius = bodyRadius * (1 + deform(angle, amplitude, 1.6, 1) + tremorAt(angle));
      const x = centerX + Math.cos(angle) * radius;
      const y = centerY + Math.sin(angle) * radius;
      if (step === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.closePath();

    // The silhouette is a SOLID fill: the deformed path IS the orb, so the
    // state's shape reads at full strength. Everything dimensional is light
    // painted inside the clip — never a fuzzy edge.
    context.globalAlpha = 0.98;
    context.fillStyle = rgbA;
    context.fill();
    context.clip();
    context.globalAlpha = 1;

    // Interior paint bounds: generous margins cover the deformation.
    const paintX = centerX - bodyRadius * 1.4;
    const paintY = centerY - bodyRadius * 1.4;
    const paintSize = bodyRadius * 2.8;

    /* Accent emission at the core — the agent's voice as light inside the
       body. Ignites with output volume, additive so it accumulates toward
       heat instead of tinting toward mud. Kept off-center and slowly
       drifting: a centered glow reads as a vignette, a drifting one as
       something alive within. */
    // The gutter: in error the core light stops breathing and starts
    // flickering — the same chaotic waveform the heartbeat uses, half-wave
    // rectified into a sharp gate. Composed urgency: not a dead orb, an
    // unstable one. The flicker rides the drift clock so it never couples
    // to the agent's voice the way healthy light does.
    const flickerRaw = pulseWave(driftClock * 1.9, sig.pulseRate, sig.pulseSharp, sig.pulseChaos);
    const flicker =
      errorness > 0.01 ? 0.08 + Math.pow(Math.max(0, flickerRaw), 1.6) * 0.92 : 1;
    const coreStrength = (0.09 + totalOutput * 0.42) * (1 - errorness * (1 - flicker) * 0.85);
    const coreAngle = orbitClock * 0.33 + seed * 1.7;
    const coreDistance = bodyRadius * (0.16 + 0.06 * Math.sin(time * 0.6 + phases[1]));
    const coreX = centerX + Math.cos(coreAngle) * coreDistance;
    const coreY = centerY + Math.sin(coreAngle) * coreDistance + bodyRadius * 0.18;
    const coreRadius = bodyRadius * (0.62 + totalOutput * 0.18);
    const coreGlow = context.createRadialGradient(coreX, coreY, 0, coreX, coreY, coreRadius);
    const coreAlpha = Math.round(Math.min(0.55, coreStrength) * 100) / 100;
    coreGlow.addColorStop(
      0,
      `rgba(${Math.round(desat(anim.emberB[0], meanEmber))}, ${Math.round(desat(anim.emberB[1], meanEmber))}, ${Math.round(desat(anim.emberB[2], meanEmber))}, ${coreAlpha})`
    );
    coreGlow.addColorStop(
      0.5,
      `rgba(${Math.round(desat(anim.emberB[0], meanEmber))}, ${Math.round(desat(anim.emberB[1], meanEmber))}, ${Math.round(desat(anim.emberB[2], meanEmber))}, ${Math.round(coreAlpha * 0.35 * 100) / 100})`
    );
    coreGlow.addColorStop(1, transparentB);
    context.save();
    context.globalCompositeOperation = 'lighter';
    context.fillStyle = coreGlow;
    context.fillRect(paintX, paintY, paintSize, paintSize);
    context.restore();

    /* Interior chroma veils: the organism's weather. Two accent-lit veils
       drift through the body on slow incommensurate orbits, advected by the
       wobble clock — additive, so they read as light moving INSIDE the
       material, and a counter-cloud of deepened base color gives the depth
       they push against. Without them the interior is flat plasticine;
       with them the surface churns even when the silhouette is calm. They
       never touch the rim: every falloff dies inside the silhouette. */
    context.save();
    context.globalCompositeOperation = 'lighter';
    for (let veil = 0; veil < 2; veil += 1) {
      const veilPhase = veil * 2.4 + seed * (1.3 + veil * 0.7);
      const veilOrbit = orbitClock * (0.21 + veil * 0.13) * (veil === 0 ? 1 : -1) + veilPhase;
      const veilDistance = bodyRadius * (0.34 + 0.14 * Math.sin(time * (0.5 + veil * 0.23) + phases[veil]));
      const veilX = centerX + Math.cos(veilOrbit) * veilDistance;
      const veilY = centerY + Math.sin(veilOrbit) * veilDistance * 0.8;
      const veilRadius = bodyRadius * (0.55 + 0.15 * Math.sin(time * 0.4 + phases[2 - veil]));
      const veilAlpha =
        (0.018 + totalOutput * 0.07 + anim.liveIn * 0.03) * (veil === 0 ? 1 : 0.7) * (1 - errorness * 0.6);
      if (veilAlpha < 0.015) continue;
      const veilGlow = context.createRadialGradient(veilX, veilY, 0, veilX, veilY, veilRadius);
      veilGlow.addColorStop(
        0,
        `rgba(${Math.round(desat(anim.emberB[0], meanEmber))}, ${Math.round(desat(anim.emberB[1], meanEmber))}, ${Math.round(desat(anim.emberB[2], meanEmber))}, ${Math.round(veilAlpha * 100) / 100})`
      );
      veilGlow.addColorStop(1, transparentB);
      context.fillStyle = veilGlow;
      context.fillRect(paintX, paintY, paintSize, paintSize);
    }
    context.restore();

    // The counter-cloud: deepened base color, plain alpha — the dark matter
    // the veils displace. Offset against the key light, drifting slower.
    const cloudOrbit = orbitClock * -0.17 + seed * 2.1;
    const cloudDistance = bodyRadius * 0.3;
    const cloudX = centerX + Math.cos(cloudOrbit) * cloudDistance + bodyRadius * 0.1;
    const cloudY = centerY + Math.sin(cloudOrbit) * cloudDistance * 0.75 + bodyRadius * 0.12;
    const cloudRadius = bodyRadius * 0.66;
    const cloud = context.createRadialGradient(cloudX, cloudY, 0, cloudX, cloudY, cloudRadius);
    cloud.addColorStop(0, 'rgba(0, 0, 0, 0.085)');
    cloud.addColorStop(0.6, 'rgba(0, 0, 0, 0.04)');
    cloud.addColorStop(1, 'rgba(0, 0, 0, 0)');
    context.fillStyle = cloud;
    context.fillRect(paintX, paintY, paintSize, paintSize);

    /* The key wash: a diagonal light falloff, bright top-left, shadowed
       bottom-right. The highlight end runs slightly stronger than a gradient
       body would need because the flat silhouette relies on it for form. */
    const wash = context.createLinearGradient(
      centerX - bodyRadius * 0.72,
      centerY - bodyRadius * 0.72,
      centerX + bodyRadius * 0.82,
      centerY + bodyRadius * 0.82
    );
    wash.addColorStop(0, `rgba(255, 255, 255, ${(0.1 + totalOutput * 0.07) * (1 - errorness * 0.5)})`);
    wash.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    wash.addColorStop(0.72, 'rgba(0, 0, 0, 0.05)');
    wash.addColorStop(1, 'rgba(0, 0, 0, 0.2)');
    context.fillStyle = wash;
    context.fillRect(paintX, paintY, paintSize, paintSize);

    /* The chromatic rim: accent light rising along the bottom-right edge,
       AGAINST the key light — the warm/cool tension that separates a lit
       object from a painted disc. Because the gradient is centered on the
       body while the silhouette deforms around it, the rim widens exactly
       where the surface bulges toward the light, which is what a real rim
       does. Additive: it lightens into color, never darkens into grime. */
    context.save();
    context.globalCompositeOperation = 'lighter';
    const rim = context.createRadialGradient(
      centerX + bodyRadius * 0.1,
      centerY + bodyRadius * 0.14,
      bodyRadius * 0.58,
      centerX + bodyRadius * 0.1,
      centerY + bodyRadius * 0.14,
      bodyRadius * 1.02
    );
    const rimAlpha = 0.36 + totalOutput * 0.16;
    rim.addColorStop(0, transparentB);
    rim.addColorStop(
      0.72,
      `rgba(${Math.round(desat(anim.emberB[0], meanEmber))}, ${Math.round(desat(anim.emberB[1], meanEmber))}, ${Math.round(desat(anim.emberB[2], meanEmber))}, ${Math.round(rimAlpha * 0.4 * 100) / 100})`
    );
    rim.addColorStop(
      1,
      `rgba(${Math.round(desat(anim.emberB[0], meanEmber))}, ${Math.round(desat(anim.emberB[1], meanEmber))}, ${Math.round(desat(anim.emberB[2], meanEmber))}, ${Math.round(rimAlpha * 100) / 100})`
    );
    context.fillStyle = rim;
    context.fillRect(paintX, paintY, paintSize, paintSize);
    context.restore();

    /* The occlusion rim: contact shadow inside the silhouette edge — the
       sphere cue a flat fill cannot give. Offset slightly down-right, away
       from the key, so the darkening pools where the surface turns away. */
    const occlusion = context.createRadialGradient(
      centerX + bodyRadius * 0.16,
      centerY + bodyRadius * 0.2,
      bodyRadius * 0.5,
      centerX + bodyRadius * 0.16,
      centerY + bodyRadius * 0.2,
      bodyRadius * 1.08
    );
    occlusion.addColorStop(0, 'rgba(0, 0, 0, 0)');
    occlusion.addColorStop(0.78, 'rgba(0, 0, 0, 0.04)');
    occlusion.addColorStop(1, 'rgba(0, 0, 0, 0.13)');
    context.fillStyle = occlusion;
    context.fillRect(paintX, paintY, paintSize, paintSize);

    /* The specular: tight, bright, and sharpened by the agent's voice — a
       small hot core inside a soft falloff. At rest it sits as a quiet
       sheen; under output it ignites toward a glint. The tiny hard center
       dot is the lens character: below pip sizes it fades out rather than
       smearing sub-pixel noise across the surface. */
    const specularX = centerX - bodyRadius * 0.3;
    const specularY = centerY - bodyRadius * 0.36;
    const specularReach = bodyRadius * 0.52;
    const specular = context.createRadialGradient(
      specularX,
      specularY,
      0,
      specularX,
      specularY,
      specularReach
    );
    const specularStrength = Math.min(0.55, (0.18 + totalOutput * 0.3) * (1 - errorness * 0.85));
    specular.addColorStop(0, `rgba(255, 255, 255, ${specularStrength})`);
    specular.addColorStop(0.42, `rgba(255, 255, 255, ${specularStrength * 0.45})`);
    specular.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.save();
    context.globalCompositeOperation = 'lighter';
    context.fillStyle = specular;
    context.fillRect(paintX, paintY, paintSize, paintSize);
    // The glint core: a hard dot, scaled with size, faded in only past pip
    // scale — at 32px the orb is read by silhouette, not by lens detail.
    const glintScale = clamp01((bodyRadius - 14) / 30);
    if (glintScale > 0) {
      const glintRadius = Math.max(1.2, bodyRadius * 0.075);
      const glintAlpha = (0.18 + totalOutput * 0.32) * glintScale * (1 - errorness * 0.9);
      const glint = context.createRadialGradient(
        specularX - bodyRadius * 0.04,
        specularY - bodyRadius * 0.05,
        0,
        specularX - bodyRadius * 0.04,
        specularY - bodyRadius * 0.05,
        glintRadius
      );
      glint.addColorStop(0, `rgba(255, 255, 255, ${Math.min(0.85, glintAlpha)})`);
      glint.addColorStop(1, 'rgba(255, 255, 255, 0)');
      context.fillStyle = glint;
      context.fillRect(
        specularX - bodyRadius * 0.04 - glintRadius,
        specularY - bodyRadius * 0.05 - glintRadius,
        glintRadius * 2,
        glintRadius * 2
      );
    }
    context.restore();
    /* The gutter scrim: in error the darkness wells up erratically and
       relights — urgency written in light, not in color. The same flicker
       gate as the core: deep enough to read at pip size, shallow enough to
       stay a living surface. Painted last inside the clip — after the
       specular's additive save closes, because additive black is a no-op —
       over every light layer, so the whole interior gutters as one organism. */
    if (errorness > 0.01) {
      // The constant floor is the power-down: the body sinks toward cold
      // mass. The erratic wells on top are the gutter — the surface never
      // settles, which is exactly what makes it read as wrong rather than
      // merely off.
      const floorDim = errorness * 0.22;
      const well = floorDim + errorness * (1 - flicker) * 0.34;
      context.fillStyle = `rgba(0, 0, 0, ${Math.round(Math.min(0.56, well) * 100) / 100})`;
      context.fillRect(paintX, paintY, paintSize, paintSize);
    }
    context.restore();

    /* ---- input ripples: the user voice reaching the orb ------------------
       Outward-expanding rings in the accent color, driven by the LIVE input
       channel only (never the baseline — a resting orb in listening state
       stays ringless). Each ring inherits the body's deformation at half
       depth: emitted by the organism, not stamped over it. The cycle rides
       the drift clock, not the energy-scaled wobble clock: ripple rate is
       the user's speech, never the agent's. */
    if (!reduced && anim.liveIn > 0.02) {
      const cycleTime = anim.driftTime * 0.9;
      const rippleSteps = 96;
      for (const phase of RIPPLE_PHASES) {
        const cycle = (cycleTime + phase) % 1;
        const rippleBase = Math.min(bodyRadius * (1.06 + cycle * 0.36), halfMin * 0.96);
        const alpha = (1 - cycle) * (1 - cycle) * anim.liveIn * 0.5;
        if (alpha < 0.01) continue;
        context.globalAlpha = 1;
        context.strokeStyle = `rgba(${Math.round(desat(qB0, meanGlow))}, ${Math.round(desat(qB1, meanGlow))}, ${Math.round(desat(qB2, meanGlow))}, ${Math.round(alpha * 100) / 100})`;
        context.lineWidth = Math.max(1, baseRadius * 0.03 * (1 - cycle * 0.5));
        context.beginPath();
        for (let step = 0; step <= rippleSteps; step += 1) {
          const angle = (step / rippleSteps) * Math.PI * 2;
          const radius = rippleBase * (1 + deform(angle, amplitude * 0.45, 1.6, 1));
          const x = centerX + Math.cos(angle) * radius;
          const y = centerY + Math.sin(angle) * radius;
          if (step === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.closePath();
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
        'data-[state=error]:opacity-80 data-[state=error]:saturate-75 data-[state=error]:transition-none transition-[opacity,filter] duration-500',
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
