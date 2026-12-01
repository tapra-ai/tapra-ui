'use client';

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type HTMLAttributes,
  type ReactNode
} from 'react';

import { cn } from '@/lib/utils';
import { formatClock, formatTimePosition, timeFromPointer, clampValue } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';

/**
 * The precision scrub control: a draggable playhead slider built to the
 * studio drag-physics contract.
 *
 * - Zero React renders during a drag. pointermove writes the fill, thumb,
 *   aria-valuenow and every auto-bound time label straight into the DOM;
 *   React learns the position once, on release, through onScrubEnd. `onScrub`
 *   fires per move for consumers that need live positions — wiring it to
 *   setState is the consumer's choice, not this component's cost.
 * - The slider speaks TIME in human units: aria-valuetext announces
 *   "0:42 of 2:15" — position with context — through one formatter shared
 *   by every write path (drag, keys, pump ticks, React commits). Bars whose
 *   value is not media time re-phrase through `formatValueText` (the volume
 *   slider speaks percent) — never by patching the attribute afterwards.
 * - Scrub is 1:1 with the pointer and stops dead on release. No momentum:
 *   a scrub is a precision gesture; every pro editor pins the playhead to
 *   the finger.
 * - Media time runs left-to-right in every locale, so the track forces
 *   dir="ltr" and pointer math is physical. An inverted playhead is a wrong
 *   answer, not an adaptation.
 * - Discrete input is not a gesture: arrow keys (±1s, shift ±5s), Home/End
 *   commit immediately, exactly like a click.
 * - The drag survives reality: multi-touch can't hijack the owning pointer,
 *   unmounting mid-gesture still commits, and re-renders landing mid-drag
 *   never flash the playhead back to the pre-drag position.
 * - The visuals follow the studio progressive-disclosure idiom: a quiet rail
 *   and small thumb dot at rest that bloom under hover, focus or an active
 *   drag — driven entirely by CSS from `data-dragging`, so the affordance
 *   costs zero renders.
 */

interface ScrubBarContextValue {
  duration: number;
  value: number;
  onScrub?: (time: number) => void;
  onScrubStart?: (time: number) => void;
  onScrubEnd?: (time: number) => void;
  disabled: boolean;
  /**
   * Position announcement for aria-valuetext: receives the time written and
   * the bar's duration. The default speaks media time in human units —
   * "0:42 of 2:15" — and every imperative write and static render goes
   * through it, so drags, keypresses and pump ticks can never disagree.
   */
  formatValueText: (time: number, duration: number) => string;
  /** Track element registry: the track writes geometry here for siblings. */
  progressRef: React.RefObject<HTMLDivElement | null>;
  thumbRef: React.RefObject<HTMLDivElement | null>;
  /** Imperative position writer shared by drag, keys and value updates. */
  writeRatio: (ratio: number) => void;
  trackRef: React.RefObject<HTMLDivElement | null>;
  dragTimeRef: React.MutableRefObject<number | null>;
  /**
   * Last position actually written to the DOM. Keyboard stepping reads this,
   * never the `value` prop: auto-repeat keydowns can land faster than React
   * flushes the parent's commit, and a stale `value` collapses repeated
   * arrows into a single step. The imperative writer owns the truth.
   */
  positionRef: React.MutableRefObject<number>;
  /** Auto-bound time labels (no explicit `time` prop) updated imperatively. */
  labelsRef: React.MutableRefObject<Map<HTMLElement, (seconds: number) => string>>;
}

const ScrubBarContext = createContext<ScrubBarContextValue | null>(null);

function useScrubBar(part: string): ScrubBarContextValue {
  const context = useContext(ScrubBarContext);
  if (!context) throw new Error(`<${part}> must be used inside <ScrubBar>.`);
  return context;
}

export interface ScrubBarProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  /** Total duration in seconds. Non-finite or negative clamps to 0.01. */
  duration: number;
  /** Current position in seconds (controlled). */
  value: number;
  /** Live position during a drag, once per pointermove. Keep it out of setState. */
  onScrub?: (time: number) => void;
  /** Fired once when a drag begins, with the grabbed position. */
  onScrubStart?: (time: number) => void;
  /** Fired once when a drag ends, with the final position — the commit point. */
  onScrubEnd?: (time: number) => void;
  disabled?: boolean;
  /**
   * Screen-reader phrasing of a position, fed to aria-valuetext on every
   * write. Default "0:42 of 2:15" (voice-core formatTimePosition). Surfaces
   * whose value is not a media time override it — the volume slider speaks
   * percent through this prop rather than re-phrasing behind the bar's back.
   */
  formatValueText?: (time: number, duration: number) => string;
  children?: ReactNode;
}

