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
import { clamp01, seededRandom, smoothToward } from '@/lib/voice-core';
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
 * - Smoothing is delta-time based: the motion feels identical at 30, 60 and
 *   120 Hz (frame-count smoothing does not).
 * - `seed` makes the organic deformation deterministic: the same state looks
 *   the same for every viewer, which demos, screenshots and tests rely on.
 * - Colors are parameters, never behavior: --orb-color-a/b CSS variables,
 *   `colors` prop override, fallback a neutral pair. No theme sniffing.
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
 * The transparent version of any CSS color. A dedicated scratch context does
 * the normalization (never the live paint context — fillStyle is state, and
 * borrowing it would corrupt the caller's pipeline): fillStyle assignment
 * normalizes hex, rgb, hsl, keywords and color-mix into canonical form, the
 * alpha is then zeroed by hand. This is the correct end color for a fading
 * gradient: fading to rgba(0,0,0,0) passes through BLACK at the midpoint
 * and dims edges toward gray on dark surfaces, which is why naive orb glows
 * look dirty.
 */
let scratchContext: CanvasRenderingContext2D | null = null;
function transparentize(color: string): string {
  if (!scratchContext && typeof document !== 'undefined') {
    scratchContext = document.createElement('canvas').getContext('2d');
  }
  if (!scratchContext) return 'rgba(0, 0, 0, 0)';
  scratchContext.fillStyle = color;
  const normalized = scratchContext.fillStyle;
  const match = normalized.match(/^rgba?\(([^)]+)\)$/);
  if (match) {
    const parts = match[1].split(',').map((part) => part.trim());
    return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, 0)`;
  }
  const hex = normalized.replace('#', '');
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return `rgba(${parseInt(hex.slice(0, 2), 16)}, ${parseInt(hex.slice(2, 4), 16)}, ${parseInt(hex.slice(4, 6), 16)}, 0)`;
  }
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return `rgba(${parseInt(hex[0] + hex[0], 16)}, ${parseInt(hex[1] + hex[1], 16)}, ${parseInt(hex[2] + hex[2], 16)}, 0)`;
  }
  return 'rgba(0, 0, 0, 0)';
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
    speed
  };

  // Deterministic phase offsets from the seed: same seed, same orb.
  const phases = useMemo(() => {
    const random = seededRandom(seed);
    return [random() * Math.PI * 2, random() * Math.PI * 2, random() * Math.PI * 2];
  }, [seed]);

  // Smoothed volumes persist across frames.
  const smoothedRef = useRef({ input: 0, output: 0, energy: 0 });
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
    const speedFactor = Math.min(3, Math.max(0, inputs.speed));
    const time = (now / 1000) * speedFactor;
    const baseline = baselineFor(inputs.agentState, time);

    const liveInput =
      inputs.getInputVolume?.() ?? inputs.inputVolumeRef?.current ?? inputs.inputVolume ?? null;
    const liveOutput =
      inputs.getOutputVolume?.() ??
      inputs.outputVolumeRef?.current ??
      inputs.outputVolume ??
      inputs.binding?.level() ??
      null;

    // Live volumes RIDE the baseline: audio adds energy over the state motion.
    const targetInput = clamp01(
      baseline.input + (liveInput !== null ? clamp01(liveInput) * 0.9 : 0)
    );
    const targetOutput = clamp01(
      baseline.output + (liveOutput !== null ? clamp01(liveOutput) * 0.9 : 0)
    );

    // Delta-time smoothing: frame-rate independent. ~150ms time constant.
    const smoothing = Math.max(0, 1 - dt / 0.15);
    const smoothed = smoothedRef.current;
    smoothed.input = smoothToward(smoothed.input, targetInput, smoothing);
    smoothed.output = smoothToward(smoothed.output, targetOutput, smoothing);
    const energy = smoothed.input * 0.45 + smoothed.output * 0.55;

    const centerX = width / 2;
    const centerY = height / 2;
    const baseRadius = Math.min(width, height) * 0.34;
    const speedTime = time;

    // Colors: props → CSS variables → neutral fallback. Read per paint —
    // cheap (once per frame) and always theme-correct without JS sniffing.
    const computed = getComputedStyle(canvas);
    const fallbackA = '#d4621a';
    const fallbackB = '#1e5b50';
    const colorA = colors?.[0] || computed.getPropertyValue('--orb-color-a').trim() || fallbackA;
    const colorB = colors?.[1] || computed.getPropertyValue('--orb-color-b').trim() || fallbackB;

    const steps = 96;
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
        (Math.sin(2 * angle + speedTime * rate * mirror + phases[0]) * 0.5 +
          Math.sin(3 * angle - speedTime * rate * 1.4 * mirror + phases[1]) * 0.32 +
          Math.sin(5 * angle + speedTime * rate * 0.8 * mirror + phases[2]) * 0.18)
      );
    };

    // Two blob layers, deliberately ordered: a faint, slightly larger accent
    // halo drawn FIRST, then the opaque base body over it. The accent never
    // touches the center (no mud mixing), but rings the silhouette in the
    // second color — depth that reads on light and dark surfaces alike,
    // without additive compositing (which bleaches toward white on light
    // themes) and without theme sniffing. Two geometric rules make the glow
    // soft instead of a hard ring: gradients fade to the transparent version
    // of their OWN color (fading to rgba(0,0,0,0) passes through black at
    // the midpoint and dims every edge toward gray), and the gradient's outer
    // radius matches the blob path radius — a gradient that outruns its path
    // clips at partial opacity, which is exactly the hard-edged sticker look
    // this construction exists to avoid.
    for (const layer of [
      { color: colorB, scale: 1.22, orbit: 0.1, alpha: 0.45, mirror: -1, wobble: 0.55, solid: 0.3 },
      { color: colorA, scale: 1, orbit: 0, alpha: 0.95, mirror: 1, wobble: 1, solid: 0.52 }
    ] as const) {
      const layerRadius = baseRadius * layer.scale * (1 + energy * 0.3);
      const orbitAngle = speedTime * 0.5 * layer.mirror + seed;
      const orbitRadius = baseRadius * layer.orbit * (0.7 + energy * 0.6);
      const centerOffsetX = Math.cos(orbitAngle) * orbitRadius;
      const centerOffsetY = Math.sin(orbitAngle) * orbitRadius;

      const transparent = transparentize(layer.color);
      const gradient = context.createRadialGradient(
        centerX + centerOffsetX,
        centerY + centerOffsetY,
        layerRadius * 0.1,
        centerX + centerOffsetX,
        centerY + centerOffsetY,
        layerRadius * 1.04
      );
      gradient.addColorStop(0, layer.color);
      gradient.addColorStop(layer.solid, layer.color);
      gradient.addColorStop(1, transparent);

      context.globalAlpha = layer.alpha;
      context.fillStyle = gradient;
      context.beginPath();
      for (let step = 0; step <= steps; step += 1) {
        const angle = (step / steps) * Math.PI * 2;
        const amplitude = layer.wobble * (0.2 * energy + 0.008);
        const radius = layerRadius * (1 + deform(angle, amplitude, 1.6, layer.mirror));
        const x = centerX + centerOffsetX + Math.cos(angle) * radius;
        const y = centerY + centerOffsetY + Math.sin(angle) * radius;
        if (step === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.closePath();
      context.fill();
    }

    // Core highlight: a small bright center that sharpens with output volume,
    // the "voice" of the orb. Kept subtle: too strong and it reads as a hole.
    const highlight = context.createRadialGradient(
      centerX,
      centerY,
      0,
      centerX,
      centerY,
      baseRadius * 0.5
    );
    const highlightStrength = 0.12 + smoothed.output * 0.3;
    highlight.addColorStop(0, `rgba(255,255,255,${Math.min(0.5, highlightStrength)})`);
    highlight.addColorStop(1, 'rgba(255,255,255,0)');
    context.globalAlpha = 1;
    context.fillStyle = highlight;
    context.beginPath();
    context.arc(centerX, centerY, baseRadius * 0.5, 0, Math.PI * 2);
    context.fill();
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
      <canvas ref={canvasRef} aria-hidden='true' className='block h-full w-full' />
    </div>
  );
}
