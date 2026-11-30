'use client';

import { useEffect, useRef, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01 } from '@/lib/voice-core';

/**
 * Static waveform for pre-computed peaks. Canvas-rendered: thousands of bars
 * cost one paint, no DOM nodes, no React per frame (there is no frame loop —
 * the waveform repaints only when inputs or size change).
 *
 * Customization contract: geometry (barWidth/barGap/barRadius) is props;
 * color resolves `--waveform-color` → currentColor → foreground at paint time
 * from CSS, so themes and per-instance wrappers style it without touching
 * behavior. Everything structural (DPR handling, resize observation, fade
 * compositing) is invariant and not prop-driven.
 */

export interface WaveformProps extends HTMLAttributes<HTMLDivElement> {
  /** Peak magnitudes in [0,1]. Empty renders a flat baseline. */
  data?: number[];
  /** Bar width in CSS pixels. 1-16, default 4. */
  barWidth?: number;
  /** Gap between bars in CSS pixels. 0-16, default 2. */
  barGap?: number;
  /** Corner radius per bar in CSS pixels. 0-8, default 2. */
  barRadius?: number;
  /** Minimum bar height in CSS pixels, so silence still reads as a waveform. Default 3. */
  minBarHeight?: number;
  /** Fade the left/right edges into transparency. Default true. */
  fadeEdges?: boolean;
  /** Edge fade width in CSS pixels. Default 24. */
  fadeWidth?: number;
  /** Container height, number (px) or CSS length. Default 96. */
  height?: number | string;
  /** Called with the peak index when a bar is clicked. Omit for a passive display. */
  onBarClick?: (index: number) => void;
  /** Accessible label. Default "Audio waveform". */
  label?: string;
}

const MAX_DPR = 2;

function clampNumber(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (value === undefined || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Resolve the bar color once per paint batch: var → currentColor → foreground token. */
function resolveBarColor(canvas: HTMLCanvasElement): string {
  const computed = getComputedStyle(canvas);
  const explicit = computed.getPropertyValue('--waveform-color').trim();
  if (explicit) return explicit;
  if (computed.color) return computed.color;
  return computed.getPropertyValue('--foreground').trim() || '#000000';
}

export function Waveform({
  data = [],
  barWidth,
  barGap,
  barRadius,
  minBarHeight,
  fadeEdges = true,
  fadeWidth = 24,
  height = 96,
  onBarClick,
  label = 'Audio waveform',
  className,
  style,
  ...props
}: WaveformProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dataRef = useRef(data);
  dataRef.current = data;

  const widthBar = clampNumber(barWidth, 4, 1, 16);
  const widthGap = clampNumber(barGap, 2, 0, 16);
  const radiusBar = clampNumber(barRadius, 2, 0, 8);
  const heightMin = clampNumber(minBarHeight, 3, 0, 32);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let width = 0;
    let heightCss = 0;
    let raf = 0;

    const paint = () => {
      const context = canvas.getContext('2d');
      if (!context || width <= 0 || heightCss <= 0) return;
      const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(heightCss * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, heightCss);

      const peaks = dataRef.current;
      const stride = widthBar + widthGap;
      const barCount = Math.max(1, Math.floor((width + widthGap) / stride));
      const centerY = heightCss / 2;
      const color = resolveBarColor(canvas);

      for (let bar = 0; bar < barCount; bar += 1) {
        const dataIndex = peaks.length
          ? Math.min(peaks.length - 1, Math.floor((bar / barCount) * peaks.length))
          : 0;
        const magnitude = peaks.length ? clamp01(peaks[dataIndex] ?? 0) : 0;
        const barHeight = Math.max(heightMin, magnitude * heightCss * 0.92);
        const x = bar * stride;
        const y = centerY - barHeight / 2;
        context.fillStyle = color;
        context.globalAlpha = peaks.length ? 0.35 + magnitude * 0.65 : 0.35;
        if (radiusBar > 0 && typeof context.roundRect === 'function') {
          context.beginPath();
          context.roundRect(x, y, widthBar, barHeight, Math.min(radiusBar, barHeight / 2));
          context.fill();
        } else {
          context.fillRect(x, y, widthBar, barHeight);
        }
      }
      context.globalAlpha = 1;

      if (fadeEdges && fadeWidth > 0 && width > fadeWidth * 2) {
        const fadeRatio = Math.min(0.25, fadeWidth / width);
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

    const schedulePaint = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(paint);
    };

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      width = rect.width;
      heightCss = rect.height;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${heightCss}px`;
      schedulePaint();
    });
    observer.observe(container);
    schedulePaint();

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [widthBar, widthGap, radiusBar, heightMin, fadeEdges, fadeWidth, data]);

  const handleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onBarClick || !data.length) return;
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const stride = widthBar + widthGap;
    const barCount = Math.max(1, Math.floor((rect.width + widthGap) / stride));
    const bar = Math.min(
      barCount - 1,
      Math.max(0, Math.floor((event.clientX - rect.left) / stride))
    );
    const index = Math.min(data.length - 1, Math.floor((bar / barCount) * data.length));
    onBarClick(index);
  };

  return (
    <div
      data-slot='waveform'
      ref={containerRef}
      className={cn('relative', className)}
      style={{ height: typeof height === 'number' ? `${height}px` : height, ...style }}
      {...props}
    >
      <canvas
        ref={canvasRef}
        role='img'
        aria-label={label}
        onClick={onBarClick ? handleClick : undefined}
        className={cn('block h-full w-full', onBarClick && 'cursor-pointer')}
      />
    </div>
  );
}
