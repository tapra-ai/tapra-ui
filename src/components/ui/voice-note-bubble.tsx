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
 * - One sound at a time: bubbles join the same audio-focus discipline the
 *   audio player does — starting one note pauses every other note on the
 *   page, the behavior messaging apps already taught users. A voice note
 *   that keeps playing under a second one is cacophony, not freedom.
 * - The countdown reads remaining time, descending: messaging surfaces speak
 *   "how much is left", never elapsed — and the count freezes honestly when
 *   paused, at exactly the position the wipe shows.
 */

/**
 * The colocated CSS: transport choreography that utilities cannot express.
 *
 * - The press sentence is per-property asymmetric, shared with the audio
 *   player's transport family: colors snap in fast on hover (100ms) and
 *   settle out slow (150ms), while scale presses in fast (110ms) and
 *   releases slow (200ms) — rest/hover/press/release reading as one
 *   continuous physical gesture. One transition-duration cannot express
 *   the split, so the pairs live here, all on the canonical ease.
 * - The hover light: the accent fill lifts a seventh brighter under the
 *   pointer. Filter, not a color swap — the lane-aware fallback chain is
 *   resolution work no second color value could reproduce, and brightness
 *   reads as light landing on the surface rather than the surface becoming
 *   a different object.
 * - The wipe edge transition: opacity only, and only because the hairline
 *   fades at the wipe's extremes. Position never transitions — it is the
 *   audio clock, painted imperatively; a lagging playhead would be a lie.
 * - Reduced motion: press scale disappears entirely (transforms carry no
 *   information here), while colors keep their fast quiet choreography and
 *   the morph crossfade stays — nothing reads as frozen.
 */
const VOICE_NOTE_CSS = `
[data-slot='voice-note-play'],
[data-slot='voice-note-speed'] {
  transition:
    background-color 150ms cubic-bezier(0.22, 1, 0.36, 1),
    color 150ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 150ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 150ms cubic-bezier(0.22, 1, 0.36, 1),
    scale 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-note-play']:hover,
[data-slot='voice-note-speed']:hover {
  filter: brightness(1.07);
  transition:
    background-color 100ms cubic-bezier(0.22, 1, 0.36, 1),
    color 100ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 100ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 100ms cubic-bezier(0.22, 1, 0.36, 1),
    scale 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-note-play']:active,
[data-slot='voice-note-speed']:active {
  scale: 0.96;
  transition:
    background-color 110ms cubic-bezier(0.22, 1, 0.36, 1),
    color 110ms cubic-bezier(0.22, 1, 0.36, 1),
    filter 110ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 110ms cubic-bezier(0.22, 1, 0.36, 1),
    scale 110ms cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-play'],
  [data-slot='voice-note-speed'] {
    scale: 1 !important;
  }
}
[data-slot='voice-note-wipe-edge'] {
  transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-wipe-edge'] {
    transition: none;
  }
}
`;

export interface VoiceNoteBubbleLabels {
  /** aria-label while paused. Default "Play voice note". */
  play?: string;
  /** aria-label while playing. Default "Pause voice note". */
  pause?: string;
  /** aria-label of the waveform seek slider. Default "Seek in voice note". */
  seek?: string;
  /**
   * aria-label template of the speed chip; `{rate}` is replaced with the
   * current rate ("1.5x"). Default "Playback speed, currently {rate}".
   */
  speed?: string;
}

const DEFAULT_LABELS: Required<VoiceNoteBubbleLabels> = {
  play: 'Play voice note',
  pause: 'Pause voice note',
  seek: 'Seek in voice note',
  speed: 'Playback speed, currently {rate}'
};

/** The rate cycle the chip walks. 1x always participates; the cycle order
    is the order given, exactly like the audio player's speed menu. */
const DEFAULT_SPEEDS: readonly number[] = [1, 1.5, 2];

/** The human label of a rate — "1x", "1.5x" — never FP-noise. */
function rateLabel(rate: number): string {
  return `${Math.round(rate * 100) / 100}x`;
}

/**
 * One clock rounding for BOTH the rest label and the countdown — the floor
 * formatClock already implements — because a bubble whose first tick lands
 * one second off its rest display contradicts itself. The floor is the
 * instrument convention: a countdown never claims time that has already
 * passed, and the final second reads 0:00 the way every countdown surface
 * does — the note ends exactly as it hits zero, whereupon the readout
 * resets to the total, ready to play again.
 */
function totalLabel(seconds: number | null): string {
  return seconds !== null && Number.isFinite(seconds) ? formatClock(seconds) : '--:--';
}

