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

interface ConversationContextValue {
  following: boolean;
  scrollToBottom: () => void;
}

const ConversationContext = createContext<ConversationContextValue>({
  following: true,
  scrollToBottom: () => undefined
});

export interface ConversationProps extends HTMLAttributes<HTMLDivElement> {
  /** Accessible label for the log region. Default 'Conversation'. */
  label?: string;
}

export function Conversation({
  label = 'Conversation',
  className,
  children,
  tabIndex = 0,
  ...props
}: ConversationProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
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
  }, [snapToEnd, smoothToEnd]);

  // First paint must already be at the end — a chat that flashes its oldest
  // message for one frame before jumping reads as broken. Layout effect, not
  // passive: the snap lands in the same commit. `snapToEnd` is identity-stable,
  // so this runs exactly once.
  useIsomorphicLayoutEffect(() => {
    if (followingRef.current) snapToEnd();
    // Direction inference reads deltas against this — seed it with the real
    // position, or the first broken-scroll delta is measured against zero.
    const scroller = scrollerRef.current;
    if (scroller) lastScrollTopRef.current = scroller.scrollTop;
  }, [snapToEnd]);

  const handleScroll = useStableCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const scrollTop = scroller.scrollTop;
    const distance = scroller.scrollHeight - scrollTop - scroller.clientHeight;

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
    () => ({ following, scrollToBottom: jumpToLatest }),
    [following, jumpToLatest]
  );

  return (
    <ConversationContext.Provider value={contextValue}>
      <div
        data-slot='conversation'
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
          'relative overflow-y-auto overscroll-contain outline-none',
          'focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset',
          className
        )}
        {...props}
      >
        {children}
      </div>
    </ConversationContext.Provider>
  );
}

export type ConversationContentProps = HTMLAttributes<HTMLDivElement>;

export function ConversationContent({ className, ...props }: ConversationContentProps) {
  return (
    <div
      data-slot='conversation-content'
      className={cn('flex flex-col gap-4 px-4 py-4', className)}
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
 * Positioning trick, because `absolute` inside a scroll container scrolls
 * away with the content it is meant to float over: a zero-height wrapper
 * sticks to the bottom edge (`sticky bottom-3`) without adding scrollable
 * height, and the pill rides above it on a negative translate. The flex
 * wrapper centers it horizontally — direction-invariant, unlike any
 * start/translate-X trick — so there is not one physical left/right anywhere
 * in this part.
 *
 * Entrance and exit are Web Animations API micro-animations (opacity + rise
 * + scale from 0.92 — never from nothing) so they need no keyframes in the
 * user's stylesheet: copy-paste purity. The entrance runs on mount; the exit
 * plays out BEFORE unmount — state stays mounted until `animation.finished`
 * — because a control that vanishes the instant it is clicked reads as a
 * glitch, not a dismissal. The exit is shorter and drops only 3px: softer
 * than the entrance, same direction of travel, ease-out both ways. The
 * positioning translate survives because Tailwind v4's translate/scale
 * utilities are individual CSS properties, independent of the `transform`
 * the animations write. Reduced motion gets the fades only.
 */
export function ConversationScrollButton({
  label = 'Jump to latest',
  className,
  children,
  ...props
}: ConversationScrollButtonProps) {
  const { following, scrollToBottom } = useContext(ConversationContext);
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
      // Entrance: rise + settle from 0.92.
      const animation = element.animate(
        reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: 'translateY(6px) scale(0.92)' },
              { opacity: 1, transform: 'translateY(0px) scale(1)' }
            ],
        { duration: reduced ? 120 : 180, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
      );
      return () => animation.cancel();
    }
    // Exit: shorter than the entrance, a smaller fixed drop — dismissals
    // should be softer than arrivals. The unmount waits for the animation,
    // and a cancellation (re-break mid-exit) correctly skips it.
    const animation = element.animate(
      reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: 'translateY(0px) scale(1)' },
            { opacity: 0, transform: 'translateY(3px) scale(0.95)' }
          ],
      { duration: reduced ? 100 : 140, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
    );
    animation.finished.then(() => setRenderPill(false)).catch(() => undefined);
    return () => animation.cancel();
  }, [following, renderPill]);

  return (
    <div
      data-slot='conversation-scroll-button'
      data-visible={!following || undefined}
      aria-hidden={following || undefined}
      className={cn('sticky bottom-3 z-10 flex h-0 justify-center overflow-visible', className)}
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
            const wrapper = event.currentTarget.closest('[data-slot=conversation-scroll-button]');
            const scroller = event.currentTarget.closest('[data-slot=conversation]');
            if (wrapper?.contains(document.activeElement) && scroller instanceof HTMLElement) {
              scroller.focus();
            }
            scrollToBottom();
          }}
          aria-label={label}
          tabIndex={following ? -1 : undefined}
          className='border-border/60 -translate-y-full gap-1.5 rounded-full border shadow-lg active:scale-[0.96]'
        >
          {children ?? (
            <>
              <ArrowDown aria-hidden='true' />
              {label}
            </>
          )}
        </Button>
      )}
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
        'flex h-full min-h-32 flex-col items-center justify-center gap-3 px-4 py-8 text-center',
        className
      )}
      {...props}
    >
      {children ?? (
        <>
          {icon ? <div className='text-muted-foreground [&_svg]:size-6'>{icon}</div> : null}
          <div className='space-y-1'>
            {title ? <p className='text-foreground text-sm font-medium'>{title}</p> : null}
            {description ? (
              <p className='text-muted-foreground max-w-sm text-xs'>{description}</p>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
