'use client';

import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';

/* useLayoutEffect on the client, useEffect during SSR — the isomorphic
   pattern: the class writes must land before first paint (a visible-then-
   hidden flash is exactly what this component exists to prevent), and the
   server never runs either. */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * The scroll reveal: a section enters ONCE, as it first crosses into view —
   a short rise out of a slight blur, the same physical gesture the hero
   opens with, quieter. Never replays: an entrance twice is noise.
 *
 * Zero React state: the mechanism is imperative class writes through an
   IntersectionObserver — the observer is the only thing that ever touches
   the element, it disconnects at the first crossing, and React never
   re-renders for it. Three honest states:
 *
 * - Reduced motion: the observer is never created; the element renders in
 *   its final composition from the start. Static is the designed state.
 * - Already in view at hydration (deep link, short page): never hidden at
 *   all — a reveal for content the reader is already looking at is a glitch.
 * - Below the fold: hidden before paint, revealed once at the crossing,
 *   never again.
 */
export function Reveal({
  children,
  className,
  delay = 0,
  as: Tag = 'div'
}: {
  children: ReactNode;
  className?: string;
  /** Stagger offset in ms, for compositions that walk in pieces. */
  delay?: number;
  as?: 'div' | 'li' | 'span';
}) {
  const ref = useRef<HTMLElement | null>(null);

  useIsomorphicLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    /* In view already: no entrance, no observer — the content stays exactly
       where the reader found it. */
    if (el.getBoundingClientRect().top < window.innerHeight * 0.86) return;
    if (delay) el.style.setProperty('--reveal-delay', `${delay}ms`);
    el.classList.add('reveal-pre');
    /* Force the pre-state to commit before the observer can fire: without
       the reflow, a fast scroll could land the reveal inside the same
       frame as the hide and the browser would coalesce them into nothing. */
    void el.offsetHeight;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          observer.disconnect();
          el.classList.add('reveal-entered');
          /* Once the entrance lands, the classes leave entirely: a lingering
             transform is a permanent compositing layer and a containing-block
             side effect the rest of the page never asked for. transitionend
             fires per-property — the filter is always the slowest of the
             three at equal durations only by accident, so the timer is the
             honest trigger, not the event: duration + stagger + slack. */
          window.setTimeout(() => {
            el.classList.remove('reveal-pre', 'reveal-entered');
            el.style.removeProperty('--reveal-delay');
          }, 440 + delay + 120);
        }
      },
      /* The trigger line sits above the viewport floor: the entrance
         begins while the element is still arriving, not after it has
         landed — a reveal that starts when the element is already half-read
         is worse than none. */
      { rootMargin: '0px 0px -14% 0px', threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [delay]);

  /* The server render and every static consumer get the plain element:
     the pre-state exists only between hydration and the first crossing.
     The rules live once in globals.css — not per-instance — because this
     mechanism is chrome law, not a per-element choice. */
  return (
    <Tag ref={ref as never} className={className}>
      {children}
    </Tag>
  );
}
