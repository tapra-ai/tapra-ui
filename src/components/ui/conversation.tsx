'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { useStableCallback } from '@/hooks/use-stable-callback';

/**
 * The streaming chat container with smart follow — implemented in-file because
 * a copy-paste registry cannot ship a runtime dependency on a stick-to-bottom
 * package (and the dominant ones get RTL and reduced-motion wrong anyway).
 *
 * The follow contract, exact:
 * - While the user is AT the bottom, new content (streamed tokens, new
 *   messages, resized media) snaps the scroll position to the end. Snapping
 *   is instant — a smooth scroll that restarts 10 times per second during
 *   token streaming is perpetual motion sickness, not polish.
 * - Scrolling UP (wheel-up, PageUp/ArrowUp/Home, upward touch drag, scrollbar
 *   drag) breaks follow: the user is reading history and the view must not
 *   move under them. Break detection is GESTURE-level, never scroll-direction
 *   inference: the container's own programmatic snaps interleave with user
 *   scrolls in coalesced event delivery and cannot be told apart by
 *   direction, but they never produce input gestures — so intent is read
 *   where intent exists. The one softening: touch intent is scroll-proven
 *   (a downward finger drag breaks only once the view actually moves up),
 *   because finger wobble during what the user means as a tap crosses any
 *   fixed pixel threshold without ever scrolling anything — a tap must
 *   never kill the stream underneath the user's finger.
 * - Escape is latched: one upward gesture means the user is reading, and
 *   re-engaging just because a stream token nudged them back inside the
 *   near-bottom zone would yank the view away from the text they chose.
 *   The latch clears on downward movement while follow is broken (safe
 *   direction inference: nothing programmatic scrolls down in that state),
 *   and follow resumes once the user is back within ~100px of the end.
 * - `scrollToBottom` (the jump button) uses smooth scrolling unless
 *   prefers-reduced-motion — it is a discrete user command, where motion
 *   orients rather than nauseates. While the jump is in flight, growth
 *   re-issues the smooth scroll instead of instant-snapping, so the landing
 *   isn't amputated mid-animation by the next token.
 * - An active text selection inside the scroller suppresses all snapping:
 *   yanking the view out from under a selection collapses it.
 *
 * All state transitions are discrete events; the observers write no React
 * state per frame — there is no frame loop at all.
 */

const NEAR_BOTTOM_PX = 100;

/** SSR-safe layout effect: the mount snap must land before first paint. */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** True when the keydown target is text-editing — arrows/Home belong to the
    field, not to the scroll container. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  );
}

/** True when the current selection touches the scroller's content. Snapping
    mid-selection collapses it, so growth must wait. */
function selectionIntersects(scroller: HTMLElement): boolean {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return false;
  const { anchorNode, focusNode } = selection;
  return (
    (!!anchorNode && scroller.contains(anchorNode)) || (!!focusNode && scroller.contains(focusNode))
  );
}

/**
 * The nearest vertically scrollable ancestor of the event target that can
 * actually consume an upward wheel, stopping at the conversation scroller.
 * Nested scrollers (code blocks, pinned headers) eat wheel events before the
 * conversation does — breaking follow for a scroll the conversation never
 * performed would be wrong. Scroll chaining handles the rest: an inner
 * scroller already at its top passes the wheel through, so the gesture IS
 * the conversation's.
 */
function innerScrollableConsumingWheel(
  target: EventTarget | null,
  scroller: HTMLElement
): HTMLElement | null {
  let element = target instanceof HTMLElement ? target : null;
  while (element && element !== scroller) {
    if (element.scrollHeight > element.clientHeight && element.scrollTop > 0) {
      const overflowY = getComputedStyle(element).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') return element;
    }
    element = element.parentElement;
  }
  return null;
}

