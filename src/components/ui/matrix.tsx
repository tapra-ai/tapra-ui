'use client';

import { useEffect, useRef, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue } from '@/lib/voice-core';
import { useCanvasLoop } from '@/components/ui/live-waveform';

/**
 * Dot-matrix display. Audio-reactive in `vu` mode (column levels), animated
 * patterns otherwise.
 *
 * Canvas, not SVG: the reference implementations render rows×cols circles in
 * the DOM with global SVG gradient ids — a second instance inherits the first
 * one's palette, and a blur filter per lit cell costs a repaint storm. Here
 * intensity steps are pre-rendered ONCE as sprites (per palette change) and
 * stamped with drawImage: a frame is rows×cols blits and nothing allocates.
 * Multiple instances are independent because there are no ids at all.
 */

/** A brightness frame: rows of columns, each 0-1. */
export type MatrixFrame = number[][];

export interface MatrixProps extends HTMLAttributes<HTMLDivElement> {
  rows: number;
  cols: number;
  /** Static frame. Wins over `frames`. */
  pattern?: MatrixFrame;
  /** Animated frames, played at `fps`. */
  frames?: MatrixFrame[];
  /** Frames per second for `frames` playback. 1-60, default 12. */
  fps?: number;
  /** Loop the animation. Default true. */
  loop?: boolean;
  /** Cell size in CSS px. 2-32, default 10. */
  size?: number;
  /** Gap in CSS px. 0-16, default 2. */
  gap?: number;
  /** Overall brightness multiplier, 0-1. Default 1. */
  brightness?: number;
  /** `vu` mode: column levels in [0,1] fill rows bottom-up. */
  mode?: 'default' | 'vu';
  /** Levels per column for `vu` mode. */
  levels?: number[];
  /** Accessible label. Default "matrix display". */
  label?: string;
}

const MAX_DPR = 2;
/** Intensity quantization steps for the sprite table: 17 covers visible fidelity. */
const STEPS = 16;

