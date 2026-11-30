'use client';

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type MutableRefObject,
  type ReactNode
} from 'react';

import { cn } from '@/lib/utils';
import {
  buildSpeakerTurns,
  formatClock,
  isolateRuns,
  sequenceDirection,
  splitTranscriptLines,
  tokenDirections,
  type TranscriptWord
} from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';

/**
 * The interactive word-timed transcript — the component this library exists for.
 *
 * Nothing public does this correctly today:
 *
 * - Unicode-bidi correctness for code-switched speech. A Derja transcript mixes
 *   Arabic, French and English inside one sentence. Naive rendering lets the
 *   bidi algorithm reorder the line: short inserts jump, punctuation teleports
 *   to the wrong edge. Here every line resolves a base direction by script
 *   weight, every word resolves a stable direction by the first-strong rule
 *   with neutral absorption (UAX#9 N1/N2/W5/W6), and consecutive same-direction
 *   words render inside their own directional isolate — a two-word French
 *   insert in an Arabic sentence can no longer flip the line.
 * - Playback paint never re-renders React. A rAF loop reads an injected
 *   position source and flips `data-status` on word spans imperatively:
 *   unspoken → current → spoken, each transition written exactly once per
 *   playback pass. Styling keys off the attribute, so states are mutually
 *   exclusive by construction and CSS owns the visuals completely.
 * - Editing, searching and clipping are deliberately OUT of scope: this is a
 *   viewer. Those are app concerns; mixing them in is how transcript
 *   components rot.
 *
 * Windowing: words mount progressively, never unmount. Interactions targeting
 * unmounted words extend the window first, then retry after the render that
 * mounts them — the only ordering primitive needed, since mounting is
 * append-only.
 */

export interface TranscriptSpeaker {
  id: string;
  label: string;
  color?: string;
}

export type TranscriptWordStatus = 'spoken' | 'current' | 'unspoken' | 'tentative';

export interface RenderWordArgs {
  word: TranscriptWord;
  index: number;
  status: TranscriptWordStatus;
  dir: 'ltr' | 'rtl';
}

export interface TranscriptViewerProps extends HTMLAttributes<HTMLDivElement> {
  /** The committed word timeline, in order. */
  words: TranscriptWord[];
  /** Speaker table for labels and colors. Words reference speakers by speakerId. */
  speakers?: TranscriptSpeaker[];
  /** Words still being recognized: rendered tentative at the tail. */
  tentativeWords?: TranscriptWord[];
  /**
   * Imperative playback position in milliseconds. THE performance path:
   * write positionRef.current from your audio clock; the paint loop reads it
   * at rAF rate and React never re-renders. Wins over currentTimeMs.
   */
  positionRef?: MutableRefObject<number>;
  /** React-driven position in milliseconds. Simple but re-renders per update —
      fine for click-to-seek demos; use positionRef for playback. */
  currentTimeMs?: number;
  /** Auto-scroll to keep the playing word in the comfort zone. Default true. */
  follow?: boolean;
  /** Show speaker turn headers when more than one speaker exists. Default true. */
  showSpeakerHeaders?: boolean;
  /** Word click seeks. Receives the flat word index. */
  onSeekWord?: (index: number) => void;
  /** Full per-word render control. Return null/undefined for the default span. */
  renderWord?: (args: RenderWordArgs) => ReactNode;
  /** Indexes to highlight as matches (flat word indexes). */
  highlightIndexes?: ReadonlySet<number>;
  /** Progressive mounting. Default true; disable for tests/print. */
  windowed?: boolean;
  /** First paint word budget. Default 240. */
  windowInitial?: number;
  /** Words mounted per batch. Default 480. */
  windowBatch?: number;
  /** Accessible label for the transcript region. Default "Transcript". */
  label?: string;
  /** Follow-pill text. Default "Follow". */
  followLabel?: string;
}

/* ------------------------------------------------------------------------ */
/* Windowing                                                                 */
/* ------------------------------------------------------------------------ */