/**
 * The colocated stylesheet — the one mechanism utilities cannot express:
 * edge fades that are honest about scroll position.
 *
 * SCROLL FADES AS INFORMATION. An edge fades ONLY while content continues
 * past it: the fade is a scrollbar substitute that never lies. The mask is
 * a four-stop approximation of an ease rather than a straight line — a
 * linear ramp dies away too late and reads as a grey band laid over legible
 * text. The structure NEVER changes: one gradient carries both ends, driven
 * by two @property-registered lengths, so state transitions INTERPOLATE —
 * the fade arrives and leaves as a 180ms/240ms asymmetric pair on the
 * canonical ease instead of snapping in and out of existence. (Appear is
 * the fast answer — content continues, the scroll surface says so at once;
 * disappear is the slow settle, because reaching an edge is a resolution,
 * not a command.) Stops collapse harmlessly at 0px — at a degenerate length
 * the whole ramp ties at one position and the final opaque stop wins,
 * which is exactly the unfaded state.
 *
 * Engine notes:
 * - @property registration is what makes the lengths animatable; in a
 *   browser without it the fades still render, they just swap instantly.
 * - The state is data (data-fade on the scroller); CSS does all the
 *   reacting. JavaScript never touches a style or a pixel here.
 * - The mask also dims the gutter scrollbar at the extremes — correct,
 *   because the scrollbar's dead zones are exactly where the fade lives.
 * - Reduced motion kills the interpolation but not the mask: the fade is
 *   positional information, not decoration — it stays, static.
 * - 32px, not the studio panel's 52px: chat rows are short and a deep ramp
 *   would eat a full bubble edge. 32px reads as "content continues" without
 *   ever lying over more than the first line of a row.
 */
const CONVERSATION_CSS = `
@property --conversation-fade-top {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
@property --conversation-fade-bottom {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
[data-slot='conversation-scroller'] {
  --conversation-fade-top: 0px;
  --conversation-fade-bottom: 0px;
  mask-image:
    linear-gradient(
      to bottom,
      transparent 0px,
      rgba(0, 0, 0, 0.14) calc(var(--conversation-fade-top) * 0.12),
      rgba(0, 0, 0, 0.46) calc(var(--conversation-fade-top) * 0.3),
      rgba(0, 0, 0, 0.86) calc(var(--conversation-fade-top) * 0.62),
      #000 var(--conversation-fade-top),
      #000 calc(100% - var(--conversation-fade-bottom)),
      rgba(0, 0, 0, 0.86) calc(100% - var(--conversation-fade-bottom) * 0.62),
      rgba(0, 0, 0, 0.46) calc(100% - var(--conversation-fade-bottom) * 0.3),
      rgba(0, 0, 0, 0.14) calc(100% - var(--conversation-fade-bottom) * 0.12),
      transparent 100%
    );
  /* The asymmetric inverse pair, inverted: the base duration is the settle
     OUT (an edge reached), state rules override to the faster answer IN
     (content continues). Same-duration-everywhere would read mechanical. */
  transition:
    --conversation-fade-top 240ms cubic-bezier(0.22, 1, 0.36, 1),
    --conversation-fade-bottom 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='conversation-scroller'][data-fade='top'],
[data-slot='conversation-scroller'][data-fade='both'] {
  --conversation-fade-top: 32px;
}
[data-slot='conversation-scroller'][data-fade='bottom'],
[data-slot='conversation-scroller'][data-fade='both'] {
  --conversation-fade-bottom: 32px;
}
[data-slot='conversation-scroller'][data-fade='top'],
[data-slot='conversation-scroller'][data-fade='bottom'],
[data-slot='conversation-scroller'][data-fade='both'] {
  transition:
    --conversation-fade-top 180ms cubic-bezier(0.22, 1, 0.36, 1),
    --conversation-fade-bottom 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='conversation-scroller'] {
    transition: none;
  }
}
`;

interface ConversationContextValue {
  following: boolean;
  scrollToBottom: () => void;
  /** The overlay element the scroll button portals into — a sibling of the
      scroller, NOT inside it: the scroller carries the edge-fade mask, and
      anything inside it would be masked off at the very bottom edge where
      the button floats. */
  overlayHost: HTMLDivElement | null;
}

