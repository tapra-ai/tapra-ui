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
import { formatClock, timeFromPointer, clampValue } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';

/**
 * The precision scrub control: a draggable playhead slider built to the
 * studio drag-physics contract.
 *
 * - Zero React renders during a drag. pointermove writes the fill, thumb and
 *   aria-valuenow straight into the DOM; React learns the position once, on
 *   release, through onScrubEnd. `onScrub` fires per move for consumers that
 *   need live positions — wiring it to setState is the consumer's choice,
 *   not this component's cost.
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
 */

interface ScrubBarContextValue {
  duration: number;
  value: number;
  onScrub?: (time: number) => void;
  onScrubStart?: (time: number) => void;
  onScrubEnd?: (time: number) => void;
  disabled: boolean;
  /** Track element registry: the track writes geometry here for siblings. */
  progressRef: React.RefObject<HTMLDivElement | null>;
  thumbRef: React.RefObject<HTMLDivElement | null>;
  /** Imperative position writer shared by drag, keys and value updates. */
  writeRatio: (ratio: number) => void;
  trackRef: React.RefObject<HTMLDivElement | null>;
  dragTimeRef: React.MutableRefObject<number | null>;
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
  children?: ReactNode;
}

export function ScrubBar({
  duration,
  value,
  onScrub,
  onScrubStart,
  onScrubEnd,
  disabled = false,
  className,
  children,
  ...props
}: ScrubBarProps) {
  const progressRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragTimeRef = useRef<number | null>(null);

  const span = Math.max(Number.isFinite(duration) ? duration : 0, 0.01);

  const writeRatio = useMemo<ScrubBarContextValue['writeRatio']>(
    () => (ratio) => {
      const percent = `${clampValue(ratio, 0, 1) * 100}%`;
      if (progressRef.current) progressRef.current.style.width = percent;
      if (thumbRef.current) thumbRef.current.style.left = percent;
      trackRef.current?.setAttribute('aria-valuenow', (ratio * span).toFixed(2));
    },
    [span]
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
      progressRef,
      thumbRef,
      trackRef,
      writeRatio,
      dragTimeRef
    }),
    [span, value, scrubStable, startStable, endStable, disabled, writeRatio]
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
    trackRef,
    writeRatio,
    dragTimeRef
  } = useScrubBar('ScrubBarTrack');

  const draggingRef = useRef(false);
  const activePointerRef = useRef<number | null>(null);

  const endDrag = (clientX: number | null) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    activePointerRef.current = null;
    const track = trackRef.current;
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
    const current = dragTimeRef.current ?? value;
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

  return (
    <div
      data-slot='scrub-bar-track'
      ref={trackRef}
      role='slider'
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={dragTimeRef.current ?? value}
      aria-valuetext={formatClock(dragTimeRef.current ?? value)}
      aria-disabled={disabled || undefined}
      // Media time is physical: it runs left-to-right in every locale.
      dir='ltr'
      className={cn(
        'relative h-4 w-full cursor-pointer touch-pan-y select-none',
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
    >
      {children}
    </div>
  );
}

/** The rail the playhead travels. Purely visual; pointer events pass through to the track. */
export function ScrubBarRail({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot='scrub-bar-rail'
      className={cn(
        'pointer-events-none absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-muted',
        className
      )}
      {...props}
    />
  );
}

/** The filled portion. Width is written imperatively during drags. */
export function ScrubBarProgress({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const { progressRef, value, duration } = useScrubBar('ScrubBarProgress');
  return (
    <div
      data-slot='scrub-bar-progress'
      ref={progressRef}
      className={cn(
        'pointer-events-none absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-primary',
        className
      )}
      style={{ width: `${clampValue(value / duration, 0, 1) * 100}%` }}
      {...props}
    />
  );
}

/** The grab handle. Position is written imperatively during drags. */
export function ScrubBarThumb({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  const { thumbRef, value, duration } = useScrubBar('ScrubBarThumb');
  return (
    <div
      data-slot='scrub-bar-thumb'
      ref={thumbRef}
      aria-hidden='true'
      className={cn(
        'pointer-events-none absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-background bg-primary shadow-md transition-transform',
        className
      )}
      style={{ left: `${clampValue(value / duration, 0, 1) * 100}%` }}
      {...props}
    />
  );
}

export interface ScrubBarTimeLabelProps extends HTMLAttributes<HTMLSpanElement> {
  /** Seconds to display; defaults to the bar's current value. */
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
  const { value, duration } = useScrubBar('ScrubBarTimeLabel');
  const shown = time ?? value;
  return (
    <span
      data-slot='scrub-bar-time-label'
      dir='ltr'
      className={cn('text-xs text-muted-foreground tabular-nums', className)}
      {...props}
    >
      {format(clampValue(shown, 0, Math.max(duration, 0)))}
    </span>
  );
}