export function ScrubBar({
  duration,
  value,
  onScrub,
  onScrubStart,
  onScrubEnd,
  disabled = false,
  formatValueText = formatTimePosition,
  className,
  children,
  ...props
}: ScrubBarProps) {
  const progressRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragTimeRef = useRef<number | null>(null);
  const labelsRef = useRef(new Map<HTMLElement, (seconds: number) => string>());

  const span = Math.max(Number.isFinite(duration) ? duration : 0, 0.01);
  const positionRef = useRef(clampValue(value, 0, span));

  const writeRatio = useMemo<ScrubBarContextValue['writeRatio']>(
    () => (rawRatio) => {
      const ratio = clampValue(rawRatio, 0, 1);
      const percent = `${ratio * 100}%`;
      if (progressRef.current) progressRef.current.style.width = percent;
      if (thumbRef.current) thumbRef.current.style.left = percent;
      const time = ratio * span;
      positionRef.current = time;
      if (trackRef.current) {
        trackRef.current.setAttribute('aria-valuenow', time.toFixed(2));
        trackRef.current.setAttribute('aria-valuetext', formatValueText(time, span));
      }
      // Time labels bound to the position repaint imperatively, so the
      // readout keeps up with the finger without a single React render.
      labelsRef.current.forEach((format, node) => {
        node.textContent = format(time);
      });
    },
    [span, formatValueText]
  );

  const scrubStable = useStableCallback((time: number) => onScrub?.(time));
  const startStable = useStableCallback((time: number) => onScrubStart?.(time));
  const endStable = useStableCallback((time: number) => onScrubEnd?.(time));

  const context = useMemo<ScrubBarContextValue>(
    () => ({
      duration: span,
      value,
      onScrub: scrubStable,
      onScrubStart: startStable,
      onScrubEnd: endStable,
      disabled,
      formatValueText,
      progressRef,
      thumbRef,
      trackRef,
      writeRatio,
      dragTimeRef,
      positionRef,
      labelsRef
    }),
    [span, value, scrubStable, startStable, endStable, disabled, formatValueText, writeRatio]
  );

  // A value prop update while NOT dragging repaints the position; mid-drag it
  // must not — the user's finger owns the playhead until release.
  useEffect(() => {
    if (dragTimeRef.current !== null) return;
    writeRatio(clampValue(value / span, 0, 1));
  }, [value, span, writeRatio]);

  return (
    <ScrubBarContext.Provider value={context}>
      <div
        data-slot='scrub-bar'
        data-disabled={disabled || undefined}
        className={cn('relative flex items-center', className)}
        {...props}
      >
        {children}
      </div>
    </ScrubBarContext.Provider>
  );
}

export interface ScrubBarTrackProps extends HTMLAttributes<HTMLDivElement> {
  /** Keyboard step in seconds. Default 1 (shift multiplies by 5). */
  step?: number;
  /** Accessible label. Default "Seek". */
  label?: string;
}

