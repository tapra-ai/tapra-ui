'use client';

import { useEffect, useRef, useState, type HTMLAttributes, type RefObject } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue } from '@/lib/voice-core';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * Real-time waveform driven by an injected analyser binding — the component
 * never opens a microphone itself (capture lifecycle belongs to the app; see
 * useMicrophoneStream + useStreamAnalyser).
 *
 * Modes:
 * - `scrolling`: amplitude history streaming right-to-left — newest on the
 *   right edge, in every locale (time is physical).
 * - `static`: mirrored frequency spectrum around the center line.
 *
 * `processing` paints a deterministic synthetic motion for agent-thinking
 * states — no audio needed, and identical for every viewer (seeded).
 *
 * Performance contract: one rAF loop, zero React renders per frame, zero
 * allocations per frame, pauses when hidden/offscreen, freezes to a static
 * frame under prefers-reduced-motion. State transitions (active/processing)
 * are the only React writes.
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
  /** Minimum bar height in CSS px. Default 3. */
  minBarHeight?: number;
  /** Input gain before normalization. 0.1-8, default 1. */
  sensitivity?: number;
  /** Scrolling history length in frames. 16-600, default 120. */
  historySize?: number;
  /** Fade edges into transparency. Default true. */
  fadeEdges?: boolean;
  /** Container height, number (px) or CSS length. Default 64. */
  height?: number | string;
  /** Seed for the deterministic processing animation. Default 0. */
  seed?: number;
  /** Accessible label. Default "Live audio level". */
  label?: string;
}

const MAX_DPR = 2;

type LoopControl = { pause: () => void; resume: () => void };

