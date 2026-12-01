'use client';

import { useEffect, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue, smoothToward } from '@/lib/voice-core';
import { useCanvasLoop } from '@/components/ui/live-waveform';

/**
 * Dot-matrix display: a grid of LED-style cells driven by brightness frames.
 * Canvas, not SVG — the reference implementations render rows×cols circles in
 * the DOM with global SVG gradient ids (a second instance inherits the first
 * one's palette, and a blur filter per lit cell costs a repaint storm). Here
 * intensity steps are pre-rendered ONCE as sprites per palette/geometry change
 * and stamped with drawImage: a frame is rows×cols blits, nothing allocates,
 * and instances are independent because there are no ids at all.
 *
 * Motion model — the part every other matrix gets wrong:
 *
 * - Cells are never binary. Each cell runs an asymmetric exponential envelope
 *   follower in exact delta-time: fast attack (~45ms) so a lit cell snaps on,
 *   slow release (~140ms) so it dims like phosphor persistence instead of
 *   hard-cutting. Frame sequences crossfade organically through the sprite
 *   steps — a 12fps animation reads continuous, not strobed — and the motion
 *   is identical at 30, 60 and 120Hz. VU columns release slower (~280ms),
 *   like a meter.
 * - VU mode carries a peak-hold segment per column: the peak registers
 *   instantly, hangs for half a second, then decays — the behavior every
 *   hardware meter since the 1970s ships, and the difference between a VU
 *   that reads as measurement and one that reads as decoration.
 * - Frame playback is a wall-clock accumulator with capped catch-up: a 30Hz
 *   screen never drops sequence steps, a re-woken tab rejoins the stream
 *   instead of fast-forwarding through half the animation. `autoplay={false}`
 *   freezes the current frame in place — a pause, not a reset.
 * - Perceived brightness is gamma-shaped: sprite alpha follows intensity^0.55,
 *   so intensity steps read evenly spaced to the eye instead of bunching at
 *   the bright end (linear alpha lies — half intensity looks nearly dark).
 * - Stamps crossfade between adjacent sprite steps, so fractional envelope
 *   positions are honest — the quantization never visibly steps.
 *
 * Visual construction per cell (composed once per sprite, stamped per frame):
 * a compact bloom halo that fades to the transparent version of the dot's OWN
 * color (fading to rgba(0,0,0,0) passes through black and grays the glow), a
 * crisp dot body, and an offset specular glint — the lens of a real LED. The
 * glint sits top-left in every locale: light is physical. Unlit cells render
 * as hollow rings, not filled dots: lit dots read as emitted light, unlit
 * positions as inactive hardware, and silence never reads as dim speech.
 *
 * Performance contract: zero React renders per frame, zero allocations per
 * frame (all buffers grow-never-shrink), colors re-resolved from CSS every
 * paint so a theme flip never leaves a stale canvas, DPR capped at 2, the
 * loop pauses hidden/offscreen/reduced-motion — and ALSO self-parks when the
 * content fully settles: a static digit or a silent meter costs exactly zero
 * paints until its inputs change. Reduced motion snaps envelopes to their
 * targets, so the single static frame is exact, never mid-transition.
 *
 * Input is data, never capture: `levels` arrive as a prop (the docs demo
 * derives them from an injected analyser — the component itself never touches
 * a microphone). Geometry is fully determined by rows/cols/size/gap, so the
 * matrix needs no ResizeObserver: its canvas size is arithmetic.
 */

/** A brightness frame: rows of columns, each 0-1. Jagged rows are tolerated. */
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
  /** Start/resume playback. Default true. False freezes the current frame in place. */
  autoplay?: boolean;
  /** Loop the animation. Default true. */
  loop?: boolean;
  /** Cell size in CSS px. 2-32, default 10. */
  size?: number;
  /** Gap in CSS px. 0-16, default 2. */
  gap?: number;
  /** Overall brightness multiplier, 0-1. Default 1. */
  brightness?: number;
  /** `vu` mode: column levels in [0,1] fill rows bottom-up with peak-hold segments. */
  mode?: 'default' | 'vu';
  /** Levels per column for `vu` mode. */
  levels?: number[];
  /** Called with the frame index each time playback advances. */
  onFrame?: (index: number) => void;
  /** Accessible label. Default "Matrix display". */
  label?: string;
}

