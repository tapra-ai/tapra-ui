'use client';

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  type CSSProperties,
  type HTMLAttributes,
  type MutableRefObject
} from 'react';

import { cn } from '@/lib/utils';
import {
  isolateRuns,
  sequenceDirection,
  tokenDirections,
  type TranscriptWord
} from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';

/**
 * Caption rendering surface: timed cues over media, with word-level karaoke.
 *
 * This component renders NO media — it is the overlay. Place it inside a
 * positioned container next to your video/audio element and drive it with
 * the same clock: playback paint is imperative (data-attribute flips at rAF
 * rate), so a feature film's worth of cues costs the same per tick as a clip.
 *
 * Caption typography follows broadcast practice, not chat practice:
 * - Cues resolve their own direction from script weight — a French caption
 *   line and a Derja caption line in the same video each shape correctly.
 * - Words group into directional isolates, same as the transcript viewer:
 *   code-switched dialogue never reorders.
 * - The text container is centered but each line resolves internally, so
 *   alignment matches reading direction, not player chrome.
 * - Cues hard-cut in and out — broadcast captions never fade; a crossfade
 *   makes two captions readable as one, which is a wrong answer.
 *
 * Karaoke is a three-state machine per word, recomputed from the clock every
 * frame (so seeking backward un-lights correctly): `data-current` on the word
 * being spoken (the accent emphasis — karaoke belongs to the present),
 * `data-lit` on words already spoken (full strength), and unspoken words at
 * 85% opacity so the frontier is legible without dimming the line away.
 * Words without timing stay unlit: guessing is lying.
 *
 * Styling is tokens all the way down: --subtitle-color / --subtitle-bg /
 * --subtitle-active-word, each with use-site fallbacks. Font size scales
 * with the container via cqw (container query units), so captions look right
 * at any player size without a resize observer.
 */

export interface SubtitleCue {
  /** Cue start, milliseconds. */
  t0Ms: number;
  /** Cue end, milliseconds. */
  t1Ms: number;
  /** Plain-text cue (used when words are absent). */
  text: string;
  /** Word-timed tokens for karaoke. Timing is optional per word. */
  words?: TranscriptWord[];
}

export interface SubtitlesPreviewProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  cues: SubtitleCue[];
  /** Imperative playback position in ms — the zero-render path. Wins over currentTimeMs. */
  positionRef?: MutableRefObject<number>;
  /** React-driven position in ms. Simple but re-renders. */
  currentTimeMs?: number;
  /** Highlight each word as its timing passes. Default true. */
  karaoke?: boolean;
  /** Edge of the media the captions hug. Default 'bottom'. */
  position?: 'top' | 'bottom';
  /** Distance from the edge as a container-height percentage. Default 6. */
  edgeOffsetPercent?: number;
  /** Accessible label. Default 'Subtitles'. */
  label?: string;
}

interface CueView {
  key: string;
  text: string;
  base: 'ltr' | 'rtl';
  runs: Array<{ dir: 'ltr' | 'rtl'; words: Array<{ word: TranscriptWord; index: number }> }>;
  wordCount: number;
}

function cueView(cue: SubtitleCue, cueIndex: number): CueView {
  const words: TranscriptWord[] = cue.words?.length
    ? cue.words
    : cue.text
        .split(/\s+/)
        .filter(Boolean)
        .map((text) => ({ text }));
  const texts = words.map((word) => word.text);
  const base = sequenceDirection(texts);
  const directions = tokenDirections(texts, base);
  const runs = isolateRuns(words, directions).map((run) => ({
    dir: run.dir,
    words: run.tokens.map((word, index) => ({ word, index: run.startIndex + index }))
  }));
  return { key: `${cueIndex}-${cue.t0Ms}`, text: cue.text, base, runs, wordCount: words.length };
}

/** One cue's text. Memoized: cues never change during playback. */
const CueBody = memo(function CueBody({ view, karaoke }: { view: CueView; karaoke: boolean }) {
  return (
    <p dir={view.base} className='m-0 inline'>
      {view.runs.map((run, runIndex) => (
        <span key={runIndex} dir={run.dir} className='[unicode-bidi:isolate]'>
          {run.words.map(({ word, index }) => (
            <span
              key={index}
              data-word-index={index}
              className={cn(
                '[unicode-bidi:isolate] transition-[color,opacity] duration-100',
                karaoke && [
                  // Unspoken words sit at 85% opacity: the eye keeps the whole
                  // line readable while the frontier is legible at a glance.
                  'opacity-85',
                  // Spoken words return to full strength in the base color.
                  'data-[lit]:opacity-100',
                  // The word being spoken right now carries the accent: karaoke
                  // emphasis belongs to the present, not the past.
                  'data-[current]:text-[var(--subtitle-active-word,var(--primary-foreground))] data-[current]:opacity-100 data-[current]:font-semibold'
                ]
              )}
            >
              {word.text}{' '}
            </span>
          ))}
        </span>
      ))}
    </p>
  );
});

