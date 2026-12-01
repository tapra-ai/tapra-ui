'use client';

import {
  Fragment,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type MutableRefObject,
  type ReactNode
} from 'react';
import { ArrowDown } from 'lucide-react';

import { cn } from '@/lib/utils';
import {
  buildSpeakerTurns,
  formatClock,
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
 *   with neutral absorption (UAX#9 N1/N2/W5/W6), and every word renders inside
 *   its own directional isolate — a two-word French insert in an Arabic
 *   sentence can no longer flip the line. Inter-word spaces are plain text
 *   nodes between the isolates in the line's base-direction context: a space
 *   inside an opposite-direction isolate migrates to the isolate's wrong edge
 *   under UAX#9 neutral resolution, gluing words on one side of a language
 *   switch and double-spacing the other.
 * - Playback paint never re-renders React. A rAF loop reads an injected
 *   position source and flips `data-status` on word spans imperatively:
 *   unspoken → current → spoken, each attribute written only when it changes.
 *   Styling keys off the attribute, so states are mutually exclusive by
 *   construction and CSS owns the visuals completely.
 * - Editing, searching and clipping are deliberately OUT of scope: this is a
 *   viewer. Those are app concerns; mixing them in is how transcript
 *   components rot.
 *
 * Honesty rules the visuals:
 *
 * - Words WITHOUT timing (`t0Ms` undefined) never receive a playback status.
 *   They render as plain committed text: playback cannot know when they were
 *   said, and guessing is lying. The paint loop only ever touches spans that
 *   carry `data-status`, which only timed words render.
 * - Confidence is tiers, not decoration. `confidence` in [0,1) buckets into
 *   low/medium/high; low and medium carry a dotted underline (low in the
 *   caution color, medium in faint currentColor), high carries nothing —
 *   the absence of a mark IS the confident state. Words may also carry
 *   `correctedFrom` (a human correction): a solid accent underline, and its
 *   model confidence stops being relevant, so the confidence attribute is
 *   suppressed in favor of the correction.
 * - Tentative (in-flight recognition) words are visually distinct from
 *   everything committed: tinted, italic, dotted underline, and the frontier
 *   word pulses gently — streaming text should feel alive but never final.
 *   The pulse is a state, not a mount animation: committing a word re-keys
 *   the whole tentative tail, so entrance keyframes would flash it on every
 *   commit. Per-word rendering only, never per-character: per-character spans
 *   break Arabic joining and are banned library-wide.
 *
 * Speaker turns are an anatomy, not a label: a color lane down the inline-start
 * edge, a chip with the speaker's initial and name, and the turn's start time.
 * Speakers without an explicit `color` get a deterministic one — hashed from
 * the speaker id into `--transcript-speaker-{1..5}` slots (falling back to the
 * standard `--chart-{1..5}` shadcn palette, then muted) — so diarized output
 * with bare ids is still scannable, and re-theming five variables recolors
 * every speaker at once. The per-turn color travels as the scoped custom
 * property `--transcript-speaker`; nothing global is ever written.
 *
 * Windowing: words mount progressively, never unmount. Interactions targeting
 * unmounted words extend the window first, then retry after the render that
 * mounts them — the only ordering primitive needed, since mounting is
 * append-only. Offscreen LINES carry `content-visibility: auto` with a size
 * estimate, so a multi-hour transcript costs layout only for what is near
 * the viewport while find-in-page and selection keep working. Lines, not
 * turns: a single-speaker transcript is one giant turn, and per-turn
 * virtualization would never engage exactly where it matters.
 *
 * Follow is intent-driven, conversation-grade: any user scroll gesture
 * (wheel, touch drag, scroll keys, scrollbar interaction) breaks follow; it
 * re-engages only through the Follow pill or by clicking a word — never
 * silently, because re-engaging under the user's eyes yanks the view away
 * from the text they chose to read. ctrl+wheel is pinch-zoom, not scrolling,
 * and never breaks follow.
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
  /**
   * Render-time status snapshot. Playback paint is imperative and never
   * re-renders React, so during playback this is always the initial
   * 'unspoken' — style playback states via `data-status` CSS instead.
   */
  status: TranscriptWordStatus;
  dir: 'ltr' | 'rtl';
}

export interface TranscriptViewerProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * The committed word timeline, in order. Beyond voice-core's shape, words
   * may carry `confidence` (0..1 — rendered as honesty tiers) and
   * `correctedFrom` (the pre-correction text — rendered as a corrected word,
   * original surfaced in the tooltip).
   */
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
  /**
   * Full per-word render control. Return null/undefined for the default span.
   * The playback paint loop is imperative and queries [data-word-index] +
   * [data-status]: to keep karaoke paint and click-to-seek wiring inside a
   * custom render, spread both attributes onto your root span —
   * data-word-index={index} and data-status='unspoken' — and render dir={dir}.
   * Without them the custom word renders as static text: honest, but silent
   * during playback. Inter-word spacing is owned by the viewer regardless of
   * the render: words never carry whitespace of their own, so a custom render
   * must not append one either.
   */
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
  /** Empty-state text when there is nothing committed or tentative.
      Default "No transcript yet". */
  emptyLabel?: string;
}