export function Matrix({
  rows,
  cols,
  pattern,
  frames,
  fps = 12,
  loop = true,
  size = 10,
  gap = 2,
  brightness = 1,
  mode = 'default',
  levels,
  label = 'matrix display',
  className,
  style,
  ...props
}: MatrixProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const rowsCount = Math.round(clampValue(rows, 1, 128));
  const colsCount = Math.round(clampValue(cols, 1, 256));
  const cell = clampValue(size, 2, 32);
  const spacing = clampValue(gap, 0, 16);
  const rate = clampValue(fps, 1, 60);
  const gain = clamp01(brightness);

  const inputsRef = useRef({ pattern, frames, mode, levels, loop, rate });
  inputsRef.current = { pattern, frames, mode, levels, loop, rate };

  // Frame playback position persists across frames; fps changes just steer it.
  const playbackRef = useRef({ index: 0, lastAdvance: 0 });

  // Sprite table: intensity steps × two channels (the dot at color, and a dim
  // "off" dot). Rebuilt when the resolved color changes — which happens on
  // theme flips, never per frame.
  const spritesRef = useRef<{
    color: string;
    dpr: number;
    cell: number;
    lit: HTMLCanvasElement[];
    off: HTMLCanvasElement | null;
  } | null>(null);

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const width = colsCount * (cell + spacing) - spacing;
    const height = rowsCount * (cell + spacing) - spacing;
    if (width <= 0 || height <= 0) return;

    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(height * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    // Resolve colors: --matrix-color / --matrix-off-color → currentColor → muted.
    const computed = getComputedStyle(canvas);
    const color =
      computed.getPropertyValue('--matrix-color').trim() ||
      computed.color ||
      computed.getPropertyValue('--foreground').trim() ||
      '#000000';

    // Rebuild the sprite table when color, dpr or cell size changed.
    const sprites = spritesRef.current;
    if (!sprites || sprites.color !== color || sprites.dpr !== dpr || sprites.cell !== cell) {
      const lit: HTMLCanvasElement[] = [];
      const pad = Math.ceil(cell * 0.9);
      const spriteSize = Math.ceil((cell + pad * 2) * dpr);
      for (let step = 0; step <= STEPS; step += 1) {
        const intensity = step / STEPS;
        const sprite = document.createElement('canvas');
        sprite.width = spriteSize;
        sprite.height = spriteSize;
        const ctx = sprite.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const center = cell / 2 + pad;
          if (intensity > 0.01) {
            // Glow: a wide soft halo under the crisp dot, alpha-scaled by intensity.
            const halo = ctx.createRadialGradient(center, center, 0, center, center, center);
            halo.addColorStop(0, color);
            halo.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.globalAlpha = intensity * 0.5;
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(center, center, center, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.globalAlpha = Math.max(0.15, intensity);
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(center, center, cell / 2, 0, Math.PI * 2);
          ctx.fill();
        }
        lit.push(sprite);
      }
      const off = document.createElement('canvas');
      off.width = spriteSize;
      off.height = spriteSize;
      const offCtx = off.getContext('2d');
      if (offCtx) {
        offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const center = cell / 2 + pad;
        offCtx.globalAlpha = 0.16;
        offCtx.fillStyle = color;
        offCtx.beginPath();
        offCtx.arc(center, center, cell / 2, 0, Math.PI * 2);
        offCtx.fill();
      }
      spritesRef.current = { color, dpr, cell, lit, off };
    }

    const table = spritesRef.current;
    if (!table) return;
    const pad = Math.ceil(cell * 0.9);

    // Resolve the frame: vu levels → bottom-up columns; pattern; animated frames.
    const inputs = inputsRef.current;
    let frame: MatrixFrame | null = null;
    if (inputs.mode === 'vu') {
      const vuLevels = inputs.levels ?? [];
      frame = [];
      for (let row = 0; row < rowsCount; row += 1) {
        const line: number[] = [];
        for (let col = 0; col < colsCount; col += 1) {
          const level = clamp01(vuLevels[col] ?? 0) * gain;
          // Rows are top-down; level fills from the bottom row upward.
          const rowsLit = level * rowsCount;
          const rowFromBottom = rowsCount - 1 - row;
          const fill = rowsLit - rowFromBottom;
          line.push(clamp01(fill));
        }
        frame.push(line);
      }
    } else if (inputs.pattern) {
      frame = inputs.pattern;
    } else if (inputs.frames?.length) {
      const playback = playbackRef.current;
      const now = performance.now();
      const interval = 1000 / inputs.rate;
      if (now - playback.lastAdvance >= interval) {
        playback.lastAdvance = now;
        playback.index += 1;
        if (playback.index >= inputs.frames.length) {
          playback.index = inputs.loop ? 0 : inputs.frames.length - 1;
        }
      }
      frame = inputs.frames[playback.index] ?? null;
    }

    for (let row = 0; row < rowsCount; row += 1) {
      for (let col = 0; col < colsCount; col += 1) {
        const value = frame?.[row]?.[col];
        const intensity = clamp01((value ?? 0) * gain);
        const x = col * (cell + spacing) - pad;
        const y = row * (cell + spacing) - pad;
        if (intensity <= 0.01) {
          if (table.off) context.drawImage(table.off, x, y, cell + pad * 2, cell + pad * 2);
        } else {
          const stepIndex = Math.round(intensity * STEPS);
          const sprite = table.lit[stepIndex];
          if (sprite) context.drawImage(sprite, x, y, cell + pad * 2, cell + pad * 2);
        }
      }
    }
  };

  useCanvasLoop(canvasRef, paint);

  // The canvas pixel size is derived from rows/cols/cell — no resize observer
  // needed; content-box sizing is deterministic.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = colsCount * (cell + spacing) - spacing;
    const height = rowsCount * (cell + spacing) - spacing;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }, [colsCount, rowsCount, cell, spacing]);

  return (
    <div
      data-slot='matrix'
      data-mode={mode}
      ref={containerRef}
      className={cn('relative inline-block', className)}
      style={style}
      {...props}
    >
      <canvas ref={canvasRef} role='img' aria-label={label} className='block' />
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Frame helpers                                                             */
/* ------------------------------------------------------------------------ */

/** Build a vu frame directly (utility for static rendering outside the component). */
export function vuFrame(columns: number, rows: number, levels: number[]): MatrixFrame {
  const frame: MatrixFrame = [];
  for (let row = 0; row < rows; row += 1) {
    const line: number[] = [];
    for (let col = 0; col < columns; col += 1) {
      const rowsLit = clamp01(levels[col] ?? 0) * rows;
      const rowFromBottom = rows - 1 - row;
      line.push(clamp01(rowsLit - rowFromBottom));
    }
    frame.push(line);
  }
  return frame;
}

/** 7×5 digits 0-9 for counters and timers. */
export const matrixDigits: MatrixFrame[] = [
  [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 1, 1],
    [1, 0, 1, 0, 1],
    [1, 1, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0]
  ],
  [
    [0, 0, 1, 0, 0],
    [0, 1, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 1, 1, 1, 0]
  ],
  [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 1, 1, 0],
    [0, 1, 0, 0, 0],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 1]
  ],
  [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 1, 1, 0],
    [0, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0]
  ],
  [
    [0, 0, 0, 1, 0],
    [0, 0, 1, 1, 0],
    [0, 1, 0, 1, 0],
    [1, 1, 1, 1, 1],
    [0, 0, 0, 1, 0],
    [0, 0, 0, 1, 0],
    [0, 0, 0, 1, 0]
  ],
  [
    [1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 0],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0]
  ],
  [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0]
  ],
  [
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 1, 0],
    [0, 0, 1, 0, 0],
    [0, 1, 0, 0, 0],
    [0, 1, 0, 0, 0],
    [0, 1, 0, 0, 0]
  ],
  [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0]
  ],
  [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 1],
    [0, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0]
  ]
];

/** A pulsing heart-beat style animation, 7×7, 8 frames. */
export const matrixPulse: MatrixFrame[] = Array.from({ length: 8 }, (_, index) => {
  const intensity = [0.1, 0.3, 0.7, 1, 0.7, 0.3, 0.1, 0.1][index];
  return Array.from({ length: 7 }, (_, row) =>
    Array.from({ length: 7 }, (_, col) => {
      const distance = Math.hypot(row - 3, col - 3);
      return Math.max(0, intensity - distance * 0.18);
    })
  );
});
