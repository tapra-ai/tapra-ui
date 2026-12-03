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
 *   with neutral absorption (UAX#9 N1/N2/W5/W6), and maximal same-direction
 *   runs render inside one directional isolate each — a two-word French insert
 *   in an Arabic sentence is ONE atomic island, reading "voice agents" in its
 *   natural internal order exactly like the platform's own bidi algorithm
 *   forms it, yet unable to reorder the line around it. (Per-word isolation —
 *   the naive form — fragments multi-word inserts into reversed one-word
 *   units: measured "agents voice".) Inter-word spaces inside a run are
 *   same-direction neutrals owned by the run; boundary spaces between runs
 *   are plain text nodes in the line's base-direction context: a space inside
 *   an opposite-direction isolate migrates to the isolate's wrong edge under
 *   UAX#9 neutral resolution, gluing words on one side of a language switch
 *   and double-spacing the other.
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
 * - Tentative (in-flight recognition) words continue the last committed line
 *   INLINE — streaming recognition is one continuous utterance, and a
 *   paragraph break mid-sentence is a lie about the text. Their direction
 *   resolution is seeded from that line's base direction: a tail starting
 *   with Latin partials must not flip the Arabic sentence it continues. They
 *   are visually distinct from everything committed: tinted, italic where
 *   the script italicizes natively (Latin yes — Arabic letterforms have no
 *   italic tradition and obliquing them is a forgery), dotted underline, and
 *   the frontier word pulses gently — streaming text should feel alive but
 *   never final. The pulse is a state, not a mount animation: committing a
 *   word re-keys the whole tentative tail, so entrance keyframes would flash
 *   it on every commit. Per-word rendering only, never per-character:
 *   per-character spans break Arabic joining and are banned library-wide.
 *
 * The karaoke illumination is physical, per word, in writing direction:
 * while a word is being spoken its accent wash grows from the word's
 * inline-start edge toward its end with the voice — a continuous sweep
 * inside the word, written per frame as a CSS custom property by the same
 * rAF loop that owns statuses, so it never touches React. Crossing the
 * word's end, the wash releases in a short fade instead of snapping off —
 * the inverse pair (fast answer in, slower settle out) — and ink, not the
 * wash, is what marks words already spoken: full foreground against the
 * dimmed unspoken text ahead. Reduced motion freezes the sweep (the word
 * simply carries the wash whole) and kills the fades; the information —
 * which word is now — lives in the color states, never in the motion.
 *
 * Speaker turns are an anatomy, not a label: a color lane down the inline-start
 * edge, a chip with the speaker's initial and name, and the turn's start time
 * as a mono instrument. Speakers without an explicit `color` get a deterministic
 * one — hashed from the speaker id into `--transcript-speaker-{1..5}` slots
 * (falling back to the standard `--chart-{1..5}` shadcn palette, then muted) —
 * so diarized output with bare ids is still scannable, and re-theming five
 * variables recolors every speaker at once. The per-turn color travels as the
 * scoped custom property `--transcript-speaker`; nothing global is ever written.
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
 * The scroll surface tells the truth about its edges: an edge fades ONLY
 * while content continues past it — the fade is a scrollbar substitute that
 * never lies, and its arrival/departure interpolates as a 180ms/240ms
 * asymmetric pair through @property-registered mask lengths. Reduced motion
 * keeps the fade static: it is positional information, not decoration.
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
 * What utilities cannot express: the karaoke sweep machinery, the scroll-edge
 * fades, the frontier pulse, and the reduced-motion carve-outs. React 19
 * hoists `<style href>` once per document, so N viewers cost one stylesheet.
 *
 * THE KARAOKE SWEEP. Each timed word carries a background gradient layer whose
 * fill edge is `--karaoke-progress` (0→1 across the word's duration, written
 * per frame by the paint loop — never React). The gradient reads in writing
 * direction: a `to right` sweep inside an LTR isolate and `to left` inside an
 * RTL one, because speech advances along the reading direction of the word
 * being spoken, not along the page's. The fill's trailing edge feathers 5px so
 * the illumination front never reads as a hard clip. `--ka` is the wash's
 * master alpha: entering `current` answers fast (110ms — the voice arriving),
 * leaving it settles slow (230ms — the voice leaving). Both ride the canonical
 * ease through @property-registered properties, so the whole pair interpolates
 * instead of snapping. Reduced motion freezes the sweep fully open and kills
 * the fades: the word IS lit or not — positional motion was never the
 * information.
 *
 * INK STATES. Unspoken words dim to muted ink — the frontier must read at a
 * glance, but the words ahead still carry content the reader scans. Spoken and
 * current words read at full ink. The state transitions themselves are the
 * fast half of the pair (110ms in on entering current, 160ms settling out) —
 * comprehension-aiding, never theatrical.
 *
 * SCROLL FADES AS INFORMATION (the conversation pattern, adapted). An edge
 * fades ONLY while content continues past it; the mask is a four-stop
 * approximation of an ease rather than a straight line, driven by two
 * @property-registered lengths so state transitions interpolate — appear fast
 * (180ms, content continues — answer at once), disappear slow (240ms, an edge
 * reached — a resolution, not a command). 24px not 32: transcript lines are
 * dense prose and a deep ramp would eat the first line of a paragraph. Reduced
 * motion keeps the fade static — it is positional information.
 */
const TRANSCRIPT_VIEWER_CSS = `
@property --karaoke-progress {
  syntax: '<number>';
  inherits: false;
  initial-value: 1;
}
@property --ka {
  syntax: '<number>';
  inherits: false;
  initial-value: 0;
}
@property --transcript-fade-top {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
@property --transcript-fade-bottom {
  syntax: '<length>';
  inherits: false;
  initial-value: 0px;
}
@keyframes tapra-transcript-tentative-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.62;
  }
}
/* The karaoke wash. One background layer per timed word: an accent wash whose
   revealed fraction is --karaoke-progress, composed with the master alpha
   --ka. Both custom properties are @property-registered, so they transition
   (the inverse pair below) rather than snap. The feather is 5px of trailing
   diffusion — the illumination front reads as light arriving, not as a clip
   rectangle. direction 'to right' for LTR words, mirrored 'to left' for RTL:
   the sweep always travels in the word's own reading direction. */
[data-slot='transcript-word'][data-status] {
  --karaoke-progress: 1;
  --ka: 0;
  background-image: linear-gradient(
    to right,
    color-mix(
        in oklab,
        var(--transcript-active, var(--primary)) calc(var(--ka) * 28%),
        transparent
      )
      0%,
    color-mix(
        in oklab,
        var(--transcript-active, var(--primary)) calc(var(--ka) * 28%),
        transparent
      )
      calc(var(--karaoke-progress) * 100% - 5px),
    transparent calc(var(--karaoke-progress) * 100% + 5px),
    transparent 100%
  );
  transition:
    color 160ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 160ms cubic-bezier(0.22, 1, 0.36, 1),
    --ka 230ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='transcript-word'][data-status][dir='rtl'] {
  background-image: linear-gradient(
    to left,
    color-mix(
        in oklab,
        var(--transcript-active, var(--primary)) calc(var(--ka) * 28%),
        transparent
      )
      0%,
    color-mix(
        in oklab,
        var(--transcript-active, var(--primary)) calc(var(--ka) * 28%),
        transparent
      )
      calc(var(--karaoke-progress) * 100% - 5px),
    transparent calc(var(--karaoke-progress) * 100% + 5px),
    transparent 100%
  );
}
/* Entering the spoken-present answers fast: the voice arriving is a command,
   so color and wash-in ride 110ms — the fast half of the inverse pair. The
   slow 230ms wash-out declared at rest governs the release when the word
   ends. */
[data-slot='transcript-word'][data-status='current'] {
  --ka: 1;
  transition:
    color 110ms cubic-bezier(0.22, 1, 0.36, 1),
    background-color 110ms cubic-bezier(0.22, 1, 0.36, 1),
    --ka 110ms cubic-bezier(0.22, 1, 0.36, 1);
}
/* The frontier tentative word pulses: the recognition point. Per-word mount
   animations are impossible here — committing a word re-keys every tentative
   word after it, so entrance keyframes would flash the whole tail on every
   commit. A slow pulse on the frontier survives re-keying: it is a state, not
   a mount. Floor opacity 0.62 — a dot that vanishes reads as a glitch; a word
   that dims reads as breath. */
[data-slot='transcript-tentative-word'][data-frontier] {
  animation: tapra-transcript-tentative-pulse 2.2s ease-in-out infinite;
}
/* Arabic letterforms have no italic tradition: an obliqued Arabic word is a
   forged glyph, and tentative text is the one place forging shows — every
   word in the tail is not yet real. Latin words italicize natively; RTL
   words declare font-style normal (italic is never re-applied to them) and
   carry their tentativeness in tint and underline alone. */
[data-slot='transcript-tentative-word'][dir='rtl'] {
  font-style: normal;
}
[data-slot='transcript-scroll'] {
  scrollbar-width: thin;
  scrollbar-color: color-mix(in oklab, var(--muted-foreground) 35%, transparent) transparent;
  --transcript-fade-top: 0px;
  --transcript-fade-bottom: 0px;
  mask-image:
    linear-gradient(
      to bottom,
      transparent 0px,
      rgba(0, 0, 0, 0.14) calc(var(--transcript-fade-top) * 0.12),
      rgba(0, 0, 0, 0.46) calc(var(--transcript-fade-top) * 0.3),
      rgba(0, 0, 0, 0.86) calc(var(--transcript-fade-top) * 0.62),
      #000 var(--transcript-fade-top),
      #000 calc(100% - var(--transcript-fade-bottom)),
      rgba(0, 0, 0, 0.86) calc(100% - var(--transcript-fade-bottom) * 0.62),
      rgba(0, 0, 0, 0.46) calc(100% - var(--transcript-fade-bottom) * 0.3),
      rgba(0, 0, 0, 0.14) calc(100% - var(--transcript-fade-bottom) * 0.12),
      transparent 100%
    );
  /* The asymmetric inverse pair, inverted like the conversation's: the base
     duration is the settle OUT (an edge reached), state rules override to
     the faster answer IN (content continues). */
  transition:
    --transcript-fade-top 240ms cubic-bezier(0.22, 1, 0.36, 1),
    --transcript-fade-bottom 240ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='transcript-scroll'][data-fade='top'],
[data-slot='transcript-scroll'][data-fade='both'] {
  --transcript-fade-top: 24px;
}
[data-slot='transcript-scroll'][data-fade='bottom'],
[data-slot='transcript-scroll'][data-fade='both'] {
  --transcript-fade-bottom: 24px;
}
[data-slot='transcript-scroll'][data-fade='top'],
[data-slot='transcript-scroll'][data-fade='bottom'],
[data-slot='transcript-scroll'][data-fade='both'] {
  transition:
    --transcript-fade-top 180ms cubic-bezier(0.22, 1, 0.36, 1),
    --transcript-fade-bottom 180ms cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  /* Reduced motion is a design decision, not an off-switch. The sweep
     freezes fully open — the current word simply IS lit — and every fade
     and transition parks. Nothing here ever carried information in the
     motion itself: the states are the colors. */
  [data-slot='transcript-word'][data-status] {
    --karaoke-progress: 1 !important;
  }
  [data-slot='transcript-word'][data-status],
  [data-slot='transcript-scroll'] {
    transition: none;
  }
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
          interactive &&
            'cursor-pointer transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[color-mix(in_oklab,var(--transcript-active,var(--primary))_12%,transparent)] hover:duration-100 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-offset-1 focus-visible:outline-none motion-reduce:transition-none',
          // Ink states of the karaoke pair. Unspoken dims to muted ink: the
          // frontier must read at a glance, but the words ahead still carry
          // content the reader scans. Spoken and current read at full ink —
          // the spoken past is the settled, legible text; the wash (owned by
          // the colocated CSS) marks only the present. The color transitions
          // for timed words live in the colocated sheet, riding the inverse
          // pair with the wash alpha.
          // Unspoken words dim in the foreground's own ink at 62% — not the
          // muted token. In dark themes the muted token is nearly as light as
          // the foreground (the tokens are tuned for surfaces, not for
          // contrast AGAINST it), so a muted-based dim collapses the
          // spoken/unspoken separation exactly where dark-mode karaoke needs
          // it. Opacity on foreground ink keeps the ratio constant in every
          // theme: the future is always six-tenths as present as the past.
          'data-[status=unspoken]:text-foreground/62',
          'data-[status=spoken]:text-foreground',
          'data-[status=current]:text-foreground',
          // Search matches: the ring survives every playback status, so a
          // match stays findable as the frontier sweeps past it.
          'data-[match]:bg-[color-mix(in_oklab,var(--transcript-match,var(--transcript-active,var(--primary)))_22%,transparent)] data-[match]:text-foreground data-[match]:ring-1 data-[match]:ring-[color-mix(in_oklab,var(--transcript-match,var(--transcript-active,var(--primary)))_45%,transparent)]',
          // Confidence honesty tiers: dotted, quiet, present at rest. Medium
          // is faint currentColor — a mark you find when you look for it, not
          // noise across the line.
          'data-[confidence=medium]:underline data-[confidence=medium]:decoration-dotted data-[confidence=medium]:decoration-[color-mix(in_oklab,currentColor_32%,transparent)] data-[confidence=medium]:underline-offset-[3px]',
          'data-[confidence=low]:underline data-[confidence=low]:decoration-dotted data-[confidence=low]:decoration-2 data-[confidence=low]:decoration-[color-mix(in_oklab,var(--transcript-confidence-low,var(--warning,var(--destructive)))_80%,transparent)] data-[confidence=low]:underline-offset-[3px]',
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
  words: T[],
  baseOverride?: 'ltr' | 'rtl'
): { base: 'ltr' | 'rtl'; entries: Array<DirectedWord<T>> } {
  const texts = words.map((word) => word.text);
  const base = baseOverride ?? sequenceDirection(texts);
  const directions = tokenDirections(texts, base);
  const entries: Array<DirectedWord<T>> = [];
  words.forEach((word, position) => {
    if (!word.text) return;
    entries.push({ word, dir: directions[position] ?? base, position });
  });
  return { base, entries };
}

/**
 * Maximal consecutive same-direction runs of a line. Runs are the isolate
 * unit: per-WORD isolation (the naive form) fragments multi-word language
 * inserts — an RTL line containing "voice agents" would lay the two isolated
 * words out as separate units in RTL flow, painting "agents voice", the
 * reverse of how the phrase reads. Grouping the run inside ONE isolate makes
 * the insert the atomic island the platform's own bidi algorithm forms:
 * internal order stays natural ("voice agents"), spaces inside the run are
 * same-direction neutrals that cannot migrate, and the island as a whole
 * still flows correctly within the base direction. Boundary spaces — the
 * spaces BETWEEN runs — stay plain text nodes in the base-direction context:
 * inside an opposite-direction isolate they migrate to the isolate's wrong
 * edge under UAX#9 neutral resolution.
 */
function directionRuns<T>(entries: Array<DirectedWord<T>>): Array<{
  dir: 'ltr' | 'rtl';
  entries: Array<DirectedWord<T>>;
}> {
  const runs: Array<{ dir: 'ltr' | 'rtl'; entries: Array<DirectedWord<T>> }> = [];
  for (const entry of entries) {
    const last = runs.at(-1);
    if (last && last.dir === entry.dir) {
      last.entries.push(entry);
    } else {
      runs.push({ dir: entry.dir, entries: [entry] });
    }
  }
  return runs;
}

/* ------------------------------------------------------------------------ */
/* Line rendering — committed runs and the tentative tail                    */
/* ------------------------------------------------------------------------ */

interface CommittedRunsProps {
  lineStart: number;
  entries: Array<DirectedWord<TranscriptWord>>;
  timed: boolean;
  highlightIndexes?: ReadonlySet<number>;
  interactive: boolean;
  renderWord?: (args: RenderWordArgs) => ReactNode;
  onActivate: (index: number) => void;
  /** In-flight words continuing this line inline — present only on the very
      last committed line of the transcript. */
  tentativeEntries?: Array<DirectedWord<TranscriptWord>>;
}

/**
 * One visual line as direction runs. Each run is ONE directional isolate
 * containing its words as individual spans (karaoke must address every word);
 * the spaces inside a run are same-direction text owned by the run, and the
 * spaces between runs are plain text nodes in the line's base-direction
 * context. Memoized whole: the paint loop never re-renders React, so a line
 * re-renders only when its inputs change — and with 24+ words per line, one
 * memo at the line level beats twelve memoized spans diffing every commit.
 */
const CommittedRuns = memo(
  function CommittedRuns({
    lineStart,
    entries,
    timed,
    highlightIndexes,
    interactive,
    renderWord,
    onActivate,
    tentativeEntries
  }: CommittedRunsProps) {
    const runs = directionRuns(entries);
    const tentativeRuns = tentativeEntries ? directionRuns(tentativeEntries) : [];
    // A tentative run whose direction matches the last committed run's joins
    // it inside the same isolate — the in-flight words are the same language
    // island, not a new one. Direction switches open a fresh isolate as usual.
    const mergedLastDir = runs.at(-1)?.dir;
    return (
      <>
        {runs.map((run, runIndex) => {
          const isLastRun = runIndex === runs.length - 1;
          return (
            <Fragment key={`r${runIndex}`}>
              <span dir={run.dir} className='[unicode-bidi:isolate]'>
                {run.entries.map((entry, entryIndex) => {
                  const index = lineStart + entry.position;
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
                        interactive={interactive}
                        tier={tier}
                        corrected={Boolean(correctedFrom)}
                        renderWord={renderWord}
                        onActivate={onActivate}
                      />
                      {/* Spaces inside a run are same-direction neutrals,
                          owned by the run's isolate — they cannot migrate. */}
                      {entryIndex < run.entries.length - 1 ||
                      (isLastRun &&
                        tentativeRuns.length > 0 &&
                        tentativeRuns[0]?.dir === mergedLastDir)
                        ? ' '
                        : null}
                    </Fragment>
                  );
                })}
                {isLastRun &&
                  tentativeRuns.length > 0 &&
                  tentativeRuns[0]?.dir === mergedLastDir && (
                    <TentativeInline entries={tentativeRuns[0]?.entries ?? []} />
                  )}
              </span>
              {/* The boundary space is a plain text node BETWEEN isolates,
                  owned by the line's base-direction context — inside an
                  opposite-direction isolate UAX#9 neutral resolution migrates
                  it to the isolate's wrong edge. */}
              {runIndex < runs.length - 1 ||
              (isLastRun &&
                tentativeRuns.length > 0 &&
                tentativeRuns[0]?.dir !== mergedLastDir)
                ? ' '
                : null}
            </Fragment>
          );
        })}
        {tentativeRuns.map((run, runIndex) => {
          // The first tentative run is already rendered when it merged into
          // the last committed isolate above.
          if (runIndex === 0 && run.dir === mergedLastDir) return null;
          return (
            <Fragment key={`tr${runIndex}`}>
              <span dir={run.dir} className='[unicode-bidi:isolate]'>
                <TentativeInline entries={run.entries} />
              </span>
              {runIndex < tentativeRuns.length - 1 ? ' ' : null}
            </Fragment>
          );
        })}
      </>
    );
  },
  (before, after) =>
    before.lineStart === after.lineStart &&
    before.entries === after.entries &&
    before.timed === after.timed &&
    before.highlightIndexes === after.highlightIndexes &&
    before.interactive === after.interactive &&
    before.renderWord === after.renderWord &&
    before.onActivate === after.onActivate &&
    before.tentativeEntries === after.tentativeEntries
);

/** The in-flight words of one run — tint, dots, italic-where-native, the
    frontier pulse on the last word. */
function TentativeInline({ entries }: { entries: Array<DirectedWord<TranscriptWord>> }) {
  return (
    <>
      {entries.map((entry, entryIndex) => {
        const isLast = entryIndex === entries.length - 1;
        return (
          <Fragment key={`t${entryIndex}`}>
            <span
              data-slot='transcript-tentative-word'
              data-frontier={isLast || undefined}
              dir={entry.dir}
              className='px-0.5 text-[color-mix(in_oklab,var(--transcript-tentative,var(--muted-foreground))_88%,transparent)] italic underline decoration-[color-mix(in_oklab,currentColor_30%,transparent)] decoration-dotted underline-offset-[3px] [unicode-bidi:isolate]'
            >
              {entry.word.text}
            </span>
            {/* Spaces inside a tentative run are same-direction neutrals,
                owned by the run — same rule as the committed words. */}
            {entryIndex < entries.length - 1 ? ' ' : null}
          </Fragment>
        );
      })}
    </>
  );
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
      // 320px of overscan below the fold: the sentinel must trigger the next
      // batch before the user's eyes arrive, never after — a fast scroll that
      // outruns mounting is the one moment the trick becomes visible.
      { root: scrollRef.current, rootMargin: '320px' }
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

  /**
   * The in-flight tail is a continuation of the utterance already on the
   * page, so its direction resolution is seeded from the LAST COMMITTED
   * line's base direction — never its own. Resolved independently, a tail
   * starting with French partials would flip its base to LTR and lift the
   * Arabic words after it out of the sentence they belong to. Falls back to
   * the tail's own resolution only when nothing is committed yet.
   */
  const tentativeResolved = useMemo(() => {
    if (tentativeWords.length === 0) return directionsFor(tentativeWords);
    const lastTurn = turns.at(-1);
    const lastLine = lastTurn?.lines.at(-1);
    return directionsFor(tentativeWords, lastLine?.base);
  }, [tentativeWords, turns]);
  const tentativeForLastLine =
    tentativeWords.length > 0 && turns.length > 0 ? tentativeResolved.entries : undefined;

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

  /* --------------------------- scroll edge fades -------------------------- */

  /** Recompute the fade edges from live geometry: an edge fades ONLY while
      content continues past it, with 2px of slack against sub-pixel scroll
      heights. Writes the data attribute at scroll frequency — never React
      state — and the mask interpolation happens in the compositor. */
  const updateFades = useStableCallback(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const before = scroller.scrollTop > 2;
    const more = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 2;
    const next = more && before ? 'both' : more ? 'bottom' : before ? 'top' : 'none';
    if (scroller.dataset.fade !== next) scroller.dataset.fade = next;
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
  /** Elements currently carrying the sweep — the only spans the per-frame
      progress pass touches. Entering 'current' adds, leaving removes. */
  const sweepSetRef = useRef(new Set<HTMLElement>());
  const reducedMotionRef = useRef(false);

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
   * Two passes per tick, both imperative:
   *
   * - STATUS repaint, triggered exactly when truth can change: crossing any
   *   word start or end boundary, a backward seek, a timeline swap or growth,
   *   or a window extension — never per frame. Each scan writes attributes
   *   only when they differ, so steady-state forward playback costs ~1 write
   *   per word advance.
   * - SWEEP progress, per frame but only on the spans currently being spoken
   *   (the sweep set, usually one or two words): `--karaoke-progress` walks
   *   0→1 across each word's duration. Writes round to half-percent steps —
   *   finer granularity is invisible at word widths and coarser reads as
   *   steps; at 60fps a 400ms word repaints its fill ~20 times either way.
   *
   * The loop starts in a layout effect: playback truth is on screen before
   * the browser's first paint.
   */
  useIsomorphicLayoutEffect(() => {
    if (!timed) return;
    let raf = 0;
    let idleTimer = 0;
    let lastPaintMs = -1;
    let lastClockMs = Number.NaN;
    reducedMotionRef.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
        if (element.dataset.status !== status) {
          element.dataset.status = status;
          // The sweep set tracks exactly the words being spoken: entering
          // current seeds the fill at the true progress (a mid-word seek
          // never restarts the sweep from zero), leaving removes — the CSS
          // releases the wash on its own fade.
          if (status === 'current') {
            if (end !== undefined && start !== undefined && end > start && ms >= start) {
              element.style.setProperty(
                '--karaoke-progress',
                String(Math.min(1, (ms - start) / (end - start)))
              );
            } else {
              element.style.setProperty('--karaoke-progress', '1');
            }
            sweepSetRef.current.add(element);
          } else {
            sweepSetRef.current.delete(element);
            element.style.removeProperty('--karaoke-progress');
          }
        }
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

    /** Per-frame sweep pass: the fill edge of each word being spoken advances
        with the voice. Only the sweep set is touched — never the document.
        Reduced motion writes nothing: the colocated CSS pins the fill fully
        open, so the word is lit the whole time it is current — the static
        rendering carries the same truth. */
    const sweepProgressCache = new WeakMap<HTMLElement, number>();
    const sweep = (ms: number) => {
      if (reducedMotionRef.current) return;
      const timeline = wordsRef.current;
      sweepSetRef.current.forEach((element) => {
        // A re-rendered line replaces its spans: drop detached nodes so the
        // set never accumulates ghosts writing into the void.
        if (!element.isConnected) {
          sweepSetRef.current.delete(element);
          return;
        }
        const wordIndex = Number(element.dataset.wordIndex);
        const word = timeline[wordIndex];
        const start = word?.t0Ms;
        const end = word?.t1Ms;
        if (start === undefined || end === undefined || end <= start) return;
        const raw = (ms - start) / (end - start);
        const progress = Math.max(0, Math.min(1, raw));
        // Half-percent quantization: the fill edge moves in sub-pixel steps
        // at word widths either way, and skipping redundant writes keeps the
        // per-frame cost at one style mutation per spoken word at most.
        const quantized = Math.round(progress * 200) / 200;
        if (sweepProgressCache.get(element) !== quantized) {
          sweepProgressCache.set(element, quantized);
          element.style.setProperty('--karaoke-progress', String(quantized));
        }
      });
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
      // The sweep pass runs every moving-clock frame, whether or not statuses
      // repainted: the fill edge of a word being spoken is continuous truth.
      if (clockMoved) sweep(ms);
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
      sweepSetRef.current.clear();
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

  // Edge fades track the scroll geometry: user scrolls, programmatic follow
  // scrolls, window extensions growing the content, and viewport resizes all
  // change what continues past the edges. Scroll-frequency attribute writes,
  // never React state.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    updateFades();
    scroller.addEventListener('scroll', updateFades, { passive: true });
    const resizeObserver = new ResizeObserver(updateFades);
    resizeObserver.observe(scroller);
    const inner = rootRef.current;
    if (inner) resizeObserver.observe(inner);
    return () => {
      scroller.removeEventListener('scroll', updateFades);
      resizeObserver.disconnect();
    };
  }, [updateFades]);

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
      // against auto as auto. The focus ring draws HERE via :has() rather
      // than on the scroller: the scroller carries the edge-fade mask, and a
      // ring painted inside it is clipped away exactly where a fade is
      // active — a clipped focus ring is a broken promise. The radius is
      // the scroller's own rounded-md so the ring hugs the same outline.
      className={cn(
        'relative h-full min-h-0 rounded-md',
        'has-[[data-slot=transcript-scroll]:focus-visible]:ring-ring/50 has-[[data-slot=transcript-scroll]:focus-visible]:ring-2',
        className
      )}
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
        className='max-h-full [scrollbar-gutter:stable] overflow-y-auto overscroll-contain rounded-md focus-visible:outline-none'
      >
        <div ref={rootRef} className='space-y-6 text-base leading-7'>
          {turns.map((turn, turnIndex) => {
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
                      // 2px at 72%: the lane is a margin rule, not a barrier —
                      // it carries the speaker's color down the turn's full
                      // height without ever competing with the chip. inset-y-1
                      // eases both ends off the exact edges.
                      className='absolute inset-y-1 start-0 w-[2px] rounded-full bg-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_72%,transparent)]'
                    />
                    <header className='mb-2 flex items-center gap-2 select-none'>
                      <span
                        data-slot='transcript-speaker-chip'
                        className='inline-flex items-center gap-1.5 rounded-full bg-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_10%,transparent)] py-0.5 ps-0.5 pe-2 ring-1 ring-inset ring-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_16%,transparent)]'
                      >
                        <bdi
                          aria-hidden='true'
                          className='flex size-[18px] items-center justify-center rounded-full bg-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_22%,transparent)] text-[10px] leading-none font-bold text-[color-mix(in_oklab,var(--transcript-speaker,var(--muted-foreground))_90%,black)]'
                        >
                          {speakerInitial(speakerLabel)}
                        </bdi>
                        <bdi
                          title={speakerLabel}
                          className='text-foreground/85 max-w-48 truncate text-xs font-semibold'
                        >
                          {speakerLabel}
                        </bdi>
                      </span>
                      {turnStart !== undefined && (
                        // The turn clock is an instrument, not prose: mono and
                        // tabular so a column of timestamps never jitters, at
                        // 70% muted ink so it never competes with the name.
                        <span
                          className='text-muted-foreground/70 font-mono text-[11px] tracking-tight tabular-nums'
                          dir='ltr'
                        >
                          {formatClock(turnStart / 1000)}
                        </span>
                      )}
                    </header>
                  </>
                )}
                <div className='space-y-1.5'>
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
                      <CommittedRuns
                        lineStart={line.lineStart}
                        entries={line.entries}
                        timed={timed}
                        highlightIndexes={highlightIndexes}
                        interactive={Boolean(onSeekWord)}
                        renderWord={renderWord}
                        onActivate={activate}
                        // The in-flight tail continues the last committed line
                        // inline — streaming recognition is one continuous
                        // utterance, and a paragraph break mid-sentence is a
                        // lie about the text. Only the very last line carries
                        // it; every other line passes undefined.
                        tentativeEntries={
                          turnIndex === turns.length - 1 && lineIndex === turn.lines.length - 1
                            ? tentativeForLastLine
                            : undefined
                        }
                      />
                    </p>
                  ))}
                </div>
              </section>
            );
          })}
          {/* Standalone tentative paragraph — the fallback when nothing is
              committed yet (stream opened, first partials arriving). As soon
              as one committed line exists the tail moves INLINE onto it and
              this paragraph never renders. */}
          {tentativeWords.length > 0 && turns.length === 0 && (
            <p
              data-slot='transcript-tentative'
              dir={tentativeResolved.base}
              className='m-0 text-start'
            >
              {directionRuns(tentativeResolved.entries).map((run, runIndex, all) => (
                <Fragment key={`tr${runIndex}`}>
                  <span dir={run.dir} className='[unicode-bidi:isolate]'>
                    <TentativeInline entries={run.entries} />
                  </span>
                  {runIndex < all.length - 1 ? ' ' : null}
                </Fragment>
              ))}
            </p>
          )}
          {empty && (
            // No italic: the label is user copy in any language, and Arabic
            // letterforms have no italic tradition — obliquing them is a
            // forgery. Tint alone carries the empty register.
            <p data-slot='transcript-empty' className='text-muted-foreground/80 m-0 text-sm'>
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
      <FollowPill
        visible={userBrokeFollow && timed && follow}
        label={followLabel}
        onResume={resumeFollow}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Follow pill                                                               */
/* ------------------------------------------------------------------------ */

/**
 * "Follow", floating while follow is broken — the same contract as the
 * conversation's jump pill, adapted to a transcript that owns no overlay
 * portal: the wrapper is absolute inside the viewer root (a sibling of the
 * scroller, never inside it — the scroller's edge-fade mask would clip the
 * pill exactly where it floats).
 *
 * Entrance and exit are Web Animations API micro-animations so they need no
 * keyframes in the user's stylesheet: copy-paste purity. The entrance is the
 * slower, more deliberate half of the pair — 200ms rising 8px from 0.94
 * scale on the canonical ease: the pill is an answer arriving. The exit is
 * shorter and smaller — 120ms, a 2px drop and a fade — because dismissals
 * are softer than arrivals. The pill stays mounted until the exit's
 * `finished` promise resolves: a control that vanishes the instant it is
 * clicked reads as a glitch, not a dismissal. Reduced motion gets the fades
 * only: the positional information never depended on the rise.
 *
 * Floating glass: the pill rides over LIVE text, and the content at its
 * elevation is half-faded by the bottom mask. 85% surface plus backdrop blur
 * keeps the moving transcript present underneath but illegible — depth
 * without dirt. The blur is what earns the alpha.
 */
function FollowPill({
  visible,
  label,
  onResume
}: {
  visible: boolean;
  label: string;
  onResume: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Mounted-ness lags `visible` by exactly the exit animation.
  const [renderPill, setRenderPill] = useState(visible);

  useIsomorphicLayoutEffect(() => {
    if (visible && !renderPill) {
      // Break just happened: mount, then the next effect pass animates in.
      // A layout effect commit lands before paint — no one-frame flash.
      setRenderPill(true);
      return;
    }
    const element = buttonRef.current;
    if (!element) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (visible) {
      const animation = element.animate(
        reduced
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [
              { opacity: 0, transform: 'translateY(8px) scale(0.94)' },
              { opacity: 1, transform: 'translateY(0px) scale(1)' }
            ],
        { duration: reduced ? 120 : 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
      return () => animation.cancel();
    }
    const animation = element.animate(
      reduced
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [
            { opacity: 1, transform: 'translateY(0px) scale(1)' },
            { opacity: 0, transform: 'translateY(2px) scale(0.97)' }
          ],
      { duration: reduced ? 100 : 120, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
    animation.finished.then(() => setRenderPill(false)).catch(() => undefined);
    return () => animation.cancel();
  }, [visible, renderPill]);

  if (!renderPill) return null;

  return (
    <div
      aria-hidden={!visible || undefined}
      className='pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center'
    >
      <button
        ref={buttonRef}
        type='button'
        data-slot='transcript-follow'
        onClick={(event) => {
          // The pill unmounts as soon as follow re-engages — a keyboard user
          // who pressed Enter on it would otherwise lose focus to <body>,
          // stranded mid-transcript. Hand focus to the scroll region itself:
          // it is focusable, and it is the thing the jump just answered.
          if (event.currentTarget.contains(document.activeElement)) {
            scrollFocusTarget(event.currentTarget)?.focus();
          }
          onResume();
        }}
        tabIndex={visible ? 0 : -1}
        className='border-border/60 bg-secondary/85 text-secondary-foreground focus-visible:ring-ring/50 pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border ps-2 pe-3 text-xs font-semibold shadow-lg backdrop-blur-md transition-[scale,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:shadow-xl focus-visible:ring-3 focus-visible:outline-none active:scale-[0.96] motion-reduce:transition-none'
      >
        <ArrowDown aria-hidden='true' className='size-3.5' />
        {label}
      </button>
    </div>
  );
}

/** The viewer's scroll region, for the focus handoff on pill dismissal. */
function scrollFocusTarget(button: HTMLButtonElement): HTMLElement | null {
  const viewer = button.closest('[data-slot=transcript-viewer]');
  const scroller = viewer?.querySelector('[data-slot=transcript-scroll]');
  return scroller instanceof HTMLElement ? scroller : null;
}