/**
 * The audio-focus group for voice notes: every bubble that starts pauses
 * the rest. Module-level because the group spans independent React trees;
 * copy-paste registries accept that separate copies form separate groups —
 * the same trade the audio player makes.
 */
const noteFocusGroup = new Set<HTMLAudioElement>();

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
  /**
   * The playback-rate cycle the chip walks, in order. Default [1, 1.5, 2] —
   * the cycle messaging apps converged on. Pass an empty array to remove
   * the chip entirely (a note that always plays at natural speed).
   */
  speeds?: readonly number[];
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
  speeds = DEFAULT_SPEEDS,
  labels,
  onPlayingChange,
  className,
  ...props
}: VoiceNoteBubbleProps) {
  const merged = { ...DEFAULT_LABELS, ...labels };
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const edgeRef = useRef<HTMLDivElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const waveformRef = useRef<HTMLDivElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  /** Media-reported duration in seconds — a discrete metadata event, exactly
      the granularity React state is allowed to know. */
  const [mediaSeconds, setMediaSeconds] = useState<number | null>(null);
  const playingRef = useRef(false);
  playingRef.current = playing;

  const seekable = peaks.length > 0;
  const totalSeconds =
    durationMs !== undefined && Number.isFinite(durationMs) ? Math.max(0, durationMs / 1000) : null;

  /** Imperative paint: clip the overlay to the played fraction, place the
      wipe edge, update the countdown. The ONLY writer of all three — React
      never re-renders for position. The countdown is time REMAINING, the
      unit messaging surfaces speak: it descends while playing and freezes
      honestly at the paused position, in the same floor-rounded figures
      the rest label uses, so the first tick never contradicts the total.
      The seek slider's aria follows the same paint: playback IS the
      position, so a screen reader user hears the note advance instead of
      the cursor freezing mid-waveform while the wipe moves. All imperative
      — the pump already runs for the wipe, and the attributes ride its
      frames. */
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
    if (edgeRef.current) {
      edgeRef.current.style.left = `${(ratio * 100).toFixed(2)}%`;
      // At the extremes the hairline would overhang the first or last bar:
      // it fades rather than sticking out — the boundary truth is already
      // carried by the wipe itself there.
      edgeRef.current.style.opacity = ratio <= 0.002 || ratio >= 0.998 ? '0' : '1';
    }
    if (timeRef.current) {
      // Remaining, never elapsed: "0:02" means two seconds of note left.
      // The textContent write is guarded — the string changes once per
      // second at most, and DOM text writes are not free at 60fps.
      const remaining = ratio > 0 && duration ? Math.max(0, duration - audio.currentTime) : null;
      const next =
        remaining !== null && duration ? formatClock(remaining) : totalLabel(duration);
      if (timeRef.current.textContent !== next) timeRef.current.textContent = next;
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
    const onPlay = () => {
      // Audio focus: a starting note pauses every other note on the page —
      // one voice at a time, the discipline messaging apps enforce.
      for (const other of noteFocusGroup) {
        if (other !== audio) other.pause();
      }
      setPlaying(true);
    };
    const onPause = () => {
      setPlaying(false);
      paintPosition();
    };
    const onEnded = () => {
      // Rest state: position rewinds, the readout returns to the total and
      // the rate resets to natural — an ended note is ready to play again
      // exactly as it first presented, not frozen mid-waveform at a speed
      // the listener borrowed for one pass.
      audio.currentTime = 0;
      audio.playbackRate = 1;
      audio.defaultPlaybackRate = 1;
      setRate(1);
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
    const onRateChange = () => {
      // The mirror stays honest even for rate writes the chip did not make
      // (a host reaching the element, a browser clamp).
      setRate(audio.playbackRate);
    };
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('durationchange', onLoaded);
    audio.addEventListener('ratechange', onRateChange);
    return () => {
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('durationchange', onLoaded);
      audio.removeEventListener('ratechange', onRateChange);
    };
  }, [paintPosition, src]);

  // Audio-focus membership: one sound at a time across every note on the page.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    noteFocusGroup.add(audio);
    return () => {
      noteFocusGroup.delete(audio);
    };
  }, []);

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

  // The speed cycle: steps in the order given, wrapping — 1x need not be
  // first (the cycle is the consumer's), only present. Selection is a fact:
  // instant, no travel, the way the audio player's rate menu treats it.
  const cycleSpeed = () => {
    const audio = audioRef.current;
    if (!audio || speeds.length === 0) return;
    const index = speeds.findIndex((step) => Math.abs(step - rate) < 0.001);
    const next = speeds[(index + 1) % speeds.length] ?? 1;
    audio.playbackRate = next;
    // defaultPlaybackRate survives load(): the rate would stick across a
    // source swap without waiting for anything to re-apply it.
    audio.defaultPlaybackRate = next;
    setRate(next);
  };

  const speedActive = Math.abs(rate - 1) > 0.001;

  return (
    <div
      data-slot='voice-note-bubble'
      className={cn(
        // The bubble surface. Base lane is the assistant lane — inbound voice
        // notes are the common standalone case; the user-lane group-data
        // variants override inside a Message. Corner anatomy mirrors
        // MessageContent exactly: asymmetric tail, and the grouping cascade
        // zips consecutive same-sender notes into a run.
        'relative flex w-64 max-w-full items-center gap-2 rounded-2xl px-2.5 py-2',
        'bg-[var(--voice-agent,var(--muted))] text-[var(--voice-agent-foreground,var(--foreground))]',
        'group-data-[from=user]/message:bg-[var(--voice-user,var(--primary))] group-data-[from=user]/message:text-[var(--voice-user-foreground,var(--primary-foreground))]',
        'group-data-[from=user]/message:rounded-ee-xs group-data-[from=assistant]/message:rounded-es-xs',
        '[[data-slot=message][data-from=user]:has(+[data-slot=message][data-from=user])_&]:rounded-ee-sm',
        '[[data-slot=message][data-from=assistant]:has(+[data-slot=message][data-from=assistant])_&]:rounded-es-sm',
        '[[data-slot=message][data-from=user]+[data-slot=message][data-from=user]_&]:rounded-se-sm',
        '[[data-slot=message][data-from=assistant]+[data-slot=message][data-from=assistant]_&]:rounded-ss-sm',
        // The hairline edge, identical to MessageContent's: a 1px inset ring
        // at 7% foreground. The voice note is a bubble — without it, muted
        // lanes on dark pages read as smudges where every text bubble reads
        // as a surface. ::after inherits the cascading border-radius for
        // free and sits over the lane fill without touching layout.
        'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-foreground/7 after:content-[""]',
        className
      )}
      {...props}
    >
      {/* href/precedence dedupes identical blocks across instances (React 19):
          one style element per page no matter how many notes a thread holds. */}
      <style href='voice-note-bubble' precedence='default'>
        {VOICE_NOTE_CSS}
      </style>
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
        data-playing={playing || undefined}
        aria-label={playing ? merged.pause : merged.play}
        onClick={toggle}
        className={cn(
          // shrink-0 is load-bearing, not hygiene: transport buttons are
          // fixed chrome, and without it the greedy flexible waveform
          // compresses the button to zero width inside narrow rows.
          'relative grid size-8 shrink-0 place-items-center rounded-full focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          // A 32px circle is the right visual size inside the compact row,
          // but a finger is not 32px: the hit area extends 3px past the box
          // in every direction (38px effective) via the pseudo-element —
          // the same invisible-growth idiom the audio player's transport
          // uses. Layout and the focus ring keep the tight box; only the
          // press zone grows.
          'before:absolute before:-inset-[3px] before:rounded-full before:content-[""]',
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
        {/* The transport face is a composed morph, not a swap: play and
            pause are two glyphs sharing one center, each crossfading
            through a mid-scale so neither pops — the same sentence the
            audio player's transport speaks, at compact size. Forward-in-time
            is physical right in every locale: media direction never mirrors,
            so no rtl inversion anywhere in the glyph geometry. */}
        <span
          aria-hidden='true'
          className={cn(
            'absolute inset-0 flex items-center justify-center transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            playing ? 'scale-[0.55] opacity-0' : 'scale-100 opacity-100'
          )}
        >
          {/* Optical centering: a triangle's visual center sits right of its
              box center — the math center reads as leaning backwards. The
              correction is a PHYSICAL translate, never logical padding: it
              must not flip in RTL, because the glyph itself never flips. */}
          <Play className='size-3.5 translate-x-[0.5px] fill-current' />
        </span>
        <span
          aria-hidden='true'
          className={cn(
            'absolute inset-0 flex items-center justify-center transition-[opacity,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            playing ? 'scale-100 opacity-100' : 'scale-[0.55] opacity-0'
          )}
        >
          <Pause className='size-3.5 fill-current' />
        </span>
      </button>
      <div
        data-slot='voice-note-waveform'
        dir='ltr'
        ref={waveformRef}
        className='relative min-w-0 flex-1'
      >
        {/* Base layer: the full waveform, dimmed so played progress reads
            as emphasis. The dimming is INK, not an opacity wrapper: a
            wrapper's opacity would dim the seek slider's focus-visible
            ring to a third of its strength — a keyboard affordance
            whispering on exactly the surface keyboard users need it on —
            where translucent ink dims only what the canvas paints. The
            canvas parses color-mix directly (verified), currentColor being
            the lane foreground, so the unplayed material recedes in the
            lane's own ink at 40% — the karaoke contract the family shares.
            This layer carries the seek interaction — and only when seek
            exists: a flat baseline must not announce a seek affordance it
            does not have. The duration hands the slider its time units, so
            positions announce in seconds ("0:01 of 0:03"), never in peak
            indices. */}
        <Waveform
          data={peaks}
          height={waveformHeight}
          barWidth={3}
          barGap={2}
          barRadius={barRadius}
          barColor='color-mix(in oklab, currentColor 40%, transparent)'
          minBarHeight={2}
          fadeEdges={false}
          duration={mediaSeconds ?? totalSeconds ?? undefined}
          onBarClick={seekable ? seekToPeak : undefined}
          label={seekable ? merged.seek : undefined}
        />
        {/* The karaoke sentence, shared with the waveform family: the same
            bars at full strength, clipped imperatively to the played
            fraction. Identical geometry because both layers fill the same
            box; paint-only, pointer-transparent. */}
        <div
          ref={overlayRef}
          aria-hidden='true'
          className='pointer-events-none absolute inset-0'
          style={{ clipPath: 'inset(0 100% 0 0)' }}
        >
          <Waveform
            data={peaks}
            height={waveformHeight}
            barWidth={3}
            barGap={2}
            barRadius={barRadius}
            minBarHeight={2}
            fadeEdges={false}
          />
        </div>
        {/* The playhead hairline: the lane-aware accent ink riding the wipe
            boundary, imperatively positioned with the clip — the compact
            echo of the audio player's wipe edge. It fades at the extremes
            rather than overhanging the surface, and never transitions
            position: the edge IS the audio clock, and a lagging playhead
            would be a lie. */}
        <div
          data-slot='voice-note-wipe-edge'
          ref={edgeRef}
          aria-hidden='true'
          className={cn(
            'pointer-events-none absolute inset-y-0 w-[1.5px] -translate-x-1/2 rounded-full opacity-0',
            'bg-[var(--voice-accent,var(--voice-agent-foreground,var(--foreground)))]',
            'group-data-[from=user]/message:bg-[var(--voice-accent,var(--voice-user-foreground,var(--primary-foreground)))]'
          )}
          style={{ left: '0%' }}
        />
      </div>
      <span
        data-slot='voice-note-time'
        ref={timeRef}
        dir='ltr'
        className='shrink-0 font-mono text-[11px] leading-none tabular-nums opacity-80'
      >
        {totalLabel(totalSeconds)}
      </span>
      {speeds.length > 0 ? (
        <button
          type='button'
          data-slot='voice-note-speed'
          data-active={speedActive || undefined}
          aria-label={merged.speed.replace('{rate}', rateLabel(rate))}
          onClick={cycleSpeed}
          dir='ltr'
          className={cn(
            // Present at rest so the layout never shifts — a control that
            // appears only while playing is one nobody discovers — but quiet:
            // bare mono digits in the countdown's register, the fill arriving
            // with the hand (hover) or the fact (a non-1x rate, which is a
            // fact, not a position: it deepens in place, never travels).
            'relative flex h-5 shrink-0 items-center justify-center rounded-full px-1.5 font-mono text-[10px] leading-none font-medium tabular-nums select-none',
            'focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
            speedActive
              ? 'bg-[color-mix(in_oklab,currentColor_16%,transparent)] opacity-100'
              : 'opacity-70 hover:bg-[color-mix(in_oklab,currentColor_12%,transparent)] hover:opacity-100',
            // 20px tall reads right next to the 11px readout; the press
            // zone is not. The hit area extends past the box — 32px tall,
            // wider than the pill — through the pseudo-element, the same
            // invisible-growth idiom the whole transport family uses.
            'before:absolute before:-inset-y-1.5 before:-inset-x-1 before:rounded-full before:content-[""]'
          )}
        >
          {rateLabel(rate)}
        </button>
      ) : null}
    </div>
  );
}