export function ScrubBarTrack({
  step = 1,
  label = 'Seek',
  className,
  children,
  ...props
}: ScrubBarTrackProps) {
  const {
    duration,
    value,
    onScrub,
    onScrubStart,
    onScrubEnd,
    disabled,
    formatValueText,
    trackRef,
    writeRatio,
    dragTimeRef,
    positionRef
  } = useScrubBar('ScrubBarTrack');

  const draggingRef = useRef(false);
  const activePointerRef = useRef<number | null>(null);

  const endDrag = (clientX: number | null) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    activePointerRef.current = null;
    const track = trackRef.current;
    // The engaged visuals are pure CSS; the attribute is the only render-free
    // signal they need. It must drop before the commit so a state change
    // triggered by onScrubEnd never inherits a stale dragging frame.
    track?.removeAttribute('data-dragging');
    let time = dragTimeRef.current ?? 0;
    if (clientX !== null && track) {
      const rect = track.getBoundingClientRect();
      time = timeFromPointer(clientX, rect.left, rect.width, duration);
    }
    dragTimeRef.current = null;
    onScrubEnd?.(time);
  };

  // Unmounting mid-gesture still closes it: the drag commits at its last
  // known position instead of wedging the parent's playback suppression open.
  useEffect(
    () => () => endDrag(null),
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
    []
  );

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    // A second finger joining mid-drag is not a new scrub: the owner keeps it.
    if (activePointerRef.current !== null) return;
    const track = trackRef.current;
    if (!track) return;
    event.preventDefault();
    // preventDefault above keeps the press from selecting text mid-drag, but
    // it also suppresses the browser's default click-to-focus — so focus is
    // imposed explicitly. A mouse scrub that cannot be continued with the
    // arrow keys is a broken transport: native sliders and every pro editor
    // hand keyboard control to the pointer user without a Tab detour.
    // preventScroll: focusing must never yank the page to the playhead.
    track.focus({ preventScroll: true });
    // Pointer capture keeps the drag alive when the pointer leaves the track
    // mid-scrub. Guarded: re-dispatched or synthetic events have no active
    // pointer to capture, and losing the drag there is worse than losing capture.
    try {
      track.setPointerCapture(event.pointerId);
    } catch {
      // Non-active pointer (re-dispatched/synthetic event): drag continues
      // uncaptured; move/up still arrive while the pointer is over the track.
    }
    activePointerRef.current = event.pointerId;
    draggingRef.current = true;
    const rect = track.getBoundingClientRect();
    const time = timeFromPointer(event.clientX, rect.left, rect.width, duration);
    dragTimeRef.current = time;
    track.setAttribute('data-dragging', 'true');
    writeRatio(time / duration);
    onScrubStart?.(time);
    onScrub?.(time);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || event.pointerId !== activePointerRef.current) return;
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    const time = timeFromPointer(event.clientX, rect.left, rect.width, duration);
    dragTimeRef.current = time;
    writeRatio(time / duration);
    onScrub?.(time);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const stride = event.shiftKey ? step * 5 : step;
    // The position truth is what was last written to the DOM, not the value
    // prop: key auto-repeat fires faster than the parent's commit can flush
    // back down, and reading the prop collapses rapid arrows into one step.
    const current = dragTimeRef.current ?? positionRef.current;
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      next = Math.max(0, current - stride);
    }
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      next = Math.min(duration, current + stride);
    }
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = duration;
    if (next === null) return;
    event.preventDefault();
    // Keys are not a gesture: commit immediately, exactly like a click.
    writeRatio(next / duration);
    onScrub?.(next);
    onScrubEnd?.(next);
  };

  // ARIA never sees a poisoned position: NaN or out-of-range values clamp
  // into the declared [0, duration] range rather than lying to the slider.
  const ariaNow = clampValue(dragTimeRef.current ?? value, 0, duration);

  return (
    <div
      data-slot='scrub-bar-track'
      ref={trackRef}
      role='slider'
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-orientation='horizontal'
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={ariaNow}
      aria-valuetext={formatValueText(ariaNow, duration)}
      aria-disabled={disabled || undefined}
      className={cn(
        'group/track relative h-6 w-full cursor-pointer touch-pan-y rounded-full select-none',
        // The visible rail is slim by design, but a finger is not: the hit
        // area extends an invisible 8px past the box top and bottom (40px
        // total) via the pseudo-element, which hit-tests as this element.
        // Layout and the focus ring keep the tight 24px box — only the
        // grab zone grows. Horizontal stays at the box edges: end-to-end
        // extension would eat the controls sitting beside the track.
        'before:absolute before:inset-x-0 before:-inset-y-2 before:content-[""]',
        'focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
        disabled && 'pointer-events-none opacity-50',
        className
      )}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={(event) => {
        if (event.pointerId !== activePointerRef.current) return;
        endDrag(event.clientX);
      }}
      onPointerCancel={(event) => {
        if (event.pointerId !== activePointerRef.current) return;
        endDrag(null);
      }}
      onKeyDown={handleKeyDown}
      {...props}
      // Media time is physical: it runs left-to-right in every locale. After
      // the spread so no consumer can accidentally mirror the playhead.
      dir='ltr'
    >
      {children}
    </div>
  );
}

/**
 * The rail the playhead travels. Purely visual; pointer events pass through
 * to the track. At rest it sits quiet; under hover, keyboard focus or an
 * active drag it thickens — the progressive-disclosure affordance every
 * studio-grade scrubber converges on. All state comes from CSS reacting to
 * the track, never from React.
 */
export function ScrubBarRail({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot='scrub-bar-rail'
      aria-hidden='true'
      className={cn(
        'pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted',
        'transition-transform duration-150 ease-out motion-reduce:transition-none',
        'pointer-fine:group-hover/track:scale-y-150 group-focus-visible/track:scale-y-150 group-data-[dragging=true]/track:scale-y-150',
        className
      )}
      {...props}
    />
  );
}