const ConversationContext = createContext<ConversationContextValue>({
  following: true,
  scrollToBottom: () => undefined,
  overlayHost: null
});

export interface ConversationProps extends HTMLAttributes<HTMLDivElement> {
  /** Accessible label for the log region. Default 'Conversation'. */
  label?: string;
}

/**
 * The root is the visual box (border, radius, height — the consumer's
 * className lands here) and the scroll region is its absolute-fill child.
 * The split exists for two reasons:
 *
 * - Edge fades are a MASK on the scroller, and a mask clips its whole
 *   subtree — including the jump pill, which floats exactly where the
 *   bottom fade lives. So the pill portals OUT of the scroller into the
 *   overlay layer, where it rides above the fade unmasked. (The previous
 *   sticky-inside-the-scroller trick also had the pill's positioning
 *   translate fighting the base Button's active:translate-y-px — press
 *   jumped the pill a full height. Both problems end with the same cut.)
 * - The focus ring belongs to the visual box, not the scrolling layer: an
 *   inset ring on the scroller is masked off at any faded edge. The ring
 *   draws on the root via :has(), rounded correctly with the consumer's
 *   radius, always fully visible.
 */
export function Conversation({
  label = 'Conversation',
  className,
  children,
  tabIndex = 0,
  ...props
}: ConversationProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [overlayHost, setOverlayHost] = useState<HTMLDivElement | null>(null);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(following);
  followingRef.current = following;
  /** Latched upward intent — see the contract comment at the top. */
  const escapedRef = useRef(false);
  /** True while a jump-button smooth scroll is in flight. */
  const jumpRef = useRef(false);
  /** Pending upward touch-drag intent: consumes the first upward scroll
      movement as the actual break, so tap jitter never kills follow. */
  const touchUpwardIntentRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const lastDistanceRef = useRef(0);
  const lastScrollHeightRef = useRef(0);

  /** Snap to the end instantly. Reads the ref, safe to call at mutation rate. */
  const snapToEnd = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
  }, []);

  /** User-facing jump: smooth unless the user asked the OS for less motion. */
  const smoothToEnd = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  }, []);

  /** The fade edges recomputed from live geometry: an edge fades ONLY while
      content continues past it, with 2px of slack against sub-pixel scroll
      heights. Writes the data attribute at scroll frequency — never React
      state — and the mask interpolation happens in the compositor. */
  const updateFades = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const before = scroller.scrollTop > 2;
    const more = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 2;
    const next = more && before ? 'both' : more ? 'bottom' : before ? 'top' : 'none';
    if (scroller.dataset.fade !== next) scroller.dataset.fade = next;
  }, []);

  /** Every upward gesture funnels here. Guards: no scrollable overflow means
      no scroll can happen, so no intent exists (a wheel-up while already
      pinned at the bottom of a non-overflowing log must not kill follow). */
  const breakForUpwardIntent = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) return;
    escapedRef.current = true;
    jumpRef.current = false;
    // The latch-release test compares against these — seed them at the break
    // so even a single discrete scroll event (one End keypress) releases it.
    lastScrollTopRef.current = scroller.scrollTop;
    lastDistanceRef.current = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (followingRef.current) setFollowing(false);
  }, []);

  // Follow breaks on upward INTENT, not inferred scroll direction. Direction
  // inference from scroll events is unreliable under streaming (the snap's
  // own scroll events interleave with user scrolls in coalesced delivery),
  // so intent is read at the gesture: wheel-up, upward keys, upward touch
  // drags, scrollbar drags. Programmatic snapping never produces a gesture —
  // it cannot break its own follow, by construction.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;

    const onWheel = (event: WheelEvent) => {
      // deltaMode 1 (lines) scales with the wheel; only the sign matters.
      if (event.deltaY >= 0) return;
      // ctrl+wheel is a pinch-zoom gesture — it never scrolls anything.
      if (event.ctrlKey) return;
      // A wheel over a nested scroller (a code block, a long diff) belongs to
      // that scroller — unless it is already at its top, in which case scroll
      // chaining hands the gesture to the conversation.
      if (innerScrollableConsumingWheel(event.target, scroller)) return;
      breakForUpwardIntent();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target)) return;
      if (
        event.key === 'ArrowUp' ||
        event.key === 'PageUp' ||
        event.key === 'Home' ||
        (event.key === ' ' && event.shiftKey)
      ) {
        breakForUpwardIntent();
      }
    };

    // The scrollbar is a gesture surface too, and it produces no wheel, key
    // or touch events — without this, dragging the thumb up during streaming
    // fights every snap. Hit-testing is geometric: the strip between
    // clientWidth and offsetWidth on the inline-end side. Overlay scrollbars
    // (macOS, mobile) report zero width and simply skip — touch and wheel
    // cover those platforms. A click on the thumb without a drag reads as a
    // twitch break: harmless, the jump pill is the honest cue.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target !== scroller) return;
      const gutter = scroller.offsetWidth - scroller.clientWidth;
      if (gutter < 8) return;
      const rect = scroller.getBoundingClientRect();
      const rtl = getComputedStyle(scroller).direction === 'rtl';
      const inGutter = rtl
        ? event.clientX - rect.left <= gutter
        : rect.right - event.clientX <= gutter;
      if (inGutter) breakForUpwardIntent();
    };

    // Touch drags are the one gesture family where movement outruns the
    // browser's own slop discrimination: a finger wobbling 4-8px during what
    // the user means as a TAP crosses any fixed threshold without ever
    // scrolling anything. So touch intent is a two-step latch: a downward
    // finger drag sets the PENDING intent, and the first upward scroll
    // movement while it pends is what actually breaks follow. A tap that
    // scrolls nothing can therefore never kill the stream — same rule the
    // wheel path already keeps (no scrollable overflow, no intent). The cost
    // on a genuine drag is a handful of pixels of fight against the snaps
    // before the first upward movement lands — imperceptible at scroll speed.
    let touchStartY: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      touchStartY = event.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (event: TouchEvent) => {
      // Finger moves DOWN to scroll content UP toward older messages.
      if (touchStartY !== null && (event.touches[0]?.clientY ?? 0) > touchStartY + 4) {
        touchUpwardIntentRef.current = true;
      }
    };
    const onTouchEnd = () => {
      touchStartY = null;
      touchUpwardIntentRef.current = false;
    };

    // scrollend is the backup terminator for a jump flight — the distance
    // check in the scroll handler is the primary one.
    const onScrollEnd = () => {
      jumpRef.current = false;
    };

    scroller.addEventListener('wheel', onWheel, { passive: true });
    scroller.addEventListener('keydown', onKeyDown);
    scroller.addEventListener('pointerdown', onPointerDown, { passive: true });
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: true });
    scroller.addEventListener('touchend', onTouchEnd, { passive: true });
    scroller.addEventListener('touchcancel', onTouchEnd, { passive: true });
    scroller.addEventListener('scrollend', onScrollEnd, { passive: true });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('keydown', onKeyDown);
      scroller.removeEventListener('pointerdown', onPointerDown);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('touchend', onTouchEnd);
      scroller.removeEventListener('touchcancel', onTouchEnd);
      scroller.removeEventListener('scrollend', onScrollEnd);
    };
  }, [breakForUpwardIntent]);

  // Content-growth observer: any mutation (streamed characters, new nodes)
  // or resize (images decoding late, markdown reflow, the container itself
  // flexing in a shrinking viewport) re-snaps — but only while following.
  // ResizeObserver watches the scroller AND its direct children because
  // scrollHeight changes do not resize the scroller's own box, and growth
  // anywhere inside a child propagates to the child's box transitively.
  // MutationObserver catches characterData streaming that precedes layout.
  // Everything funnels into one rAF-coalesced tick — zero React state.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let raf = 0;

    const tick = () => {
      raf = 0;
      const scrollHeight = scroller.scrollHeight;
      const grew = scrollHeight > lastScrollHeightRef.current;
      lastScrollHeightRef.current = scrollHeight;
      updateFades();

      // A live selection inside the log outranks follow: snapping now would
      // collapse it. The next mutation after the selection ends re-snaps.
      if (selectionIntersects(scroller)) return;

      if (followingRef.current) {
        if (jumpRef.current) {
          // Mid-jump: re-issue the smooth scroll at the new end instead of
          // instant-snapping, so the landing animation isn't amputated by
          // the next token. Re-issuing re-targets the browser's own scroll
          // animation — a poor man's spring chase, dependency-free.
          smoothToEnd();
        } else {
          snapToEnd();
        }
        return;
      }

      // Drift re-engagement: content deletion or container growth can pull
      // the end INTO the near-bottom zone with no user scroll at all — but
      // ONLY when scrollHeight did not grow in this tick. While it grows,
      // distance changes mix genuine drift with in-flight content, and the
      // scroll handler's latch-clearing is the only re-engagement path that
      // can tell those apart. No upward intent latched, ever — position
      // alone never overrides a deliberate escape.
      const distance = scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (!grew && !escapedRef.current && distance <= NEAR_BOTTOM_PX) {
        setFollowing(true);
        snapToEnd();
      }
    };

    const scheduleTick = () => {
      if (raf) return;
      raf = requestAnimationFrame(tick);
    };

    const resizeObserver = new ResizeObserver(scheduleTick);
    const syncObservedChildren = () => {
      resizeObserver.disconnect();
      resizeObserver.observe(scroller);
      Array.from(scroller.children).forEach((child) => resizeObserver.observe(child));
    };
    syncObservedChildren();

    const mutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'childList' && record.target === scroller) syncObservedChildren();
      }
      scheduleTick();
    });
    mutationObserver.observe(scroller, { childList: true, subtree: true, characterData: true });

    return () => {
      cancelAnimationFrame(raf);
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, [snapToEnd, smoothToEnd, updateFades]);

  // First paint must already be at the end — a chat that flashes its oldest
  // message for one frame before jumping reads as broken. Layout effect, not
  // passive: the snap lands in the same commit. `snapToEnd` is identity-stable,
  // so this runs exactly once.
  useIsomorphicLayoutEffect(() => {
    if (followingRef.current) snapToEnd();
    updateFades();
    // Direction inference reads deltas against this — seed it with the real
    // position, or the first broken-scroll delta is measured against zero.
    const scroller = scrollerRef.current;
    if (scroller) lastScrollTopRef.current = scroller.scrollTop;
  }, [snapToEnd, updateFades]);

  const handleScroll = useStableCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const scrollTop = scroller.scrollTop;
    const distance = scroller.scrollHeight - scrollTop - scroller.clientHeight;
    updateFades();

    // The pending upward touch-drag intent consumes the first real upward
    // scroll movement: the drag has now demonstrably scrolled the log, so
    // breaking is honest. Anything that never moves the view — tap jitter,
    // a drag along content that cannot scroll further up — never gets here.
    // Consumption is unconditional (not gated on following): a drag that
    // began while follow was already broken would otherwise leak its intent
    // into the user's next touch.
    const scrolledUp = scrollTop < lastScrollTopRef.current - 0.5;
    if (touchUpwardIntentRef.current && scrolledUp) {
      touchUpwardIntentRef.current = false;
      if (followingRef.current) breakForUpwardIntent();
    }

    if (followingRef.current) {
      // The jump is done once the end is actually reached.
      if (jumpRef.current && distance <= 1) jumpRef.current = false;
    } else {
      // Direction inference is safe exactly here, and only here: while
      // follow is broken NOTHING programmatic scrolls down, so downward
      // movement is the user's. It never breaks follow — it only clears
      // the escape latch so proximity can re-engage.
      //
      // One impostor must be filtered: the browser's own scroll anchoring.
      // When media decodes ABOVE the viewport, the browser compensates by
      // shifting scrollTop down by exactly the growth — no gesture, yet a
      // downward scroll event. The telltale: anchoring preserves the visual
      // distance to the end, so scrollTop rises while distance stays flat.
      // A genuine scroll-down toward the bottom always SHRINKS distance.
      const downward = scrollTop > lastScrollTopRef.current + 0.5;
      const distanceShrunk = distance < lastDistanceRef.current - 0.5;
      if (downward && distanceShrunk) escapedRef.current = false;
      if (!escapedRef.current && distance <= NEAR_BOTTOM_PX) {
        // Deliberate return to the bottom resumes follow, jump-button or
        // not — and snaps the rest of the way immediately, so resuming
        // never depends on the next token arriving.
        setFollowing(true);
        snapToEnd();
      }
    }
    lastScrollTopRef.current = scrollTop;
    lastDistanceRef.current = distance;
  });

  const jumpToLatest = useStableCallback(() => {
    escapedRef.current = false;
    jumpRef.current = true;
    setFollowing(true);
    smoothToEnd();
  });

  const contextValue = useMemo<ConversationContextValue>(
    () => ({ following, scrollToBottom: jumpToLatest, overlayHost }),
    [following, jumpToLatest, overlayHost]
  );

  return (
    <ConversationContext.Provider value={contextValue}>
      <div
        data-slot='conversation'
        className={cn(
          // The column flex is the sizing contract: a fixed-height consumer
          // (h-80) gets a scroller that fills it exactly; an unconstrained
          // consumer gets a content-height log; a max-h consumer gets a log
          // that grows with content and starts scrolling at the cap — the
          // constraint travels through the flex chain into the scrollbox.
          'relative flex flex-col',
          // The focus ring lives on the box, not the scrolling layer: an
          // inset ring inside the scroller is masked off wherever an edge
          // fade is active — a clipped focus ring is a broken promise. :has
          // draws it here, radius-correct, always whole.
          'has-[[data-slot=conversation-scroller]:focus-visible]:ring-3 has-[[data-slot=conversation-scroller]:focus-visible]:ring-ring/50',
          className
        )}
        {...props}
      >
        <div
          data-slot='conversation-scroller'
          data-following={following || undefined}
          role='log'
          aria-label={label}
          // Scrollable regions must be keyboard-focusable or keyboard users
          // cannot scroll them at all — and the End key then reaches the end
          // natively, no keymap required.
          tabIndex={tabIndex}
          ref={scrollerRef}
          onScroll={handleScroll}
          className={cn(
            // grow WITHOUT basis-0: an auto-basis flex item keeps its
            // content height in an unconstrained container (basis-0 would
            // collapse it to zero there) while still filling a fixed-height
            // one; min-h-0 lets it shrink below content height so the cap
            // cases actually scroll.
            'min-h-0 w-full grow overflow-y-auto overscroll-contain outline-none',
            // Reserve the scrollbar strip from the start: without it, the
            // first overflow mid-stream re-lays-out the whole thread 15px
            // narrower — a horizontal jitter exactly when the eye is reading.
            // On overlay-scrollbar platforms (macOS, mobile) this is a no-op.
            '[scrollbar-gutter:stable]'
          )}
        >
          {children}
        </div>
        {/* The overlay layer the jump pill portals into: a sibling of the
            scroller, never masked by the edge fades, never intercepting a
            pointer meant for the text beneath it. */}
        <div ref={setOverlayHost} data-slot='conversation-overlay' className='pointer-events-none' />
        <style href='tapra-conversation' precedence='tapra-registry'>
          {CONVERSATION_CSS}
        </style>
      </div>
    </ConversationContext.Provider>
  );
}