/* ------------------------------------------------------------------------ */
/* Colocated CSS                                                             */
/* ------------------------------------------------------------------------ */

/**
 * What utilities cannot express: entrance keyframes, the thin scrollbar, and
 * the reduced-motion carve-outs. React 19 hoists `<style href>` once per
 * document, so N viewers cost one stylesheet. Playback state changes are
 * color/background transitions on the word spans — short, comprehension-aiding
 * transitions — and reduced-motion opts out of them entirely
 * (motion-reduce:transition-none on the span): the statuses are already
 * communicated by the color change itself, the transition is only a
 * softener, and an opt-out is an opt-out.
 */
const TRANSCRIPT_VIEWER_CSS = `
@keyframes tapra-transcript-pill-in {
  from {
    opacity: 0;
    translate: 0 6px;
    scale: 0.96;
  }
}
@keyframes tapra-transcript-tentative-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.55;
  }
}
[data-slot='transcript-follow'] {
  animation: tapra-transcript-pill-in 220ms cubic-bezier(0.23, 1, 0.32, 1) both;
}
/* The frontier tentative word pulses: the recognition point. Per-word mount
   animations are impossible here — committing a word re-keys every tentative
   word after it, so entrance keyframes would flash the whole tail on every
   commit. A slow pulse on the frontier survives re-keying: it is a state, not
   a mount. */
[data-slot='transcript-tentative-word'][data-frontier] {
  animation: tapra-transcript-tentative-pulse 2.2s ease-in-out infinite;
}
[data-slot='transcript-scroll'] {
  scrollbar-width: thin;
  scrollbar-color: color-mix(in oklab, var(--muted-foreground) 35%, transparent) transparent;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='transcript-follow'],
  [data-slot='transcript-tentative-word'][data-frontier] {
    animation: none;
  }
}
`;

/* ------------------------------------------------------------------------ */
/* Small helpers                                                             */
/* ------------------------------------------------------------------------ */

/** SSR-safe layout effect: first paint must already carry playback truth. */
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

/** Confidence honesty tiers. Below 0.5 is low — the model is guessing and the
    reader should know. Below 0.8 is medium — worth a glance. High is unmarked:
    the absence of a mark is the confident state. */
function confidenceTier(confidence: unknown): 'low' | 'medium' | 'high' | null {
  if (typeof confidence !== 'number' || Number.isNaN(confidence)) return null;
  if (confidence < 0.5) return 'low';
  if (confidence < 0.8) return 'medium';
  return 'high';
}

/** The honesty fields a word may carry — first-class on TranscriptWord. */
function wordExtras(word: TranscriptWord): {
  tier: ReturnType<typeof confidenceTier>;
  correctedFrom?: string;
} {
  return {
    tier: confidenceTier(word.confidence),
    correctedFrom:
      typeof word.correctedFrom === 'string' && word.correctedFrom ? word.correctedFrom : undefined
  };
}

/** Tooltip text: neutral, composable, no baked-in prose. */
function wordTooltip(word: TranscriptWord): string | undefined {
  const parts: string[] = [];
  if (word.t0Ms !== undefined) parts.push(formatClock(word.t0Ms / 1000));
  const { correctedFrom } = wordExtras(word);
  const confidence = (word as { confidence?: number }).confidence;
  if (typeof confidence === 'number' && !correctedFrom) {
    parts.push(`${Math.round(confidence * 100)}%`);
  }
  if (correctedFrom) parts.push(`(${correctedFrom})`);
  return parts.length ? parts.join(' · ') : undefined;
}

/**
 * Deterministic speaker color for diarized output without explicit colors:
 * hash the id into one of five slots. Users re-theme the slots; the standard
 * shadcn chart palette is the fallback; muted is the floor.
 */
function autoSpeakerColor(speakerId: string): string | undefined {
  if (!speakerId) return undefined;
  let hash = 0;
  for (let index = 0; index < speakerId.length; index += 1) {
    hash = (hash * 31 + speakerId.charCodeAt(index)) | 0;
  }
  const slot = (Math.abs(hash) % 5) + 1;
  return `var(--transcript-speaker-${slot}, var(--chart-${slot}, var(--muted-foreground)))`;
}

