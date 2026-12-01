'use client';

import { useEffect, useRef, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue } from '@/lib/voice-core';

/**
 * Static waveform for pre-computed peaks. Canvas-rendered: thousands of bars
 * cost one paint, no DOM nodes, no React per frame (there is no frame loop —
 * the waveform repaints only when inputs, hover or size change).
 *
 * Customization contract: geometry (barWidth/barGap/barRadius) is props;
 * color resolves `barColor` prop → `--waveform-color` → currentColor →
 * foreground at paint time from CSS, so themes and per-instance wrappers
 * style it without touching behavior. Everything structural (DPR handling,
 * resize observation, fade compositing, peak mapping) is invariant and not
 * prop-driven.
 *
 * Peak mapping is honest both ways: downsampling keeps the LOUDEST peak of
 * each bucket (index-mapping silently drops loud moments — the ElevenLabs
 * flaw), upsampling interpolates instead of duplicating steps. Bars cover the
 * full width edge-to-edge: the stride is recomputed from the actual width so
 * the gap rhythm is uniform and never leaves a ragged right margin.
 *
 * Interaction: pass `onBarClick` and the surface becomes a discrete control —
 * click a bar (the callback reports the loudest peak it represents), hover a
 * lane highlight, or focus it and walk peaks with arrow keys (PageUp/PageDown
 * for larger strides, Home/End for the edges). Discrete input commits
 * immediately; hover state never touches React.
 */

export interface WaveformProps extends HTMLAttributes<HTMLDivElement> {
  /** Peak magnitudes in [0,1]. Empty renders a flat baseline. */
  data?: readonly number[];
  /** Bar width in CSS pixels. 1-16, default 4. */
  barWidth?: number;
  /** Gap between bars in CSS pixels. 0-16, default 2. */
  barGap?: number;
  /** Corner radius per bar in CSS pixels. 0-8, default 0 (Tapra rectangular); raise up to 8 for rounded bars. */
  barRadius?: number;
  /** Minimum bar height in CSS pixels, so silence still reads as a waveform. Default 3. */
  minBarHeight?: number;
  /** Explicit bar color (any CSS color). Overrides `--waveform-color` and currentColor. */
  barColor?: string;
  /** Fade the left/right edges into transparency. Default true. */
  fadeEdges?: boolean;
  /** Edge fade width in CSS pixels. Default 24. */
  fadeWidth?: number;
  /** Container height, number (px) or CSS length. Default 96. */
  height?: number | string;
  /** Called with the loudest peak index when a bar is clicked or keyed to. Omit for a passive display. */
  onBarClick?: (index: number) => void;
  /** Accessible label. Default "Audio waveform". */
  label?: string;
}

const MAX_DPR = 2;
/** Vertical headroom: peaks never quite touch the container edge. */
const HEIGHT_FILL = 0.92;