export type ConversationContentProps = HTMLAttributes<HTMLDivElement>;

export function ConversationContent({ className, ...props }: ConversationContentProps) {
  return (
    <div
      data-slot='conversation-content'
      className={cn('flex flex-col gap-4 px-4 py-5', className)}
      {...props}
    />
  );
}

export interface ConversationScrollButtonProps extends HTMLAttributes<HTMLDivElement> {
  /** Button text. Default 'Jump to latest'. */
  label?: string;
  /** Override the button content entirely. */
  children?: ReactNode;
}

/**
 * "Jump to latest", visible only while follow is broken.
 *
 * The pill portals into the conversation's overlay layer — a sibling of the
 * scroller — because the scroller carries the edge-fade mask, and a mask
 * clips its whole subtree: rendered inside, the pill would be half-faded
 * exactly where it floats. The overlay also frees the positioning from the
 * sticky-zero-height trick the mask used to require: plain absolute
 * placement, direction-invariant centering, no positioning translate for
 * the Button base's active:translate-y-px to fight (a press no longer
 * jumps the pill a full height — that conflict was a defect).
 *
 * Entrance and exit are Web Animations API micro-animations so they need no
 * keyframes in the user's stylesheet: copy-paste purity. The entrance is
 * the slower, more deliberate half of the pair — 200ms rising 8px from a
 * near-complete 0.94 scale, the canonical ease: the pill is an answer
 * arriving. The exit is shorter and smaller — 120ms, a 2px drop and a fade
 * — because dismissals should be softer than arrivals, same direction of
 * travel. State stays mounted until `animation.finished` — a control that
 * vanishes the instant it is clicked reads as a glitch, not a dismissal.
 * Reduced motion gets the fades only: the positional information (where the
 * end is) never depended on the rise.
 */