/** First grapheme-ish character of a label, surrogate-safe. */
function speakerInitial(label: string): string {
  return Array.from(label.trim())[0]?.toUpperCase() ?? '?';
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
  title?: string;
  highlight: boolean;
  interactive: boolean;
  tier: 'low' | 'medium' | 'high' | null;
  corrected: boolean;
  renderWord?: (args: RenderWordArgs) => ReactNode;
  word: TranscriptWord;
  onActivate: (index: number) => void;
}

/**
 * One word. Memoized on plain values: a line that re-renders still only
 * recreates the spans whose inputs changed. The word carries NO whitespace of
 * its own: inter-word spaces are plain text nodes between the isolates, owned
 * by the line's base-direction context. A trailing space inside an
 * opposite-direction isolate migrates to the isolate's far edge under UAX#9
 * neutral resolution — words glue on one side of a language switch and
 * double-space on the other (measured: 4px vs 12px against a uniform 8px
 * baseline). Spaces owned by the base paragraph stay where they were written.
 * Per-character spans are never used anywhere in this library: they break
 * Arabic script joining.
 *
 * data-status exists ONLY on timed words and is then owned by the paint
 * loop. Untimed words render as plain committed text — playback knows
 * nothing about them, so the UI claims nothing. Confidence tiers and
 * corrections are data attributes too: mutually independent of playback,
 * targetable by users, honest by default.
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
    tier,
    corrected,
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
        data-slot='transcript-word'
        data-word-index={index}
        data-status={timed ? 'unspoken' : undefined}
        data-match={highlight || undefined}
        data-confidence={corrected ? undefined : (tier ?? undefined)}
        data-corrected={corrected || undefined}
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
          'rounded-sm px-0.5 py-0.5 wrap-break-word [unicode-bidi:isolate]',
          'transition-[color,background-color] duration-100 motion-reduce:transition-none',
          interactive &&
            'cursor-pointer hover:bg-[color-mix(in_oklab,var(--transcript-active,var(--primary))_12%,transparent)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          // Playback states. Mutually exclusive by construction — the paint
          // loop writes exactly one value — so no cascade ordering exists here.
          // Unspoken dims to 75%: the karaoke frontier must read at a glance,
          // but the words ahead still carry content the reader may scan.
          'data-[status=unspoken]:text-muted-foreground/75',
          'data-[status=spoken]:text-foreground',
          'data-[status=current]:bg-[color-mix(in_oklab,var(--transcript-active,var(--primary))_24%,transparent)] data-[status=current]:font-medium data-[status=current]:text-foreground',
          // Search matches: the ring survives every playback status, so a
          // match stays findable as the frontier sweeps past it.
          'data-[match]:bg-[color-mix(in_oklab,var(--transcript-match,var(--transcript-active,var(--primary)))_22%,transparent)] data-[match]:text-foreground data-[match]:ring-1 data-[match]:ring-[color-mix(in_oklab,var(--transcript-match,var(--transcript-active,var(--primary)))_45%,transparent)]',
          // Confidence honesty tiers: dotted, quiet, present at rest.
          'data-[confidence=medium]:underline data-[confidence=medium]:decoration-dotted data-[confidence=medium]:decoration-[color-mix(in_oklab,currentColor_35%,transparent)] data-[confidence=medium]:underline-offset-[3px]',
          'data-[confidence=low]:underline data-[confidence=low]:decoration-dotted data-[confidence=low]:decoration-2 data-[confidence=low]:decoration-[color-mix(in_oklab,var(--transcript-confidence-low,var(--warning,var(--destructive)))_85%,transparent)] data-[confidence=low]:underline-offset-[3px]',
          // Human correction: a solid accent underline. Supersedes the model
          // confidence visually — a corrected word is no longer the model's guess.
          'data-[corrected]:underline data-[corrected]:decoration-2 data-[corrected]:decoration-[color-mix(in_oklab,var(--transcript-corrected,var(--transcript-active,var(--primary)))_80%,transparent)] data-[corrected]:underline-offset-[3px]'
        )}
      >
        {text}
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
    before.tier === after.tier &&
    before.corrected === after.corrected &&
    before.renderWord === after.renderWord &&
    before.word === after.word &&
    before.onActivate === after.onActivate
);

/* ------------------------------------------------------------------------ */
/* Direction resolution for a word sequence                                  */
/* ------------------------------------------------------------------------ */

