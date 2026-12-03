'use client';

import { useEffect, useRef, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue, formatTimePosition } from '@/lib/voice-core';

/**
 * Static waveform for pre-computed peaks. Canvas-rendered: thousands of bars
 * cost one paint, no DOM nodes, no React per frame (there is no frame loop —
 * the waveform repaints only when inputs, hover or size change, plus short
 * bounded tween bursts when interaction state moves).
 *
 * The instrument contract: bars are LIT, not painted. Magnitude reads as
 * light — quiet material recedes into dimness, loud moments burn at full
 * opacity, and the curve is slightly super-linear so the midrange separates
 * instead of clustering into one gray. One ink, depth through value alone:
 * no second hue, no decoration. Geometry snaps to device pixels: a 2px bar
 * on a 2x screen is four hardware pixels exactly, never three-and-a-half
 * smeared across five — thin bars stay crisp at every width instead of
 * shimmering as the surface resizes.
 *
 * Interaction physics: hover and cursor lanes are alpha followers, not
 * state flips — they arrive fast (the pointer is already there) and leave
 * slower (the eye should watch emphasis settle). A click or key commit
 * flashes its lane once, a short decaying pulse: the instrument
 * acknowledging the input. All of it runs in one bounded rAF burst that
 * parks the moment every follower lands — zero React renders throughout,
 * and reduced motion collapses every follower to its target instantly,
 * because the information (which lane, which position) never lived in the
 * motion.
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
 *
 * Screen-reader contract: the slider speaks POSITION, never peak indices.
 * With `duration` the position is a time ("0:42 of 2:15" — the same phrase
 * scrub bars and player transports announce), without it a percentage of
 * the waveform. Peak indices are raster coordinates; a screen reader user
 * has no use for them.
 */

export interface WaveformProps extends HTMLAttributes<HTMLDivElement> {
  /** Peak magnitudes in [0,1]. Empty renders a flat baseline. */
  data?: readonly number[];
  /** Bar width in CSS pixels. 1-16, default 4. */
  barWidth?: number;
  /** Gap between bars in CSS pixels. 0-16, default 2. */
  barGap?: number;
  /** Corner radius per bar in CSS pixels. 0-8, default 2. */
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
  /**
   * Rise-in on first paint: bars grow into place in a staggered sweep,
   * left-to-right in the direction media time flows — the instrument
   * powering on. Plays once, never replays (a resize or a prop edit is not
   * a new waveform), collapses to the static composition under reduced
   * motion. Default false: a waveform inside a list or a chat history is
   * furniture, not a subject — opt in where the surface is the point.
   */
  animateEntrance?: boolean;
  /** Called with the loudest peak index when a bar is clicked or keyed to. Omit for a passive display. */
  onBarClick?: (index: number) => void;
  /**
   * Media duration in seconds, when the peaks describe a known-length
   * recording. Interactive waveforms announce TIME then: aria-valuemax is
   * the duration, positions speak "0:42 of 2:15" (one peak covers
   * duration/length seconds, so peak i announces the start of its time
   * bucket — exactly the moment clicking it seeks to). Omit and the slider
   * stays in peak-index units with a percentage position announcement —
   * honest fractions, because a waveform IS the timeline.
   */
  duration?: number;
  /**
   * Screen-reader announcement for a position: receives seconds and the
   * duration. Default speaks "0:42 of 2:15" (voice-core formatTimePosition);
   * override to localize or rephrase. Applies only when duration is known —
   * without it there is no time to phrase, and the announcement falls back
   * to the percent-through position.
   */
  formatValueText?: (seconds: number, duration: number) => string;
  /** Accessible label. Default "Audio waveform". */
  label?: string;
}

const MAX_DPR = 2;
/** Vertical headroom: peaks never quite touch the container edge. */
const HEIGHT_FILL = 0.92;
/**
 * Lane and hotness follower time constants (seconds). Arrival is fast — the
 * pointer is already there, so the lane catching up slowly would read as
 * lag; release is slower, because watching emphasis settle is what makes
 * the surface feel physical rather than switched. The asymmetric inverse
 * pair, applied to paint.
 */