/** The filled portion. Width is written imperatively during drags. */
export function ScrubBarProgress({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const { progressRef, value, duration } = useScrubBar('ScrubBarProgress');
  const ratio = clampValue(value / duration, 0, 1);
  return (
    <div
      data-slot='scrub-bar-progress'
      ref={progressRef}
      aria-hidden='true'
      className={cn(
        'pointer-events-none absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-primary',
        'transition-transform duration-150 ease-out motion-reduce:transition-none',
        'pointer-fine:group-hover/track:scale-y-150 group-focus-visible/track:scale-y-150 group-data-[dragging=true]/track:scale-y-150',
        className
      )}
      style={{ width: `${ratio * 100}%` }}
      {...props}
    />
  );
}

export interface ScrubBarBufferedProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * Buffered position in seconds — how much of the media is already local.
   * Commonly derived from `audio.buffered.end(buffered.length - 1)`.
   * Clamps into [0, duration]; the default 0 renders nothing visible.
   */
  time?: number;
}

/**
 * The buffered fill: media already downloaded ahead of the playhead, as a
 * wash between the rail and the progress. Width is React-set — buffering
 * advances in chunks per media events, never per frame, so there is no
 * per-frame render cost to hide. Thickens with the rail like the rest.
 */
export function ScrubBarBuffered({ time = 0, className, ...props }: ScrubBarBufferedProps) {
  const { duration } = useScrubBar('ScrubBarBuffered');
  const ratio = clampValue(time / duration, 0, 1);
  return (
    <div
      data-slot='scrub-bar-buffered'
      aria-hidden='true'
      className={cn(
        'pointer-events-none absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-muted-foreground/25',
        'transition-transform duration-150 ease-out motion-reduce:transition-none',
        'pointer-fine:group-hover/track:scale-y-150 group-focus-visible/track:scale-y-150 group-data-[dragging=true]/track:scale-y-150',
        className
      )}
      style={{ width: `${ratio * 100}%` }}
      {...props}
    />
  );
}

/**
 * The grab handle. Position is written imperatively during drags. At rest it
 * is a small dot on the rail; it grows to full size under hover, focus or
 * drag, and lifts its shadow while a drag is open — the same idiom YouTube
 * and pro editors use so the transport reads quiet until the hand arrives.
 */
export function ScrubBarThumb({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const { thumbRef, value, duration } = useScrubBar('ScrubBarThumb');
  const ratio = clampValue(value / duration, 0, 1);
  return (
    <div
      data-slot='scrub-bar-thumb'
      ref={thumbRef}
      aria-hidden='true'
      className={cn(
        'pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary shadow-md',
        'scale-[0.6] transition-[scale,box-shadow] duration-150 ease-out motion-reduce:transition-none',
        'pointer-fine:group-hover/track:scale-100 group-focus-visible/track:scale-100 group-data-[dragging=true]/track:scale-100 group-data-[dragging=true]/track:shadow-lg',
        className
      )}
      style={{ left: `${ratio * 100}%` }}
      {...props}
    />
  );
}

export interface ScrubBarTimeLabelProps extends HTMLAttributes<HTMLSpanElement> {
  /**
   * Seconds to display. Omit to bind the label to the bar's position: it
   * then updates imperatively during drags — live with the finger, without
   * React re-rendering — exactly like the playhead itself.
   */
  time?: number;
  /** Formatter. Default m:ss / h:mm:ss via voice-core formatClock. */
  format?: (seconds: number) => string;
}

/** A timestamp. Numbers are physical: always dir=ltr with tabular figures. */
export function ScrubBarTimeLabel({
  time,
  format = formatClock,
  className,
  ...props
}: ScrubBarTimeLabelProps) {
  const { value, duration, dragTimeRef, labelsRef } = useScrubBar('ScrubBarTimeLabel');
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const bound = time === undefined;

  useEffect(() => {
    if (!bound) return;
    const node = innerRef.current;
    if (!node) return;
    const labels = labelsRef.current;
    labels.set(node, format);
    return () => {
      labels.delete(node);
    };
  }, [bound, format, labelsRef]);

  // A re-render landing mid-drag must read the drag position, not the stale
  // prop — otherwise the readout flickers backwards for a frame.
  const shown = time ?? dragTimeRef.current ?? value;
  return (
    <span
      data-slot='scrub-bar-time-label'
      ref={innerRef}
      className={cn('text-muted-foreground text-xs tabular-nums', className)}
      {...props}
      dir='ltr'
    >
      {format(clampValue(shown, 0, Math.max(duration, 0)))}
    </span>
  );
}