function useProgressiveWindow(total: number, initial: number, batch: number, disabled: boolean) {
  const [mounted, setMounted] = useState(() => (disabled ? total : Math.min(total, initial)));

  const ensureThrough = useStableCallback((index: number) => {
    setMounted((current) => {
      if (index < current) return current;
      return Math.min(total, Math.max(current, Math.ceil((index + 1) / batch) * batch));
    });
  });

  const extend = useStableCallback(() => {
    setMounted((current) => Math.min(total, current + batch));
  });

  useEffect(() => {
    if (disabled) setMounted(total);
  }, [disabled, total]);

  // A shrinking timeline (different document) remounts within budget.
  useEffect(() => {
    setMounted((current) =>
      current > total ? (disabled ? total : Math.min(total, initial)) : current
    );
  }, [total, initial, disabled]);

  return { mounted: Math.min(mounted, total), ensureThrough, extend, complete: mounted >= total };
}

/* ------------------------------------------------------------------------ */
/* Word span                                                                 */
/* ------------------------------------------------------------------------ */

interface WordSpanProps {
  index: number;
  text: string;
  dir: 'ltr' | 'rtl';
  timed: boolean;
  title: string;
  highlight: boolean;
  interactive: boolean;
  renderWord?: (args: RenderWordArgs) => ReactNode;
  word: TranscriptWord;
  onActivate: (index: number) => void;
}

/**
 * One word. Memoized on plain values: a line that re-renders still only
 * recreates the spans whose inputs changed. The trailing space lives INSIDE
 * the span — spacing must participate in the word's directional isolate.
 * Per-character spans are never used anywhere in this library: they break
 * Arabic script joining.
 *
 * data-status starts "unspoken" in timed mode and is then owned by the paint
 * loop. Styling keys off mutually exclusive attribute values, so state order
 * in the stylesheet can never produce cascade fights.
 */
const WordSpan = memo(
  function WordSpan({
    index,
    text,
    dir,
    timed,
    title,
    highlight,
    interactive,
    renderWord,
    word,
    onActivate
  }: WordSpanProps) {
    if (renderWord) {
      const custom = renderWord({ word, index, status: 'unspoken', dir });
      if (custom !== null && custom !== undefined) return <>{custom}</>;
    }
    return (
      // A word is a text span by default and a button exactly when interactive —
      // the role/tabIndex/handlers are the same boolean, so no static element
      // ever carries an interaction. The lint rule cannot correlate conditionals.
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
      <span
        data-word-index={index}
        data-status={timed ? 'unspoken' : undefined}
        data-match={highlight || undefined}
        dir={dir}
        title={title}
        role={interactive ? 'button' : undefined}
        tabIndex={interactive ? 0 : undefined}
        onClick={interactive ? () => onActivate(index) : undefined}
        onKeyDown={
          interactive
            ? (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                event.preventDefault();
                onActivate(index);
              }
            : undefined
        }
        className={cn(
          'rounded-sm px-0.5 [unicode-bidi:isolate] transition-colors',
          interactive &&
            'cursor-pointer hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          'data-[status=unspoken]:text-muted-foreground',
          'data-[status=spoken]:text-foreground',
          'data-[status=current]:bg-[color-mix(in_oklab,var(--transcript-active,var(--primary))_22%,transparent)] data-[status=current]:text-foreground data-[status=current]:font-medium',
          highlight &&
            'bg-[color-mix(in_oklab,var(--transcript-active,var(--primary))_25%,transparent)]'
        )}
      >
        {text}{' '}
      </span>
    );
  },
  (before, after) =>
    before.index === after.index &&
    before.text === after.text &&
    before.dir === after.dir &&
    before.timed === after.timed &&
    before.title === after.title &&
    before.highlight === after.highlight &&
    before.interactive === after.interactive &&
    before.renderWord === after.renderWord &&
    before.word === after.word &&
    before.onActivate === after.onActivate
);

/* ------------------------------------------------------------------------ */
/* Direction resolution for a word sequence                                  */
/* ------------------------------------------------------------------------ */

interface DirectionRun {
  dir: 'ltr' | 'rtl';
  words: TranscriptWord[];
}

