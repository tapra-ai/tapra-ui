import type { CSSProperties, HTMLAttributes, ReactElement } from 'react';

import { cn } from '@/lib/utils';
import { clampValue } from '@/lib/voice-core';

/**
 * The "agent is thinking" shimmer: light passing over text in its reading
 * direction.
 *
 * Design decisions, in the order they matter:
 *
 * - The wave follows contrast, and contrast inverts with the theme. The
 *   default highlight is the theme's foreground — the strongest ink the
 *   palette owns. In dark mode that is the paper-white end of the scale
 *   and the wave reads as light passing over the text; in light mode it
 *   is full ink and the wave reads as the text being set — letterforms
 *   momentarily committed, traveling with the reading direction the way
 *   writing does. Every alternative was measured and rejected: a wave
 *   lifting toward white in light mode reads as erasure (matte ink has no
 *   specular surface — glare is physically impossible on it, the lit
 *   glyphs sink below the page's own lightness and the text looks like it
 *   is fading away), and a wave darkening in dark mode reads as shadow.
 *   One mechanism, no mode detection, no media queries: the token pairing
 *   carries the inversion. Consumers passing shimmerColor get their exact
 *   color; only the default derives.
 *
 * - CSS owns the motion, JS never enters the frame loop. The sweep is a
 *   background-position keyframe animation driven entirely by the
 *   browser's animation machinery: zero JavaScript per frame, zero React
 *   re-renders, and nothing to interrupt when React commits. (ElevenLabs'
 *   version drives the same property through Motion's rAF — same visual,
 *   strictly worse under load, plus a hard dependency.)
 *
 * - Speed is constant because light is constant. The pass runs linear:
 *   a light front does not accelerate, and any easing inside a seamless
 *   loop would read as the band stumbling at the seam. The swell and fade
 *   live in the lobe's intensity curve, not in its velocity — that is
 *   where the softness belongs. What the rhythm carries is the dwell: the
 *   lobe spends 30% of every pass fully outside the element (15% entering,
 *   15% leaving), so the line breathes wave — rest — wave with a measured
 *   pause between passes. Too fast reads as alarm; too slow reads as
 *   broken — the default period puts roughly two thirds of the cycle in
 *   the crossing itself, calm and continuous.
 *
 * - Progressive enhancement, never a gate. The text renders in its solid
 *   base color first; the sweep exists only inside `@supports (background-
 *   clip: text)`. There is no opacity-0 start and no hydration wait — a
 *   screen reader, a scraper, a pre-hydration paint or a reduced-motion
 *   user all see readable text. (ElevenLabs starts at opacity 0 and fades
 *   in: a failed or delayed script renders nothing at all.)
 *
 * - Direction is resolved per text, not per page. The element carries
 *   dir='auto', so its own first strong character decides the base
 *   direction, and `:dir()` swaps in the mirrored keyframes: the shine
 *   always travels WITH the reading direction — left-to-right for Latin,
 *   right-to-left for Arabic — even inside a page of the opposite
 *   direction. In browsers too old for `:dir()` (pre-2024) an ancestor
 *   [dir='rtl'] fallback still flips the sweep, and `:dir()` wins over it
 *   by specificity wherever both match, so modern browsers never inherit
 *   a wrong direction from the page chrome.
 *
 * - The band is a tightened cosine lobe, not a triangle. A seven-stop
 *   color-mix ramp approximates a raised-cosine intensity curve taken to
 *   the power 1.3 — the core stays hot while the halo falls off sooner,
 *   so the light reads as a glossy sheen with a definite center rather
 *   than a wide smear. The lobe is centered at 25% of the background tile
 *   — dead center of the first half — so the rest state (positions 100%
 *   and -100%) carries no lobe inside the element at any spread up to 3.
 *
 * - The tile is exactly 200% of the element width with one lobe per tile.
 *   Animating background-position from 100% to -100% moves the image by
 *   precisely one tile, so the first and last frames are identical: an
 *   infinite loop with no seam, and a single pass (repeat={false}) that
 *   parks on clean solid text. Proportional geometry also means the band
 *   scales with the text's rendered width — not its character count —
 *   so long texts and huge display headings both read correctly.
 *
 * - The dead air at the start of the first pass is skipped with a negative
 *   animation-delay computed from duration and spread: the shine enters
 *   the moment the text appears instead of leaving the reader staring at
 *   static "thinking" text. Infinite loops keep their natural breathing
 *   pause between sweeps — that pause is part of the rhythm, and its
 *   length is the same after every pass because the loop is seamless.
 *
 * - prefers-reduced-motion renders flat, solid, uncommitted ink — the same
 *   muted color the sweep rests in. A frozen light band at any position
 *   reads as a rendering artifact, and the muting itself is what carries
 *   "this text is tentative" without motion: animated and static states
 *   are one continuous voice, and the consumer's trailing ellipsis stays
 *   the typographic in-progress marker it always was.
 *
 * - One element, all lines. The span is inline-block: multi-line text
 *   wraps inside it and the wave crosses every line in the same instant —
 *   one coherent light front crossing the whole surface rather than
 *   per-line swimmers. A diagonal or per-line cascade would lie about
 *   what the light is: the text is one surface being read, not a stack
 *   of independent scans.
 *
 * The stylesheet ships inside the component because a copy-paste registry
 * cannot rely on the user's global CSS. React 19 hoists the tag by its
 * href and dedupes it: a page full of shimmer instances pays for the
 * stylesheet exactly once. Keyframes are global and identical-redefinition
 * is idempotent, so even without hoisting nothing conflicts.
 */