export function ConversationScrollButton({
  label = 'Jump to latest',
  className,
  children,
  ...props
}: ConversationScrollButtonProps) {
  const { following, scrollToBottom, overlayHost } = useContext(ConversationContext);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Mounted-ness lags `following` by exactly the exit animation: the pill
  // enters when follow breaks, but only unmounts after its exit finishes.
  const [renderPill, setRenderPill] = useState(!following);

  useIsomorphicLayoutEffect(() => {
    if (!following && !renderPill) {
      // Break just happened: mount, then the next effect pass animates in.
      // A layout effect commit lands before paint — no one-frame flash.
      setRenderPill(true);
      return;
    }
    const element = buttonRef.current;
    if (!element) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!following) {
      // Entrance: rise 8px + settle from 0.94 — an answer arriving, on the
      // canonical ease at the open duration.
      const animation = element.animate(
        reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: 'translateY(8px) scale(0.94)' },
              { opacity: 1, transform: 'translateY(0px) scale(1)' }
            ],
        { duration: reduced ? 120 : 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
      return () => animation.cancel();
    }
    // Exit: shorter and smaller than the entrance — dismissals are softer
    // than arrivals. The unmount waits for the animation, and a cancellation
    // (re-break mid-exit) correctly skips it.
    const animation = element.animate(
      reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: 'translateY(0px) scale(1)' },
            { opacity: 0, transform: 'translateY(2px) scale(0.97)' }
          ],
      { duration: reduced ? 100 : 120, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
    animation.finished.then(() => setRenderPill(false)).catch(() => undefined);
    return () => animation.cancel();
  }, [following, renderPill]);

  if (!overlayHost) return null;

  return createPortal(
    <div
      data-slot='conversation-scroll-button'
      data-visible={!following || undefined}
      aria-hidden={following || undefined}
      className={cn(
        'pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center',
        className
      )}
      {...props}
    >
      {renderPill && (
        <Button
          ref={buttonRef}
          variant='secondary'
          size='sm'
          onClick={(event) => {
            // The pill unmounts as soon as follow re-engages — a keyboard
            // user who pressed Enter on it would otherwise lose focus to
            // <body>, stranded mid-page. When focus is inside the pill, hand
            // it to the log itself: it is focusable, it is the thing the
            // jump just answered, and the End-key path stays one keystroke
            // away. Mouse users see nothing: focus-visible never triggers on
            // pointer input, and pointer focus never lands here to move.
            const root = event.currentTarget.closest('[data-slot=conversation]');
            const scroller = root?.querySelector('[data-slot=conversation-scroller]');
            const wrapper = event.currentTarget.closest('[data-slot=conversation-scroll-button]');
            if (wrapper?.contains(document.activeElement) && scroller instanceof HTMLElement) {
              scroller.focus();
            }
            scrollToBottom();
          }}
          aria-label={label}
          tabIndex={following ? -1 : undefined}
          // Floating glass: the pill rides over LIVE content by design, and
          // the content at its elevation is always half-faded by the bottom
          // mask. Fully opaque cream/brown sits dead on top of moving text;
          // 85% surface plus backdrop blur keeps the moving stream present
          // underneath but illegible — depth without dirt. The blur is what
          // earns the alpha: translucency over moving text WITHOUT it reads
          // as a rendering bug, with it as a floating control.
          className='border-border/60 bg-secondary/85 pointer-events-auto gap-1.5 rounded-full border shadow-lg backdrop-blur-md active:scale-[0.96]'
        >
          {children ?? (
            <>
              <ArrowDown aria-hidden='true' />
              {label}
            </>
          )}
        </Button>
      )}
    </div>,
    overlayHost
  );
}