const MAX_DPR = 2;
/**
 * Intensity quantization steps for the sprite table. Stamps crossfade between
 * adjacent steps, so 24 is far beyond visible banding; it also caps sprite
 * memory per palette change at ~24 small canvases + 2.
 */
const STEPS = 24;
/** Cell envelope time constants: dots snap on fast, dim like phosphor. */
const CELL_ATTACK_SECONDS = 0.045;
const CELL_RELEASE_SECONDS = 0.14;
/** VU columns decay like a meter, not like phosphor. */
const VU_ATTACK_SECONDS = 0.045;
const VU_RELEASE_SECONDS = 0.28;
/** Peak-hold: instant register, half-second hang, slow decay. */
const PEAK_HANG_SECONDS = 0.5;
const PEAK_DECAY_SECONDS = 0.9;
/** The peak segment's intensity relative to a full cell. */
const PEAK_SEGMENT_ALPHA = 0.85;
/** Envelope convergence epsilon: far below one sprite step. */
const SETTLE_EPSILON = 0.004;
/** Playback catch-up cap: a re-woken tab rejoins within two frames, never fast-forwards. */
const MAX_CATCHUP_STEPS = 2;
/** Sprite padding beyond the cell box: room for the bloom halo. */
const HALO_PAD_RATIO = 1.0;

/** Structural control type — useCanvasLoop's facade, stable across renders. */
type LoopControl = { pause: () => void; resume: () => void };

