'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * Studio chrome primitives — the mechanisms that cannot live in utility
 * classes: eased scroll-fade masks, the grid-rows fold, ledger hairlines.
 * Carried as one scoped stylesheet plus hooks, exactly the pattern the
 * shipped `response` component uses for streamdown chrome.
 */

/**
 * Scroll fades as information, not decoration — the libraries.dev contract
 * (`useScrollFade`): an edge fades ONLY when content continues past it, so
 * the fade is a scrollbar substitute that never lies. Vertical edition for
 * the studio's control scrollbox. data-fade = none | top | bottom | both,
 * re-computed on scroll, resize and content change; a 2px slack absorbs
 * sub-pixel scroll heights.
 */
export function useScrollFadeVertical<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const update = () => {
      const more = box.scrollHeight - box.clientHeight - box.scrollTop > 2;
      const before = box.scrollTop > 2;
      box.setAttribute(
        'data-fade',
        more && before ? 'both' : more ? 'bottom' : before ? 'top' : 'none'
      );
    };
    update();
    box.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(box);
    /* Content can change without the box resizing (a group folding inside):
       observe children too, cheaply — one observer for the subtree. */
    const mo = new MutationObserver(update);
    mo.observe(box, { childList: true, subtree: true, attributes: false });
    return () => {
      box.removeEventListener('scroll', update);
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  return ref;
}

/**
 * The collapsible control group — the libraries.dev PgGroup mechanism,
 * rectangular: the title row IS the toggle (a full-width transparent button
 * carrying the chevron), the body folds by animating grid-template-rows
 * 1fr↔0fr plus opacity on the 250ms canonical ease, and a folded body goes
 * `inert` so tab order and the accessibility tree leave with the pixels.
 * Chevron-hover brightens the title — their cross-element hint, encoded in
 * the stylesheet below (:has).
 *
 * Full-bleed ledger hairlines: every group draws its top rule bleeding past
 * the panel padding, so sections read as full-width ledger rows — the panel
 * carries the visual rhythm of a ledger, not a stack of cards.
 */
export function ControlGroup({
  label,
  count,
  defaultOpen = false,
  dirtyCount = 0,
  children,
  onRevertAll
}: {
  label: string;
  count?: number;
  defaultOpen?: boolean;
  /** Diverged controls inside this group — the summary dot row. */
  dirtyCount?: number;
  onRevertAll?: () => void;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bodyRef.current?.toggleAttribute('inert', !open);
  }, [open]);

  return (
    <div className='studio-group' data-collapsed={open ? undefined : ''} data-slot='studio-group'>
      {/* The ledger rule — full-bleed, drawn by the stylesheet. */}
      <div className='flex items-center gap-1.5 py-0.5'>
        <button
          type='button'
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className='studio-group-toggle focus-visible:ring-ring/50 group/toggle flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-start select-none focus-visible:ring-2 focus-visible:outline-none'
        >
          <ChevronDown
            aria-hidden='true'
            className={cn(
              'text-muted-foreground size-3 shrink-0 transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none rtl:-scale-x-100',
              !open && '-rotate-90'
            )}
          />
          <span className='studio-group-title text-muted-foreground/80 truncate font-mono text-[10px] tracking-[0.12em] uppercase transition-colors duration-150'>
            {label}
          </span>
          {count !== undefined && (
            <span className='text-muted-foreground/50 font-mono text-[9px]' aria-hidden='true'>
              {count}
            </span>
          )}
        </button>
        {/* The group's dirty summary: a dot per diverged control, cap 5 —
            click reverts the whole group. A SIBLING of the toggle — nested
            buttons are invalid HTML and browsers repair them unpredictably.
            Only ever visible when dirty. */}
        {dirtyCount > 0 && onRevertAll && (
          <button
            type='button'
            aria-label={`Revert ${dirtyCount} change${dirtyCount === 1 ? '' : 's'} in ${label}`}
            data-slot='studio-group-dirty'
            onClick={onRevertAll}
            className='focus-visible:ring-ring/50 ms-auto flex shrink-0 cursor-pointer items-center gap-0.5 px-1 py-0.5 focus-visible:ring-2 focus-visible:outline-none'
          >
            {Array.from({ length: Math.min(5, dirtyCount) }).map((_, index) => (
              <span key={index} className='bg-primary size-1' aria-hidden='true' />
            ))}
          </button>
        )}
      </div>
      <div ref={bodyRef} className='studio-group-body'>
        <div className='studio-group-inner'>{children}</div>
      </div>
    </div>
  );
}

/**
 * The chrome stylesheet — mechanisms utilities cannot express. Every rule
 * is justified where it lives. Scoped under [data-slot='studio-root'] so
 * nothing here reaches a shipped component or a docs page.
 */