export function SubtitlesPreview({
  cues,
  positionRef,
  currentTimeMs,
  karaoke = true,
  position = 'bottom',
  edgeOffsetPercent = 6,
  label = 'Subtitles',
  className,
  style,
  ...props
}: SubtitlesPreviewProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  const views = useMemo(() => cues.map((cue, index) => cueView(cue, index)), [cues]);
  const cuesRef = useRef(cues);
  cuesRef.current = cues;

  const positionFor = useStableCallback((): number | null => {
    if (positionRef) return positionRef.current;
    if (currentTimeMs !== undefined) return currentTimeMs;
    return null;
  });

  const timed = Boolean(positionRef) || currentTimeMs !== undefined;
  const activeRef = useRef(-1);

  useEffect(() => {
    if (!timed) return;
    let raf = 0;
    let idleTimer = 0;
    let lastClockMs = Number.NaN;
    /* A frozen clock (paused transport, static freeze demos) must not spin a
       compositor beat forever: when time has not advanced since the last
       paint and nothing is pending, the loop hibernates into a cheap poll
       and re-engages rAF the moment the clock moves again. Playback and
       scrubbing never see this path — their clock changes every frame. */
    const IDLE_POLL_MS = 250;

    /** Binary search: the cue containing ms, or -1 in gaps. */
    const cueAt = (ms: number): number => {
      const timeline = cuesRef.current;
      let low = 0;
      let high = timeline.length - 1;
      let answer = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if ((timeline[middle]?.t0Ms ?? 0) <= ms) {
          answer = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      if (answer < 0) return -1;
      const cue = timeline[answer];
      return cue && ms < cue.t1Ms ? answer : -1;
    };

    const paint = () => {
      const ms = positionFor();
      if (ms === null) {
        raf = requestAnimationFrame(paint);
        return;
      }
      const previousMs = lastClockMs;
      lastClockMs = ms;
      const clockMoved = ms !== previousMs;
      const root = rootRef.current;
      if (!root) {
        raf = requestAnimationFrame(paint);
        return;
      }

      const index = cueAt(ms);
      let activeChanged = false;
      if (index !== activeRef.current) {
        activeChanged = true;
        if (activeRef.current >= 0) {
          root
            .querySelector(`[data-cue-index="${activeRef.current}"]`)
            ?.removeAttribute('data-active');
        }
        activeRef.current = index;
        if (index >= 0) {
          root.querySelector(`[data-cue-index="${index}"]`)?.setAttribute('data-active', '');
        }
      }

      if (!karaoke || index < 0) {
        /* Even without karaoke the frontier cannot change while the clock is
           frozen — hibernate the same way. */
        if (!clockMoved && !activeChanged) {
          idleTimer = window.setTimeout(paint, IDLE_POLL_MS);
        } else {
          raf = requestAnimationFrame(paint);
        }
        return;
      }
      // Karaoke frontier inside the active cue, three states per word:
      //   current  — the word being spoken right now (t0 <= ms < t1)
      //   lit      — already spoken (ms >= t1)
      //   neither  — still ahead
      // Seeking backward un-lights correctly because everything is recomputed
      // from the clock each frame. Words without timing stay unlit — guessing
      // is lying.
      const cue = cuesRef.current[index];
      const container = root.querySelector(`[data-cue-index="${index}"]`);
      if (!cue?.words?.length || !container) {
        raf = requestAnimationFrame(paint);
        return;
      }
      let frontierMoving = activeChanged;
      const spans = container.querySelectorAll<HTMLElement>('[data-word-index]');
      spans.forEach((span) => {
        const wordIndex = Number(span.dataset.wordIndex);
        const word = cue.words?.[wordIndex];
        const start = word?.t0Ms;
        const end = word?.t1Ms ?? start;
        const isCurrent =
          start !== undefined && ms >= start && ms < (end ?? Number.POSITIVE_INFINITY);
        const isLit = start !== undefined && ms >= (end ?? start);
        const lit = span.hasAttribute('data-lit');
        const current = span.hasAttribute('data-current');
        if (isLit !== lit) {
          frontierMoving = true;
          if (isLit) span.setAttribute('data-lit', '');
          else span.removeAttribute('data-lit');
        }
        if (isCurrent !== current) {
          frontierMoving = true;
          if (isCurrent) span.setAttribute('data-current', '');
          else span.removeAttribute('data-current');
        }
      });
      /* Hibernation: the clock did not move and nothing repainted — no state
         can change before the clock advances, so poll cheaply instead of
         beating the compositor. The first poll tick that sees the clock move
         re-engages rAF; worst-case added latency is one poll interval. */
      if (!clockMoved && !frontierMoving) {
        idleTimer = window.setTimeout(paint, IDLE_POLL_MS);
      } else {
        raf = requestAnimationFrame(paint);
      }
    };
    raf = requestAnimationFrame(paint);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(idleTimer);
    };
  }, [timed, karaoke, positionFor]);

  if (!cues.length) return null;

  const edge = Math.max(0, Math.min(30, edgeOffsetPercent));

  return (
    <div
      data-slot='subtitles-preview'
      data-position={position}
      ref={rootRef}
      role='group'
      aria-label={label}
      className={cn(
        'pointer-events-none absolute inset-x-0 z-10 flex flex-col items-center px-[8%]',
        // The track itself never intercepts clicks: captions sit over media controls.
        className
      )}
      style={
        {
          [position === 'bottom' ? 'bottom' : 'top']: `${edge}%`,
          containerType: 'inline-size',
          ...style
        } as CSSProperties
      }
      {...props}
    >
      {views.map((view, index) => (
        <div
          key={view.key}
          data-cue-index={index}
          className={cn(
            'hidden max-w-full rounded-md px-3 py-1 text-center',
            'data-[active]:block',
            'bg-[var(--subtitle-bg,rgba(0,0,0,0.72))] text-[var(--subtitle-color,#ffffff)]'
          )}
        >
          <span
            className='leading-snug font-medium [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]'
            style={{ fontSize: 'clamp(0.9rem, 3.2cqw, 1.6rem)' }}
          >
            <CueBody view={view} karaoke={karaoke} />
          </span>
        </div>
      ))}
    </div>
  );
}