export interface ConversationSeparatorProps extends HTMLAttributes<HTMLDivElement> {
  /** The divider label — a date, a day, an unread marker. Rendered exactly
      as passed; formatting (locale, calendar) is the consumer's. */
  children?: ReactNode;
}

/**
 * The in-flow divider of a long thread — day boundaries, unread markers.
 * A centered small-caps line with hairlines growing out of it: the rhythm
 * mark a long exchange needs, quiet enough that a dense log never reads as
 * ruled paper. The label re-resolves its own direction with dir='auto' and
 * tabular-nums keeps a column of dates from jittering sideways as digits
 * change. Both hairlines are logical flex children — RTL mirrors the
 * composition for free, and there is not one physical left/right here.
 */
export function ConversationSeparator({
  className,
  children,
  ...props
}: ConversationSeparatorProps) {
  return (
    <div
      data-slot='conversation-separator'
      role='separator'
      className={cn('flex items-center gap-3 py-1 select-none', className)}
      {...props}
    >
      <span aria-hidden='true' className='bg-border/70 h-px flex-1' />
      {children ? (
        <span
          dir='auto'
          className='text-muted-foreground/80 shrink-0 text-[11px] leading-4 font-medium tracking-[0.04em] tabular-nums'
        >
          {children}
        </span>
      ) : null}
      <span aria-hidden='true' className='bg-border/70 h-px flex-1' />
    </div>
  );
}

