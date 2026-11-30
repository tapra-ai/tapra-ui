'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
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
 * - Scrolling UP (wheel-up, PageUp/ArrowUp/Home, upward touch drag) breaks
 *   follow: the user is reading history and the view must not move under
 *   them. Break detection is GESTURE-level, never scroll-direction inference:
 *   the container's own programmatic snaps interleave with user scrolls in
 *   coalesced event delivery and cannot be told apart by direction, but they
 *   never produce input gestures — so intent is read where intent exists.
 * - Scrolling back within ~100px of the bottom resumes follow — distance in
 *   physical pixels, identical in every locale and direction.
 * - `scrollToBottom` (the jump button) uses smooth scrolling unless
 *   prefers-reduced-motion — it is a discrete user command, where motion
 *   orients rather than nauseates.
 *
 * All state transitions are discrete events; the observers write no React
 * state per frame — there is no frame loop at all.
 */

const NEAR_BOTTOM_PX = 100;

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
  ...props
}: ConversationProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(following);
  followingRef.current = following;

  /** Snap to the end instantly. Reads the ref, safe to call at mutation rate. */
  const snapToEnd = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
  }, []);

  /** User-facing jump: smooth unless the user asked the OS for less motion. */
  const scrollToBottom = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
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

    const breakFollow = () => {
      if (followingRef.current) setFollowing(false);
    };

    const onWheel = (event: WheelEvent) => {
      // deltaMode 1 (lines) scales with the wheel; only the sign matters.
      if (event.deltaY < 0) breakFollow();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home') breakFollow();
    };

    let touchStartY: number | null = null;
    const onTouchStart = (event: TouchEvent) => {
      touchStartY = event.touches[0]?.clientY ?? null;
    };
    const onTouchMove = (event: TouchEvent) => {
      // Finger moves DOWN to scroll content UP toward older messages.
      if (touchStartY !== null && (event.touches[0]?.clientY ?? 0) > touchStartY + 4) breakFollow();
    };

    scroller.addEventListener('wheel', onWheel, { passive: true });
    scroller.addEventListener('keydown', onKeyDown);
    scroller.addEventListener('touchstart', onTouchStart, { passive: true });
    scroller.addEventListener('touchmove', onTouchMove, { passive: true });
    return () => {
      scroller.removeEventListener('wheel', onWheel);
      scroller.removeEventListener('keydown', onKeyDown);
      scroller.removeEventListener('touchstart', onTouchStart);
      scroller.removeEventListener('touchmove', onTouchMove);
    };
  }, []);

  // Content-growth observer: any mutation (streamed characters, new nodes)
  // or resize (images, markdown reflow) re-snaps — but only while following.
  // ResizeObserver watches the scroller's direct children because scrollHeight
  // changes do not resize the scroller's own box; MutationObserver catches
  // characterData streaming that precedes layout. Both funnel into one
  // rAF-coalesced snap.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    let raf = 0;

    const scheduleSnap = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (followingRef.current) snapToEnd();
      });
    };

    const mutationObserver = new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'childList') {
          record.addedNodes.forEach((node) => {
            if (node instanceof Element) resizeObserver.observe(node);
          });
        }
      }
      scheduleSnap();
    });

    const resizeObserver = new ResizeObserver(scheduleSnap);
    Array.from(scroller.children).forEach((child) => resizeObserver.observe(child));

    mutationObserver.observe(scroller, { childList: true, subtree: true, characterData: true });

    return () => {
      cancelAnimationFrame(raf);
      mutationObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, [snapToEnd]);

  const handleScroll = useStableCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distance <= NEAR_BOTTOM_PX && !followingRef.current) {
      // Deliberate return to the bottom resumes follow, jump-button or not.
      // There is no symmetric break here: breaking is a gesture decision,
      // resuming is a position fact.
      setFollowing(true);
    }
  });

  const jumpToLatest = useStableCallback(() => {
    setFollowing(true);
    scrollToBottom();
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
        ref={scrollerRef}
        onScroll={handleScroll}
        className={cn('relative overflow-y-auto overscroll-contain', className)}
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
 * height, and the pill rides above it on a negative translate. Logical
 * centering — there is no left/right anywhere in this part.
 */
export function ConversationScrollButton({
  label = 'Jump to latest',
  className,
  children,
  ...props
}: ConversationScrollButtonProps) {
  const { following, scrollToBottom } = useContext(ConversationContext);

  return (
    <div
      data-slot='conversation-scroll-button'
      data-visible={!following || undefined}
      aria-hidden={following || undefined}
      className={cn('sticky bottom-3 z-10 flex h-0 justify-center overflow-visible', className)}
      {...props}
    >
      {!following && (
        <Button
          variant='secondary'
          size='sm'
          onClick={scrollToBottom}
          aria-label={label}
          className='-translate-y-full gap-1.5 rounded-full shadow-lg'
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
}

export function ConversationEmptyState({
  icon,
  title = 'No messages yet',
  description,
  className,
  ...props
}: ConversationEmptyStateProps) {
  return (
    <div
      data-slot='conversation-empty-state'
      className={cn(
        'flex h-full min-h-32 flex-col items-center justify-center gap-1.5 px-4 text-center',
        className
      )}
      {...props}
    >
      {icon ? <div className='text-muted-foreground mb-1 [&_svg]:size-6'>{icon}</div> : null}
      {title ? <p className='text-foreground text-sm font-medium'>{title}</p> : null}
      {description ? <p className='text-muted-foreground max-w-sm text-xs'>{description}</p> : null}
    </div>
  );
}
