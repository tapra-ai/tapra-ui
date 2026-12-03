'use client';

import { useEffect, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue, smoothToward } from '@/lib/voice-core';
import { useCanvasLoop, type LoopControl } from '@/components/ui/live-waveform';

/**
 * Dot-matrix display: a grid of LED-style cells driven by brightness frames.
 * Canvas, not SVG — the reference implementations render rows×cols circles in
 * the DOM with global SVG gradient ids (a second instance inherits the first
 * one's palette, and a blur filter per lit cell costs a repaint storm). Here
 * each visual layer (halo, body, glint, ring) is pre-rendered ONCE at unit
 * intensity per palette/geometry change and stamped with drawImage scaled by
 * exact alpha math: a frame is a handful of rows×cols blits, nothing
 * allocates, and instances are independent because there are no ids at all.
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
 * - Perceived brightness is gamma-shaped: dot alpha follows intensity^0.55,
 *   so intensity sweeps read evenly spaced to the eye instead of bunching at
 *   the bright end (linear alpha lies — half intensity looks nearly dark).
 * - Stamps are scaled exactly: the dot body is ONE canonical sprite whose
 *   stamp alpha is the gamma-shaped intensity, the halo another whose stamp
 *   alpha follows intensity^1.7. No step table, no quantization, and no
 *   crossfade dip — alpha-blending two sprite steps is not linear
 *   interpolation (overlapping translucencies multiply), so the naive
 *   crossfade every reference implementation ships darkens mid-step.
 *
 * Visual construction per cell: bloom halo + crisp dot body + an offset
 * specular glint — the lens of a real LED. The halo is ADDITIVE light,
 * stamped with 'lighter': bloom is photons, so on a light theme a dark ink
 * dot emits none of it and stays crisp, while on a dark theme a phosphor dot
 * blooms in its own color. (The naive radial gradient that fades to
 * transparent passes through a semitransparent version of the dot color
 * over the whole cell — on light themes that renders as a dirty gray smudge
 * around every lit cell.) The glint sits top-left in every locale: light is
 * physical. Unlit cells render as hollow rings, not filled dots: lit dots
 * read as emitted light, unlit positions as inactive hardware, and silence
 * never reads as dim speech.
 *
 * Performance contract: zero React renders per frame, zero allocations per
 * frame (all buffers grow-never-shrink), colors re-resolve from CSS only
 * when the loop's theme epoch bumps (class/style mutations on the ancestor
 * chain, OS scheme flips, tab re-visibility — resolution still happens in
 * CSS terms at paint time, never decided in JS), DPR capped at 2, the loop
 * pauses hidden/offscreen/reduced-motion — and ALSO self-parks when the
 * content fully settles: a static digit or a silent meter costs exactly
 * zero paints until its inputs change. Reduced motion snaps envelopes to
 * their targets and picks the sequence's highest-energy frame as the static
 * representative, so the single frame is exact and legible, never
 * mid-transition or empty.
 *
 * Input is data, never capture: `levels` arrive as a prop (the docs demo
 * derives them from an injected analyser — the component itself never touches
 * a microphone). Geometry is fully determined by rows/cols/size/gap, so the
 * matrix needs no ResizeObserver: its canvas size is arithmetic.
 */

/** A brightness frame: rows of columns, each 0-1. Jagged rows are tolerated. */
export type MatrixFrame = number[][];

/**
 * The highest-energy frame of a sequence — the static representative shown
 * under prefers-reduced-motion. Frame zero of a resting pulse or a
 * pre-launch snake is an empty or anemic display; the peak-energy frame is
 * the moment the sequence is most itself. Cached per sequence identity:
 * computed once ever, never per paint.
 */
const representativeCache = new WeakMap<MatrixFrame[], number>();
function representativeFrameIndex(sequence: MatrixFrame[]): number {
  const cached = representativeCache.get(sequence);
  if (cached !== undefined) return cached;
  let bestIndex = 0;
  let bestEnergy = -1;
  for (let index = 0; index < sequence.length; index += 1) {
    const frame = sequence[index];
    let energy = 0;
    if (frame) {
      for (let row = 0; row < frame.length; row += 1) {
        const line = frame[row];
        if (!line) continue;
        for (let col = 0; col < line.length; col += 1) {
          energy += line[col] ?? 0;
        }
      }
    }
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestIndex = index;
    }
  }
  representativeCache.set(sequence, bestIndex);
  return bestIndex;
}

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
/** Perceptual intensity shaping: dot body alpha, baked at unit intensity. */
const BODY_GAMMA = 0.55;
/** Halo intensity shaping: bloom dies much faster than the body as cells dim. */
const HALO_GAMMA = 1.7;
/**
 * Halo strength at full intensity, and the dim-cell body alpha floor. The
 * strength is deliberately modest: bloom is phosphor light, not fog — it
 * clings to its emitter. Halos of neighboring lit cells stack additively
 * (correct physics), so the falloff must die within the cell pitch or
 * clustered glyphs dissolve into one bright cloud and the unlit rings —
 * the texture that keeps a dense glyph legible — wash out entirely.
 */
