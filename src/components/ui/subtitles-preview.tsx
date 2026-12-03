'use client';

import {
  Fragment,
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
 * - Lines center horizontally (the broadcast convention for captions) while
 *   each word carries its own directional isolate, so code-switched dialogue
 *   never reorders and punctuation never jumps edges. Inter-word spaces are
 *   plain text in the paragraph's own direction: a space owned by an
 *   opposite-direction isolate migrates to the wrong edge of that isolate,
 *   which glues words on one side of a language switch and double-spaces the
 *   other. This is THE classic mixed-script caption bug.
 * - Cues hard-cut in and out — broadcast captions never fade; a crossfade
 *   makes two captions readable as one, which is a wrong answer.
 * - Overlapping cues stack in chronological order, all of them visible:
 *   broadcast pipelines overlap cues constantly (speaker changes, crowd
 *   noise over dialogue) and dropping the earlier cue is data loss.
 * - Input order is irrelevant: cues are re-sorted by start time internally,
 *   because caption files in the wild are not guaranteed sorted.
 *
 * Karaoke is a three-state machine per word, recomputed from the clock every
 * frame (so seeking backward un-lights correctly): `data-current` on the word
 * being spoken, `data-lit` on words already spoken, and unspoken words at
 * 75% opacity so the frontier is legible without dimming the line away.
 * Words without timing stay unlit: guessing is lying.
 *
 * The current word's emphasis is reflow-free by construction — never weight.
 * A font-weight change alters glyph widths, so each word advance re-jigs the
 * whole caption line (measured: ±1–2px per word, worst exactly where captions
 * hurt most, centered mixed-script lines). Broadcast karaoke never shifts
 * geometry mid-line: the sweep is a FILL. Here the fill is a small bloom
 * behind the spoken word — negative margins exactly balancing positive
 * padding, so net advance width is zero whether the bloom is on or off and
 * the line never moves a pixel as it sweeps. The accent ink rides on top
 * through --subtitle-active-word; unset, the bloom alone carries the
 * emphasis, which is visible in every theme and every caption color.
 * State transitions are an inverse pair: arriving current snaps fast (100ms
 * — karaoke is locked to the voice and lag reads as drift) while the settle
 * to lit is a slower 150ms, both on the canonical ease.
 *
 * Styling is tokens all the way down: --subtitle-color / --subtitle-bg /
 * --subtitle-active-word, each with use-site fallbacks. The backing is inked
 * on the text itself with box-decoration-break, so each line of a wrapped
 * caption hugs its own width instead of one rigid rectangle. Font size scales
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

function cueView(cue: SubtitleCue, key: string): CueView {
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
  return { key, text: cue.text, base, runs, wordCount: words.length };
}

/**
 * One cue's text. Memoized: cues never change during playback.
 *
 * Structure is flat on purpose: every word is its own directional isolate
 * (dir resolved per run), and inter-word spaces are plain text nodes BETWEEN
 * the isolates in the paragraph's own bidi context. A space that lives inside
 * an opposite-direction isolate migrates to that isolate's far edge (UAX#9
 * neutral resolution): words glue on one side of a language switch and
 * double-space on the other — THE classic mixed-script caption bug. Spaces
 * owned by the base paragraph stay where they were written.
 * Per-word spans yes (Arabic joining is a per-character problem only),
 * per-character never.
 */
const CueBody = memo(function CueBody({ view, karaoke }: { view: CueView; karaoke: boolean }) {
  let flatIndex = -1;
  return (
    <p dir={view.base} className='m-0 inline'>
      {view.runs.map((run) =>
        run.words.map(({ word, index }) => {
          flatIndex += 1;
          const separator = flatIndex < view.wordCount - 1 ? ' ' : null;
          return (
            <Fragment key={index}>
              <span
                dir={run.dir}
                data-word-index={index}
                className={cn(
                  '[unicode-bidi:isolate] transition-[color,background-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
                  // Karaoke states apply ONLY to words with timing. A plain-text
                  // cue (or an untimed word inside a timed one) never dims: it
                  // renders as plain committed text, because playback knows
                  // nothing about it and the UI must claim nothing either.
                  karaoke &&
                    word.t0Ms !== undefined && [
                      // The bloom geometry lives on every timed word: negative
                      // margins exactly balance positive padding, so net advance
                      // width is ZERO with or without the fill — the caption line
                      // never re-jigs as the frontier sweeps. 0.18em tracks the
                      // cqw-scaled caption size; the bloom reaches slightly into
                      // the spaces around the word, the way karaoke fills do.
                      '-mx-[0.18em] rounded-sm px-[0.18em]',
                      // Unspoken words sit at 75% opacity: the eye keeps the whole
                      // line readable while the frontier is legible at a glance.
                      'opacity-75',
                      // Spoken words return to full strength in the base color.
                      'data-[lit]:opacity-100',
                      // The word being spoken right now: the bloom IS the
                      // emphasis — karaoke sweeps are fills, never weight
                      // changes (weight alters glyph widths and re-jigs the
                      // line). The bloom darkens the accent over the plate,
                      // and the ink is the accent LIFTED toward white, never
                      // the raw token: ink and bloom in the same hue sandwich
                      // the glyph between same-color layers (measured muddy
                      // on saturated accents), so the mix keeps hue character
                      // while white carries the contrast — pure white when
                      // the token is itself white, a readable pastel otherwise.
                      // Never a theme foreground token: primary-foreground is
                      // dark-on-dark over the black backing in dark themes.
                      // Arrival snaps fast (100ms — karaoke lag reads as drift);
                      // the settle back to lit keeps the slower 150ms base.
                      'data-[current]:bg-[color-mix(in_oklab,var(--subtitle-active-word,#ffffff)_32%,transparent)] data-[current]:text-[color-mix(in_oklab,var(--subtitle-active-word,var(--subtitle-color,#ffffff))_45%,white)] data-[current]:opacity-100 data-[current]:duration-100'
                    ]
                )}
              >
                {word.text}
              </span>
              {separator}
            </Fragment>
          );
        })
      )}
    </p>
  );
});

/**
 * Sort a copy of the cues by start time. Caption files in the wild are not
 * guaranteed sorted (editors append, retime, re-export), and binary search
 * over unsorted input silently drops cues. Sorting is stable, so equal
 * starts keep author order.
 */
function sortedCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues.toSorted((a, b) => a.t0Ms - b.t0Ms);
}