export interface ShimmeringTextProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children'> {
  /** The text to shimmer. */
  text: string;
  /** Sweep duration in seconds. 0.3-20, default 2.4. */
  duration?: number;
  /** Delay before the first sweep in seconds, on top of the dead-air skip. 0-10, default 0. */
  delay?: number;
  /** Repeat the sweep forever. Default true; false plays exactly one pass. */
  repeat?: boolean;
  /**
   * Band width multiplier. 0.25 (a sharp scan line) to 3 (a broad wash),
   * default 1 — a soft sheen about a third of the text width.
   */
  spread?: number;
  /** Base text color. Overrides the --shimmer-base-color CSS variable (default var(--muted-foreground)). */
  color?: string;
  /**
   * Highlight color. Overrides the --shimmer-color CSS variable (default: the base
   * color lifted toward white — a specular gloss, lighter than the base in every theme).
   */
  shimmerColor?: string;
}

/* ------------------------------------------------------------------------ */
/* Gradient geometry                                                         */
/* ------------------------------------------------------------------------ */

/** Tile-relative position of the lobe center: dead center of the first half. */
const LOBE_CENTER = 25;
/** Half-width of the lobe at spread 1, in tile percent. The full width is
 *  20% of the tile = 40% of the element width, of which the cosine taper
 *  makes only the core read as bright. */
const LOBE_HALF_WIDTH = 10;
/**
 * Raised-cosine intensity I(x) = ((1 + cos(pi·x)) / 2)^1.3 sampled on (0, 1),
 * x = distance from the lobe center in half-widths — with the two ±1/6
 * interior stops lifted toward the peak. The 1.3 power tightens the lobe
 * (the halo falls sooner than a plain cosine) and the lifted inner pair
 * gives the core a measurable width: a hot center that survives several
 * consecutive glyphs instead of a single-pixel column at the peak. That
 * plateau is what makes the band read as a sheen with a definite center
 * rather than a soft smear. The 0.04 floor keeps the lowest stop off
 * exact-zero so adjacent stops never collapse onto each other at extreme
 * spreads; visually it is the base color.
 */
const COSINE_STOPS: ReadonlyArray<{ offset: number; intensity: number }> = [
  { offset: -1, intensity: 0.04 },
  { offset: -2 / 3, intensity: 0.17 },
  { offset: -1 / 3, intensity: 0.69 },
  { offset: -1 / 6, intensity: 0.95 },
  { offset: 0, intensity: 1 },
  { offset: 1 / 6, intensity: 0.95 },
  { offset: 1 / 3, intensity: 0.69 },
  { offset: 2 / 3, intensity: 0.17 },
  { offset: 1, intensity: 0.04 }
];

/**
 * The highlight reference used inside the gradient. Unoverridden, it is the
 * theme's foreground: the strongest ink the palette owns. The direction of
 * the luminance wave follows contrast potential, which is opposite in the
 * two modes and correct in both — in dark mode the foreground is the paper-
 * white end of the scale and the wave reads as light passing over the text;
 * in light mode it is full ink and the wave reads as the text being set,
 * letterforms momentarily committed, traveling with the reading direction
 * the way writing does. The alternatives were measured and rejected: a wave
 * lifting toward white in light mode reads as erasure (matte ink has no
 * specular surface — glare is physically impossible on it), and a wave
 * darkening in dark mode reads as shadow. One mechanism, no mode detection,
 * no media queries: the token pairing carries the inversion. Consumers
 * passing --shimmer-color (or the shimmerColor prop) replace the whole
 * reference with their exact color.
 */