interface DirectedWord<T> {
  word: T;
  dir: 'ltr' | 'rtl';
  /** Index in the input array — survives empty-text filtering so flat
      transcript indexes (paint loop, click-to-seek) never shift. */
  position: number;
}

/**
 * Per-word direction resolution, flat. Every word renders as its own
 * directional isolate carrying the direction the first-strong rule resolved
 * for it — NOT grouped into per-run wrapper isolates. Spaces between the
 * isolates are plain text nodes in the line's base-direction context, which
 * is the only ownership UAX#9 neutral resolution cannot migrate: a space
 * inside an opposite-direction isolate ends up on the isolate's wrong edge.
 * Empty-text words render nothing and own no space — diarized pipelines emit
 * them as alignment padding, and a gap token must not double the spacing.
 */
function directionsFor<T extends TranscriptWord>(
  words: T[]
): { base: 'ltr' | 'rtl'; entries: Array<DirectedWord<T>> } {
  const texts = words.map((word) => word.text);
  const base = sequenceDirection(texts);
  const directions = tokenDirections(texts, base);
  const entries: Array<DirectedWord<T>> = [];
  words.forEach((word, position) => {
    if (!word.text) return;
    entries.push({ word, dir: directions[position] ?? base, position });
  });
  return { base, entries };
}

/* ------------------------------------------------------------------------ */
/* The viewer                                                                */
/* ------------------------------------------------------------------------ */

/** Stable empty default: the destructured `speakers` prop feeds a memo, and a
    fresh `[]` per render would invalidate it for every table-less consumer. */
const NO_SPEAKERS: TranscriptSpeaker[] = [];

