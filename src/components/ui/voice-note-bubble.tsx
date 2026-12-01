'use client';

import { useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { Pause, Play } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, formatClock, formatTimePosition } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { Waveform } from '@/components/ui/waveform';
/**
 * The voice note as a chat artifact: peaks, play control, duration — the
 * rendering messaging apps converged on a decade ago, done honestly.
 *
 * Composition, not monolith: the bubble is a direct child of Message (it IS
 * the bubble surface — do not wrap it in MessageContent, or the anatomy
 * double-wraps). Lane colors and the corner cascade flow from the enclosing
 * message's data-from exactly like MessageContent: user notes ride
 * --voice-user, assistant notes --voice-agent, and consecutive same-sender
 * notes zip into the grouping cascade. Standalone (no Message ancestor) the
 * bubble renders in the assistant lane — inbound is the common case.
 *
 * Honesty rules:
 *
 * - `peaks` are the recording's true waveform, produced at capture time
 *   (voice-note-recorder commits them with the blob) or server-side. The
 *   component NEVER invents them: without peaks the note renders as playable
 *   audio with a flat baseline and no seek affordance — playback position is
 *   still painted, but pretending to know the loudness shape of audio the
 *   component has not decoded would be a lie. (Decoding arbitrary audio for
 *   peaks is possible but expensive and lossy; it is the host's call, not a
 *   default.)
 * - The progress layer is paint-only: a rAF loop reads audio.currentTime and
 *   rewrites the overlay's clip-path imperatively — zero React renders per
 *   frame, and the position can never disagree with the audio because the
 *   audio element IS the source of truth. The loop parks while paused,
 *   hidden or offscreen.
 * - Media time is physical: the waveform stack forces dir="ltr", progress
 *   wipes inline with real time in every locale, and the time readout is
 *   tabular-nums Latin digits. The ROW around it stays logical — the play
 *   button sits at inline-start, mirroring into RTL threads with the rest
 *   of the anatomy.
 * - Seek exists only when peaks exist (the waveform is the seek surface —
 *   voice-note length makes a scrubber redundant). Click or arrow keys,
 *   discrete input, commits immediately. Long-form scrubbing is
 *   audio-player's job, not this component's.
 */

export interface VoiceNoteBubbleLabels {
  /** aria-label while paused. Default "Play voice note". */
  play?: string;
  /** aria-label while playing. Default "Pause voice note". */
  pause?: string;
  /** aria-label of the waveform seek slider. Default "Seek in voice note". */
  seek?: string;
}

const DEFAULT_LABELS: Required<VoiceNoteBubbleLabels> = {
  play: 'Play voice note',
  pause: 'Pause voice note',
  seek: 'Seek in voice note'
};

function totalLabel(seconds: number | null): string {
  return seconds !== null && Number.isFinite(seconds) ? formatClock(seconds) : '--:--';
}

export interface VoiceNoteBubbleProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Audio URL (object URL or remote). Required — the note is its audio. */
  src: string;
  /**
   * Peak magnitudes in [0,1] of the recording, in time order. Omit when
   * unknown: the note stays playable but renders an honest flat baseline
   * with no seek surface. voice-note-recorder commits these with the blob.
   */
  peaks?: readonly number[];
  /** Total duration in milliseconds, when known ahead of metadata. */
  durationMs?: number;
  /** Waveform height in px. Default 28. */
  waveformHeight?: number;
  /** Canvas bar corner radius in px — geometry parameter, token-independent.
      Default 1.5 (the neutral rounded look); pass 0 in rectangular presets. */
  barRadius?: number;
  /** aria-label overrides. */
  labels?: VoiceNoteBubbleLabels;
  /** Fired when playback starts or pauses — for hosts mirroring state. */
  onPlayingChange?: (playing: boolean) => void;
}