/**
 * Color parsing through a dedicated 1×1 probe canvas — never the live paint
 * context. Returns srgb channels, or null for invalid input so callers can
 * fall down the precedence chain. Needed for the halo gradient: a canvas
 * gradient stop requires concrete channels to fade toward transparency of
 * the SAME color.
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

export function Matrix({
  rows,
  cols,
  pattern,
  frames,
  fps = 12,
  autoplay = true,
  loop = true,
  size = 10,
  gap = 2,
  brightness = 1,
  mode = 'default',
  levels,
  onFrame,
  label = 'Matrix display',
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

  // Everything the paint loop reads lives behind refs: prop changes are
  // observed next frame, never rebuild the loop.
  const inputsRef = useRef({
    pattern,
    frames,
    mode,
    levels,
    loop,
    rate,
    gain,
    autoplay,
    onFrame,
    rowsCount,
    colsCount,
    cell,
    spacing
  });
  inputsRef.current = {
    pattern,
    frames,
    mode,
    levels,
    loop,
    rate,
    gain,
    autoplay,
    onFrame,
    rowsCount,
    colsCount,
    cell,
    spacing
  };

  /**
   * The persistent animation brain. Nothing in here allocates per frame:
   * - env: per-cell displayed intensity, grow-never-shrink, remapped cell-wise
   *   across geometry changes (a resize never flashes the display to black)
   * - vuTarget/vuPeak/vuHang: per-column meter state
   * - playback: wall-clock accumulator + the sequence identity it belongs to
   * - sprites: the intensity-step stamp table, rebuilt on color/dpr/cell only
   */
  const envRef = useRef<Float32Array<ArrayBuffer>>(
    new Float32Array(0) as Float32Array<ArrayBuffer>
  );
  const envShapeRef = useRef({ rows: 0, cols: 0 });
  const vuTargetRef = useRef<Float32Array<ArrayBuffer>>(
    new Float32Array(0) as Float32Array<ArrayBuffer>
  );
  const vuPeakRef = useRef<Float32Array<ArrayBuffer>>(
    new Float32Array(0) as Float32Array<ArrayBuffer>
  );
  const vuHangRef = useRef<Float32Array<ArrayBuffer>>(
    new Float32Array(0) as Float32Array<ArrayBuffer>
  );
  const playbackRef = useRef<{
    index: number;
    accum: number;
    sequence: MatrixFrame[] | null;
    wasAutoplay: boolean;
  }>({ index: 0, accum: 0, sequence: null, wasAutoplay: autoplay });
  const spritesRef = useRef<{
    key: string;
    pad: number;
    lit: HTMLCanvasElement[];
    off: HTMLCanvasElement | null;
  } | null>(null);
  const reducedMotionRef = useRef<MediaQueryList | null>(null);
  if (reducedMotionRef.current === null && typeof window !== 'undefined') {
    reducedMotionRef.current = window.matchMedia('(prefers-reduced-motion: reduce)');
  }
  const controlBox = useRef<LoopControl | null>(null);
  const lastFrameRef = useRef(0);

  const paint = () => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const inputs = inputsRef.current;
    const rowsN = inputs.rowsCount;
    const colsN = inputs.colsCount;
    const cellPx = inputs.cell;
    const gapPx = inputs.spacing;
    const width = colsN * (cellPx + gapPx) - gapPx;
    const height = rowsN * (cellPx + gapPx) - gapPx;
    if (width <= 0 || height <= 0) return;

    const now = performance.now();
    // Delta-time in seconds, clamped: a background-tab pause must not jump
    // envelopes or skip half the animation.
    const dt = Math.min(0.1, Math.max(0.001, (now - (lastFrameRef.current || now)) / 1000));
    lastFrameRef.current = now;
    const reduced = reducedMotionRef.current?.matches ?? false;

    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const targetWidth = Math.round(width * dpr);
    const targetHeight = Math.round(height * dpr);
    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      canvas.width = targetWidth;
      canvas.height = targetHeight;
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);

    /* ---- colors: resolved EVERY paint -------------------------------------
       One cached getComputedStyle resolution per paint is cheap insurance:
       a theme flip, a class change on an ancestor or a currentColor move is
       picked up by the very next wake — no throttle window, no stale canvas. */
    const computed = getComputedStyle(canvas);
    const color =
      computed.getPropertyValue('--matrix-color').trim() ||
      computed.color ||
      computed.getPropertyValue('--foreground').trim() ||
      '#000000';

    /* ---- sprite table: rebuilt on color/dpr/geometry only ------------------
       Per intensity step, composed once: bloom halo (fading to transparent-
       same-color, never through black), dot body with gamma-shaped alpha, and
       the LED lens glint. Plus one hollow ring for unlit positions. */
    const pad = Math.max(1, Math.ceil(cellPx * HALO_PAD_RATIO));
    const spriteKey = `${color}|${dpr}|${cellPx}|${pad}`;
    if (!spritesRef.current || spritesRef.current.key !== spriteKey) {
      const rgb = parseColorRGB(color);
      const spriteCss = cellPx + pad * 2;
      const spritePx = Math.ceil(spriteCss * dpr);
      const center = pad + cellPx / 2;
      const lit: HTMLCanvasElement[] = [];
      for (let step = 0; step <= STEPS; step += 1) {
        const intensity = step / STEPS;
        const sprite = document.createElement('canvas');
        sprite.width = spritePx;
        sprite.height = spritePx;
        const ctx = sprite.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          if (intensity > 0.01 && rgb) {
            // Bloom: compact halo in the dot's own color, dying to transparent
            // before the sprite edge (never clipped, never gray).
            const haloRadius = cellPx / 2 + pad * 0.8;
            const haloAlpha = Math.pow(intensity, 1.7) * 0.6;
            const halo = ctx.createRadialGradient(center, center, 0, center, center, haloRadius);
            halo.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${haloAlpha})`);
            halo.addColorStop(0.55, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${haloAlpha * 0.45})`);
            halo.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
            ctx.fillStyle = halo;
            ctx.fillRect(0, 0, spriteCss, spriteCss);
          }
          // Dot body: gamma-shaped alpha — intensity steps read evenly spaced
          // to the eye. A floor keeps dim cells visible as more than a ring.
          if (intensity > 0.01) {
            ctx.globalAlpha = Math.max(0.14, Math.pow(intensity, 0.55));
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(center, center, cellPx / 2, 0, Math.PI * 2);
            ctx.fill();
          }
          if (intensity > 0.3) {
            // The lens glint: a small offset specular, physically fixed
            // top-left — light direction does not flip in RTL, like sunlight.
            const specular = ctx.createRadialGradient(
              center - cellPx * 0.16,
              center - cellPx * 0.18,
              0,
              center - cellPx * 0.16,
              center - cellPx * 0.18,
              cellPx * 0.22
            );
            const glint = Math.min(0.65, intensity * 0.55);
            specular.addColorStop(0, `rgba(255, 255, 255, ${glint})`);
            specular.addColorStop(1, 'rgba(255, 255, 255, 0)');
            ctx.globalAlpha = 1;
            ctx.fillStyle = specular;
            ctx.beginPath();
            ctx.arc(center, center, cellPx / 2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        lit.push(sprite);
      }
      // Unlit: a hollow ring. Inactive hardware, not a faint dot — lit cells
      // read as emitted light against empty positions, and silence is
      // visually distinct from dim speech.
      const off = document.createElement('canvas');
      off.width = spritePx;
      off.height = spritePx;
      const offCtx = off.getContext('2d');
      if (offCtx) {
        offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        offCtx.globalAlpha = 0.16;
        offCtx.strokeStyle = color;
        offCtx.lineWidth = Math.max(1, cellPx * 0.09);
        offCtx.beginPath();
        offCtx.arc(center, center, cellPx / 2 - offCtx.lineWidth / 2, 0, Math.PI * 2);
        offCtx.stroke();
      }
      spritesRef.current = { key: spriteKey, pad, lit, off };
    }
    const table = spritesRef.current;

    /* ---- playback: wall-clock accumulator, capped catch-up ------------------
       Advancing in wall time means the sequence never depends on frame rate:
       a 30Hz screen steps the same frames as a 120Hz one. Catch-up is capped
       so a re-woken tab rejoins the stream instead of fast-forwarding.
       autoplay=false freezes in place — no reset; pausing mid-pulse keeps the
       pose. Sequence identity resets playback, matching every matrix user
       since the reference implementation. */
    const cellCount = rowsN * colsN;
    let frame: MatrixFrame | null = null;
    let playbackLive = false;
    const isVu = inputs.mode === 'vu';
    if (!isVu) {
      if (inputs.pattern) {
        frame = inputs.pattern;
        // A static pattern owns the display: playback state must not leak
        // into it, and a later frames revival starts honest.
        if (playbackRef.current.sequence !== null) {
          playbackRef.current.sequence = null;
          playbackRef.current.index = 0;
          playbackRef.current.accum = 0;
        }
        containerRef.current?.removeAttribute('data-ended');
      } else if (inputs.frames?.length) {
        const sequence = inputs.frames;
        const playback = playbackRef.current;
        if (playback.sequence !== sequence) {
          playback.sequence = sequence;
          playback.index = 0;
          playback.accum = 0;
          containerRef.current?.removeAttribute('data-ended');
        }
        if (playback.index >= sequence.length) playback.index = 0;
        // Replay semantics: flipping autoplay OFF→ON after a non-looping
        // sequence ended replays it — the resume press is unambiguous intent.
        // The transition edge is required: without it a continuously-playing
        // one-shot would loop forever.
        if (
          inputs.autoplay &&
          !playback.wasAutoplay &&
          !inputs.loop &&
          containerRef.current?.getAttribute('data-ended') !== null
        ) {
          playback.index = 0;
          playback.accum = 0;
          containerRef.current?.removeAttribute('data-ended');
        }
        playback.wasAutoplay = inputs.autoplay;
        if (inputs.autoplay && !reduced) {
          playback.accum += dt;
          const interval = 1 / inputs.rate;
          let steps = Math.min(MAX_CATCHUP_STEPS, Math.floor(playback.accum / interval));
          if (steps > 0) {
            // The cap eats whole intervals only; fractional progress survives.
            playback.accum -= steps * interval;
            if (playback.accum >= interval) playback.accum = interval - 0.0001;
          }
          while (steps > 0 && sequence.length > 0) {
            const next = playback.index + 1;
            if (next >= sequence.length) {
              if (inputs.loop) {
                playback.index = 0;
                inputs.onFrame?.(0);
              } else {
                playback.index = sequence.length - 1;
                playback.accum = 0;
                steps = 0;
                containerRef.current?.setAttribute('data-ended', '');
                break;
              }
            } else {
              playback.index = next;
              inputs.onFrame?.(next);
            }
            steps -= 1;
          }
        }
        frame = sequence[playback.index] ?? sequence[0] ?? null;
        playbackLive =
          inputs.autoplay &&
          !reduced &&
          sequence.length > 1 &&
          (inputs.loop || containerRef.current?.getAttribute('data-ended') === null);
      }
    }

    /* ---- targets: vu columns or frame cells -------------------------------- */
    // Envelope arrays grow-never-shrink; a geometry change remaps cell-wise
    // (old rows/cols copied into the new shape), so a resize never flashes
    // the whole display to black.
    let env = envRef.current;
    const shape = envShapeRef.current;
    if (env.length < cellCount || shape.rows !== rowsN || shape.cols !== colsN) {
      const next = new Float32Array(Math.max(cellCount, env.length)) as Float32Array<ArrayBuffer>;
      if (shape.cols > 0 && shape.rows > 0) {
        const copyRows = Math.min(shape.rows, rowsN);
        const copyCols = Math.min(shape.cols, colsN);
        for (let row = 0; row < copyRows; row += 1) {
          for (let col = 0; col < copyCols; col += 1) {
            next[row * colsN + col] = env[row * shape.cols + col] ?? 0;
          }
        }
      }
      envRef.current = next;
      envShapeRef.current = { rows: rowsN, cols: colsN };
      env = next;
    }
    if (isVu) {
      if (vuTargetRef.current.length < colsN) {
        vuTargetRef.current = new Float32Array(colsN) as Float32Array<ArrayBuffer>;
        vuPeakRef.current = new Float32Array(colsN) as Float32Array<ArrayBuffer>;
        vuHangRef.current = new Float32Array(colsN) as Float32Array<ArrayBuffer>;
      }
      const targets = vuTargetRef.current;
      const peaks = vuPeakRef.current;
      const hangs = vuHangRef.current;
      for (let col = 0; col < colsN; col += 1) {
        const target = clamp01(inputs.levels?.[col] ?? 0);
        targets[col] = target;
        // Peak-hold: register instantly, hang half a second, decay slowly.
        if (reduced) {
          peaks[col] = target;
          hangs[col] = 0;
        } else if (target >= (peaks[col] ?? 0)) {
          peaks[col] = target;
          hangs[col] = PEAK_HANG_SECONDS;
        } else if ((hangs[col] ?? 0) > 0) {
          hangs[col] = Math.max(0, (hangs[col] ?? 0) - dt);
        } else {
          peaks[col] = smoothToward(peaks[col] ?? 0, target, Math.exp(-dt / PEAK_DECAY_SECONDS));
        }
      }
    }

    /* ---- envelope follow + stamp --------------------------------------------
       The follower is the heart of the component: exact exponential in
       delta-time, asymmetric attack/release, per-cell in default mode (hard
       frame sequences crossfade organically) and per-column-position in vu
       mode (fractional fill, meter decay). Reduced motion snaps to target:
       the single static frame is exact, never mid-transition. */
    let moving = playbackLive;
    const attackSeconds = isVu ? VU_ATTACK_SECONDS : CELL_ATTACK_SECONDS;
    const releaseSeconds = isVu ? VU_RELEASE_SECONDS : CELL_RELEASE_SECONDS;
    const attackRetain = Math.exp(-dt / attackSeconds);
    const releaseRetain = Math.exp(-dt / releaseSeconds);
    const targets = vuTargetRef.current;
    const peaks = vuPeakRef.current;
    const spriteCss = cellPx + pad * 2;

    for (let row = 0; row < rowsN; row += 1) {
      const rowFromBottom = rowsN - 1 - row;
      for (let col = 0; col < colsN; col += 1) {
        let target: number;
        if (isVu) {
          // Fractional bottom-up fill: the edge cell carries the remainder,
          // so a column's height reads continuous instead of snapping rows.
          const columnLevel = (targets[col] ?? 0) * rowsN;
          let value = clamp01(columnLevel - rowFromBottom);
          // The peak segment: one cell riding the column's peak, composited
          // by exact overlap with the row band [rowFromBottom, rowFromBottom+1)
          // — continuous position, honest intensity, classic meter behavior.
          const peakLevel = (peaks[col] ?? 0) * rowsN;
          if (peakLevel > rowFromBottom && peakLevel - 1 < rowFromBottom + 1) {
            const overlap =
              Math.min(rowFromBottom + 1, peakLevel) - Math.max(rowFromBottom, peakLevel - 1);
            value = Math.max(value, clamp01(overlap) * PEAK_SEGMENT_ALPHA);
          }
          target = clamp01(value * inputs.gain);
        } else {
          target = clamp01((frame?.[row]?.[col] ?? 0) * inputs.gain);
        }
        const index = row * colsN + col;
        const current = env[index] ?? 0;
        let next: number;
        if (reduced) {
          next = target;
        } else {
          next = smoothToward(current, target, target > current ? attackRetain : releaseRetain);
          const diff = Math.abs(target - next);
          if (diff < SETTLE_EPSILON) {
            next = target;
          } else {
            moving = true;
          }
        }
        env[index] = next;

        const x = col * (cellPx + gapPx) - pad;
        const y = row * (cellPx + gapPx) - pad;
        if (next <= 0.012) {
          if (table.off) context.drawImage(table.off, x, y, spriteCss, spriteCss);
        } else {
          // Crossfade the two adjacent sprite steps: the fractional position
          // inside the step is honored, so quantization never visibly bands.
          const scaled = clamp01(next) * STEPS;
          const lowIndex = Math.min(STEPS, Math.floor(scaled));
          const highIndex = Math.min(STEPS, lowIndex + 1);
          const mix = scaled - lowIndex;
          const low = table.lit[lowIndex];
          const high = table.lit[highIndex];
          if (low && highIndex === lowIndex) {
            context.drawImage(low, x, y, spriteCss, spriteCss);
          } else {
            if (low) {
              context.globalAlpha = 1 - mix;
              context.drawImage(low, x, y, spriteCss, spriteCss);
            }
            if (high) {
              context.globalAlpha = mix;
              context.drawImage(high, x, y, spriteCss, spriteCss);
            }
            context.globalAlpha = 1;
          }
        }
      }
    }

    // Peak-hold segments decay above their columns: if any peak is mid-air,
    // motion continues even when every cell looks settled.
    if (isVu && !reduced && !moving) {
      for (let col = 0; col < colsN; col += 1) {
        if ((peaks[col] ?? 0) - (targets[col] ?? 0) > SETTLE_EPSILON) {
          moving = true;
          break;
        }
      }
    }

    /* ---- self-parking --------------------------------------------------------
       A static digit, a silent meter, a finished one-shot: once nothing moves,
       the loop stops entirely — zero paints, zero CPU — until any input change
       re-wakes it through resume(). Every wake costs exactly one repaint. */
    if (!moving) {
      controlBox.current?.pause();
    }
  };

  const control = useCanvasLoop(canvasRef, paint);
  controlBox.current = control;

  // Discrete input changes re-wake the parked loop. This runs after every
  // render — cheap when the loop is already running, essential when parked:
  // a new levels array, a pattern swap, a geometry change must repaint even
  // though nothing in the canvas knows React happened.
  useEffect(() => {
    control.resume();
  });

  // Canvas CSS size is pure arithmetic from the geometry props — content-box,
  // deterministic, no ResizeObserver needed.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = colsCount * (cell + spacing) - spacing;
    const height = rowsCount * (cell + spacing) - spacing;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }, [colsCount, rowsCount, cell, spacing]);

  // Mount fade-in rides a CSS transition, not the rAF loop: compositor-cheap,
  // interruptible, and instant under prefers-reduced-motion.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  // The grid is data, not text: frame column order is declared content, and
  // digits/symbols must never mirror in RTL. dir='ltr' is a hard force after
  // the spread — a mirrored digit is a wrong answer, not an adaptation.
  const animated = !pattern && mode !== 'vu' && Boolean(frames?.length);
  return (
    <div
      data-slot='matrix'
      data-mode={mode}
      data-animated={animated || undefined}
      ref={containerRef}
      role='img'
      aria-label={label}
      className={cn('relative inline-block', className)}
      style={style}
      {...props}
      dir='ltr'
    >
      <canvas
        ref={canvasRef}
        aria-hidden='true'
        className={cn(
          'block transition-opacity duration-500 ease-out motion-reduce:transition-none',
          entered ? 'opacity-100' : 'opacity-0'
        )}
      />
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
    [0, 0, 0, 1, 0],
    [0, 0, 1, 0, 0],
    [0, 1, 0, 0, 0],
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
    [1, 0, 0, 1, 0],
    [1, 1, 1, 1, 1],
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
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 0],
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
    [0, 0, 0, 0, 1],
    [0, 1, 1, 1, 0]
  ]
];