export interface ConversationEmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  icon?: ReactNode;
  /** Default 'No messages yet'. Pass null to omit. Rich content wins over
      the HTML title attribute, which is why the prop Omits it. */
  title?: ReactNode;
  description?: ReactNode;
  /** Replaces the default icon/title/description rendering entirely. */
  children?: ReactNode;
}

/**
 * The zero-message surface. Composition notes: the icon rides inside a
 * quiet tile (muted at 50% with a hairline ring — a surface, not a glyph
 * floating in air), the title is the only full-ink line, and the
 * description is capped at chat measure so a long hint wraps as prose
 * rather than a banner. Everything centers on the vertical middle of the
 * log — an empty conversation should read as an invitation, not an error.
 */
export function ConversationEmptyState({
  icon,
  title = 'No messages yet',
  description,
  className,
  children,
  ...props
}: ConversationEmptyStateProps) {
  return (
    <div
      data-slot='conversation-empty-state'
      className={cn(
        'flex h-full min-h-32 flex-col items-center justify-center gap-4 px-6 py-8 text-center',
        className
      )}
      {...props}
    >
      {children ?? (
        <>
          {icon ? (
            <div className='bg-muted/50 ring-foreground/5 text-muted-foreground flex size-11 items-center justify-center rounded-xl ring-1 [&_svg]:size-5'>
              {icon}
            </div>
          ) : null}
          <div className='space-y-1.5'>
            {title ? <p className='text-foreground text-sm font-medium'>{title}</p> : null}
            {description ? (
              <p className='text-muted-foreground mx-auto max-w-[34ch] text-xs leading-relaxed text-balance'>
                {description}
              </p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