export function TranscriptViewer({
  words,
  speakers = NO_SPEAKERS,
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
  emptyLabel = 'No transcript yet',
  className,
  ...props
}: TranscriptViewerProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  const [userBrokeFollow, setUserBrokeFollow] = useState(false);
  const userBrokeFollowRef = useRef(userBrokeFollow);
  userBrokeFollowRef.current = userBrokeFollow;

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
    // Speaker multiplicity counts NAMED speakers only, and it counts them from
    // TWO sources:
    // - the words themselves — diarized pipelines often emit bare ids with no
    //   speaker table at all;
    // - the speaker table, when the caller passes one. The table is a
    //   DECLARATION of the session's participants: when it names two or more
    //   speakers, the transcript is multi-speaker from the first word, even
    //   while only one of them has spoken. Counting words alone breaks the
    //   agent-first voice session: the agent's opening monologue renders
    //   headerless (single-speaker treatment), then the header pops in
    //   retroactively the moment the user's first word lands — a layout shift
    //   on live text and a first turn that read as unattributed while it was
    //   being spoken. The table exists precisely so attribution never has to
    //   be inferred retroactively.
    // What still does NOT count: the anonymous bucket. Diarized pipelines emit
    // untimed interludes — [music], [applause], overlap markers — with no
    // speaker at all; counting the anonymous bucket as a speaker would flip a
    // single-speaker file into "multi-speaker" the moment one interlude lands,
    // stamp a meaningless "Speaker" header on two bracketed words, and split
    // the real speaker's turn in two. Anonymous turns render as plain
    // continuation lines instead — the honest render for unattributed text.
    const namedSpeakers = new Set<string>();
    for (const word of words) {
      if (word.speakerId) namedSpeakers.add(word.speakerId);
    }
    for (const speaker of speakers) {
      if (speaker.id) namedSpeakers.add(speaker.id);
    }
    const speakerCount = namedSpeakers.size;
    let flat = 0;
    return rawTurns.map((turn) => {
      const startIndex = flat;
      const lines = splitTranscriptLines(turn.words).map((lineWords) => {
        const lineStart = flat;
        flat += lineWords.length;
        return { lineStart, words: lineWords, ...directionsFor(lineWords) };
      });
      return {
        speakerId: turn.speakerId,
        startIndex,
        lines,
        showHeader: Boolean(turn.speakerId) && speakerCount > 1 && showSpeakerHeaders
      };
    });
  }, [words, speakers, mounted, showSpeakerHeaders]);

  const tentativeResolved = useMemo(() => directionsFor(tentativeWords), [tentativeWords]);

  const speakerById = useMemo(() => {
    const map = new Map<string, TranscriptSpeaker>();
    for (const speaker of speakers) map.set(speaker.id, speaker);
    return map;
  }, [speakers]);

  const activate = useStableCallback((index: number) => {
    // A click on a visible word commits — but the PLAYHEAD it implies may be
    // far ahead of the mounted window. Extend now so follow-up paint and
    // follow-scrolling land without a stall.
    ensureThrough(index);
    onSeekWord?.(index);
    setUserBrokeFollow(false);
  });

  /* --------------------------- follow breaking --------------------------- */

  /**
   * Gesture-level intent, the conversation contract adapted to playback
   * follow. ANY deliberate scroll gesture breaks follow — scrolling down into
   * unread future text deserves the same protection as scrolling up into
   * history. Re-engagement is explicit only: the Follow pill, or clicking a
   * word. ctrl+wheel is pinch-zoom and scrolls nothing. A non-overflowing
   * transcript cannot scroll, so gestures there mean nothing. When the caller
   * passes follow={false} there is no follow to break: the pill is a lie
   * there (clicking it would scroll once and never follow again), so gestures
   * mean nothing at all.
   */
  const breakFollow = useStableCallback(() => {
    if (!followRef.current) return;
    const scroller = scrollRef.current;
    if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 1) return;
    if (!userBrokeFollowRef.current) setUserBrokeFollow(true);
  });

  // Gesture capture subscribes imperatively rather than through JSX props:
  // the scroll region is a region, not a control — activation listeners on it
  // are a lint error the a11y rule is RIGHT about in general — and wheel
  // capture here never prevents default, so a passive native listener is the
  // honest subscription. Keydown needs the scroller focused, which is the
  // exact case scroll keys belong to the region anyway.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) return; // pinch-zoom, not a scroll
      breakFollow();
    };
    const touch = () => breakFollow();
    const keys = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable)
      ) {
        return;
      }
      if (
        event.key === 'ArrowUp' ||
        event.key === 'ArrowDown' ||
        event.key === 'PageUp' ||
        event.key === 'PageDown' ||
        event.key === 'Home' ||
        event.key === 'End'
      ) {
        breakFollow();
      }
    };
    // The scrollbar is a gesture surface too: dragging the thumb during
    // playback must break follow or the next cursor advance yanks the view
    // back mid-drag. Hit-testing is GEOMETRIC, never target-based — the strip
    // between clientWidth and offsetWidth on the inline-end side. Content can
    // never paint inside the gutter, so a hit there is the scrollbar (or the
    // scroller's own edge chrome) no matter which node the browser targets;
    // browsers disagree on whether scrollbar interactions dispatch to the
    // element at all. Overlay scrollbars (macOS, mobile) report zero width
    // and simply skip — touch and wheel cover those platforms. Mirrored from
    // the conversation component's proven hit-test.
    const pointer = (event: PointerEvent) => {
      const gutter = scroller.offsetWidth - scroller.clientWidth;
      if (gutter < 4) return;
      const rect = scroller.getBoundingClientRect();
      const rtl = getComputedStyle(scroller).direction === 'rtl';
      const inGutter = rtl
        ? event.clientX - rect.left <= gutter
        : rect.right - event.clientX <= gutter;
      if (inGutter) breakFollow();
    };
    scroller.addEventListener('wheel', wheel, { passive: true });
    scroller.addEventListener('touchmove', touch, { passive: true });
    scroller.addEventListener('keydown', keys);
    scroller.addEventListener('pointerdown', pointer);
    return () => {
      scroller.removeEventListener('wheel', wheel);
      scroller.removeEventListener('touchmove', touch);
      scroller.removeEventListener('keydown', keys);
      scroller.removeEventListener('pointerdown', pointer);
    };
  }, [breakFollow]);

  /* ------------------------------ paint loop ------------------------------ */

  const cursorRef = useRef(-2); // -2: never painted
  const nextBoundaryRef = useRef(Number.POSITIVE_INFINITY);
  const paintedTimelineRef = useRef<TranscriptWord[] | null>(null);
  const paintedLengthRef = useRef(-1);
  const frontierPendingRef = useRef(false);
  const pendingScrollRef = useRef<number | null>(null);
  const wordsRef = useRef(words);
  wordsRef.current = words;

  /**
   * Timed word starts and ends, sorted ascending, paired with flat indexes.
   * Diarized audio overlaps constantly — speaker B can start mid-word of
   * speaker A — so flat order is NOT time order, and a binary search over the
   * raw timeline silently misplaces the cursor on overlapping turns. Sorted
   * once per timeline change; the paint loop pays O(log n) per frame. The ends
   * table exists for boundary detection: statuses change exactly at word
   * starts and ends, so repaints can be scheduled at those instants rather
   * than guessed per frame.
   */
  const sortedTimings = useMemo(() => {
    const starts: Array<[ms: number, index: number]> = [];
    const ends: Array<[ms: number, index: number]> = [];
    words.forEach((word, index) => {
      if (word.t0Ms !== undefined) starts.push([word.t0Ms, index]);
      if (word.t1Ms !== undefined) ends.push([word.t1Ms, index]);
    });
    starts.sort((a, b) => a[0] - b[0]);
    ends.sort((a, b) => a[0] - b[0]);
    return { starts, ends };
  }, [words]);
  const sortedTimingsRef = useRef(sortedTimings);
  sortedTimingsRef.current = sortedTimings;

  const positionFor = useStableCallback((): number | null => {
    if (positionRef) return positionRef.current;
    if (currentTimeMs !== undefined) return currentTimeMs;
    return null;
  });

  /** Flat index of the last-started timed word at ms, or -1 before the first
      word. Untimed words never qualify: playback cannot place them. */
  const cursorAt = useStableCallback((ms: number): number => {
    const starts = sortedTimingsRef.current.starts;
    let low = 0;
    let high = starts.length - 1;
    let answer = -1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const entry = starts[middle];
      if (entry && entry[0] <= ms) {
        answer = middle;
        low = middle + 1;
      } else {
        high = middle - 1;
      }
    }
    return answer >= 0 ? (starts[answer]?.[1] ?? -1) : -1;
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

  /**
   * The paint loop. Every status is computed per word from TIME, never from
   * flat index: started-and-not-ended → current, started-and-ended → spoken,
   * not-started → unspoken. Overlapping speakers (B begins mid-word of A) then
   * resolve exactly — both can glow — and silence after a word's end means
   * honest karaoke highlights nobody. A word without an end time stays
   * current only while it is the last-started word: claiming less is all we
   * know.
   *
   * Repaints trigger exactly when truth can change: crossing any word start
   * or end boundary, a backward seek, a timeline swap or growth, or a window
   * extension — never per frame. Each scan writes attributes only when they
   * differ, so steady-state forward playback costs ~1 write per word advance.
   * The loop starts in a layout effect: playback truth is on screen before
   * the browser's first paint.
   */
  useIsomorphicLayoutEffect(() => {
    if (!timed) return;
    let raf = 0;
    let idleTimer = 0;
    let lastPaintMs = -1;
    let lastClockMs = Number.NaN;
    /* A frozen clock (paused transport, static demos) cannot change any word
       status: the loop hibernates into a cheap poll and re-engages rAF the
       first tick the clock moves again. Playback and scrubbing never see the
       poll — their clock advances every frame. */
    const IDLE_POLL_MS = 250;

    const repaint = (cursor: number, ms: number) => {
      const root = rootRef.current;
      if (!root) return;
      const timeline = wordsRef.current;
      const spans = root.querySelectorAll<HTMLElement>('[data-word-index][data-status]');
      spans.forEach((element) => {
        const wordIndex = Number(element.dataset.wordIndex);
        if (!Number.isFinite(wordIndex)) return;
        const word = timeline[wordIndex];
        const start = word?.t0Ms;
        const rawEnd = word?.t1Ms;
        // Degenerate timings (end before start) collapse to a point, not a lie.
        const end = rawEnd !== undefined && start !== undefined && rawEnd < start ? start : rawEnd;
        const status =
          start === undefined || start > ms
            ? 'unspoken'
            : end !== undefined && ms >= end
              ? 'spoken'
              : end !== undefined || wordIndex === cursor
                ? 'current'
                : 'spoken';
        if (element.dataset.status !== status) element.dataset.status = status;
      });

      if (cursor >= 0) {
        const element = root.querySelector<HTMLElement>(`[data-word-index="${cursor}"]`);
        if (element) {
          frontierPendingRef.current = false;
          if (followRef.current && !userBrokeFollowRef.current) {
            scrollWordIntoView(element, false);
          }
        } else {
          // Cursor beyond the mounted window: extend. The cursor won't change
          // when the batch lands, so the loop must remember it owes a repaint.
          frontierPendingRef.current = true;
          ensureThrough(cursor);
          if (followRef.current && !userBrokeFollowRef.current) {
            pendingScrollRef.current = cursor;
          }
        }
      }
    };

    /** First start/end strictly after ms — statuses cannot change before it. */
    const nextBoundary = (ms: number): number => {
      const { starts, ends } = sortedTimingsRef.current;
      let boundary = Number.POSITIVE_INFINITY;
      for (const table of [starts, ends]) {
        let low = 0;
        let high = table.length - 1;
        while (low <= high) {
          const middle = (low + high) >> 1;
          if ((table[middle]?.[0] ?? 0) > ms) {
            boundary = Math.min(boundary, table[middle]?.[0] ?? boundary);
            high = middle - 1;
          } else {
            low = middle + 1;
          }
        }
      }
      return boundary;
    };

    const paint = () => {
      const ms = positionFor();
      if (ms === null) {
        raf = requestAnimationFrame(paint);
        return;
      }
      const clockMoved = ms !== lastClockMs;
      lastClockMs = ms;
      const cursor = cursorAt(ms);
      // A swapped timeline (new document, streaming edits) can reuse the same
      // cursor index — repaint must compare identity AND length, because
      // in-place array growth (streaming consumers pushing into one array)
      // keeps the same identity.
      const timelineChanged =
        paintedTimelineRef.current !== wordsRef.current ||
        paintedLengthRef.current !== wordsRef.current.length;
      const boundaryCrossed = ms >= nextBoundaryRef.current;
      const backwardSeek = lastPaintMs >= 0 && ms < lastPaintMs;
      if (
        cursor !== cursorRef.current ||
        boundaryCrossed ||
        backwardSeek ||
        frontierPendingRef.current ||
        timelineChanged
      ) {
        repaint(cursor, ms);
        cursorRef.current = cursor;
        lastPaintMs = ms;
        nextBoundaryRef.current = nextBoundary(ms);
        paintedTimelineRef.current = wordsRef.current;
        paintedLengthRef.current = wordsRef.current.length;
      }
      /* Hibernation: frozen clock + no pending work means no status can
         change before the clock advances — poll cheaply instead of beating
         the compositor. timelineChanged is still evaluated on each poll, so
         a timeline swap during pause is never missed. */
      if (!clockMoved && !frontierPendingRef.current) {
        idleTimer = window.setTimeout(paint, IDLE_POLL_MS);
      } else {
        raf = requestAnimationFrame(paint);
      }
    };
    // First paint synchronously, inside the layout effect: playback truth is
    // on screen before the browser's first paint, so nothing ever flashes
    // everything-unspoken on load.
    paint();
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(idleTimer);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [timed]);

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
    const cursor = cursorAt(ms);
    if (cursor < 0) return;
    ensureThrough(cursor);
    const element = rootRef.current?.querySelector<HTMLElement>(`[data-word-index="${cursor}"]`);
    if (element) scrollWordIntoView(element, true);
    else pendingScrollRef.current = cursor;
  };

  const empty = total === 0 && tentativeWords.length === 0;

  return (
    <div
      data-slot='transcript-viewer'
      // h-full + min-h-0: inside a bounded parent (the dominant case — a card
      // of fixed height) the viewer fills the box and the scroller engages;
      // unbounded parents are unaffected because percentage heights resolve
      // against auto as auto.
      className={cn('relative h-full min-h-0', className)}
      {...props}
    >
      <style href='tapra-transcript-viewer' precedence='tapra-registry'>
        {TRANSCRIPT_VIEWER_CSS}
      </style>
      {/* A scrollable region must be keyboard-focusable so keyboard users can
          scroll it — the standard guidance the tabindex rule exists to
          enforce; the rule only cannot see that the region scrolls. The
          wheel/touch listeners are gesture-intent capture for the follow
          engine, not activation handlers — this IS an interactive surface.
          The two jsx-a11y suppressions below are the documented exception. */}
      <div
        ref={scrollRef}
        data-slot='transcript-scroll'
        role='region'
        aria-label={label}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className='focus-visible:ring-ring/40 max-h-full [scrollbar-gutter:stable] overflow-y-auto overscroll-contain rounded-md focus-visible:ring-2 focus-visible:outline-none'
      >
        <div ref={rootRef} className='space-y-5 text-base leading-7'>
          {turns.map((turn) => {
            const speaker = turn.speakerId ? speakerById.get(turn.speakerId) : undefined;
            const speakerColor =
              speaker?.color ?? (turn.speakerId ? autoSpeakerColor(turn.speakerId) : undefined);
            const speakerLabel = speaker?.label ?? turn.speakerId ?? 'Speaker';
            const turnStart = words[turn.startIndex]?.t0Ms;
            return (
              <section
                key={`${turn.speakerId || 'voice'}-${turn.startIndex}`}
                data-slot='transcript-turn'
                data-speaker={turn.speakerId || undefined}
                className={cn('relative', turn.showHeader && 'ps-3.5')}
                style={
                  speakerColor
                    ? ({ '--transcript-speaker': speakerColor } as CSSProperties)
                    : undefined
                }
              >
                {turn.showHeader && (
                  <>
                    <span
                      data-slot='transcript-turn-lane'
                      aria-hidden='true'
                      className='absolute inset-y-1 start-0 w-[3px] rounded-full bg-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_60%,transparent)]'
                    />
                    <header className='mb-1.5 flex items-center gap-2 select-none'>
                      <span
                        data-slot='transcript-speaker-chip'
                        className='inline-flex items-center gap-1.5 rounded-full bg-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_12%,transparent)] py-0.5 ps-1 pe-2'
                      >
                        <bdi
                          aria-hidden='true'
                          className='flex size-4 items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_22%,transparent)] text-[9px] font-bold text-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_90%,black)]'
                        >
                          {speakerInitial(speakerLabel)}
                        </bdi>
                        <bdi
                          title={speakerLabel}
                          className='text-foreground/90 max-w-48 truncate text-xs font-semibold'
                        >
                          {speakerLabel}
                        </bdi>
                      </span>
                      {turnStart !== undefined && (
                        <span
                          className='text-muted-foreground/70 text-[11px] tabular-nums'
                          dir='ltr'
                        >
                          {formatClock(turnStart / 1000)}
                        </span>
                      )}
                    </header>
                  </>
                )}
                <div className='space-y-2'>
                  {turn.lines.map((line, lineIndex) => (
                    // content-visibility lets the browser skip layout and paint
                    // for offscreen lines — the windowing handles mounting, this
                    // handles rendering cost. Per LINE, not per turn: a
                    // single-speaker transcript is one giant turn, so per-turn
                    // virtualization would never engage exactly where it matters.
                    // Lines are caption-sized chunks and the estimate is accurate.
                    <p
                      key={lineIndex}
                      dir={line.base}
                      className='m-0 text-start [contain-intrinsic-size:auto_32px] [content-visibility:auto]'
                    >
                      {line.entries.map((entry, entryIndex) => {
                        const index = line.lineStart + entry.position;
                        const { tier, correctedFrom } = wordExtras(entry.word);
                        return (
                          <Fragment key={`${entry.word.t0Ms ?? 'x'}-${index}`}>
                            <WordSpan
                              index={index}
                              word={entry.word}
                              text={entry.word.text}
                              dir={entry.dir}
                              timed={timed && entry.word.t0Ms !== undefined}
                              title={wordTooltip(entry.word)}
                              highlight={Boolean(highlightIndexes?.has(index))}
                              interactive={Boolean(onSeekWord)}
                              tier={tier}
                              corrected={Boolean(correctedFrom)}
                              renderWord={renderWord}
                              onActivate={activate}
                            />
                            {/* The space is a plain text node BETWEEN isolates,
                                owned by the line's base-direction context — never
                                inside a word isolate, where UAX#9 neutral
                                resolution migrates it to the wrong edge. */}
                            {entryIndex < line.entries.length - 1 ? ' ' : null}
                          </Fragment>
                        );
                      })}
                    </p>
                  ))}
                </div>
              </section>
            );
          })}
          {tentativeWords.length > 0 && (
            <p
              data-slot='transcript-tentative'
              dir={tentativeResolved.base}
              className='m-0 text-start'
            >
              {tentativeResolved.entries.map((entry, entryIndex) => {
                const isLast = entryIndex === tentativeResolved.entries.length - 1;
                return (
                  <Fragment key={`t${entryIndex}`}>
                    <span
                      data-slot='transcript-tentative-word'
                      data-frontier={isLast || undefined}
                      dir={entry.dir}
                      className='px-0.5 text-[var(--transcript-tentative,var(--muted-foreground))] italic underline decoration-[color-mix(in_oklab,currentColor_30%,transparent)] decoration-dotted underline-offset-[3px] [unicode-bidi:isolate]'
                    >
                      {entry.word.text}
                    </span>
                    {/* Spaces are base-context text nodes between isolates —
                        same migrating-space rule as the committed words. */}
                    {entryIndex < tentativeResolved.entries.length - 1 ? ' ' : null}
                  </Fragment>
                );
              })}
            </p>
          )}
          {empty && (
            <p data-slot='transcript-empty' className='text-muted-foreground/80 m-0 text-sm italic'>
              {emptyLabel}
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
      {userBrokeFollow && timed && follow && (
        <div className='pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center'>
          <button
            type='button'
            data-slot='transcript-follow'
            onClick={resumeFollow}
            className='bg-primary text-primary-foreground focus-visible:ring-ring/50 pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full ps-2 pe-3 text-xs font-semibold shadow-lg transition-[transform,box-shadow] duration-150 hover:shadow-xl focus-visible:ring-3 focus-visible:outline-none active:scale-95 motion-reduce:transition-none'
          >
            <ArrowDown aria-hidden='true' className='size-3.5' />
            {followLabel}
          </button>
        </div>
      )}
    </div>
  );
}