const HALO_STRENGTH = 0.3;
const BODY_ALPHA_FLOOR = 0.14;
/** Glint strength at full intensity, baked at this alpha in the glint sprite. */
const GLINT_STRENGTH = 0.55;
const GLINT_BAKE_ALPHA = 0.65;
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
/** Envelope convergence epsilon: far below visible intensity change. */
const SETTLE_EPSILON = 0.004;
/** Playback catch-up cap: a re-woken tab rejoins within two frames, never fast-forwards. */
const MAX_CATCHUP_STEPS = 2;
/**
 * Sprite padding beyond the cell box: room for the bloom halo. Kept tight —
 * the halo's falloff (see the gradient stops below) is engineered to be
 * imperceptible beyond this radius, so larger padding is pure raster cost
 * and a smaller one clips light.
 */
const HALO_PAD_RATIO = 0.75;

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
   * - sprites: the halo/body/glint/ring stamp set, rebuilt on color/dpr/cell only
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
  /**
   * The sprite set, rebuilt only when one of its inputs actually changes —
   * primitives compared directly, no key string allocated per frame:
   * - halo: additive bloom at unit intensity, stamped 'lighter' scaled by
   *   intensity^1.7 — invisible for dark dots on light themes (ink emits no
   *   light), blooming phosphor on dark themes;
   * - body: crisp dot at unit intensity, stamped scaled by intensity^0.55
   *   with a dim floor;
   * - glint: the specular lens, stamped only for cells past its gate,
   *   inversely scaled against its bake alpha;
   * - off: the hollow ring for unlit positions.
   */
  const spritesRef = useRef<{
    color: string;
    dpr: number;
    cellPx: number;
    pad: number;
    halo: HTMLCanvasElement | null;
    haloScale: number;
    stampCss: number;
    body: HTMLCanvasElement | null;
    glint: HTMLCanvasElement | null;
    off: HTMLCanvasElement | null;
  } | null>(null);
  const colorCacheRef = useRef({ epoch: -1, color: '' });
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

    /* ---- colors: re-resolved only when the theme epoch bumps ---------------
       The loop's epoch increments on every signal that CSS inputs can have
       changed — ancestor class/style mutations (class-scoped theme systems),
       OS scheme flips, tab re-visibility — and a parked loop gets repainted
       on the spot. Resolution itself still happens here, at paint time, from
       computed CSS: JS never decides a color, it only decides WHEN to look.
       Between epochs the cache holds and paint costs zero style reads. */
    const epoch = controlBox.current?.epoch ?? 0;
    const cache = colorCacheRef.current;
    if (cache.epoch !== epoch || !cache.color) {
      cache.epoch = epoch;
      const computed = getComputedStyle(canvas);
      cache.color =
        computed.getPropertyValue('--matrix-color').trim() ||
        computed.color ||
        computed.getPropertyValue('--foreground').trim() ||
        '#000000';
    }
    const color = cache.color;

    /* ---- sprites: rebuilt only on color/dpr/geometry change ----------------
       Three canonical stamps at unit intensity, scaled per cell at stamp
       time — no step table, no quantization: bloom halo (additive light,
       'lighter'), dot body (gamma-shaped alpha), the LED lens glint, plus
       one hollow ring for unlit positions.

       Bloom is gated by the dot color's own luminance: additive light
       inside a transparent canvas can never brighten the page behind it —
       composited over a light page, any halo pixel DARKENS. That is not a
       style choice, it is physics: a near-black ink dot emits no light, so
       its bloom factor is ≈0 and light-theme digits stay crisp with zero
       halo cost; a phosphor dot on a dark theme keeps its full glow. The
       factor is a continuous property of the resolved color, never a media
       query or a theme sniff. */
    const pad = Math.max(1, Math.ceil(cellPx * HALO_PAD_RATIO));
    const sprites = spritesRef.current;
    if (!sprites || sprites.color !== color || sprites.dpr !== dpr || sprites.cellPx !== cellPx) {
      const rgb = parseColorRGB(color);
      const spriteCss = cellPx + pad * 2;
      // Snap the sprite to whole device pixels: at integral dpr every stamp
      // is then an unfiltered 1:1 blit instead of a resampled scale — the
      // difference between a rasterizer walking 2048 filtered copies per
      // frame and walking plain copies.
      const spritePx = Math.max(1, Math.round(spriteCss * dpr));
      const stampCss = spritePx / dpr;
      const center = stampCss / 2;
      const makeCanvas = () => {
        const sprite = document.createElement('canvas');
        sprite.width = spritePx;
        sprite.height = spritePx;
        return sprite;
      };

      // Emission factor: relative luminance of the dot color, slightly
      // gamma-lifted so mid-tone phosphors still bloom. Near-black ink → 0.
      const luminance = rgb
        ? Math.pow(Math.min(1, (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255), 0.8)
        : 0;
      // Bloom at unit intensity, additive: the stamp scales alpha by
      // intensity^1.7 · HALO_STRENGTH · luminance, so bloom dies fast as
      // cells dim and an ink dot emits nothing. The radial profile is the
      // physically correct one for a diffusing lens: dim at the center
      // (the crisp body sprite already paints that surface — additive light
      // there would only wash the dot's own contrast out), peaking just
      // past the emitter's rim — the corona ring every real LED photographs
      // with — then dying steeply so bloom from one cell never reaches the
      // center of a neighbor. Dense glyphs (a digit is mostly lit cells)
      // keep reading as dots instead of fogging into one bright cloud, and
      // the hollow rings of unlit cells survive between them. The dot edge
      // (r = cellPx/2) sits at 40% of the sprite radius at pad 0.75, so the
      // 0.5 stop is the corona peak: just outside the lens rim.
      const halo = rgb && luminance > 0.02 ? makeCanvas() : null;
      const haloCtx = halo?.getContext('2d');
      if (halo && haloCtx && rgb) {
        haloCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const haloRadius = stampCss / 2;
        const gradient = haloCtx.createRadialGradient(
          center,
          center,
          0,
          center,
          center,
          haloRadius
        );
        gradient.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.12)`);
        gradient.addColorStop(0.32, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.42)`);
        gradient.addColorStop(0.5, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.9)`);
        gradient.addColorStop(0.72, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.14)`);
        gradient.addColorStop(0.88, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.03)`);
        gradient.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
        haloCtx.fillStyle = gradient;
        haloCtx.fillRect(0, 0, stampCss, stampCss);
      }

      // Dot body at unit intensity: the stamp scales alpha by
      // max(floor, intensity^0.55) — the gamma shape that makes intensity
      // read evenly spaced to the eye.
      const body = makeCanvas();
      const bodyCtx = body.getContext('2d');
      if (bodyCtx) {
        bodyCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        bodyCtx.fillStyle = color;
        bodyCtx.beginPath();
        bodyCtx.arc(center, center, cellPx / 2, 0, Math.PI * 2);
        bodyCtx.fill();
      }

      // The lens glint, baked at GLINT_BAKE_ALPHA and inverse-scaled per
      // stamp: exact strength at every intensity. Physically fixed top-left —
      // light direction does not flip in RTL, like sunlight. The specular is
      // a small tight spot at the lens edge, never a central wash: a wide
      // soft blob centered near the dot's middle reads as a donut at
      // mid-intensity — white core, ink rim — instead of a reflection.
      const glint = makeCanvas();
      const glintCtx = glint.getContext('2d');
      if (glintCtx) {
        glintCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const specular = glintCtx.createRadialGradient(
          center - cellPx * 0.18,
          center - cellPx * 0.2,
          0,
          center - cellPx * 0.18,
          center - cellPx * 0.2,
          cellPx * 0.16
        );
        specular.addColorStop(0, `rgba(255, 255, 255, ${GLINT_BAKE_ALPHA})`);
        specular.addColorStop(0.55, `rgba(255, 255, 255, ${GLINT_BAKE_ALPHA * 0.4})`);
        specular.addColorStop(1, 'rgba(255, 255, 255, 0)');
        glintCtx.fillStyle = specular;
        glintCtx.beginPath();
        glintCtx.arc(center, center, cellPx / 2, 0, Math.PI * 2);
        glintCtx.fill();
      }

      // Unlit: a hollow ring. Inactive hardware, not a faint dot — lit cells
      // read as emitted light against empty positions, and silence is
      // visually distinct from dim speech.
      const off = makeCanvas();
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
      spritesRef.current = {
        color,
        dpr,
        cellPx,
        pad,
        halo,
        haloScale: luminance,
        stampCss,
        body,
        glint,
        off
      };
    }
    const table = spritesRef.current;
    if (!table) return;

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
        // Reduced motion with autoplay on: the static frame should be the
        // sequence's most legible moment, not frame zero — a resting pulse
        // or a pre-launch snake would otherwise render as an empty or
        // anemic display. An explicit pause (autoplay=false) still owns its
        // frozen pose. The representative index is cached per sequence —
        // computed once ever, never per frame.
        if (reduced && inputs.autoplay && sequence.length > 1) {
          const representative = representativeFrameIndex(sequence);
          frame = sequence[representative] ?? frame;
        }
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
      }
    }

    /* ---- stamp: two compositing passes -------------------------------------
       Halos first, additively ('lighter'): bloom is light emission, so it
       ADDS to whatever is below — including a neighboring cell's bloom,
       exactly like real phosphor. Bodies second, source-over: the dot is the
       physical emitter surface, crisp above its own glow. Ink dots never
       enter this pass at all (their emission factor is ~0), so light-theme
       matrices pay zero halo cost. The glint rides the body pass for cells
       past its gate. Sprites are whole device pixels and positions land on
       integer CSS coordinates, so at integral dpr every stamp is an
       unfiltered blit instead of a resample. globalAlpha is reset after
       every scaled stamp, never trusted across cells. */
    const spriteCss = cellPx + pad * 2;
    const stampCss = table.stampCss || spriteCss;
    // The pixel-snapped sprite is centered where the unsnapped one was, and
    // stamp positions are rounded to exact device pixels — not just whole
    // CSS pixels, which still resample at fractional dpr (1.25, 1.5…): every
    // stamp is then an unfiltered 1:1 blit of the whole-device-pixel sprite,
    // the difference between a rasterizer walking thousands of filtered
    // copies per frame and walking plain copies. At integral dpr the two
    // roundings coincide exactly.
    const originShift = pad + (stampCss - spriteCss) / 2;
    // Positions inline, never closures: this loop is the per-frame hot path
    // and even two tiny closures per paint are allocations the contract
    // forbids. Precompute the stride product once per paint.
    const stridePx = cellPx + gapPx;
    if (table.halo) {
      context.globalCompositeOperation = 'lighter';
      const haloGain = HALO_STRENGTH * table.haloScale;
      for (let row = 0; row < rowsN; row += 1) {
        const y = Math.round((row * stridePx - originShift) * dpr) / dpr;
        for (let col = 0; col < colsN; col += 1) {
          const intensity = clamp01(env[row * colsN + col] ?? 0);
          if (intensity <= 0.012) continue;
          // Bloom dies with intensity^1.7: below this threshold the stamp is
          // under 2% alpha — imperceptible even in aggregate, and skipping it
          // halves the draw count of dim displays.
          if (intensity < 0.18) continue;
          const haloAlpha = Math.pow(intensity, HALO_GAMMA) * haloGain;
          context.globalAlpha = haloAlpha;
          context.drawImage(
            table.halo,
            Math.round((col * stridePx - originShift) * dpr) / dpr,
            y,
            stampCss,
            stampCss
          );
        }
      }
      context.globalAlpha = 1;
      context.globalCompositeOperation = 'source-over';
    }
    for (let row = 0; row < rowsN; row += 1) {
      const y = Math.round((row * stridePx - originShift) * dpr) / dpr;
      for (let col = 0; col < colsN; col += 1) {
        const intensity = clamp01(env[row * colsN + col] ?? 0);
        const x = Math.round((col * stridePx - originShift) * dpr) / dpr;
        if (intensity <= 0.012) {
          if (table.off) context.drawImage(table.off, x, y, stampCss, stampCss);
          continue;
        }
        if (table.body) {
          context.globalAlpha = Math.max(BODY_ALPHA_FLOOR, Math.pow(intensity, BODY_GAMMA));
          context.drawImage(table.body, x, y, stampCss, stampCss);
        }
        // The lens glint: gated like the hardware it imitates (dim cells
        // show no specular), inverse-scaled against its bake alpha so the
        // strength is exact at every intensity.
        if (table.glint && intensity > 0.3) {
          context.globalAlpha = Math.min(1, (intensity * GLINT_STRENGTH) / GLINT_BAKE_ALPHA);
          context.drawImage(table.glint, x, y, stampCss, stampCss);
        }
        context.globalAlpha = 1;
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
 * The timer colon, 7×1 — the separator matrixDigits compositions have
 * always had to fake with margins or text. Deliberately one column wide,
 * not the digits' five: typography is physical, and a colon set on the
 * full digit advance reads as a hole in the timer. Compose it between
 * digit matrices with the gap the rhythm wants, same size/gap.
 */
export const matrixColon: MatrixFrame = [
  [0],
  [0],
  [1],
  [0],
  [1],
  [0],
  [0]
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
