import type { CSSProperties, HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clampValue } from '@/lib/voice-core';

/**
 * The "agent is thinking" shimmer: a light sweep traveling across text in its
 * reading direction.
 *
 * Why a `<style>` tag ships inside the component: a copy-paste registry cannot
 * rely on the user's global CSS — the moment this file is pasted into a stock
 * shadcn project it must already shimmer. Keyframes are global by nature and
 * redefining an identical `@keyframes` is idempotent and harmless, so every
 * instance emitting the same block costs nothing and removes the install step.
 *
 * Progressive enhancement, never a gate: the text renders in its solid base
 * color first, and the sweep exists only inside `@supports (background-clip:
 * text)`. There is no opacity-0 start, no hydration wait — a screen reader, a
 * scraper or a pre-hydration paint all see the plain text.
 *
 * The sweep is a physical left-to-right motion because reading order is
 * physical: in RTL contexts the keyframes flip, so the shine always travels
 * WITH the reading direction rather than against it. prefers-reduced-motion
 * removes the sweep entirely and leaves solid text.
 */

export interface ShimmeringTextProps extends HTMLAttributes<HTMLSpanElement> {
  /** The text to shimmer. */
  text: string;
  /** Sweep duration in seconds. 0.3-20, default 2. */
  duration?: number;
  /** Repeat the sweep forever. Default true; false plays exactly one pass. */
  repeat?: boolean;
  /** Base text color. Overrides the --shimmer-base-color CSS variable (default var(--muted-foreground)). */
  color?: string;
  /** Highlight color. Overrides the --shimmer-color CSS variable (default var(--foreground)). */
  shimmerColor?: string;
}

/**
 * The gradient geometry, decoded: the background image is twice the element
 * width with the highlight band placed in the FIRST half. The animation runs
 * the position exactly one tile (100% → -100%), so start and end frames are
 * visually identical — a seamless infinite loop, and a clean solid-color rest
 * state for single-pass runs at both ends. LTR keyframes move features
 * rightward (with the reading direction); RTL reverses them.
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
}
@supports ((background-clip: text) or (-webkit-background-clip: text)) {
  [data-slot='shimmering-text'] {
    background-image: linear-gradient(90deg,
      var(--shimmer-base-color, var(--muted-foreground)) 0%,
      var(--shimmer-base-color, var(--muted-foreground)) 20%,
      var(--shimmer-color, var(--foreground)) 25%,
      var(--shimmer-base-color, var(--muted-foreground)) 30%,
      var(--shimmer-base-color, var(--muted-foreground)) 100%);
    background-size: 200% 100%;
    background-position: 100% 0;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    -webkit-text-fill-color: transparent;
    animation: tapra-shimmer var(--shimmer-duration, 2s) linear infinite;
  }
  [data-slot='shimmering-text'][data-repeat='false'] {
    animation-iteration-count: 1;
    animation-fill-mode: both;
  }
  :where([dir='rtl']) [data-slot='shimmering-text'],
  [data-slot='shimmering-text']:where([dir='rtl']),
  [data-slot='shimmering-text']:dir(rtl) {
    animation-name: tapra-shimmer-rtl;
  }
  @media (prefers-reduced-motion: reduce) {
    [data-slot='shimmering-text'] {
      animation: none;
      background-image: none;
      color: var(--shimmer-base-color, var(--muted-foreground));
      -webkit-text-fill-color: var(--shimmer-base-color, var(--muted-foreground));
    }
  }
}
`;

export function ShimmeringText({
  text,
  duration = 2,
  repeat = true,
  color,
  shimmerColor,
  className,
  style,
  ...props
}: ShimmeringTextProps) {
  const seconds = clampValue(Number.isNaN(duration) ? 2 : duration, 0.3, 20);

  return (
    <>
      <style>{SHIMMER_CSS}</style>
      <span
        data-slot='shimmering-text'
        data-repeat={repeat ? undefined : 'false'}
        dir='auto'
        className={cn('inline-block', className)}
        style={
          {
            '--shimmer-duration': `${seconds}s`,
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
