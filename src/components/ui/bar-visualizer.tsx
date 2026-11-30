'use client';

import { useEffect, useRef, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue, frequencyBands, peakDecay } from '@/lib/voice-core';
import { useCanvasLoop } from '@/components/ui/live-waveform';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * Spectrum-bar visualizer with agent-state awareness.
 *
 * Audio enters injected (binding or explicit band values); without input the
 * component falls back to per-state synthetic motion, so agent UIs can drop
 * one visual in before any audio plumbing exists. Bars are canvas-painted
 * (theming through --visualizer-color/currentColor) because thirty DOM nodes
 * animating height per frame cost a layout pass per frame — canvas costs a
 * paint, and paint is cheap. Peak-hold decay gives the spectrum its weight:
 * bars rise instantly and fall slowly, the way hardware meters do.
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
  /** Explicit band magnitudes in [0,1], low-to-high frequency. Wins over binding. */
  bands?: number[];
  /** Agent state for synthetic fallback motion and data-state styling. */
  state?: VisualizerAgentState;
  /** Number of bars. 3-64, default 15 — or omit for width-adaptive count. */
  barCount?: number;
  /** Minimum bar height as a fraction of the track, 0-0.5. Default 0.08. */
  minHeight?: number;
  /** Input gain. 0.1-8, default 1. */
  sensitivity?: number;
  /** Frequency band count read from the analyser before collapsing into bars. Default 48. */
  fftBands?: number;
  /** Vertically center bars instead of bottom-aligning. Default true. */
  centerAlign?: boolean;
  /** Deterministic seed for synthetic motion. Default 0. */
  seed?: number;
  /** Accessible label. Default "Audio visualizer". */
  label?: string;
}

const MAX_DPR = 2;

export function BarVisualizer({
  binding = null,
  bands,
  state = 'idle',
  barCount,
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

  const inputsRef = useRef({ binding, bands, state, sensitivity, fftBands, centerAlign, seed });
  inputsRef.current = { binding, bands, state, sensitivity, fftBands, centerAlign, seed };

  const heightsRef = useRef<number[]>([]);
  const frequencyRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(2048) as Uint8Array<ArrayBuffer>
  );
  const lastFrameRef = useRef(0);

  const minRatio = clampValue(minHeight, 0, 0.5);
  const gain = clampValue(sensitivity, 0.1, 8);

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { width, height } = sizeRef.current;
    if (width <= 0 || height <= 0) return;

    const now = performance.now();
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
    const computed = getComputedStyle(canvas);
    const color =
      computed.getPropertyValue('--visualizer-color').trim() ||
      computed.color ||
      computed.getPropertyValue('--foreground').trim() ||
      '#000000';

    const stride = 4 + 3;
    const adaptiveCount = Math.floor((width + 3) / stride) || 15;
    const count = Math.max(3, Math.min(64, barCount ?? adaptiveCount));

    // Resolve target magnitudes: explicit bands > binding spectrum > synthetic.
    const targets: number[] = Array.from({ length: count }, () => 0);
    const explicit = inputs.bands;
    const analyser = inputs.binding?.node ? inputs.binding : null;

    if (explicit?.length) {
      for (let bar = 0; bar < count; bar += 1) {
        const index = Math.min(explicit.length - 1, Math.floor((bar / count) * explicit.length));
        targets[bar] = clamp01(explicit[index] ?? 0);
      }
    } else if (analyser) {
      const bins = analyser.readFrequency(frequencyRef.current);
      const collapsed = frequencyBands(frequencyRef.current.subarray(0, bins), count);
      for (let bar = 0; bar < count; bar += 1) {
        targets[bar] = clamp01((collapsed[bar] ?? 0) * gain);
      }
    } else {
      // Synthetic state motion: deterministic, seeded, distinct per state.
      const time = now / 1000 + seed;
      for (let bar = 0; bar < count; bar += 1) {
        const phase = bar / count;
        switch (inputs.state) {
          case 'connecting': {
            const sweep = (time * 0.8) % 1;
            targets[bar] = clamp01(1 - Math.abs(phase - sweep) * 4) * 0.8;
            break;
          }
          case 'listening': {
            const centre = Math.abs(phase - 0.5) * 2;
            targets[bar] = clamp01(1 - centre * 1.6) * (0.4 + 0.3 * Math.sin(time * 3 + bar)) + 0.1;
            break;
          }
          case 'thinking': {
            targets[bar] =
              0.25 + 0.35 * Math.abs(Math.sin(time * 1.6 + phase * Math.PI * 2 + seed));
            break;
          }
          case 'speaking': {
            targets[bar] =
              0.3 +
              0.5 *
                Math.abs(Math.sin(time * 4.2 + bar * 0.9 + seed)) *
                Math.abs(Math.sin(time * 1.1 + phase * 3));
            break;
          }
          case 'error': {
            targets[bar] = 0.06;
            break;
          }
          default: {
            targets[bar] = 0.1 + 0.05 * Math.sin(time * 1.2 + bar * 0.7 + seed);
          }
        }
      }
    }

    // Peak-decay physics: instant rise, slow fall (~260ms to silence).
    const heights = heightsRef.current;
    if (heights.length !== count) heightsRef.current = Array.from({ length: count }, () => 0);
    const decay = dt * 3.8;
    const current = heightsRef.current;

    const barWidth = Math.max(1, (width - (count - 1) * 3) / count);
    for (let bar = 0; bar < count; bar += 1) {
      current[bar] = peakDecay(current[bar] ?? 0, targets[bar] ?? 0, decay);
      const magnitude = Math.max(minRatio, current[bar]);
      const barHeight = magnitude * height;
      const x = bar * (barWidth + 3);
      const y = centerAlign ? (height - barHeight) / 2 : height - barHeight;
      context.fillStyle = color;
      context.globalAlpha = 0.35 + current[bar] * 0.65;
      if (typeof context.roundRect === 'function') {
        context.beginPath();
        context.roundRect(x, y, barWidth, barHeight, Math.min(2, barHeight / 2));
        context.fill();
      } else {
        context.fillRect(x, y, barWidth, barHeight);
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
      data-slot='bar-visualizer'
      data-state={state}
      ref={containerRef}
      className={cn('relative h-16 w-full', className)}
      style={style}
      {...props}
    >
      <canvas ref={canvasRef} role='img' aria-label={label} className='block h-full w-full' />
    </div>
  );
}
