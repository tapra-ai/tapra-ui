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
 *   drives state baselines and orbit drift, `displayTime` (speed- AND
 *   energy-scaled) drives the surface wobble — the orb churns faster when the
 *   agent speaks, exactly like the reference shader's uAnimation. Because both
 *   clocks are INTEGRATED, the speed prop and the energy coupling modulate
 *   motion without a single positional jump, and speed 0 freezes cleanly.
 * - State changes crossfade the baseline over ~600ms instead of jumping the
 *   target levels — rapid state switching smears into continuous motion.
 * - `seed` makes the organic deformation deterministic: the same state looks
 *   the same for every viewer, which demos, screenshots and tests rely on.
 * - Colors are parameters, never behavior: --orb-color-a/b CSS variables,
 *   `colors` prop override, fallback a neutral pair. They interpolate toward
 *   new values over ~200ms, so a theme flip or a reactive color prop never
 *   snaps. No theme sniffing.
 */

export type OrbAgentState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error';

export interface OrbProps extends HTMLAttributes<HTMLDivElement> {
  /** The agent's state: sets the baseline motion the audio rides on. */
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

function parseColorRGB(color: string): [number, number, number] | null {
  const context = probeContext();
  if (!context) return null;
  const value = color.trim();
  if (!value) return null;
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

/** Baseline motion energy per state: how much the orb breathes with no audio. */
function baselineFor(state: OrbAgentState, time: number): { input: number; output: number } {
  switch (state) {
    case 'listening':
      return { input: 0.3 + 0.2 * Math.sin(time * 3.2), output: 0.25 };
    case 'speaking':
      return {
        input: 0.35 + 0.12 * Math.sin(time * 4.8),
        output: 0.5 + 0.2 * Math.sin(time * 3.6)
      };
    case 'thinking':
      return {
        input: 0.25 + 0.06 * Math.sin(time * 0.7) + 0.04 * Math.sin(time * 2.1),
        output: 0.3 + 0.1 * Math.sin(time * 1.05)
      };
    case 'connecting':
      return { input: 0.2 + 0.1 * Math.sin(time * 5.5), output: 0.2 };
    case 'error':
      return { input: 0.08, output: 0.08 };
    case 'idle':
    default:
      return { input: 0.15 + 0.05 * Math.sin(time * 1.1), output: 0.18 };
  }
}

/**
 * Paint layers, outermost first. The accent halo rings the silhouette in the
 * second color; the opaque base body covers its center so the two never mix
 * into mud. Geometry rules that keep the glow soft instead of a hard ring:
 * gradients fade to the transparent version of their OWN color (fading to
 * rgba(0,0,0,0) passes through black at the midpoint and dims every edge
 * toward gray), and the gradient's outer radius matches the blob path radius
 * — a gradient that outruns its path clips at partial opacity, which is the
 * hard-edged sticker look this construction exists to avoid.
 */
const LAYERS = [
  { scale: 1.22, orbit: 0.09, alpha: 0.45, mirror: -1, wobble: 0.55, solid: 0.3 },
  { scale: 1, orbit: 0, alpha: 0.95, mirror: 1, wobble: 1, solid: 0.52 }
] as const;

/** Ripple ring phases — module-level so the paint loop allocates nothing. */
const RIPPLE_PHASES = [0, 0.45] as const;

/** Volume-follow time constants: speech attacks fast, silence releases slow. */
const ATTACK_SECONDS = 0.045;
const RELEASE_SECONDS = 0.28;
/** Baseline crossfade when agentState changes. */
const STATE_BLEND_SECONDS = 0.6;
/** Color interpolation speed: fast enough to feel live, slow enough to read. */
const COLOR_SECONDS = 0.22;
/** Colors re-resolve from CSS at most this often (frames) — never per frame. */
const COLOR_RESOLVE_FRAMES = 30;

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
  const [liveState, setLiveState] = useState<OrbAgentState>(agentState);

  useEffect(() => setLiveState(agentState), [agentState]);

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
   * - state machine crossfade: from/In/Out snapshot + blend progress
   * - liveIn/liveOut: the asymmetric audio followers
   * - energySlow: extra-smoothed energy the halo lags behind with
   * - animRate: energy-modulated wobble speed
   * - colorA/colorB: displayed (interpolated) and target rgb channels
   */
  const animRef = useRef({
    driftTime: 0,
    displayTime: 0,
    state: agentState as OrbAgentState,
    blend: 1,
    fromInput: 0.15,
    fromOutput: 0.18,
    effInput: 0.15,
    effOutput: 0.18,
    liveIn: 0,
    liveOut: 0,
    energySlow: 0,
    animRate: 0.75,
    frames: 0,
    colorKey: '',
    dispA: null as [number, number, number] | null,
    dispB: null as [number, number, number] | null,
    targetA: [212, 98, 26] as [number, number, number],
    targetB: [30, 91, 80] as [number, number, number]
  });
  const lastFrameRef = useRef(0);

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;

    const now = performance.now();
    // Delta-time in seconds, clamped: a background tab pause must not jump the motion.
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

    const inputs = inputsRef.current;
    const anim = animRef.current;
    const speedFactor = clampValue(inputs.speed, 0, 3);

    /* ---- levels: state baseline, crossfaded on transitions ------------- */
    if (inputs.agentState !== anim.state) {
      anim.fromInput = anim.effInput;
      anim.fromOutput = anim.effOutput;
      anim.state = inputs.agentState;
      anim.blend = 0;
    }
    anim.driftTime += dt * speedFactor;
    const baseTarget = baselineFor(anim.state, anim.driftTime);
    if (anim.blend < 1) {
      anim.blend = Math.min(1, anim.blend + dt / STATE_BLEND_SECONDS);
      // smoothstep weight: the crossfade eases in and out instead of lurching.
      const weight = anim.blend * anim.blend * (3 - 2 * anim.blend);
      anim.effInput = anim.fromInput + (baseTarget.input - anim.fromInput) * weight;
      anim.effOutput = anim.fromOutput + (baseTarget.output - anim.fromOutput) * weight;
    } else {
      anim.effInput = baseTarget.input;
      anim.effOutput = baseTarget.output;
    }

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

    // Live volumes RIDE the baseline: audio adds energy over the state motion.
    const totalInput = clamp01(anim.effInput + anim.liveIn * 0.9);
    const totalOutput = clamp01(anim.effOutput + anim.liveOut * 0.9);
    const energy = totalInput * 0.45 + totalOutput * 0.55;
    anim.energySlow = smoothToward(anim.energySlow, energy, Math.exp(-dt / 0.9));

    /* ---- clocks: wobble churn speeds up with the agent's voice ---------- */
    const rateTarget = 0.55 + totalOutput * 1.15;
    anim.animRate = smoothToward(anim.animRate, rateTarget, Math.exp(-dt / 0.5));
    anim.displayTime += dt * speedFactor * anim.animRate;

    /* ---- colors: resolve rarely, interpolate always --------------------- */
    anim.frames += 1;
    const colorKey = `${inputs.colors?.[0] ?? ''}|${inputs.colors?.[1] ?? ''}`;
    if (anim.frames % COLOR_RESOLVE_FRAMES === 0 || colorKey !== anim.colorKey || !anim.dispA) {
      anim.colorKey = colorKey;
      const computed = getComputedStyle(canvas);
      const fallbackA: [number, number, number] = [212, 98, 26];
      const fallbackB: [number, number, number] = [30, 91, 80];
      anim.targetA =
        (inputs.colors?.[0] ? parseColorRGB(inputs.colors[0]) : null) ??
        parseColorRGB(computed.getPropertyValue('--orb-color-a')) ??
        fallbackA;
      anim.targetB =
        (inputs.colors?.[1] ? parseColorRGB(inputs.colors[1]) : null) ??
        parseColorRGB(computed.getPropertyValue('--orb-color-b')) ??
        fallbackB;
      if (!anim.dispA) {
        // First frame: snap, do not sweep in from some other hue.
        anim.dispA = [...anim.targetA];
        anim.dispB = [...(anim.targetB as [number, number, number])];
      }
    }
    const colorRetain = Math.exp(-dt / COLOR_SECONDS);
    const dispA = anim.dispA!;
    const dispB = anim.dispB!;
    for (let channel = 0; channel < 3; channel += 1) {
      dispA[channel] = smoothToward(dispA[channel], anim.targetA[channel], colorRetain);
      dispB[channel] = smoothToward(dispB[channel], anim.targetB[channel], colorRetain);
    }
    const rgbA = `rgb(${Math.round(dispA[0])}, ${Math.round(dispA[1])}, ${Math.round(dispA[2])})`;
    const rgbB = `rgb(${Math.round(dispB[0])}, ${Math.round(dispB[1])}, ${Math.round(dispB[2])})`;
    const transparentA = `rgba(${Math.round(dispA[0])}, ${Math.round(dispA[1])}, ${Math.round(dispA[2])}, 0)`;
    const transparentB = `rgba(${Math.round(dispB[0])}, ${Math.round(dispB[1])}, ${Math.round(dispB[2])}, 0)`;

    /* ---- geometry -------------------------------------------------------- */
    const centerX = width / 2;
    const centerY = height / 2;
    const halfMin = Math.min(width, height) / 2;
    const baseRadius = Math.min(width, height) * 0.34;
    const time = anim.displayTime;

    /**
     * Radius modulation as a sum of INTEGER harmonics of the angle. This is
     * the one correct approach: integer harmonics are periodic over the
     * circle, so the path closes exactly and neighboring control points stay
     * neighbors — the silhouette is a smooth organic wobble at every energy
     * level. Per-point random phases (the tempting shortcut) are independent
     * noise: point N and point N+1 disagree arbitrarily, and the edge reads
     * as jagged fur rather than liquid. Time enters the harmonics' phases,
     * so the shape breathes without ever breaking continuity.
     */
    const deform = (angle: number, amplitude: number, rate: number, mirror: number) => {
      return (
        amplitude *
        (Math.sin(2 * angle + time * rate * mirror + phases[0]) * 0.5 +
          Math.sin(3 * angle - time * rate * 1.4 * mirror + phases[1]) * 0.32 +
          Math.sin(5 * angle + time * rate * 0.8 * mirror + phases[2]) * 0.18)
      );
    };

    let bodyRadius = baseRadius;
    for (let layerIndex = 0; layerIndex < LAYERS.length; layerIndex += 1) {
      const layer = LAYERS[layerIndex];
      const isHalo = layer.mirror < 0;
      // The halo trails the body: it swells after speech arrives and keeps
      // glowing after speech stops — bloom, not a sticker.
      const layerEnergy = isHalo ? anim.energySlow : energy;
      const layerRadius = baseRadius * layer.scale * (1 + layerEnergy * 0.3);
      if (!isHalo) bodyRadius = layerRadius;
      // Orbit drift runs on driftTime — constant-rate like the reference
      // shader's oval centers; only the surface churn is energy-coupled.
      const orbitAngle = anim.driftTime * 0.5 * layer.mirror + seed;
      const orbitRadius = baseRadius * layer.orbit * (0.7 + layerEnergy * 0.6);
      const centerOffsetX = Math.cos(orbitAngle) * orbitRadius;
      const centerOffsetY = Math.sin(orbitAngle) * orbitRadius;
      const layerCenterX = centerX + centerOffsetX;
      const layerCenterY = centerY + centerOffsetY;

      const color = isHalo ? rgbB : rgbA;
      const transparent = isHalo ? transparentB : transparentA;
      const gradient = context.createRadialGradient(
        layerCenterX,
        layerCenterY,
        layerRadius * 0.1,
        layerCenterX,
        layerCenterY,
        layerRadius * 1.04
      );
      gradient.addColorStop(0, color);
      gradient.addColorStop(layer.solid, color);
      gradient.addColorStop(1, transparent);

      // Silhouette resolution scales with size: a 48px pip needs 48 points,
      // a 400px hero needs hundreds — one constant reads angular at hero size.
      const steps = Math.max(48, Math.min(260, Math.round(layerRadius * 1.5)));
      const amplitude = layer.wobble * (0.2 * layerEnergy + 0.008);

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
      context.globalAlpha = layer.alpha;
      context.fillStyle = gradient;
      context.fill();

      if (!isHalo) {
        // Interior shading, clipped to the silhouette. Lighting is physical,
        // not logical: it does not flip in RTL, like sunlight.
        context.clip();
        context.globalAlpha = 1;

        // Accent swirl: a counter-orbiting ellipse of the SECOND color inside
        // the base body — the interior complexity the reference shader gets
        // from its seven noise ovals. It never touches the rim (the falloff
        // dies inside the silhouette), it churns with the wobble clock, and
        // it strengthens with output volume: the agent's voice stirring
        // inside the orb.
        const swirlStrength = 0.12 + totalOutput * 0.22;
        const swirlAngle = anim.driftTime * 0.35 + seed * 1.7;
        const swirlDistance = baseRadius * (0.3 + 0.1 * Math.sin(time * 0.6 + phases[1]));
        const swirlX = layerCenterX + Math.cos(swirlAngle) * swirlDistance;
        const swirlY = layerCenterY + Math.sin(swirlAngle) * swirlDistance;
        context.save();
        context.translate(swirlX, swirlY);
        context.rotate(swirlAngle + Math.PI / 3);
        context.scale(1, 0.6 + 0.2 * Math.sin(time * 0.9 + phases[2]));
        const swirlRadius = baseRadius * 0.62;
        const swirl = context.createRadialGradient(0, 0, 0, 0, 0, swirlRadius);
        swirl.addColorStop(
          0,
          `rgba(${Math.round(dispB[0])}, ${Math.round(dispB[1])}, ${Math.round(dispB[2])}, ${swirlStrength})`
        );
        swirl.addColorStop(
          0.55,
          `rgba(${Math.round(dispB[0])}, ${Math.round(dispB[1])}, ${Math.round(dispB[2])}, ${swirlStrength * 0.45})`
        );
        swirl.addColorStop(1, transparentB);
        context.fillStyle = swirl;
        context.fillRect(-swirlRadius, -swirlRadius, swirlRadius * 2, swirlRadius * 2);
        context.restore();

        // Sphere shading: a diagonal light wash (bright top-left, shadowed
        // bottom-right) plus an offset specular that sharpens with output
        // volume — the "voice" of the orb.
        const wash = context.createLinearGradient(
          layerCenterX - layerRadius * 0.7,
          layerCenterY - layerRadius * 0.7,
          layerCenterX + layerRadius * 0.8,
          layerCenterY + layerRadius * 0.8
        );
        wash.addColorStop(0, `rgba(255, 255, 255, ${0.08 + totalOutput * 0.05})`);
        wash.addColorStop(0.45, 'rgba(255, 255, 255, 0)');
        wash.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
        context.fillStyle = wash;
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
        const specularStrength = Math.min(0.5, 0.12 + totalOutput * 0.3);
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
    if (anim.liveIn > 0.02) {
      const cycleTime = anim.driftTime * 0.9;
      for (const phase of RIPPLE_PHASES) {
        const cycle = (cycleTime + phase) % 1;
        const rippleRadius = Math.min(bodyRadius * (1.04 + cycle * 0.34), halfMin * 0.96);
        const alpha = (1 - cycle) * (1 - cycle) * anim.liveIn * 0.4;
        if (alpha < 0.01) continue;
        context.globalAlpha = 1;
        context.strokeStyle = `rgba(${Math.round(dispB[0])}, ${Math.round(dispB[1])}, ${Math.round(dispB[2])}, ${alpha})`;
        context.lineWidth = Math.max(1, baseRadius * 0.025);
        context.beginPath();
        context.arc(centerX, centerY, rippleRadius, 0, Math.PI * 2);
        context.stroke();
      }
    }
    context.globalAlpha = 1;
  };

  useCanvasLoop(canvasRef, paint);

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
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      data-slot='orb'
      data-state={liveState}
      ref={containerRef}
      role='img'
      aria-label={label}
      className={cn(
        'relative aspect-square size-full',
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