export function VoiceNoteBubble({
  src,
  peaks = [],
  durationMs,
  waveformHeight = 28,
  barRadius = 1.5,
  labels,
  onPlayingChange,
  className,
  ...props
}: VoiceNoteBubbleProps) {
  const merged = { ...DEFAULT_LABELS, ...labels };
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  /** Media-reported duration in seconds — a discrete metadata event, exactly
      the granularity React state is allowed to know. */
  const [mediaSeconds, setMediaSeconds] = useState<number | null>(null);
  const playingRef = useRef(false);
  playingRef.current = playing;

  const seekable = peaks.length > 0;
  const totalSeconds =
    durationMs !== undefined && Number.isFinite(durationMs) ? Math.max(0, durationMs / 1000) : null;

  /** Imperative paint: clip the overlay to the played fraction, update the
      readout. The ONLY writer of both — React never re-renders for position.
      The seek slider's aria follows the same paint: playback IS the position,
      so a screen reader user hears the note advance instead of the cursor
      freezing mid-waveform while the wipe moves. All imperative — the pump
      already runs for the wipe, and the attributes ride its frames. */
  const paintPosition = useStableCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    // Media truth beats the metadata prop: containers report duration after
    // padding and latency honestly; the prop is the pre-metadata stand-in.
    const duration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalSeconds;
    const ratio = duration && duration > 0 ? clamp01(audio.currentTime / duration) : 0;
    if (overlayRef.current) {
      overlayRef.current.style.clipPath = `inset(0 ${((1 - ratio) * 100).toFixed(2)}% 0 0)`;
    }
    if (timeRef.current) {
      timeRef.current.textContent =
        ratio > 0 && duration ? formatClock(audio.currentTime) : totalLabel(duration);
    }
    if (seekable && duration && duration > 0) {
      const slider = waveformRef.current?.querySelector<HTMLElement>('[role=slider]');
      if (slider) {
        slider.setAttribute('aria-valuenow', audio.currentTime.toFixed(2));
        slider.setAttribute('aria-valuetext', formatTimePosition(audio.currentTime, duration));
      }
    }
  });

  // The playback paint loop: runs only while playing, parks hidden/offscreen.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let running = false;
    let inView = true;
    const root = overlayRef.current?.parentElement;

    const tick = () => {
      if (!running) return;
      paintPosition();
      raf = requestAnimationFrame(tick);
    };
    const evaluate = () => {
      const shouldRun = !document.hidden && inView;
      if (shouldRun && !running) {
        running = true;
        raf = requestAnimationFrame(tick);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
    };
    let observer: IntersectionObserver | null = null;
    if (root) {
      observer = new IntersectionObserver((entries) => {
        inView = entries[0]?.isIntersecting ?? true;
        evaluate();
      });
      observer.observe(root);
    }
    document.addEventListener('visibilitychange', evaluate);
    evaluate();
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', evaluate);
    };
  }, [playing, paintPosition]);

  // Discrete audio events drive React state — play/pause/ended are events,
  // not frames. Everything positional repaints imperatively on top.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      setPlaying(false);
      paintPosition();
    };
    const onEnded = () => {
      // Rest state: position rewinds and the readout returns to the total —
      // an ended note is ready to play again, not frozen mid-waveform.
      audio.currentTime = 0;
      setPlaying(false);
      paintPosition();
    };
    const onLoaded = () => {
      paintPosition();
      // Metadata is a discrete event: the duration reaching React is what
      // lets the seek slider declare its time range — peaks alone never
      // carry units, the container does.
      setMediaSeconds(
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null
      );
    };
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('durationchange', onLoaded);
    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('durationchange', onLoaded);
    };
  }, [paintPosition, src]);

  const stablePlayingChange = useStableCallback((next: boolean) => onPlayingChange?.(next));

  useEffect(() => {
    stablePlayingChange(playing);
  }, [playing, stablePlayingChange]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingRef.current) {
      audio.pause();
    } else {
      void audio.play().catch(() => undefined);
    }
  };

  const seekToPeak = (peakIndex: number) => {
    const audio = audioRef.current;
    if (!audio || !seekable || peaks.length === 0) return;
    const duration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : totalSeconds;
    if (!duration || duration <= 0) return;
    audio.currentTime = (peakIndex / peaks.length) * duration;
    paintPosition();
  };

  return (
    <div
      data-slot='voice-note-bubble'
      className={cn(
        // The bubble surface. Base lane is the assistant lane — inbound voice
        // notes are the common standalone case; the user-lane group-data
        // variants override inside a Message. Corner anatomy mirrors
        // MessageContent exactly: asymmetric tail, and the grouping cascade
        // zips consecutive same-sender notes into a run.
        'flex w-64 max-w-full items-center gap-2 rounded-2xl px-2.5 py-2',
        'bg-[var(--voice-agent,var(--muted))] text-[var(--voice-agent-foreground,var(--foreground))]',
        'group-data-[from=user]/message:bg-[var(--voice-user,var(--primary))] group-data-[from=user]/message:text-[var(--voice-user-foreground,var(--primary-foreground))]',
        'group-data-[from=user]/message:rounded-ee-xs group-data-[from=assistant]/message:rounded-es-xs',
        '[[data-slot=message][data-from=user]:has(+[data-slot=message][data-from=user])_&]:rounded-ee-sm',
        '[[data-slot=message][data-from=assistant]:has(+[data-slot=message][data-from=assistant])_&]:rounded-es-sm',
        '[[data-slot=message][data-from=user]+[data-slot=message][data-from=user]_&]:rounded-se-sm',
        '[[data-slot=message][data-from=assistant]+[data-slot=message][data-from=assistant]_&]:rounded-ss-sm',
        className
      )}
      {...props}
    >
      {/* The audio element is the single source of truth: every pixel of
          playback state on screen derives from its events and its clock.
          display:none removes it from the accessibility tree entirely — the
          play button and the seek slider are the note's accessible surface —
          so it deliberately carries no label of its own. Voice notes carry
          no caption tracks: the recording is user speech captured seconds
          ago; a fake empty track would be worse than none. */}
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption, jsx-a11y/control-has-associated-label -- voice notes are uncaptioned user speech; display:none removes the element from the a11y tree entirely, the play button and seek slider are its accessible surface */}
      <audio ref={audioRef} src={src} preload='metadata' className='hidden' />
      <button
        type='button'
        data-slot='voice-note-play'
        aria-label={playing ? merged.pause : merged.play}
        onClick={toggle}
        className={cn(
          'grid size-8 shrink-0 place-items-center rounded-full transition-[scale,opacity] active:scale-95 motion-reduce:transition-none',
          'focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          // The accent contract, lane-aware. --voice-accent wins when the
          // theme defines it. The FALLBACK cannot be --primary: in a stock
          // shadcn theme the user lane IS --primary (the lane fallback), and
          // primary-on-primary renders an invisible play button on exactly
          // the lane voice notes favor. Inverting the lane's own pair —
          // lane-foreground ink on lane-surface fill — is the lane-aware
          // reading of the same contract and is contrast-true in every theme:
          // the ink exists to be read on that surface by definition.
          'bg-[var(--voice-accent,var(--voice-agent-foreground,var(--foreground)))] text-[var(--voice-accent-foreground,var(--voice-agent,var(--muted)))]',
          'group-data-[from=user]/message:bg-[var(--voice-accent,var(--voice-user-foreground,var(--primary-foreground)))] group-data-[from=user]/message:text-[var(--voice-accent-foreground,var(--voice-user,var(--primary)))]'
        )}
      >
        {playing ? (
          <Pause aria-hidden='true' className='size-3.5 fill-current' />
        ) : (
          // The play triangle nudges RIGHT by a pixel — optical centering: a
          // centered triangle reads as leaning backwards. Physical, never
          // logical: the glyph points in the direction media time flows,
          // which is rightward in every locale — so the correction is pl-px
          // and must not mirror into RTL the way padding-inline would.
          <Play aria-hidden='true' className='size-3.5 fill-current pl-px' />
        )}
      </button>
      <div
        data-slot='voice-note-waveform'
        dir='ltr'
        ref={waveformRef}
        className='relative min-w-0 flex-1'
      >
        {/* Base layer: the full waveform at rest strength, dimmed so played
            progress reads as emphasis. It carries the seek interaction — and
            only when seek exists: a flat baseline must not announce a seek
            affordance it does not have. The duration hands the slider its
            time units, so positions announce in seconds ("0:01 of 0:03"),
            never in peak indices. */}
        <div className='opacity-35'>
          <Waveform
            data={peaks}
            height={waveformHeight}
            barWidth={2}
            barGap={1}
            barRadius={barRadius}
            minBarHeight={2}
            fadeEdges={false}
            duration={mediaSeconds ?? totalSeconds ?? undefined}
            onBarClick={seekable ? seekToPeak : undefined}
            label={seekable ? merged.seek : undefined}
          />
        </div>
        {/* Progress overlay: the same waveform at full strength, clipped
            imperatively to the played fraction. identical geometry because
            both layers fill the same box; paint-only, pointer-transparent. */}
        <div
          ref={overlayRef}
          aria-hidden='true'
          className='pointer-events-none absolute inset-0'
          style={{ clipPath: 'inset(0 100% 0 0)' }}
        >
          <Waveform
            data={peaks}
            height={waveformHeight}
            barWidth={2}
            barGap={1}
            barRadius={barRadius}
            minBarHeight={2}
            fadeEdges={false}
          />
        </div>
      </div>
      <span
        data-slot='voice-note-time'
        ref={timeRef}
        dir='ltr'
        className='shrink-0 text-[11px] tabular-nums opacity-80'
      >
        {totalLabel(totalSeconds)}
      </span>
    </div>
  );
}