/**
 * A cardiac double-beat, 7×7, 16 frames: lub-dub, then rest. A brightness
 * pulse expands outward from the center as a continuous ring — the radius
 * moves in fractional cells every frame, so the component's envelope
 * followers render a wave traveling through the grid rather than rows
 * popping in rings. The rest phase is part of the loop: it IS the rhythm.
 */
export const matrixPulse: MatrixFrame[] = Array.from({ length: 16 }, (_, index) => {
  const t = index / 16;
  // Two Gaussian bursts: a soft pre-beat, then the main beat.
  const beat = (center: number, width: number) => {
    const x = (t - center) / width;
    return Math.exp(-x * x);
  };
  const amplitude = 0.75 * beat(0.1, 0.055) + 1.0 * beat(0.28, 0.07);
  const radius = 3.6 * t;
  return Array.from({ length: 7 }, (_, row) =>
    Array.from({ length: 7 }, (_, col) => {
      const distance = Math.hypot(row - 3, col - 3);
      const ring = Math.max(0, 1 - Math.abs(distance - radius) * 1.1);
      return clamp01(amplitude * ring);
    })
  );
});

/**
 * A continuous sine wave traveling left-to-right, 7×7, 24 frames. Positions
 * are fractional and brightness distributes linearly between the two rows
 * the wave passes between — anti-aliased sampling, so the wave reads as a
 * smooth curve instead of pixels jumping one row at a time. Exactly one
 * spatial period spans the matrix and the frame count divides the temporal
 * period, so the loop is perfectly seamless.
 */