export function StudioChromeStyles() {
  return (
    <style>{`
/* — Scroll fades as information. The mask is a four-stop approximation of
     an ease rather than a straight line: a linear fade dies away too late
     and reads as a grey band laid over legible content — libraries.dev's
     reasoning, adopted verbatim because it is correct. The transparent end
     reserve leaves room where overlay chrome (the sheet's close affordance)
     would otherwise sit over half-faded text. — */
[data-slot='studio-controls-scroll'] {
  --studio-fade: 52px;
  mask-repeat: no-repeat;
  mask-position: center;
  mask-size: 100% 100%;
}
[data-slot='studio-controls-scroll'][data-fade='bottom'] {
  mask-image: linear-gradient(
    to bottom,
    #000 calc(100% - var(--studio-fade)),
    rgba(0, 0, 0, 0.86) calc(100% - var(--studio-fade) * 0.62),
    rgba(0, 0, 0, 0.46) calc(100% - var(--studio-fade) * 0.3),
    rgba(0, 0, 0, 0.14) calc(100% - var(--studio-fade) * 0.12),
    transparent 100%
  );
}
[data-slot='studio-controls-scroll'][data-fade='top'] {
  mask-image: linear-gradient(
    to top,
    #000 calc(100% - var(--studio-fade)),
    rgba(0, 0, 0, 0.86) calc(100% - var(--studio-fade) * 0.62),
    rgba(0, 0, 0, 0.46) calc(100% - var(--studio-fade) * 0.3),
    rgba(0, 0, 0, 0.14) calc(100% - var(--studio-fade) * 0.12),
    transparent 100%
  );
}
[data-slot='studio-controls-scroll'][data-fade='both'] {
  mask-image: linear-gradient(
    to bottom,
    transparent 0,
    rgba(0, 0, 0, 0.14) calc(var(--studio-fade) * 0.12),
    rgba(0, 0, 0, 0.46) calc(var(--studio-fade) * 0.3),
    rgba(0, 0, 0, 0.86) calc(var(--studio-fade) * 0.62),
    #000 var(--studio-fade),
    #000 calc(100% - var(--studio-fade)),
    rgba(0, 0, 0, 0.86) calc(100% - var(--studio-fade) * 0.62),
    rgba(0, 0, 0, 0.46) calc(100% - var(--studio-fade) * 0.3),
    rgba(0, 0, 0, 0.14) calc(100% - var(--studio-fade) * 0.12),
    transparent 100%
  );
}

/* — The group fold: grid-template-rows 1fr↔0fr plus opacity, 250ms on the
     canonical ease — the one fold mechanism that needs no height measuring
     and never jumps. The inner keeps a minimum-height zero + overflow clip;
     its bottom padding is clipped INSIDE the fold so a folded body is truly
     zero tall. Reduced motion snaps the fold instantly. — */
.studio-group-body {
  display: grid;
  grid-template-rows: 1fr;
  transition:
    grid-template-rows 250ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 200ms ease-in-out;
}
.studio-group[data-collapsed] .studio-group-body {
  grid-template-rows: 0fr;
  opacity: 0;
}
.studio-group-inner {
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 8px;
  padding-bottom: 4px;
}
@media (prefers-reduced-motion: reduce) {
  .studio-group-body {
    transition: none;
  }
}

/* — Chevron-hover brightens the title: the cross-element hint most
     implementations miss, theirs included as a documented detail. Pure
     :has — no JS. — */
.studio-group:has(.studio-group-toggle:hover) .studio-group-title {
  color: var(--foreground);
}

/* — Ledger hairlines: each group draws its top rule bleeding 12px past the
     panel padding both sides, so sections read as full-width ledger rows.
     The first group's rule is redundant against the panel head and drops. — */
.studio-group {
  position: relative;
}
.studio-group::before {
  content: '';
  position: absolute;
  top: 0;
  left: -12px;
  right: -12px;
  height: 1px;
  background: var(--border);
  opacity: 0.7;
}
.studio-group:first-child::before {
  display: none;
}

/* — Motion judging, the CSS half. The canvas half runs through the
     matchMedia virtualization (motion-pref.ts); what remains is authored
     CSS motion inside the scope. reduced snaps every transition and
     animation instantly, mirroring the OS contract; freeze does the same
     AND pauses running animations where they stand — the static-frame
     judgment. play cannot un-snap the OS reduce media query (environment
     truth, not DOM state) — the mismatch is documented in the toggle's
     own copy, and authored CSS inside the wall is rare because the
     library reacts to reduced motion in JS. — */
[data-slot='studio-preview-scope'][data-motion='reduced'] *,
[data-slot='studio-preview-scope'][data-motion='reduced'] *::before,
[data-slot='studio-preview-scope'][data-motion='reduced'] *::after {
  transition-duration: 0.01ms !important;
  transition-delay: 0ms !important;
  animation-duration: 0.01ms !important;
  animation-iteration-count: 1 !important;
}
[data-slot='studio-preview-scope'][data-motion='freeze'] *,
[data-slot='studio-preview-scope'][data-motion='freeze'] *::before,
[data-slot='studio-preview-scope'][data-motion='freeze'] *::after {
  transition-duration: 0.01ms !important;
  transition-delay: 0ms !important;
  animation-duration: 0.01ms !important;
  animation-play-state: paused !important;
}
`}</style>
  );
}