const LANE_IN_SECONDS = 0.09;
const LANE_OUT_SECONDS = 0.19;
/** Commit pulse: the lane's one acknowledgment flash, decaying in a third of a second. */
const PULSE_SECONDS = 0.3;
/** Entrance: per-bar rise duration and the stagger spread across the surface. */
const ENTRANCE_RISE_MS = 200;
const ENTRANCE_STAGGER_MS = 260;

function clampNumber(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (value === undefined || Number.isNaN(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

/**
 * Resolve the bar color once per paint: prop → var → currentColor →
 * foreground token. Canvas fillStyle cannot parse `var()` — assigning one
 * is silently DROPPED, leaving whatever paint the previous operation set
 * (a defect that rendered a `barColor='var(--token)'` waveform as the edge
 * fade's gradient: invisible bars). A custom property read back from
 * getComputedStyle arrives fully resolved — but the explicit prop never
 * passes through computed style. So any candidate carrying `var(` is
 * resolved through a hidden probe element inside the container: assigning
 * the candidate to its color and reading the computed value back performs
 * the full CSS variable resolution in the component's own inheritance
 * context — nested vars, theme-scoped tokens, all of it. An unresolvable
 * reference degrades to the inherited ink, exactly the chain's own
 * currentColor fallback.
 */
function resolveBarColor(
  canvas: HTMLCanvasElement,
  explicit: string | undefined,
  probe: HTMLElement | null
): string {
  const computed = getComputedStyle(canvas);
  const candidate =
    explicit?.trim() ||
    computed.getPropertyValue('--waveform-color').trim() ||
    computed.color ||
    computed.getPropertyValue('--foreground').trim() ||
    '#000000';
  if (!candidate.includes('var(') || !probe) return candidate;
  probe.style.color = '';
  probe.style.color = candidate;
  return getComputedStyle(probe).color || candidate;
}

/** Out-quartic: a close cousin of the canonical ease, cheap enough to inline per bar. */
function easeOutQuart(ratio: number): number {
  const rest = 1 - clamp01(ratio);
  return 1 - rest * rest * rest * rest;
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

/**
 * Coverage-first bar tiling: as many bars as fit at the requested rhythm,
 * then the stride stretches so the first bar starts at x=0 and the last bar
 * ENDS exactly on the right edge — bars cover the surface edge-to-edge and
 * the gap rhythm stays uniform instead of leaving a ragged margin. The
 * stride is measured bar-edge to bar-edge (centers sit half a bar inside
 * each physical edge): solving x_last + widthBar = width with x = bar·stride
 * gives stride = (width − widthBar) / (count − 1). Hit-testing, lane painting
 * and bar painting all consume this one layout so the three never disagree.
 */
function computeBarLayout(
  width: number,
  widthBar: number,
  widthGap: number
): { count: number; stride: number } {
  if (width <= 0) return { count: 1, stride: 1 };
  const fitted = Math.max(1, Math.floor((width + widthGap) / (widthBar + widthGap)));
  if (fitted <= 1) return { count: fitted, stride: width };
  const stride = Math.max(1, (width - Math.min(widthBar, width)) / (fitted - 1));
  return { count: fitted, stride };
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

/**
 * The slider's aria for a peak position, in the units the peaks actually
 * carry. One peak covers duration/length seconds — so peak i sits at the
 * START of its time bucket, exactly the position clicking it seeks to. Two
 * modes, one contract: time when a duration exists (seconds in valuemin/max,
 * a human clock phrase in valuetext), percent of the waveform when it does
 * not. The peak index itself never reaches a screen reader as a quantity —
 * it is a raster coordinate, not a position anyone can reason about.
 */
function ariaForPeak(
  peakIndex: number,
  length: number,
  duration: number | undefined,
  formatValueText: ((seconds: number, duration: number) => string) | undefined
): { now: number; text: string; max: number } {
  const span = duration !== undefined && Number.isFinite(duration) ? Math.max(duration, 0) : 0;
  if (span > 0 && length > 0) {
    const time = (clampValue(peakIndex, 0, length - 1) / length) * span;
    return {
      now: time,
      text: (formatValueText ?? formatTimePosition)(time, span),
      max: span
    };
  }
  return {
    now: clampValue(peakIndex, 0, Math.max(0, length - 1)),
    text: length > 0 ? `${Math.round(clamp01(peakIndex / length) * 100)}%` : '0%',
    max: Math.max(0, length - 1)
  };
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
  animateEntrance = false,
  onBarClick,
  duration,
  formatValueText,
  label = 'Audio waveform',
  className,
  style,
  ...props
}: WaveformProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const widthBar = clampNumber(barWidth, 4, 1, 16);
  const widthGap = clampNumber(barGap, 2, 0, 16);
  const radiusBar = clampNumber(barRadius, 2, 0, 8);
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
    fadeWidth,
    animateEntrance
  });
  inputsRef.current = {
    data,
    widthBar,
    widthGap,
    radiusBar,
    heightMin,
    barColor,
    fadeEdges,
    fadeWidth,
    animateEntrance
  };
  const sizeRef = useRef({ width: 0, height: 0 });
  /** Bar under the pointer, -1 when none. Imperative: hover never re-renders. */
  const hoverBarRef = useRef(-1);
  /** Keyboard cursor in peak-index space; -1 until the user first interacts. */
  const cursorPeakRef = useRef(-1);
  const schedulePaintRef = useRef<() => void>(() => {});
  /** Interaction light shared with the paint closure: handlers trigger the
      commit pulse through it; the closure owns decay. */
  const lightRef = useRef({ pulse: 0 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let raf = 0;
    let pumpRunning = false;
    /** Snapshot of the moment the pump last painted — dt source for the followers. */
    let lastFrame = 0;
    /** Interaction light, all followers: lane alphas and the commit pulse. */
    let hoverGain = 0;
    let cursorGain = 0;
    const light = lightRef.current;
    /** Wall-clock start of the entrance rise; -1 until the first paint with
        the prop on, after which the sweep is fixed — replays are noise. */
    let entranceStart = -1;
    let reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /* Paint-time caches, keyed — never rebuilt per frame. */
    let edgeFadeKey = '';
    let edgeFade: CanvasGradient | null = null;
    let laneFadeKey = '';
    let laneFade: CanvasGradient | null = null;

    /* The var() resolution probe: a hidden element inside the container, so
       custom properties resolve in exactly the inheritance context the bars
       paint in. display:none — it is a resolver, never a render. */
    const probe = document.createElement('span');
    probe.style.display = 'none';
    probe.setAttribute('aria-hidden', 'true');
    container.appendChild(probe);

    const barLayout = () => {
      const { width } = sizeRef.current;
      const { widthBar: barW, widthGap: gap } = inputsRef.current;
      return computeBarLayout(width, barW, gap);
    };

    /**
     * One paint. Returns false while any light is still traveling — the pump
     * re-arms for exactly that long and then parks, because a settled
     * waveform is exact: repainting it would cost battery for zero pixels.
     */
    const paint = (now: number): boolean => {
      const context = canvas.getContext('2d');
      if (!context) return true;
      const { width, height: heightCss } = sizeRef.current;
      if (width <= 0 || heightCss <= 0) return true;

      const dt = Math.min(0.1, Math.max(0.001, (now - (lastFrame || now)) / 1000));
      lastFrame = now;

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
      const color = resolveBarColor(canvas, inputs.barColor, probe);
      const hoverBar = hoverBarRef.current;
      const cursorBar =
        cursorPeakRef.current >= 0 && peaks.length > 0
          ? barForPeakIndex(cursorPeakRef.current, peaks.length, barCount)
          : -1;

      /* ---- followers: interaction light moves in continuous time ----------
         Targets are binary (a lane exists or it does not); the gains are
         exponential followers, so a hover sliding across bars keeps its
         light instead of blinking lane to lane, and a commit flashes once
         and settles. Reduced motion is not a degraded mode here: the same
         state, arrived at instantly — the information never lived in the
         travel. */
      const hoverTarget = hoverBar >= 0 && hoverBar < barCount ? 1 : 0;
      const cursorTarget = cursorBar >= 0 ? 1 : 0;
      if (reduced) {
        hoverGain = hoverTarget;
        cursorGain = cursorTarget;
        light.pulse = 0;
      } else {
        hoverGain +=
          (hoverTarget - hoverGain) *
          (1 - Math.exp(-dt / (hoverTarget > hoverGain ? LANE_IN_SECONDS : LANE_OUT_SECONDS)));
        cursorGain +=
          (cursorTarget - cursorGain) *
          (1 - Math.exp(-dt / (cursorTarget > cursorGain ? LANE_IN_SECONDS : LANE_OUT_SECONDS)));
        light.pulse *= Math.exp(-dt / PULSE_SECONDS);
        if (light.pulse < 0.004) light.pulse = 0;
      }
      const pulse = light.pulse;

      /* ---- entrance: the power-on sweep ------------------------------------
         Bars rise in place, staggered across the width in the direction time
         flows. Computed from wall time and bar index only — two synchronized
         layers (the playback wipe's dim/bright pair) perform the identical
         sweep frame for frame. */
      let entranceDone = true;
      let entranceAt: ((bar: number) => number) | null = null;
      if (inputs.animateEntrance && !reduced) {
        if (entranceStart < 0) entranceStart = now;
        const elapsed = now - entranceStart;
        entranceDone = elapsed >= ENTRANCE_STAGGER_MS + ENTRANCE_RISE_MS;
        if (!entranceDone) {
          entranceAt = (bar) =>
            easeOutQuart(
              (elapsed - (bar / Math.max(1, barCount - 1)) * ENTRANCE_STAGGER_MS) /
                ENTRANCE_RISE_MS
            );
        }
      }

      // Lane underlays first: the hover lane follows the pointer, the cursor
      // lane persists a click/keyboard position. Same hue as the bars, so the
      // feedback reads as emphasis, not as a foreign element — and the column
      // is lit, not flat: the wash gathers toward the vertical center where
      // the bars live and dissolves before the edges, so the highlight reads
      // as light pooling on the surface rather than a rectangle pasted over
      // it. A lane centers on its bar: half the stride to either side of the
      // bar's center — at the physical edges the canvas clips the overflow,
      // so edge lanes end exactly at the edge instead of overrunning it or
      // leaving a gap.
      const laneAt = (bar: number, alpha: number) => {
        if (alpha < 0.004) return;
        const drawnWidth = Math.min(inputs.widthBar, stride, width);
        const center =
          barCount === 1 ? width / 2 : Math.min(width - drawnWidth, bar * stride) + drawnWidth / 2;
        context.globalAlpha = alpha;
        context.fillRect(center - stride / 2, 0, stride, heightCss);
        // Vertical dissolve: knock the column's top and bottom with a cached
        // erase gradient — color-agnostic, so the lane keeps whatever hue
        // the bars carry.
        const key = `${Math.round(heightCss)}`;
        if (laneFadeKey !== key || !laneFade) {
          laneFadeKey = key;
          laneFade = context.createLinearGradient(0, 0, 0, heightCss);
          laneFade.addColorStop(0, 'rgba(0,0,0,1)');
          laneFade.addColorStop(0.18, 'rgba(0,0,0,0)');
          laneFade.addColorStop(0.82, 'rgba(0,0,0,0)');
          laneFade.addColorStop(1, 'rgba(0,0,0,1)');
        }
        context.save();
        context.globalCompositeOperation = 'destination-out';
        context.globalAlpha = 1;
        context.fillStyle = laneFade;
        context.fillRect(center - stride / 2, 0, stride, heightCss);
        context.restore();
        context.fillStyle = color;
      };
      context.fillStyle = color;
      if (hoverBar >= 0 && hoverBar < barCount) laneAt(hoverBar, 0.15 * hoverGain);
      // The cursor lane paints even under the hover lane: overlapping, the
      // two sum into the strongest emphasis — exactly what a committed
      // position under the pointer should read as. The pulse rides on top:
      // one flash of acknowledgment, decaying into the steady lane.
      if (cursorBar >= 0) laneAt(cursorBar, 0.19 * cursorGain + 0.1 * pulse);

      /* ---- bars ------------------------------------------------------------
         Device-pixel snapping: every edge lands on a hardware pixel
         boundary, so thin bars render at full contrast instead of smearing
         their energy across two pixels at half strength each — the aliasing
         shimmer thin geometry otherwise carries through every resize. The
         quantization error is a quarter pixel at worst; the eye reads edge
         contrast, and edge contrast is exactly what snapping protects. */
      for (let bar = 0; bar < barCount; bar += 1) {
        const magnitude = peakAt(peaks, bar, barCount);
        let barHeight = Math.max(inputs.heightMin, magnitude * heightCss * HEIGHT_FILL);
        if (entranceAt) barHeight *= entranceAt(bar);
        const drawnWidth = Math.min(inputs.widthBar, stride, width);
        // Bars tile their stride lane from its leading edge: lane 0 starts at
        // x=0 and the last lane ends at width — coverage is truly edge-to-edge.
        // A lone bar centers instead (no edge rhythm exists to align to).
        const xCss =
          barCount === 1
            ? Math.max(0, (width - drawnWidth) / 2)
            : Math.min(width - drawnWidth, bar * stride);
        const yCss = centerY - barHeight / 2;
        // Snap to device pixels: round the edges, not the origin, so width
        // and height survive quantization intact.
        const x0 = Math.round(xCss * dpr) / dpr;
        const x1 = Math.round((xCss + drawnWidth) * dpr) / dpr;
        const y0 = Math.round(yCss * dpr) / dpr;
        const y1 = Math.round((yCss + barHeight) * dpr) / dpr;
        const w = Math.max(1 / dpr, x1 - x0);
        const h = Math.max(1 / dpr, y1 - y0);

        // Light, not paint: opacity carries magnitude — quiet material
        // recedes into dimness, loud moments burn at full strength, and the
        // curve is slightly super-linear so the midrange separates instead
        // of clustering into one gray. The hot lanes add their emphasis
        // through the same currency — the lane wash reads softly, the bar
        // under the pointer answers with light — and the commit pulse
        // flashes the cursor's bar along with its lane.
        const hotWeight =
          (bar === hoverBar ? hoverGain : 0) + (bar === cursorBar ? cursorGain + pulse * 0.9 : 0);
        const baseAlpha = peaks.length
          ? Math.min(1, 0.32 + Math.pow(magnitude, 1.25) * 0.68 + hotWeight * 0.22)
          : Math.min(1, 0.32 + hotWeight * 0.22);

        const radius = Math.min(inputs.radiusBar, w / 2, h / 2);
        const rounded = radius > 0 && typeof context.roundRect === 'function';
        context.globalAlpha = baseAlpha;
        context.beginPath();
        if (rounded) {
          context.roundRect(x0, y0, w, h, radius);
        } else {
          context.rect(x0, y0, w, h);
        }
        context.fill();
      }
      context.globalAlpha = 1;

      if (inputs.fadeEdges && inputs.fadeWidth > 0 && width > inputs.fadeWidth * 2) {
        // Cached per width/fadeWidth: a gradient is not a cheap object, and
        // resize repaints arrive in long runs.
        const key = `${width}:${inputs.fadeWidth}`;
        if (edgeFadeKey !== key || !edgeFade) {
          edgeFadeKey = key;
          const fadeRatio = Math.min(0.25, inputs.fadeWidth / width);
          edgeFade = context.createLinearGradient(0, 0, width, 0);
          edgeFade.addColorStop(0, 'rgba(0,0,0,1)');
          edgeFade.addColorStop(fadeRatio, 'rgba(0,0,0,0)');
          edgeFade.addColorStop(1 - fadeRatio, 'rgba(0,0,0,0)');
          edgeFade.addColorStop(1, 'rgba(0,0,0,1)');
        }
        context.globalCompositeOperation = 'destination-out';
        context.fillStyle = edgeFade;
        context.fillRect(0, 0, width, heightCss);
        context.globalCompositeOperation = 'source-over';
      }

      // Settled when every follower has landed: gains within a hair of their
      // binary targets, the pulse decayed away, the entrance complete.
      return (
        Math.abs(hoverGain - hoverTarget) > 0.004 ||
        Math.abs(cursorGain - cursorTarget) > 0.004 ||
        pulse > 0 ||
        !entranceDone
      );
    };

    const frame = (timestamp: number) => {
      pumpRunning = false;
      const traveling = paint(timestamp);
      if (traveling) {
        pumpRunning = true;
        raf = requestAnimationFrame(frame);
      }
    };

    /** Wake the pump for at least one paint; it re-arms itself while any
        light is still traveling and parks the frame after everything lands. */
    const wake = () => {
      if (pumpRunning) return;
      cancelAnimationFrame(raf);
      pumpRunning = true;
      raf = requestAnimationFrame(frame);
    };
    schedulePaintRef.current = wake;

    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      sizeRef.current = { width: rect.width, height: rect.height };
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      wake();
    });
    observer.observe(container);

    // Colors resolve at paint time from CSS, and paint is re-SCHEDULED when
    // CSS inputs can have changed. Two triggers, both cheap:
    // - visibilitychange: a theme switched while the tab was hidden;
    // - class/style mutation anywhere on the ancestor chain (the way every
    //   class-scoped theme system — next-themes, shadcn .dark, per-instance
    //   wrappers — flips tokens). The observer never reads or sniffs colors:
    //   resolution still happens at paint time from computed CSS. Watching a
    //   handful of elements costs nothing per frame; a missed repaint costs
    //   invisible bars on a flipped theme, so the cost choice is one-sided.
    const repaintOnVisible = () => {
      if (!document.hidden) wake();
    };
    document.addEventListener('visibilitychange', repaintOnVisible);

    const themeObserver = new MutationObserver(() => {
      if (!document.hidden) wake();
    });
    let ancestor: HTMLElement | null = container;
    while (ancestor) {
      themeObserver.observe(ancestor, { attributes: true, attributeFilter: ['class', 'style'] });
      ancestor = ancestor.parentElement;
    }
    if (document.documentElement) {
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class', 'style']
      });
    }

    // A user flipping their OS motion preference mid-session is rare but
    // free to honor: followers snap to their targets and the next paint is
    // the static composition — the same information with zero travel.
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onMotionPreference = (event: MediaQueryListEvent) => {
      reduced = event.matches;
      wake();
    };
    motionQuery.addEventListener('change', onMotionPreference);

    wake();
    return () => {
      cancelAnimationFrame(raf);
      pumpRunning = false;
      observer.disconnect();
      themeObserver.disconnect();
      probe.remove();
      motionQuery.removeEventListener('change', onMotionPreference);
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
    } else if (cursorPeakRef.current >= 0) {
      // A committed cursor re-asserts its aria when the units underneath it
      // change — metadata arriving mid-session flips the announcement from
      // percent into time, and a swap of peaks or formatter re-phrases it.
      const aria = ariaForPeak(cursorPeakRef.current, data.length, duration, formatValueText);
      containerRef.current?.setAttribute('aria-valuenow', aria.now.toFixed(2));
      containerRef.current?.setAttribute('aria-valuetext', aria.text);
    }
    schedulePaintRef.current();
  }, [
    interactive,
    data,
    widthBar,
    widthGap,
    radiusBar,
    heightMin,
    barColor,
    fadeEdges,
    fadeWidth,
    duration,
    formatValueText
  ]);

  const layoutForHitTest = () => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return null;
    const { widthBar: barW, widthGap: gap } = inputsRef.current;
    const { count, stride } = computeBarLayout(rect.width, barW, gap);
    return { rect, count, stride, widthBar: barW };
  };

  // Hit zones are bar-CENTERED, half a stride wide to either side of each
  // bar's center — exactly the span the hover/cursor lane paints. Bars tile
  // from their leading edge (x = bar·stride), so the zone math shifts the
  // pointer position back by half a bar before dividing. At the physical
  // edges the first/last zone extends past the canvas exactly like the lane
  // clips there: pointer, lane and bar always agree.
  const barFromClientX = (clientX: number): number => {
    const layout = layoutForHitTest();
    if (!layout) return -1;
    const shift = layout.count === 1 ? 0 : Math.min(layout.widthBar, layout.stride) / 2;
    const bar = Math.floor((clientX - layout.rect.left - shift) / layout.stride + 0.5);
    return clampValue(bar, 0, layout.count - 1);
  };

  const commitPeak = (peakIndex: number, { pulseLane = true }: { pulseLane?: boolean } = {}) => {
    cursorPeakRef.current = clampValue(peakIndex, 0, data.length - 1);
    // Screen-reader truth moves with the cursor, not with React: written
    // imperatively, same contract as the lane highlight. Time units when the
    // media length is known — the cursor IS the seek position the click or
    // keypress committed — percent of the waveform otherwise.
    const aria = ariaForPeak(cursorPeakRef.current, data.length, duration, formatValueText);
    const container = containerRef.current;
    if (container) {
      container.setAttribute('aria-valuenow', aria.now.toFixed(2));
      container.setAttribute('aria-valuetext', aria.text);
    }
    // The commit flash: the instrument acknowledging the input. Handlers
    // trigger it through the shared light — the paint closure owns the decay.
    if (pulseLane) lightRef.current.pulse = 1;
    schedulePaintRef.current();
    onBarClick?.(cursorPeakRef.current);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const layout = layoutForHitTest();
    if (!layout) return;
    // Commit on press, not release: a seek surface answers the finger going
    // down — the scrub-bar contract — because feedback delayed to mouseup
    // reads as lag, not as caution. Same bar-centered zone math as the
    // pointer-move hit test: a press must land on the bar its lane
    // highlighted.
    const bar = barFromClientX(event.clientX);
    if (bar < 0) return;
    // preventDefault keeps the press from selecting surrounding text during
    // a scrub, but it also suppresses the browser's default click-to-focus —
    // so focus is imposed explicitly. A pointer seek that cannot be continued
    // with the arrow keys is a broken transport; preventScroll keeps the
    // focus grab from yanking the page.
    event.preventDefault();
    containerRef.current?.focus({ preventScroll: true });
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
    // Keys are not a gesture: commit immediately, exactly like a click. No
    // pulse — arrow walks fire per keypress and often in rapid repetition,
    // and a flash per step is noise, not acknowledgment.
    commitPeak(next, { pulseLane: false });
  };

  const heightStyle = { height: typeof height === 'number' ? `${height}px` : height, ...style };

  // The canvas is pure paint: aria-hidden and listener-free. Interaction
  // lives on the slider container — one interactive surface, one role.
  const canvas = <canvas ref={canvasRef} aria-hidden='true' className='block h-full w-full' />;

  // Peaks are time-ordered: index 0 is the earliest moment and sits at the
  // physical left edge in every locale. The canvas paints physically, so the
  // dir='ltr' documents intent and guards the hit-test math contract.
  // Two static render paths (never a computed role string): interactive means
  // a focusable slider, passive means a labeled image — with one exception:
  // an EMPTY passive waveform is a flat line, an image of nothing. Sighted
  // users see the flatness and read it as "no peaks"; announcing a labeled
  // image instead would invent content the recording does not have, so the
  // empty baseline leaves the accessibility tree entirely.
  if (!interactive) {
    const empty = data.length === 0;
    return (
      <div
        data-slot='waveform'
        data-empty={empty || undefined}
        ref={containerRef}
        role={empty ? undefined : 'img'}
        aria-label={empty ? undefined : label}
        aria-hidden={empty || undefined}
        className={cn('relative', className)}
        style={heightStyle}
        {...props}
        dir='ltr'
      >
        {canvas}
      </div>
    );
  }

  // Static render and imperative writes share one computation, so a React
  // commit can never phrase the position differently than a keypress did.
  const aria = ariaForPeak(
    Math.max(0, cursorPeakRef.current),
    data.length,
    duration,
    formatValueText
  );

  return (
    <div
      data-slot='waveform'
      data-interactive='true'
      ref={containerRef}
      role='slider'
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={aria.max}
      aria-valuenow={aria.now}
      aria-valuetext={aria.text}
      aria-orientation='horizontal'
      dir='ltr'
      className={cn(
        'relative cursor-pointer rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        className
      )}
      style={heightStyle}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      {...props}
    >
      {canvas}
    </div>
  );
}