export const matrixWave: MatrixFrame[] = Array.from({ length: 24 }, (_, index) => {
  const phase = (index / 24) * Math.PI * 2;
  return Array.from({ length: 7 }, (_, row) =>
    Array.from({ length: 7 }, (_, col) => {
      const columnPhase = (col / 7) * Math.PI * 2;
      const center = 3 + Math.sin(phase + columnPhase) * 2.4;
      // Triangular distribution around the continuous position.
      return clamp01(1 - Math.abs(row - center));
    })
  );
});

/**
 * A spinner around the rim, 7×7, 16 frames. The ring positions are a 16-slot
 * discrete circle chosen so every consecutive step moves exactly one cell —
 * no jumps, no stutters — and the tail decays over five positions. This is
 * deliberately DISCRETE data: the phosphor envelope followers inside the
 * component are what make the rotation read as continuous motion, which is
 * exactly what they are for. One revolution per 16 frames; the loop is
 * seamless by modular construction.
 */
export const matrixLoader: MatrixFrame[] = (() => {
  const size = 7;
  const slots = 16;
  const center = 3;
  const radius = 2.2;
  const positions: Array<[number, number]> = Array.from({ length: slots }, (_, k) => {
    const angle = (k / slots) * Math.PI * 2;
    return [
      Math.round(center + Math.sin(angle) * radius),
      Math.round(center + Math.cos(angle) * radius)
    ];
  });
  const tail = 5;
  return Array.from({ length: slots }, (_, index) => {
    const frame = Array.from({ length: size }, () => Array.from({ length: size }, () => 0));
    for (let segment = 0; segment < tail; segment += 1) {
      const [r, c] = positions[(index - segment + slots) % slots] ?? [0, 0];
      const rowLine = frame[r] ?? [];
      // Never overwrite a brighter claim: the tail must yield to the head.
      rowLine[c] = Math.max(rowLine[c] ?? 0, Math.pow(0.55, segment));
    }
    return frame;
  });
})();