function clampNumber(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (value === undefined || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/** Resolve the bar color once per paint: prop → var → currentColor → foreground token. */
function resolveBarColor(canvas: HTMLCanvasElement, explicit: string | undefined): string {
  if (explicit) return explicit;
  const computed = getComputedStyle(canvas);
  const custom = computed.getPropertyValue('--waveform-color').trim();
  if (custom) return custom;
  if (computed.color) return computed.color;
  return computed.getPropertyValue('--foreground').trim() || '#000000';
}

/**
 * The magnitude bar `index` should display, honestly sampled:
 * - more peaks than bars → the loudest peak inside the bar's bucket (a spike
 *   must survive downsampling; picking one index per bucket drops exactly the
 *   moments a waveform exists to show);
 * - fewer peaks than bars → linear interpolation between neighbors, so a
 *   sparse array reads as a smooth envelope instead of blocky steps;
 * - empty → 0 (the flat baseline).
 */
export function peakAt(peaks: readonly number[], index: number, barCount: number): number {
  const length = peaks.length;
  if (length === 0) return 0;
  if (length === 1) return clamp01(peaks[0] ?? 0);
  if (length <= barCount) {
    const span = Math.max(1, barCount - 1);
    const position = (index / span) * (length - 1);
    const low = Math.floor(position);
    const high = Math.min(length - 1, low + 1);
    const mix = position - low;
    return clamp01(peaks[low] ?? 0) + (clamp01(peaks[high] ?? 0) - clamp01(peaks[low] ?? 0)) * mix;
  }
  const from = Math.floor((index / barCount) * length);
  const to = Math.min(length, Math.max(from + 1, Math.ceil(((index + 1) / barCount) * length)));
  let max = 0;
  for (let i = from; i < to; i += 1) {
    max = Math.max(max, clamp01(peaks[i] ?? 0));
  }
  return max;
}

/**
 * The peak index a bar represents — the inverse of `peakAt` for interaction.
 * Downsampling reports the loudest peak in the bucket (the one the user sees
 * and means); upsampling the nearest source peak.
 */
export function peakIndexForBar(peaks: readonly number[], bar: number, barCount: number): number {
  const length = peaks.length;
  if (length <= 1) return 0;
  if (length <= barCount) {
    const span = Math.max(1, barCount - 1);
    const position = (bar / span) * (length - 1);
    return clampValue(Math.round(position), 0, length - 1);
  }
  const from = Math.floor((bar / barCount) * length);
  const to = Math.min(length, Math.max(from + 1, Math.ceil(((bar + 1) / barCount) * length)));
  let best = from;
  let loudest = -1;
  for (let i = from; i < to; i += 1) {
    const value = clamp01(peaks[i] ?? 0);
    if (value > loudest) {
      loudest = value;
      best = i;
    }
  }
  return best;
}

/** The bar that visually represents a peak index — for the keyboard cursor lane. */
function barForPeakIndex(index: number, length: number, barCount: number): number {
  if (length <= 1) return Math.floor((barCount - 1) / 2);
  if (length <= barCount) {
    const span = Math.max(1, length - 1);
    return clampValue(Math.round((index / span) * (barCount - 1)), 0, barCount - 1);
  }
  return clampValue(Math.floor((index / length) * barCount), 0, barCount - 1);
}

export function Waveform({
  data = [],
  barWidth,
  barGap,
  barRadius,
  minBarHeight,
  barColor,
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

  const widthBar = clampNumber(barWidth, 4, 1, 16);
  const widthGap = clampNumber(barGap, 2, 0, 16);
  const radiusBar = clampNumber(barRadius, 0, 0, 8);
  const heightMin = clampNumber(minBarHeight, 3, 0, 32);

  const interactive = typeof onBarClick === 'function' && data.length > 0;

  // Everything paint reads lives behind refs: prop changes schedule a repaint,
  // they never rebuild the observer or the event wiring.
  const inputsRef = useRef({
    data,
    widthBar,
    widthGap,
    radiusBar,
    heightMin,
    barColor,
    fadeEdges,
    fadeWidth
  });
  inputsRef.current = {
    data,
    widthBar,
    widthGap,
    radiusBar,
    heightMin,
    barColor,
    fadeEdges,
    fadeWidth
  };
  const sizeRef = useRef({ width: 0, height: 0 });
  /** Bar under the pointer, -1 when none. Imperative: hover never re-renders. */
  const hoverBarRef = useRef(-1);
  /** Keyboard cursor in peak-index space; -1 until the user first interacts. */
  const cursorPeakRef = useRef(-1);
  const schedulePaintRef = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let raf = 0;

    const barLayout = () => {
      const { width } = sizeRef.current;
      const { widthBar: barW, widthGap: gap } = inputsRef.current;
      // Coverage-first: as many bars as fit at the requested rhythm, then the
      // stride stretches so the last bar lands exactly on the right edge —
      // the gap rhythm stays uniform instead of leaving a ragged margin.
      const fitted = Math.max(1, Math.floor((width + gap) / (barW + gap)));
      const stride = width / fitted;
      return { count: fitted, stride };
    };

    const paint = () => {
      const context = canvas.getContext('2d');
      if (!context) return;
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

      const inputs = inputsRef.current;
      const peaks = inputs.data;
      const { count: barCount, stride } = barLayout();
      const centerY = heightCss / 2;
      const color = resolveBarColor(canvas, inputs.barColor);
      const hoverBar = hoverBarRef.current;
      const cursorBar =
        cursorPeakRef.current >= 0 && peaks.length > 0
          ? barForPeakIndex(cursorPeakRef.current, peaks.length, barCount)
          : -1;

      // Lane underlays first: the hover lane follows the pointer, the cursor
      // lane persists a click/keyboard position. Same hue as the bars, so the
      // feedback reads as emphasis, not as a foreign element.
      if (hoverBar >= 0 && hoverBar < barCount) {
        context.fillStyle = color;
        context.globalAlpha = 0.09;
        context.fillRect(hoverBar * stride, 0, stride, heightCss);
      }
      if (cursorBar >= 0) {
        // Paints even under the hover lane: overlapping, the two sum into the
        // strongest emphasis — exactly what a committed position under the
        // pointer should read as.
        context.fillStyle = color;
        context.globalAlpha = 0.14;
        context.fillRect(cursorBar * stride, 0, stride, heightCss);
      }

      context.fillStyle = color;
      for (let bar = 0; bar < barCount; bar += 1) {
        const magnitude = peakAt(peaks, bar, barCount);
        const barHeight = Math.max(inputs.heightMin, magnitude * heightCss * HEIGHT_FILL);
        const drawnWidth = Math.min(inputs.widthBar, stride);
        const x = bar * stride + Math.max(0, (stride - inputs.widthBar) / 2);
        const y = centerY - barHeight / 2;
        const hot = bar === hoverBar || bar === cursorBar;
        context.globalAlpha = peaks.length
          ? Math.min(1, 0.35 + magnitude * 0.65 + (hot ? 0.2 : 0))
          : hot
            ? 0.5
            : 0.35;
        const radius = Math.min(inputs.radiusBar, drawnWidth / 2, barHeight / 2);
        if (radius > 0 && typeof context.roundRect === 'function') {
          context.beginPath();
          context.roundRect(x, y, drawnWidth, barHeight, radius);
          context.fill();
        } else {
          context.fillRect(x, y, drawnWidth, barHeight);
        }
      }
      context.globalAlpha = 1;

      if (inputs.fadeEdges && inputs.fadeWidth > 0 && width > inputs.fadeWidth * 2) {
        const fadeRatio = Math.min(0.25, inputs.fadeWidth / width);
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
    schedulePaintRef.current = schedulePaint;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      sizeRef.current = { width: rect.width, height: rect.height };
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      schedulePaint();
    });
    observer.observe(container);

    // Colors resolve at paint time from CSS: a theme switch while the tab was
    // hidden — or a class flip on an ancestor — never leaves a stale canvas.
    const repaintOnVisible = () => {
      if (!document.hidden) schedulePaint();
    };
    document.addEventListener('visibilitychange', repaintOnVisible);

    schedulePaint();
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', repaintOnVisible);
    };
  }, []);

  // Discrete input changes repaint; they never rebuild the observer above.
  useEffect(() => {
    // Interaction state dies with interactivity: a stale lane must never
    // survive the data or callback that gave it meaning.
    if (!interactive) {
      hoverBarRef.current = -1;
      cursorPeakRef.current = -1;
    }
    schedulePaintRef.current();
  }, [interactive, data, widthBar, widthGap, radiusBar, heightMin, barColor, fadeEdges, fadeWidth]);

  const layoutForHitTest = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    const { widthBar: barW, widthGap: gap } = inputsRef.current;
    const count = Math.max(1, Math.floor((rect.width + gap) / (barW + gap)));
    return { rect, count, stride: rect.width / count };
  };

  const barFromClientX = (clientX: number): number => {
    const layout = layoutForHitTest();
    if (!layout) return -1;
    const bar = Math.floor((clientX - layout.rect.left) / layout.stride);
    return clampValue(bar, 0, layout.count - 1);
  };

  const commitPeak = (peakIndex: number) => {
    cursorPeakRef.current = clampValue(peakIndex, 0, data.length - 1);
    // Screen-reader truth moves with the cursor, not with React: written
    // imperatively, same contract as the lane highlight.
    containerRef.current?.setAttribute('aria-valuenow', String(cursorPeakRef.current));
    schedulePaintRef.current();
    onBarClick?.(cursorPeakRef.current);
  };

  const handleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const layout = layoutForHitTest();
    if (!layout) return;
    const bar = clampValue(
      Math.floor((event.clientX - layout.rect.left) / layout.stride),
      0,
      layout.count - 1
    );
    commitPeak(peakIndexForBar(data, bar, layout.count));
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    // Mouse-only feedback: touch scrubbing has no hover, and a lane jumping
    // in on tap-then-lift reads as a glitch, not as emphasis.
    if (event.pointerType !== 'mouse') return;
    const bar = barFromClientX(event.clientX);
    if (bar !== hoverBarRef.current) {
      hoverBarRef.current = bar;
      schedulePaintRef.current();
    }
  };

  const handlePointerLeave = () => {
    if (hoverBarRef.current !== -1) {
      hoverBarRef.current = -1;
      schedulePaintRef.current();
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const length = data.length;
    if (length === 0) return;
    const current = cursorPeakRef.current >= 0 ? cursorPeakRef.current : 0;
    const stride = Math.max(1, Math.floor(length / 10));
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      next = Math.max(0, current - 1);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      next = Math.min(length - 1, current + 1);
    } else if (event.key === 'PageDown') {
      next = Math.max(0, current - stride);
    } else if (event.key === 'PageUp') {
      next = Math.min(length - 1, current + stride);
    } else if (event.key === 'Home') {
      next = 0;
    } else if (event.key === 'End') {
      next = length - 1;
    }
    if (next === null) return;
    event.preventDefault();
    // Keys are not a gesture: commit immediately, exactly like a click.
    commitPeak(next);
  };

  const heightStyle = { height: typeof height === 'number' ? `${height}px` : height, ...style };

  // The canvas is pure paint: aria-hidden and listener-free. Interaction
  // lives on the slider container — one interactive surface, one role.
  const canvas = <canvas ref={canvasRef} aria-hidden='true' className='block h-full w-full' />;

  // Peaks are time-ordered: index 0 is the earliest moment and sits at the
  // physical left edge in every locale. The canvas paints physically, so the
  // dir='ltr' documents intent and guards the hit-test math contract.
  // Two static render paths (never a computed role string): interactive means
  // a focusable slider, passive means a labeled image.
  if (!interactive) {
    return (
      <div
        data-slot='waveform'
        data-empty={data.length === 0 || undefined}
        ref={containerRef}
        role='img'
        aria-label={label}
        className={cn('relative', className)}
        style={heightStyle}
        {...props}
        dir='ltr'
      >
        {canvas}
      </div>
    );
  }

  return (
    <div
      data-slot='waveform'
      data-interactive='true'
      ref={containerRef}
      role='slider'
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(0, data.length - 1)}
      aria-valuenow={Math.max(0, cursorPeakRef.current)}
      aria-orientation='horizontal'
      dir='ltr'
      className={cn(
        'relative cursor-pointer rounded-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        className
      )}
      style={heightStyle}
      onKeyDown={handleKeyDown}
      onClick={handleClick}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      {...props}
    >
      {canvas}
    </div>
  );
}