function directionRunsFor<T extends TranscriptWord>(
  words: T[]
): { base: 'ltr' | 'rtl'; runs: DirectionRun[] } {
  const texts = words.map((word) => word.text);
  const base = sequenceDirection(texts);
  const directions = tokenDirections(texts, base);
  return {
    base,
    runs: isolateRuns(words, directions).map((run) => ({ dir: run.dir, words: run.tokens }))
  };
}

/* ------------------------------------------------------------------------ */
/* The viewer                                                                */
/* ------------------------------------------------------------------------ */

export function TranscriptViewer({
  words,
  speakers = [],
  tentativeWords = [],
  positionRef,
  currentTimeMs,
  follow = true,
  showSpeakerHeaders = true,
  onSeekWord,
  renderWord,
  highlightIndexes,
  windowed = true,
  windowInitial = 240,
  windowBatch = 480,
  label = 'Transcript',
  followLabel = 'Follow',
  className,
  ...props
}: TranscriptViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  const [userBrokeFollow, setUserBrokeFollow] = useState(false);

  const timed = Boolean(positionRef) || currentTimeMs !== undefined;
  const total = words.length;
  const { mounted, ensureThrough, extend, complete } = useProgressiveWindow(
    total,
    windowInitial,
    windowBatch,
    !windowed
  );

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || complete) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) extend();
      },
      { root: scrollRef.current, rootMargin: '240px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [extend, complete, mounted]);

  // Speaker turns → visual lines → direction runs. One pass per timeline
  // change; playback ticks never touch this.
  const turns = useMemo(() => {
    const visible = words.slice(0, mounted);
    const rawTurns = buildSpeakerTurns(visible);
    const speakerCount = new Set(words.map((word) => word.speakerId || '')).size;
    let flat = 0;
    return rawTurns.map((turn) => {
      const startIndex = flat;
      const lines = splitTranscriptLines(turn.words).map((lineWords) => {
        const lineStart = flat;
        flat += lineWords.length;
        return { lineStart, words: lineWords, ...directionRunsFor(lineWords) };
      });
      return {
        speakerId: turn.speakerId,
        startIndex,
        lines,
        showHeader: speakerCount > 1 && showSpeakerHeaders
      };
    });
  }, [words, mounted, showSpeakerHeaders]);

  const tentativeResolved = useMemo(() => directionRunsFor(tentativeWords), [tentativeWords]);

  const speakerById = useMemo(() => {
    const map = new Map<string, TranscriptSpeaker>();
    for (const speaker of speakers) map.set(speaker.id, speaker);
    return map;
  }, [speakers]);

  const activate = useStableCallback((index: number) => {
    onSeekWord?.(index);
    setUserBrokeFollow(false);
  });

  /* ------------------------------ paint loop ------------------------------ */

  const lastIndexRef = useRef(-2); // -2: never painted
  const frontierPendingRef = useRef(false);
  const pendingScrollRef = useRef<number | null>(null);
  const wordsRef = useRef(words);
  wordsRef.current = words;

  const positionFor = useStableCallback((): number | null => {
    if (positionRef) return positionRef.current;
    if (currentTimeMs !== undefined) return currentTimeMs;
    return null;
  });

  const scrollWordIntoView = useStableCallback((element: HTMLElement, force: boolean) => {
    const container = scrollRef.current;
    if (!container) return;
    const frame = container.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    const margin = Math.max(48, frame.height * 0.28);
    const comfortable = box.top >= frame.top + margin && box.bottom <= frame.bottom - margin;
    if (comfortable && !force) return;
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nextTop = container.scrollTop + (box.top - frame.top) - frame.height / 2 + box.height / 2;
    container.scrollTo({ top: Math.max(0, nextTop), behavior: reduced ? 'auto' : 'smooth' });
  });

  useEffect(() => {
    if (!timed) return;
    let raf = 0;

    const setStatus = (element: Element | null | undefined, status: string) => {
      element?.setAttribute('data-status', status);
    };

    /** Binary search: last word whose t0Ms <= ms. */
    const wordIndexAt = (ms: number): number => {
      const timeline = wordsRef.current;
      let low = 0;
      let high = timeline.length - 1;
      let answer = -1;
      while (low <= high) {
        const middle = (low + high) >> 1;
        const start = timeline[middle]?.t0Ms;
        if (start !== undefined && start <= ms) {
          answer = middle;
          low = middle + 1;
        } else {
          high = middle - 1;
        }
      }
      return answer;
    };

    /**
     * Repaint the transition frontier.
     *
     * Steady-state forward playback is incremental: words between the old and
     * new frontier flip to `spoken`, each attribute written exactly once per
     * pass (amortized O(1) per word per playthrough).
     *
     * First paint and backward seeks take the corrective path instead: one
     * scan of mounted spans normalizing every status (before the frontier →
     * spoken, on it → current, after it → unspoken). Cost is O(mounted) but
     * bounded to rare discrete events — never to playback ticks. The same
     * path covers words that mount after playback already passed them.
     */
    const repaint = (index: number) => {
      const root = rootRef.current;
      if (!root) return;
      const previous = lastIndexRef.current;
      const incremental = previous !== -2 && index > previous;

      if (incremental) {
        for (let i = Math.max(0, previous); i < index; i += 1) {
          setStatus(root.querySelector(`[data-word-index="${i}"]`), 'spoken');
        }
      } else {
        const stamped = root.querySelectorAll('[data-status]');
        stamped.forEach((element) => {
          const wordIndex = Number((element as HTMLElement).dataset.wordIndex);
          if (!Number.isFinite(wordIndex)) return;
          setStatus(
            element,
            wordIndex < index ? 'spoken' : wordIndex === index ? 'current' : 'unspoken'
          );
        });
      }
      if (index >= 0) {
        const element = root.querySelector<HTMLElement>(`[data-word-index="${index}"]`);
        if (element) {
          setStatus(element, 'current');
          frontierPendingRef.current = false;
        } else {
          // Frontier beyond the mounted window: extend. The index won't change
          // when the batch lands, so the loop must remember it owes a repaint.
          frontierPendingRef.current = true;
          // oxlint-disable-next-line react/exhaustive-effect-dependencies
          ensureThrough(index);
        }
      }
      lastIndexRef.current = index;

      if (index >= 0 && followRef.current && !userBrokeFollowRef.current) {
        const element = root.querySelector<HTMLElement>(`[data-word-index="${index}"]`);
        if (element) scrollWordIntoView(element, false);
        else pendingScrollRef.current = index;
      }
    };

    const paint = () => {
      raf = requestAnimationFrame(paint);
      const ms = positionFor();
      if (ms === null) return;
      const index = wordIndexAt(ms);
      if (index !== lastIndexRef.current || frontierPendingRef.current) repaint(index);
    };
    raf = requestAnimationFrame(paint);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timed, userBrokeFollow]);

  // userBrokeFollow mirrored for the paint loop (effect deps restart it on change).
  const userBrokeFollowRef = useRef(userBrokeFollow);
  userBrokeFollowRef.current = userBrokeFollow;

  // Post-render retry: a pending follow target that just mounted scrolls now.
  useEffect(() => {
    const pending = pendingScrollRef.current;
    if (pending === null) return;
    const element = rootRef.current?.querySelector<HTMLElement>(`[data-word-index="${pending}"]`);
    if (!element) return;
    pendingScrollRef.current = null;
    if (followRef.current && !userBrokeFollow) scrollWordIntoView(element, true);
  });

  const resumeFollow = () => {
    setUserBrokeFollow(false);
    const ms = positionFor();
    if (ms === null) return;
    const timeline = wordsRef.current;
    let index = -1;
    for (let i = timeline.length - 1; i >= 0; i -= 1) {
      const start = timeline[i]?.t0Ms;
      if (start !== undefined && start <= ms) {
        index = i;
        break;
      }
    }
    if (index < 0) return;
    ensureThrough(index);
    const element = rootRef.current?.querySelector<HTMLElement>(`[data-word-index="${index}"]`);
    if (element) scrollWordIntoView(element, true);
    else pendingScrollRef.current = index;
  };

  return (
    <div data-slot='transcript-viewer' className={cn('relative', className)} {...props}>
      <div
        ref={scrollRef}
        role='region'
        aria-label={label}
        onWheel={() => setUserBrokeFollow(true)}
        onTouchMove={() => setUserBrokeFollow(true)}
        className='max-h-full overflow-y-auto overscroll-contain'
      >
        <div ref={rootRef} className='space-y-4 text-base leading-7'>
          {turns.map((turn) => {
            const speaker = turn.speakerId ? speakerById.get(turn.speakerId) : undefined;
            return (
              <section
                key={`${turn.speakerId || 'voice'}-${turn.startIndex}`}
                data-slot='transcript-turn'
              >
                {turn.showHeader && (
                  <header className='mb-1 flex items-center gap-2 select-none'>
                    <span
                      aria-hidden='true'
                      className='bg-primary size-2.5 rounded-full'
                      style={speaker?.color ? { backgroundColor: speaker.color } : undefined}
                    />
                    <bdi className='text-xs font-semibold'>
                      {speaker?.label ?? turn.speakerId ?? 'Speaker'}
                    </bdi>
                    <span className='text-muted-foreground text-xs tabular-nums' dir='ltr'>
                      {formatClock((words[turn.startIndex]?.t0Ms ?? 0) / 1000)}
                    </span>
                  </header>
                )}
                <div className='space-y-2'>
                  {turn.lines.map((line, lineIndex) => (
                    <p key={lineIndex} dir={line.base} className='m-0 text-start'>
                      {line.runs.map((run, runIndex) => {
                        // Runs partition the line in order: the flat index of a
                        // word is the line start plus every word before it.
                        const priorCount = line.runs
                          .slice(0, runIndex)
                          .reduce((count, prior) => count + prior.words.length, 0);
                        return (
                          <span key={runIndex} dir={run.dir} className='[unicode-bidi:isolate]'>
                            {run.words.map((word, wordIndex) => {
                              const index = line.lineStart + priorCount + wordIndex;
                              if (!word.text) return null;
                              return (
                                <WordSpan
                                  key={`${word.t0Ms ?? 'x'}-${index}`}
                                  index={index}
                                  word={word}
                                  text={word.text}
                                  dir={run.dir}
                                  timed={timed}
                                  title={
                                    word.t0Ms !== undefined ? formatClock(word.t0Ms / 1000) : ''
                                  }
                                  highlight={Boolean(highlightIndexes?.has(index))}
                                  interactive={Boolean(onSeekWord)}
                                  renderWord={renderWord}
                                  onActivate={activate}
                                />
                              );
                            })}
                          </span>
                        );
                      })}
                    </p>
                  ))}
                </div>
              </section>
            );
          })}
          {tentativeWords.length > 0 && (
            <p dir={tentativeResolved.base} className='m-0 text-start'>
              {tentativeResolved.runs.map((run, runIndex) => (
                <span key={runIndex} dir={run.dir} className='[unicode-bidi:isolate]'>
                  {run.words.map((word, wordIndex) => (
                    <span
                      key={wordIndex}
                      className='px-0.5 text-[var(--transcript-tentative,var(--muted-foreground))] italic [unicode-bidi:isolate]'
                    >
                      {word.text}{' '}
                    </span>
                  ))}
                </span>
              ))}
            </p>
          )}
          {!complete && (
            <div
              ref={sentinelRef}
              aria-hidden='true'
              className='h-px w-full'
              data-window-sentinel
            />
          )}
        </div>
      </div>
      {userBrokeFollow && timed && (
        <button
          type='button'
          onClick={resumeFollow}
          className='bg-primary text-primary-foreground focus-visible:ring-ring/50 absolute bottom-3 left-1/2 z-10 inline-flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-lg transition-transform focus-visible:ring-3 focus-visible:outline-none active:scale-95'
        >
          {followLabel}
        </button>
      )}
    </div>
  );
}