/**
 * A snake traversing the grid in an inward spiral, 7×7: head at full
 * brightness, six-cell fading tail. The path ends at the center cell, so the
 * loop point reads as the snake arriving home and starting over — not
 * teleporting mid-grid.
 */
export const matrixSnake: MatrixFrame[] = (() => {
  const size = 7;
  // Inward spiral path, generated once: turn right whenever the cell ahead
  // is out of bounds or already visited.
  const path: Array<[number, number]> = [];
  const visited = new Set<string>();
  let row = 0;
  let col = 0;
  let dRow = 0;
  let dCol = 1;
  for (let step = 0; step < size * size; step += 1) {
    path.push([row, col]);
    visited.add(`${row},${col}`);
    const aheadRow = row + dRow;
    const aheadCol = col + dCol;
    const blocked =
      aheadRow < 0 ||
      aheadRow >= size ||
      aheadCol < 0 ||
      aheadCol >= size ||
      visited.has(`${aheadRow},${aheadCol}`);
    if (blocked) {
      // Rotate clockwise in screen space: (dRow, dCol) → (dCol, -dRow).
      const nextRow = dCol;
      const nextCol = -dRow;
      dRow = nextRow;
      dCol = nextCol;
    }
    row += dRow;
    col += dCol;
  }
  const tail = 6;
  return path.map((_, index) => {
    const frame = Array.from({ length: size }, () => Array.from({ length: size }, () => 0));
    for (let segment = 0; segment < tail; segment += 1) {
      const back = index - segment;
      if (back < 0) break;
      const [r, c] = path[back] ?? [0, 0];
      const rowLine = frame[r] ?? [];
      rowLine[c] = Math.pow(0.66, segment);
    }
    return frame;
  });
})();