export const SubtitlesPreview = memo(function SubtitlesPreview({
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

  const timeline = useMemo(() => sortedCues(cues), [cues]);
  const views = useMemo(
    () => timeline.map((cue, index) => cueView(cue, `${index}-${cue.t0Ms}`)),
    [timeline]
  );
  /* The longest cue bounds the backward scan for overlapping actives: a cue
     that started earlier than (ms - maxDuration) cannot still be running. */
  const maxDurationMs = useMemo(
    () => timeline.reduce((max, cue) => Math.max(max, cue.t1Ms - cue.t0Ms), 0),
    [timeline]
  );

  const positionFor = useStableCallback((): number | null => {
    if (positionRef) return positionRef.current;
    if (currentTimeMs !== undefined) return currentTimeMs;
    return null;
  });

  const timed = Boolean(positionRef) || currentTimeMs !== undefined;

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
    /* Effect-owned playback truth. Restarting the effect (new cue set) reverts
       to empty — but React may REUSE cue divs whose keys survived the swap,
       and those can carry a stale data-active the diff would never clear.
       The first frame therefore sweeps every leftover attribute before
       writing the current ones. */
    let activeNow = new Set<number>();
    let firstFrame = true;
    /* Per-cue word-span cache: querySelectorAll every frame is a per-frame
       allocation the performance contract bans. Keyed by cue index into the
       CURRENT timeline — the cache dies with the effect, so a new cue set
       can never paint stale spans. */
    const spanCache = new Map<number, HTMLElement[]>();

    /** Every cue index live at ms, sorted ascending — overlaps stack. */
    const activeAt = (ms: number): number[] => {
      const count = timeline.length;
      if (!count) return [];
      // Binary search: the latest cue starting at or before ms.
      let low = 0;
      let high = count - 1;
      let latestStart = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        if ((timeline[middle]?.t0Ms ?? 0) <= ms) {
          latestStart = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      if (latestStart < 0) return [];
      const answer: number[] = [];
      const cutoff = ms - maxDurationMs;
      for (let index = latestStart; index >= 0; index -= 1) {
        const cue = timeline[index];
        if (!cue) break;
        if (cue.t0Ms < cutoff) break;
        if (ms < cue.t1Ms) answer.push(index);
      }
      return answer.toReversed();
    };

    const spansFor = (cueIndex: number, container: ParentNode): HTMLElement[] => {
      const cached = spanCache.get(cueIndex);
      if (cached) return cached;
      const spans = Array.from(container.querySelectorAll<HTMLElement>('[data-word-index]'));
      spanCache.set(cueIndex, spans);
      return spans;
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

      const next = new Set(activeAt(ms));
      let activeChanged = false;
      if (firstFrame) {
        firstFrame = false;
        activeChanged = true;
        for (const stale of root.querySelectorAll('[data-cue-index][data-active]')) {
          stale.removeAttribute('data-active');
        }
      }
      for (const index of activeNow) {
        if (!next.has(index)) {
          activeChanged = true;
          root.querySelector(`[data-cue-index="${index}"]`)?.removeAttribute('data-active');
        }
      }
      for (const index of next) {
        if (!activeNow.has(index)) {
          activeChanged = true;
          root.querySelector(`[data-cue-index="${index}"]`)?.setAttribute('data-active', '');
        }
      }
      activeNow = next;

      if (!karaoke || next.size === 0) {
        /* Even without karaoke the frontier cannot change while the clock is
           frozen — hibernate the same way. */
        if (!clockMoved && !activeChanged) {
          idleTimer = window.setTimeout(paint, IDLE_POLL_MS);
        } else {
          raf = requestAnimationFrame(paint);
        }
        return;
      }
      // Karaoke frontier inside every active cue, three states per word:
      //   current  — the word being spoken right now (t0 <= ms < t1)
      //   lit      — already spoken (ms >= t1)
      //   neither  — still ahead
      // Seeking backward un-lights correctly because everything is recomputed
      // from the clock each frame. Words without timing stay unlit — guessing
      // is lying; words with a start but no end light when spoken but never
      // carry "current", because nothing is known about their duration.
      let frontierMoving = activeChanged;
      for (const index of next) {
        const cue = timeline[index];
        const container = root.querySelector(`[data-cue-index="${index}"]`);
        if (!cue?.words?.length || !container) continue;
        for (const span of spansFor(index, container)) {
          const wordIndex = Number(span.dataset.wordIndex);
          const word = cue.words[wordIndex];
          const start = word?.t0Ms;
          const end = word?.t1Ms;
          const isCurrent = start !== undefined && end !== undefined && ms >= start && ms < end;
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
        }
      }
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
  }, [timed, karaoke, positionFor, timeline, maxDurationMs]);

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
        'pointer-events-none absolute inset-0 z-10 flex flex-col items-center gap-1.5 px-[8%]',
        // The track itself never intercepts clicks: captions sit over media controls.
        className
      )}
      style={
        {
          // Full-height column justified toward the hugged edge: a tall cue
          // (narrow player, wrapped lines, overlapping cues) grows away from
          // the edge, never clipping past the player. An edge-anchored box
          // does the opposite — measured overflow on short players.
          justifyContent: position === 'bottom' ? 'flex-end' : 'flex-start',
          paddingBottom: position === 'bottom' ? `${edge}%` : undefined,
          paddingTop: position === 'top' ? `${edge}%` : undefined,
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
          className={cn('hidden max-w-full text-center', 'data-[active]:block')}
        >
          <span
            className='inline rounded-md bg-[var(--subtitle-bg,rgba(0,0,0,0.72))] [box-decoration-break:clone] px-[0.75em] py-[0.24em] leading-snug font-medium text-[var(--subtitle-color,#ffffff)] [-webkit-box-decoration-break:clone] [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]'
            style={{ fontSize: 'clamp(0.875rem, 2.6cqw, 3rem)' }}
          >
            <CueBody view={view} karaoke={karaoke} />
          </span>
        </div>
      ))}
    </div>
  );
});