/**
 * One requestAnimationFrame loop that yields to visibility and viewport:
 * hidden tabs and offscreen canvases cost nothing. Runs the tick with the
 * element; prefers-reduced-motion renders exactly one frame and stops.
 * Shared by every canvas component in the library.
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

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
    evaluate();

    controlRef.current = {
      pause: () => {
        running = false;
        cancelAnimationFrame(raf);
      },
      resume: evaluate
    };

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', evaluate);
    };
  }, [canvasRef]);

  return controlRef.current;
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
  const historyLength = Math.round(clampValue(historySize, 16, 600));

  // Everything the loop reads lives behind refs: prop changes never rebuild
  // the audio path or restart the loop, they are simply observed next frame.
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const processingRef = useRef(processing);
  processingRef.current = processing;
  const historyRef = useRef<number[]>([]);
  const timeDomainRef = useRef<Float32Array<ArrayBuffer>>(
    new Float32Array(2048) as Float32Array<ArrayBuffer>
  );
  const frequencyRef = useRef<Uint8Array<ArrayBuffer>>(
    new Uint8Array(1024) as Uint8Array<ArrayBuffer>
  );
  const sizeRef = useRef({ width: 0, height: 0 });

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { width, height: heightCss } = sizeRef.current;
    if (width <= 0 || heightCss <= 0) return;

    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(heightCss * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, heightCss);

    const stride = widthBar + widthGap;
    const barCount = Math.max(1, Math.floor((width + widthGap) / stride));
    const centerY = heightCss / 2;
    const computed = getComputedStyle(canvas);
    const color =
      computed.getPropertyValue('--waveform-color').trim() ||
      computed.color ||
      computed.getPropertyValue('--foreground').trim() ||
      '#000000';
    context.fillStyle = color;

    const drawBar = (bar: number, magnitude: number, alpha = 1) => {
      const clamped = clamp01(magnitude);
      const barHeight = Math.max(heightMin, clamped * heightCss * 0.92);
      const x = bar * stride;
      const y = centerY - barHeight / 2;
      context.globalAlpha = alpha * (0.35 + clamped * 0.65);
      if (radiusBar > 0 && typeof context.roundRect === 'function') {
        context.beginPath();
        context.roundRect(x, y, widthBar, barHeight, Math.min(radiusBar, barHeight / 2));
        context.fill();
      } else {
        context.fillRect(x, y, widthBar, barHeight);
      }
    };

    const active = Boolean(bindingRef.current?.node);
    if (processingRef.current) {
      // Deterministic synthetic motion: three sines seeded and summed, so the
      // "thinking" pattern is identical for every viewer of the same moment.
      const time = performance.now() / 1000;
      for (let bar = 0; bar < barCount; bar += 1) {
        const phase = (bar / barCount) * Math.PI * 2 + seed;
        const value =
          Math.sin(time * 2.1 + phase) * 0.4 +
          Math.sin(time * 3.7 + phase * 2) * 0.25 +
          Math.sin(time * 1.3 + phase * 0.5) * 0.2;
        drawBar(bar, 0.35 + Math.abs(value) * 0.55, 0.8);
      }
    } else if (mode === 'scrolling') {
      if (active) {
        const length = bindingRef.current!.readTimeDomain(timeDomainRef.current);
        let power = 0;
        for (let index = 0; index < length; index += 1) {
          power += timeDomainRef.current[index] * timeDomainRef.current[index];
        }
        const rms = length ? Math.sqrt(power / length) : 0;
        historyRef.current.push(clamp01(rms * gain * 3));
        if (historyRef.current.length > historyLength) {
          historyRef.current.splice(0, historyRef.current.length - historyLength);
        }
      }
      const history = historyRef.current;
      // Newest frame on the RIGHT edge; bars walk left as time passes.
      for (let bar = 0; bar < barCount; bar += 1) {
        const historyIndex = history.length - 1 - (barCount - 1 - bar);
        const magnitude = historyIndex >= 0 ? (history[historyIndex] ?? 0) : 0;
        drawBar(bar, magnitude, active ? 1 : 0.4);
      }
    } else {
      // static: mirrored spectrum around the vertical center.
      if (active) {
        const bins = bindingRef.current!.readFrequency(frequencyRef.current);
        // 5%-40% of the spectrum is where speech energy lives.
        const from = Math.floor(bins * 0.05);
        const to = Math.max(from + 1, Math.floor(bins * 0.4));
        const span = to - from;
        for (let bar = 0; bar < barCount; bar += 1) {
          const bin = from + Math.floor((bar / barCount) * span);
          drawBar(bar, clamp01((frequencyRef.current[bin] ?? 0) / 255) * gain, 1);
        }
      } else {
        for (let bar = 0; bar < barCount; bar += 1) drawBar(bar, 0, 0.4);
      }
    }
    context.globalAlpha = 1;

    if (fadeEdges && width > 48) {
      const fadeRatio = Math.min(0.2, 24 / width);
      const gradient = context.createLinearGradient(0, 0, width, 0);
      gradient.addColorStop(0, 'rgba(0,0,0,1)');
      gradient.addColorStop(fadeRatio, 'rgba(0,0,0,0)');
      gradient.addColorStop(1 - fadeRatio, 'rgba(0,0,0,0)');
      gradient.addColorStop(1, 'rgba(0,0,0,1)');
      context.globalCompositeOperation = 'destination-out';
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, heightCss);
      context.globalCompositeOperation = 'source-over';
    }
  };

  useCanvasLoop(canvasRef, paint);

  // Size observation: the loop reads sizeRef, so resize never re-subscribes.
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

  // Idle-state track for aria + styling hooks. `active` here means "binding
  // has a live graph" — cheap state, changes rarely.
  const [live, setLive] = useState(false);
  useEffect(() => {
    setLive(Boolean(binding?.node));
  }, [binding, binding?.node]);

  return (
    <div
      data-slot='live-waveform'
      data-active={live || undefined}
      data-processing={processing || undefined}
      ref={containerRef}
      className={cn('relative', className)}
      style={{ height: typeof height === 'number' ? `${height}px` : height, ...style }}
      {...props}
    >
      <canvas ref={canvasRef} role='img' aria-label={label} className='block h-full w-full' />
    </div>
  );
}