const HIGHLIGHT_REF = 'var(--shimmer-color, var(--foreground))';

function formatPosition(value: number): string {
  return `${Math.round(value * 100) / 100}%`;
}

function formatPercent(value: number): string {
  return `${Math.round(value)}%`;
}

/**
 * The shimmer image as one linear-gradient over the 200%-wide tile. All
 * positions are plain precomputed percentages — no calc() — so the image is
 * valid in every browser that understands background-clip: text, and the
 * spread prop only moves stops, never invalidates the declaration. Colors
 * inside are var() references resolved at computed-value time, so a theme
 * flip needs no re-render; color-mix carries the intensity ramp. Browsers
 * without color-mix (pre-2023) skip this declaration entirely and the
 * static triangle fallback in the stylesheet takes over.
 */
function buildShimmerGradient(spread: number): string {
  const halfWidth = LOBE_HALF_WIDTH * spread;
  const parts: string[] = [
    `var(--shimmer-base-color, var(--muted-foreground)) 0%`,
    `var(--shimmer-base-color, var(--muted-foreground)) ${formatPosition(LOBE_CENTER - halfWidth)}`
  ];
  for (const { offset, intensity } of COSINE_STOPS) {
    const position = formatPosition(LOBE_CENTER + offset * halfWidth);
    if (intensity >= 1) {
      parts.push(`${HIGHLIGHT_REF} ${position}`);
    } else {
      const percent = formatPercent(intensity * 100);
      parts.push(
        `color-mix(in oklab, ${HIGHLIGHT_REF} ${percent}, var(--shimmer-base-color, var(--muted-foreground))) ${position}`
      );
    }
  }
  parts.push(
    `var(--shimmer-base-color, var(--muted-foreground)) ${formatPosition(LOBE_CENTER + halfWidth)}`,
    `var(--shimmer-base-color, var(--muted-foreground)) 100%`
  );
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/* ------------------------------------------------------------------------ */
/* Component stylesheet                                                      */
/* ------------------------------------------------------------------------ */

/**
 * Static geometry and behavior; per-instance numbers (duration, spread,
 * lobe positions) arrive as custom properties. Cascade notes: the color-mix
 * declaration comes FIRST and the triangle fallback second inside
 * `@supports not (color: color-mix(...))` — a later same-specificity valid
 * declaration wins, so old browsers fall back cleanly, and because the
 * fallback ignores --shimmer-image it is immune to invalid-at-computed-
 * value-time. The :dir() direction rules carry higher specificity than the
 * [dir='rtl'] fallback, so a Latin fragment inside an RTL page never
 * inherits the page's direction in browsers that know :dir().
 */
const SHIMMER_CSS = `
@keyframes tapra-shimmer {
  from { background-position: 100% 0; }
  to { background-position: -100% 0; }
}
@keyframes tapra-shimmer-rtl {
  from { background-position: -100% 0; }
  to { background-position: 100% 0; }
}
[data-slot='shimmering-text'] {
  color: var(--shimmer-base-color, var(--muted-foreground));
  overflow-wrap: break-word;
}
@supports ((background-clip: text) or (-webkit-background-clip: text)) {
  [data-slot='shimmering-text'] {
    background-image: var(--shimmer-image);
    background-size: 200% 100%;
    background-position: 100% 0;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    -webkit-text-fill-color: transparent;
    animation: tapra-shimmer var(--shimmer-duration, 2s) linear infinite;
    animation-delay: var(--shimmer-delay, 0s);
  }
  @supports not (color: color-mix(in oklab, red 50%, blue)) {
    [data-slot='shimmering-text'] {
      background-image: linear-gradient(90deg,
        var(--shimmer-base-color, var(--muted-foreground)) 0%,
        var(--shimmer-base-color, var(--muted-foreground)) 20%,
        var(--shimmer-color, var(--foreground)) 25%,
        var(--shimmer-base-color, var(--muted-foreground)) 30%,
        var(--shimmer-base-color, var(--muted-foreground)) 100%);
    }
  }
  [data-slot='shimmering-text'][data-repeat='false'] {
    animation-iteration-count: 1;
    animation-fill-mode: both;
  }
  @supports not (selector(:dir(rtl))) {
    :where([dir='rtl']) [data-slot='shimmering-text'],
    [data-slot='shimmering-text']:where([dir='rtl']) {
      animation-name: tapra-shimmer-rtl;
    }
  }
  [data-slot='shimmering-text']:dir(rtl) {
    animation-name: tapra-shimmer-rtl;
  }
  [data-slot='shimmering-text']:dir(ltr) {
    animation-name: tapra-shimmer;
  }
  /* Reduced motion is flat, solid, uncommitted ink — and that is the
   * composed state, not a degraded one. Every spatial alternative was
   * measured and rejected: a frozen centered sheen reads as a rendering
   * artifact (a bright stripe bisecting words), a vertical top-light
   * gradient washes Arabic diacritics into illegibility, and a uniform
   * lighter fill reads as disabled or placeholder text. What motion
   * carried — this text is tentative, not committed — survives statically
   * through the muted ink channel itself: the rest color of the sweep is
   * the same muted foreground, so the animated and static states are one
   * continuous voice, and the trailing ellipsis in the copy (the
   * consumer's composition) is the typographic in-progress marker. */
  @media (prefers-reduced-motion: reduce) {
    [data-slot='shimmering-text'] {
      animation: none;
      background-image: none;
      color: var(--shimmer-base-color, var(--muted-foreground));
      -webkit-text-fill-color: var(--shimmer-base-color, var(--muted-foreground));
    }
  }
  /* Print drops background images (print-color-adjust: economy is the
   * default), which leaves the transparent fill painting nothing at all —
   * the text would vanish from every printed conversation. Fall back to
   * solid base-color text: paper has no light, so honest print ink is
   * flat. */
  @media print {
    [data-slot='shimmering-text'] {
      animation: none;
      background-image: none;
      color: var(--shimmer-base-color, var(--muted-foreground));
      -webkit-text-fill-color: var(--shimmer-base-color, var(--muted-foreground));
    }
  }
  /* Forced colors: the system palette owns the page, custom colors are
   * noise, and -webkit-text-fill-color: transparent is not consistently
   * overridden across engines — a transparent fill over a stripped
   * background renders invisible text. CanvasText is the only correct
   * ink. */
  @media (forced-colors: active) {
    [data-slot='shimmering-text'] {
      animation: none;
      background-image: none;
      color: CanvasText;
      -webkit-text-fill-color: CanvasText;
    }
  }
}
`;

export function ShimmeringText({
  text,
  duration = 2.4,
  delay = 0,
  repeat = true,
  spread = 1,
  color,
  shimmerColor,
  className,
  style,
  ...props
}: ShimmeringTextProps): ReactElement {
  const seconds = clampValue(duration, 0.3, 20);
  const extraDelay = clampValue(delay, 0, 10);
  const band = clampValue(spread, 0.25, 3);

  /**
   * The first moment the lobe edge touches the text, as a fraction of one
   * pass. One background-position unit moves the tile by 1% of the element
   * width (the lobe starts 50% of an element width outside the text and
   * must travel 50 - 20·spread of those percent before its edge arrives),
   * so the geometric dead air is (50 - 20·spread)/200 of the pass — wider
   * bands waste less. The skip below is 1.6 times that: skipping exactly
   * the dead air would park the lobe edge at zero intensity on frame zero,
   * which reads as static text for a beat — the extra 60% puts the swell
   * a fifth of the way into the text on the very first painted frame, so
   * a thinking state is visibly lit the instant it appears. Subsequent
   * passes are unaffected: the loop restarts from the keyframes, not from
   * the delay.
   */
  const deadAir = Math.max(0, (50 - 20 * band) / 200);
  const initialDelay = extraDelay - deadAir * seconds * 1.6;

  return (
    <>
      <style href='tapra-shimmering-text' precedence='tapra-registry'>
        {SHIMMER_CSS}
      </style>
      <span
        data-slot='shimmering-text'
        data-repeat={repeat ? 'true' : 'false'}
        dir='auto'
        className={cn('inline-block', className)}
        style={
          {
            '--shimmer-duration': `${seconds}s`,
            '--shimmer-delay': `${Math.round(initialDelay * 1000) / 1000}s`,
            '--shimmer-image': buildShimmerGradient(band),
            ...(color ? { '--shimmer-base-color': color } : {}),
            ...(shimmerColor ? { '--shimmer-color': shimmerColor } : {}),
            ...style
          } as CSSProperties
        }
        {...props}
      >
        {text}
      </span>
    </>
  );
}
