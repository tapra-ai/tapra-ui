'use client';

import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from 'react';
import { AudioLines, Check, Play } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useStableCallback } from '@/hooks/use-stable-callback';

/**
 * TTS voice gallery — a data-driven picker with auditioning. There are no
 * vendor types here: voices are plain data, previews are plain URLs, so the
 * same component fronts Tapra's catalog, a cloud TTS account, or a fixture.
 *
 * Decisions that need defending:
 *
 * - Audition is single-flight and shared-element: lazily created Audio nodes
 *   serve every card. Starting a voice stops whichever was playing — parallel
 *   previews are never what a picker user wants. Playback failures (bad URL,
 *   codec, autoplay policy) are remembered per voice and the button degrades
 *   to a static avatar: a preview button that errors on every click is worse
 *   than none. Missing previewUrl hides the affordance for the same reason.
 *   The component never crashes over audio.
 * - The equalizer MEASURES when measurement is safe. A preview URL that is
 *   same-origin, blob: or data: is provably untainted, so its audition is
 *   routed through a lazily built WebAudio graph (separate element, because
 *   createMediaElementSource permanently re-routes the element it captures —
 *   capturing a shared element would silently mute any later cross-origin
 *   preview, since tainted input zeroes the whole graph output). The bars
 *   then follow the actual voice: syllable rhythm, pauses, energy — written
 *   straight to the DOM per frame, never through React. A cross-origin URL
 *   plays through the plain element instead and the bars run their crafted
 *   loop: no measurement is available there, and tainting the graph to find
 *   out would cost the audio itself, which is never a trade worth making.
 * - Previewing does NOT select. Auditioning is exploration; selection is a
 *   commitment. Users routinely sample five voices before choosing one, and
 *   every click changing app state underneath them is the failure mode. The
 *   play button stops propagation precisely so the card's selection gesture
 *   stays pure — and the card's press-scale suppresses itself while the disc
 *   is the pressed surface, because a click on the disc is not a commitment.
 * - Keyboard navigation is spatial and geometric, all four arrows: computed
 *   from card rectangles at keypress time. Geometry is the only approach that
 *   is correct in RTL — visual-right is backward in reading order there, so
 *   the naive DOM-order shortcut silently inverts horizontal keys — and it
 *   survives arbitrary column counts (responsive grids, user classNames)
 *   instead of hardcoding columns-per-row. In a one-column list it degrades
 *   correctly: Up/Down walk the column, Left/Right find nothing and stay.
 * - Selection follows focus on arrows, radio-style: arrowing both moves the
 *   roving tab stop and selects, so keyboard users never perform a second
 *   activation gesture. Enter/Space select for click-parity, Shift+Space
 *   auditions the focused voice without ever leaving the card.
 * - Every card carries a voice initial as its resting face. The play glyph
 *   crossfades in on hover/focus instead of owning the disc full-time: at
 *   rest the gallery reads as a catalog of PEOPLE, not a wall of identical
 *   play buttons — and a voice with no preview keeps the same anatomy, so a
 *   missing sample never distorts the grid. The initial is surrogate-safe
 *   (Array.from, never slice) and Arabic names are never split per-char.
 *   Arabic initials render one step larger: Arabic glyph bodies sit smaller
 *   inside their em than Latin caps, so equal font-sizes read as unequal ink.
 * - Playing feedback is redundant by design: the disc fills with the voice
 *   accent and breathes the equalizer, the voice name takes the accent ink,
 *   the card border warms, and the button's aria-label flips to its stop
 *   phrasing — motion is never the only channel. Reduced-motion freezes the
 *   equalizer into static bars of uneven heights, which still reads as
 *   "sound" without animating (and skips the measurement loop entirely).
 * - The accent ink is the semantic voice layer: `--voice-accent` with a
 *   `--primary` fallback everywhere it appears, so a stock shadcn theme needs
 *   zero global writes and one variable re-themes selection, playing and the
 *   check chip together.
 * - Names, descriptions and facet values render dir="auto" — Arabic voice
 *   names shape and align correctly without the picker knowing the catalog's
 *   languages.
 */

/** The minimal voice shape the picker needs. Extend it freely — unknown keys pass through your own code, not this component. */
export interface VoicePickerVoice {
  id: string;
  name: string;
  description?: string;
  /** Audio clip to audition. Absent degrades the preview button to a static initial disc. */
  previewUrl?: string;
  /** Free-form facets, e.g. { gender: 'female', accent: 'Tunisian' } — rendered as a dot-separated meta line, values only. */
  labels?: Record<string, string>;
}

export interface VoicePickerLabels {
  /** aria-label of the radiogroup. Default "Voices". */
  group?: string;
  /** aria-label of a card's preview button. Default `Preview ${name}`. */
  preview?: (name: string) => string;
  /** aria-label while that voice is playing. Default `Stop preview ${name}`. */
  stopPreview?: (name: string) => string;
  /** Empty-state body. Default "No voices available." */
  empty?: string;
}

export interface VoicePickerProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onChange' | 'defaultValue'
> {
  /** The voice catalog. */
  voices: VoicePickerVoice[];
  /** Controlled selected voice id. */
  value?: string;
  /** Uncontrolled initial selected voice id. */
  defaultValue?: string;
  /** Fired when selection changes — clicks and arrow keys alike. */
  onValueChange?: (voiceId: string) => void;
  /** Card arrangement. Default "grid". */
  layout?: 'grid' | 'list';
  /** Render skeleton cards instead of the catalog. Default false. */
  loading?: boolean;
  className?: string;
  labels?: VoicePickerLabels;
}

/** The canonical ease of the whole library — one voice for every motion. */
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * The colocated CSS: everything utilities cannot express in a copy-paste
 * registry. Keyframes are global by nature and redefining identical ones is
 * idempotent, so every instance emitting the same block costs nothing — the
 * same argument as shimmering-text and voice-button.
 *
 * What lives here and why:
 *
 * - The interaction triad as per-property inverse pairs: hover arrives fast
 *   (100ms) and leaves slow (150ms); selection and playing states arrive
 *   near-instant (90ms) and settle slow; press scale goes in fast (110ms)
 *   and releases slow (200ms). One transition-duration cannot express the
 *   split, so the pairs live here — rest/hover/press/release reading as one
 *   continuous physical gesture. Transitions declare `scale`, the property
 *   (never `transform`), because press feedback composes with the morphing
 *   glyph layers rather than fighting them for one matrix.
 * - Card entrance: one-shot stagger keyed off `--card-index` (inline custom
 *   property, capped at 12 so long catalogs never delay the last card beyond
 *   half a second). Decorative only: cards are interactive during the entrance
 *   and reduced-motion skips it entirely.
 * - Selection and playing surfaces: color-mix against `--voice-accent` with a
 *   `--primary` fallback. Doing this in CSS — not utilities — is what lets the
 *   tint compose with `--card` in any theme without hardcoding a brand color,
 *   and it lets the selected hover deepen instead of fighting the hover
 *   utility for the background. A playing voice's NAME takes the accent ink:
 *   audition state must be unmistakable at a glance, and ink is the channel
 *   scanning eyes actually follow down a list.
 * - The equalizer: four bars (the count the measurement maps). The crafted
 *   fallback uses staggered periods (0.72s–1.12s) with uneven keyframe
 *   amplitudes so the loop reads as organic rather than metronomic — it
 *   exists only where measurement is impossible (cross-origin previews).
 *   While measuring, the rAF writer owns the bars' transforms and the CSS
 *   animation unbinds (data-eq-measured). Reduced-motion freezes either form
 *   into static uneven bars.
 * - The check chip entrance: scale/opacity one-shot, never from zero —
 *   0.5 scale reads as a pop, not a materialization.
 */
const VOICE_PICKER_CSS = `
@keyframes tapra-voice-card-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}
[data-slot='voice-picker-card'] {
  animation: tapra-voice-card-in 250ms ${EASE} both;
  animation-delay: calc(min(var(--card-index, 0), 12) * 40ms);
  transition:
    background-color 150ms ${EASE},
    border-color 150ms ${EASE},
    scale 200ms ${EASE};
}
[data-slot='voice-picker-card']:hover {
  transition-duration: 100ms, 100ms, 200ms;
}
[data-slot='voice-picker-card'][data-selected],
[data-slot='voice-picker-card'][data-playing] {
  transition-duration: 90ms, 90ms, 200ms;
}
[data-slot='voice-picker-card']:active {
  transition-duration: 100ms, 100ms, 110ms;
}
/*
 * A press on the audition disc is exploration, not commitment: the card's
 * press-scale suppresses itself while the disc is the pressed surface, and
 * the disc carries its own 0.96 press instead. Without the guard both scales
 * compound into mush.
 */
[data-slot='voice-picker-card']:not(:has([data-slot='voice-picker-preview']:active)):active {
  scale: 0.98;
}
[data-slot='voice-picker-card'][data-playing] {
  border-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 30%, transparent);
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 3%, var(--card, transparent));
}
[data-slot='voice-picker-card'][data-playing]:hover {
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 5%, var(--card, transparent));
}
[data-slot='voice-picker-card'][data-selected] {
  border-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 55%, transparent);
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 5%, var(--card, transparent));
}
[data-slot='voice-picker-card'][data-selected]:hover {
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 8%, var(--card, transparent));
}
[data-slot='voice-picker-card'][data-playing][data-selected] {
  border-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 60%, transparent);
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 7%, var(--card, transparent));
}
[data-slot='voice-picker-card'][data-playing][data-selected]:hover {
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 10%, var(--card, transparent));
}
[data-slot='voice-picker-name'] {
  transition: color 150ms ${EASE};
}
[data-slot='voice-picker-card'][data-playing] [data-slot='voice-picker-name'] {
  color: var(--voice-accent, var(--primary));
  /* The accent arrives near-instant with the audition and settles out slow —
     the same inverse pair as every state surface on the card. */
  transition-duration: 90ms;
}
[data-slot='voice-picker-preview'] {
  transition:
    background-color 150ms ${EASE},
    color 150ms ${EASE},
    border-color 150ms ${EASE},
    scale 200ms ${EASE};
}
[data-slot='voice-picker-preview']:hover {
  transition-duration: 100ms, 100ms, 100ms, 200ms;
}
[data-slot='voice-picker-preview']:active {
  scale: 0.96;
  transition-duration: 110ms, 110ms, 110ms, 110ms;
}
[data-slot='voice-picker-preview'][aria-pressed='true'] {
  transition-duration: 90ms, 90ms, 90ms, 200ms;
}
/* The morphing layers: one crossfade sentence for initial → glyph →
   equalizer, always scaling through a mid point so neither face pops. */
[data-slot='voice-picker-initial'],
[data-slot='voice-picker-glyph'],
[data-slot='voice-picker-eq'],
[data-slot='voice-picker-play'] {
  transition:
    opacity 150ms ${EASE},
    scale 150ms ${EASE};
}
@keyframes tapra-voice-check-in {
  from {
    opacity: 0;
    scale: 0.5;
  }
}
[data-slot='voice-picker-check'] {
  animation: tapra-voice-check-in 150ms ${EASE};
}
/*
 * The crafted equalizer loops: staggered periods and uneven amplitudes so
 * the bars never synchronize into a metronome. Constant motion is the one
 * place keyframes are correct — there is nothing to interrupt — but the
 * animation binds ONLY while playing and ONLY when measurement is not
 * running: invisible or measured bars animating is pure cost.
 */
@keyframes tapra-voice-eq-a {
  0%, 100% { transform: scaleY(0.3); }
  38% { transform: scaleY(0.9); }
  67% { transform: scaleY(0.5); }
}
@keyframes tapra-voice-eq-b {
  0%, 100% { transform: scaleY(0.5); }
  30% { transform: scaleY(0.75); }
  58% { transform: scaleY(1); }
}
@keyframes tapra-voice-eq-c {
  0%, 100% { transform: scaleY(0.35); }
  46% { transform: scaleY(0.85); }
  74% { transform: scaleY(0.45); }
}
@keyframes tapra-voice-eq-d {
  0%, 100% { transform: scaleY(0.55); }
  34% { transform: scaleY(0.4); }
  62% { transform: scaleY(0.95); }
}
[data-slot='voice-picker-eq'] > span {
  width: 2px;
  height: 12px;
  border-radius: 1px;
  background: currentColor;
}
[data-slot='voice-picker']:not([data-eq-measured]) [data-playing] [data-slot='voice-picker-eq'] > span {
  animation: tapra-voice-eq-a 0.92s ease-in-out infinite;
}
[data-slot='voice-picker']:not([data-eq-measured]) [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(2) {
  animation-name: tapra-voice-eq-b;
  animation-duration: 1.12s;
}
[data-slot='voice-picker']:not([data-eq-measured]) [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(3) {
  animation-name: tapra-voice-eq-c;
  animation-duration: 0.72s;
}
[data-slot='voice-picker']:not([data-eq-measured]) [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(4) {
  animation-name: tapra-voice-eq-d;
  animation-duration: 0.98s;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-picker-card'],
  [data-slot='voice-picker-check'] {
    animation: none;
  }
  [data-slot='voice-picker-card'],
  [data-slot='voice-picker-card']:active,
  [data-slot='voice-picker-preview'],
  [data-slot='voice-picker-preview']:active {
    scale: 1 !important;
  }
  [data-slot='voice-picker-initial'],
  [data-slot='voice-picker-glyph'],
  [data-slot='voice-picker-eq'],
  [data-slot='voice-picker-play'] {
    transition: none;
  }
  [data-playing] [data-slot='voice-picker-eq'] > span {
    animation: none !important;
  }
  [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(1) {
    transform: scaleY(0.55);
  }
  [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(2) {
    transform: scaleY(1);
  }
  [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(3) {
    transform: scaleY(0.4);
  }
  [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(4) {
    transform: scaleY(0.75);
  }
}
/*
 * Touch devices never hover, so the letter-to-play morph is invisible there —
 * the disc would read as a static avatar with a hidden audition behind it.
 * Under hover:none the control glyph owns the disc at rest instead. The
 * letter morph remains the hover-capable delight.
 */
@media (hover: none) {
  [data-slot='voice-picker-initial'] {
    opacity: 0;
  }
  [data-slot='voice-picker-glyph'] {
    opacity: 1;
    scale: 1;
  }
}
/*
 * The facet meta line fades its OVERFLOWING end — which is the inline end of
 * the content's own direction, not the page's. dir='auto' values in a Latin
 * catalog are LTR content even inside an RTL page (and Arabic facets the
 * reverse), so the physical rtl: variant would fade the wrong end: it eats
 * the START of the text, which is never where overflow happens. :dir()
 * resolves the element's own direction including dir='auto', which is
 * exactly the direction the flex row lays out and overflows in.
 */
[data-slot='voice-picker-meta']:not([data-align='end']) {
  mask-image: linear-gradient(to right, black calc(100% - 1.25rem), transparent);
}
[data-slot='voice-picker-meta']:not([data-align='end']):dir(rtl) {
  mask-image: linear-gradient(to left, black calc(100% - 1.25rem), transparent);
}
/*
 * The trailing column of the list row carries NO mask: packed justify-end,
 * content that fits sits flush on the edge — a fade there would eat the
 * inline start of perfectly fitting facets permanently, damage without
 * benefit. True overflow (a genuinely long catalog in a narrow row) clips
 * hard instead, which is rare and honest; the grid's start-aligned meta
 * keeps its fade because there the fade only touches text that is actually
 * overflowing.
 */
`;

/**
 * Geometric spatial neighbor: the card whose center is closest to the current
 * card's center in the CROSS axis, among candidates strictly displaced along
 * the asked axis. All four arrows go through this one function because
 * horizontal movement is physical: in RTL, visual-right is BACKWARD in
 * reading order, so the naive DOM-order shortcut inverts the horizontal keys.
 * Geometry needs no direction math at all — the rectangles are already right.
 *
 * The half-size gate keeps same-row/same-column cards out of the cross-axis
 * contest, and edges stop without wrapping — wrapping radiogroups disorient
 * screen-reader and sighted users alike.
 */
function spatialNeighbor(
  cards: HTMLElement[],
  currentIndex: number,
  axis: 'x' | 'y',
  direction: 1 | -1
): number {
  const current = cards[currentIndex];
  if (!current) return -1;
  const origin = current.getBoundingClientRect();
  const originX = origin.left + origin.width / 2;
  const originY = origin.top + origin.height / 2;
  const size = axis === 'x' ? origin.width : origin.height;
  let best = -1;
  let bestScore = Infinity;
  cards.forEach((card, index) => {
    if (index === currentIndex) return;
    const rect = card.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const primary = axis === 'x' ? centerX - originX : centerY - originY;
    const cross = axis === 'x' ? Math.abs(centerY - originY) : Math.abs(centerX - originX);
    const displacement = primary * direction;
    if (displacement < size * 0.5) return;
    const score = cross * cross + displacement * displacement;
    if (score < bestScore) {
      bestScore = score;
      best = index;
    }
  });
  return best;
}

/**
 * Facet ordering for the meta line: the facets people scan for first, in
 * scanning order, then everything else alphabetically. Unknown keys are never
 * dropped — a catalog's custom facets (tone, use case) still render.
 */
const FACET_PRIORITY = ['accent', 'gender', 'age', 'language'];

function sortFacets(entries: [string, string][]): [string, string][] {
  return entries.toSorted(([a], [b]) => {
    const rankA = FACET_PRIORITY.indexOf(a);
    const rankB = FACET_PRIORITY.indexOf(b);
    if (rankA !== -1 || rankB !== -1) {
      if (rankA === -1) return 1;
      if (rankB === -1) return -1;
      return rankA - rankB;
    }
    return a.localeCompare(b);
  });
}

/** First full code point, surrogate-safe — never slice, never per-char spans. */
function voiceInitial(name: string): string {
  return Array.from(name.trim())[0] ?? '?';
}

/**
 * Script-aware initial sizing: Arabic glyph bodies occupy far less of the em
 * than Latin caps (no cap height — the letter is all x-height and swashes),
 * so equal font sizes read as visibly unequal ink. Arabic initials step up
 * one size; Latin initials keep the cap-height balance. Detection is the
 * first letter's codepoint — the same surrogate-safe read as the initial.
 */
const ARABIC_INITIAL = /^[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * A preview URL is measurable only when playback is provably untainted:
 * same-origin, blob: or data:. Anything cross-origin MIGHT be readable
 * (CORS) or might taint the whole WebAudio graph into silence — and since
 * createMediaElementSource is a permanent capture, guessing wrong costs the
 * audition itself. The measurable set is exactly the provable set.
 */
function measurableUrl(url: string): boolean {
  if (url.startsWith('blob:') || url.startsWith('data:')) return true;
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Voice-band edges in Hz: the equalizer reads as a voice, not a spectrum.
 * The bands sit on speech energy — lows carry the fundamental, mids carry
 * vowels, the top carries presence — so measured bars move like speech.
 */
const EQ_BAND_HZ: Array<[number, number]> = [
  [70, 300],
  [300, 700],
  [700, 1800],
  [1800, 4800]
];

/** Map the analyser's linear bins onto the voice bands for the actual sample rate. */
function eqBands(sampleRate: number, fftSize: number): Array<[number, number]> {
  const binHz = sampleRate / fftSize;
  const binCount = fftSize / 2;
  return EQ_BAND_HZ.map(([lo, hi]) => {
    const first = Math.max(0, Math.floor(lo / binHz));
    const last = Math.min(binCount, Math.ceil(hi / binHz));
    return [first, Math.max(last, first + 1)];
  });
}

/**
 * The facet meta line, shared by both layouts: vendor values arrive
 * machine-shaped ("middle_aged") — the underscore swap is display-only. The
 * mask fades the overflowing end instead of clipping mid-word; the fade
 * direction keys off the element's OWN direction (:dir in the colocated
 * CSS), because a Latin facet list is LTR content even inside an RTL page —
 * overflow happens at the content's inline end, not the page's.
 */
function FacetLine({
  facetEntries,
  end,
  className
}: {
  facetEntries: [string, string][];
  /** Packed against the inline end (list trailing column): overflow spills at the start, so the fade flips. */
  end?: boolean;
  className?: string;
}) {
  return (
    <div
      data-slot='voice-picker-meta'
      data-align={end ? 'end' : undefined}
      dir='auto'
      className={cn(
        'text-muted-foreground/80 flex items-center gap-1.5 overflow-hidden text-xs whitespace-nowrap',
        className
      )}
    >
      {facetEntries.map(([key, facet], facetIndex) => (
        <Fragment key={key}>
          {facetIndex > 0 && (
            <span aria-hidden className='opacity-50'>
              ·
            </span>
          )}
          <span dir='auto' title={key} className='shrink-0 capitalize'>
            {facet.replaceAll('_', ' ')}
          </span>
        </Fragment>
      ))}
    </div>
  );
}

/** The audition disc: preview button when the voice can play, static avatar otherwise. */
function VoiceDisc({
  voice,
  playing,
  previewable,
  initial,
  labels,
  onToggle
}: {
  voice: VoicePickerVoice;
  playing: boolean;
  previewable: boolean;
  initial: string;
  labels?: VoicePickerLabels;
  onToggle: (voice: VoicePickerVoice) => void;
}) {
  const arabic = ARABIC_INITIAL.test(initial);
  const initialSize = arabic ? 'text-base' : 'text-sm';

  if (!previewable) {
    // No preview — or a preview that already failed — degrades to the same
    // disc as a static avatar. The grid keeps its rhythm and nothing invites
    // a click that cannot work.
    return (
      <span
        data-slot='voice-picker-avatar'
        aria-hidden
        className='border-border bg-muted/60 text-muted-foreground/70 inline-flex size-10 shrink-0 items-center justify-center self-center rounded-full border'
      >
        <span dir='auto' className={cn(initialSize, 'font-semibold uppercase')}>
          {initial}
        </span>
      </span>
    );
  }

  return (
    <button
      type='button'
      data-slot='voice-picker-preview'
      aria-label={
        playing
          ? (labels?.stopPreview?.(voice.name) ?? `Stop preview ${voice.name}`)
          : (labels?.preview?.(voice.name) ?? `Preview ${voice.name}`)
      }
      aria-pressed={playing}
      onClick={(event: ReactMouseEvent<HTMLButtonElement>) => {
        // Auditioning is exploration, not commitment: the click must not fall
        // through to the card's selection gesture.
        event.stopPropagation();
        onToggle(voice);
      }}
      className={cn(
        'group/disc relative inline-flex size-10 shrink-0 items-center justify-center self-center rounded-full border border-border bg-muted/60 text-muted-foreground outline-none',
        'hover:border-foreground/25 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50',
        playing &&
          'border-transparent bg-[var(--voice-accent,var(--primary))] text-[var(--voice-accent-foreground,var(--primary-foreground))]'
      )}
    >
      {/* Resting face: the voice initial. Fades out on hover/focus (or while
          playing) as the control glyph crossfades in — both layers stay in
          the DOM so the swap always has an enter AND an exit. */}
      <span
        data-slot='voice-picker-initial'
        aria-hidden
        dir='auto'
        className={cn(
          'absolute inset-0 flex items-center justify-center font-semibold uppercase',
          initialSize,
          playing
            ? 'scale-75 opacity-0'
            : 'scale-100 opacity-100 group-hover/card:scale-75 group-hover/card:opacity-0 group-focus-visible/disc:scale-75 group-focus-visible/disc:opacity-0'
        )}
      >
        {initial}
      </span>
      <span
        data-slot='voice-picker-glyph'
        aria-hidden
        className={cn(
          'absolute inset-0 flex items-center justify-center',
          playing
            ? 'scale-100 opacity-100'
            : 'scale-75 opacity-0 group-hover/card:scale-100 group-hover/card:opacity-100 group-focus-visible/disc:scale-100 group-focus-visible/disc:opacity-100'
        )}
      >
        {/* Forward-in-time is physical right in EVERY locale — media direction
            never mirrors, so no rtl: inversion here on purpose. The translate
            is PHYSICAL for the same reason: a triangle's visual center sits
            right of its box center in both writing directions, so the nudge
            must not flip with the locale. */}
        <Play
          data-slot='voice-picker-play'
          className={cn(
            'size-4 translate-x-[0.5px] fill-current',
            playing && 'scale-[0.55] opacity-0'
          )}
        />
        {/* The audition face: four bars, measured when measurement is safe.
            Media direction never mirrors and neither do bar positions —
            frequency order is physical, lows to highs. */}
        <span
          data-slot='voice-picker-eq'
          aria-hidden
          className={cn(
            'absolute inset-0 flex items-center justify-center gap-[2px]',
            playing ? 'scale-100 opacity-100' : 'scale-[0.55] opacity-0'
          )}
        >
          <span />
          <span />
          <span />
          <span />
        </span>
      </span>
    </button>
  );
}

export function VoicePicker({
  voices,
  value,
  defaultValue,
  onValueChange,
  layout = 'grid',
  loading = false,
  className,
  labels,
  onKeyDown,
  ...props
}: VoicePickerProps) {
  const [internal, setInternal] = useState<string | undefined>(defaultValue);
  const controlled = value !== undefined;
  const selectedId = controlled ? value : internal;

  const [playingId, setPlayingId] = useState<string | null>(null);
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(new Set());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const audioPlainRef = useRef<HTMLAudioElement | null>(null);
  const audioGraphRef = useRef<HTMLAudioElement | null>(null);
  const graphRef = useRef<{ ctx: AudioContext; analyser: AnalyserNode } | null>(null);
  const graphFailedRef = useRef(false);
  const playingRef = useRef<string | null>(null);
  const measureRafRef = useRef(0);
  playingRef.current = playingId;

  const commit = useStableCallback((voiceId: string) => {
    if (!controlled) setInternal(voiceId);
    onValueChange?.(voiceId);
  });

  /* ------------------------------- audition ------------------------------- */

  // Audio elements are created lazily on first audition: zero cost for
  // pickers that never preview. There are TWO by design — see the header:
  // createMediaElementSource captures an element permanently, and a captured
  // element mutes cross-origin playback (the taint zeroes graph output).
  // Measurable previews play through the captured element and feed the
  // equalizer; cross-origin previews play through the plain one untouched.
  const failVoice = useStableCallback((voiceId: string) => {
    setFailedIds((current) => {
      if (current.has(voiceId)) return current;
      const next = new Set(current);
      next.add(voiceId);
      return next;
    });
    if (playingRef.current === voiceId) {
      playingRef.current = null;
      setPlayingId(null);
    }
  });

  const stopMeasurement = useCallback(() => {
    cancelAnimationFrame(measureRafRef.current);
    measureRafRef.current = 0;
    if (rootRef.current) delete rootRef.current.dataset.eqMeasured;
    // The bars' last measured transforms are left in place deliberately:
    // clearing them would snap the bars to full height for the 150ms the
    // layer spends fading out — a glitch at exactly the moment of settle.
    // Frozen-at-final reads as the sound dying with the voice; the values
    // are overwritten by the next measured audition, and the crafted CSS
    // loop overrides inline transforms on its own path regardless (keyframe
    // values outrank inline styles in the cascade).
  }, []);

  const attachAudioListeners = useCallback(
    (audio: HTMLAudioElement) => {
      audio.preload = 'none';
      audio.addEventListener('ended', () => {
        playingRef.current = null;
        setPlayingId(null);
        stopMeasurement();
      });
      audio.addEventListener('error', () => {
        const id = playingRef.current;
        if (id) failVoice(id);
      });
    },
    [failVoice, stopMeasurement]
  );

  const ensurePlainAudio = useCallback((): HTMLAudioElement => {
    if (!audioPlainRef.current) {
      const audio = new Audio();
      attachAudioListeners(audio);
      audioPlainRef.current = audio;
    }
    return audioPlainRef.current;
  }, [attachAudioListeners]);

  /**
   * Resolve the playback path for one URL. The graph is built once, lazily,
   * on the first measurable audition: element → mediaElementSource → analyser
   * → destination. An unsupported or failing AudioContext degrades every
   * measurable voice to the plain path instead of blocking playback — audio
   * is the point, measurement is the polish.
   */
  const playbackFor = useCallback(
    (url: string): { audio: HTMLAudioElement; measured: boolean } => {
      if (!measurableUrl(url)) return { audio: ensurePlainAudio(), measured: false };
      try {
        if (!graphRef.current && !graphFailedRef.current) {
          const Ctor =
            window.AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext })
              .webkitAudioContext;
          if (!Ctor) throw new Error('no AudioContext');
          const ctx = new Ctor();
          const audio = new Audio();
          attachAudioListeners(audio);
          const source = ctx.createMediaElementSource(audio);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          analyser.smoothingTimeConstant = 0.4;
          source.connect(analyser);
          analyser.connect(ctx.destination);
          audioGraphRef.current = audio;
          graphRef.current = { ctx, analyser };
        }
        if (graphRef.current) return { audio: audioGraphRef.current!, measured: true };
        return { audio: ensurePlainAudio(), measured: false };
      } catch {
        // Context creation failed (old engine, policy). Remember the failure:
        // retrying per audition would mint a dead AudioContext every click.
        graphFailedRef.current = true;
        graphRef.current = null;
        audioGraphRef.current = null;
        return { audio: ensurePlainAudio(), measured: false };
      }
    },
    [attachAudioListeners, ensurePlainAudio]
  );

  /**
   * The measurement loop: one rAF while a measurable audition plays, writing
   * bar transforms straight to the DOM — zero React involvement, exactly the
   * library's paint discipline. Levels attack fast (0.45/frame) and release
   * smooth (0.18/frame) against a slowly decaying running peak, so quiet
   * voices still use the full bar range and silence reads as stillness.
   */
  const startMeasurement = useStableCallback(() => {
    const graph = graphRef.current;
    if (!graph) return;
    // Reduced motion gets the static bars through CSS — measurement is a
    // motion channel and the honest static rendering carries the state.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const root = rootRef.current;
    if (!root) return;
    const bars = root.querySelectorAll<HTMLElement>(
      "[data-slot='voice-picker-card'][data-playing] [data-slot='voice-picker-eq'] > span"
    );
    if (!bars.length) return;
    graph.ctx.resume().catch(() => undefined);
    const freq = new Uint8Array(graph.analyser.frequencyBinCount);
    const bands = eqBands(graph.ctx.sampleRate, graph.analyser.fftSize);
    const levels = bands.map(() => 0);
    let peak = 0.12;
    cancelAnimationFrame(measureRafRef.current);
    const tick = () => {
      if (!playingRef.current) {
        measureRafRef.current = 0;
        return;
      }
      graph.analyser.getByteFrequencyData(freq);
      peak = Math.max(0.12, peak * 0.997);
      for (let index = 0; index < bands.length; index += 1) {
        const [first, last] = bands[index]!;
        let sum = 0;
        for (let bin = first; bin < last; bin += 1) sum += freq[bin]!;
        const mean = sum / Math.max(last - first, 1) / 255;
        peak = Math.max(peak, mean);
        const normalized = Math.min(1, mean / peak);
        // The absolute silence gate rides the raw mean: pauses between
        // syllables must read as dips, not as compressed mid-level noise.
        const target = mean < 0.02 ? 0 : normalized;
        const previous = levels[index]!;
        const next =
          target > previous
            ? previous + (target - previous) * 0.45
            : previous + (target - previous) * 0.18;
        levels[index] = next;
        const bar = bars[index];
        if (bar) {
          bar.style.transform = `scaleY(${(0.2 + Math.min(1, next) * 0.8).toFixed(3)})`;
        }
      }
      measureRafRef.current = requestAnimationFrame(tick);
    };
    measureRafRef.current = requestAnimationFrame(tick);
  });

  useEffect(
    () => () => {
      cancelAnimationFrame(measureRafRef.current);
      for (const audio of [audioPlainRef.current, audioGraphRef.current]) {
        if (!audio) continue;
        audio.pause();
        audio.removeAttribute('src');
      }
      audioPlainRef.current = null;
      audioGraphRef.current = null;
      graphRef.current?.ctx.close().catch(() => undefined);
      graphRef.current = null;
    },
    []
  );

  // A catalog swap can remove the voice that is sounding — silence it rather
  // than leaving a ghost preview playing with no card to stop it.
  useEffect(() => {
    if (playingId && !voices.some((voice) => voice.id === playingId)) {
      audioPlainRef.current?.pause();
      audioGraphRef.current?.pause();
      playingRef.current = null;
      setPlayingId(null);
      stopMeasurement();
    }
  }, [voices, playingId, stopMeasurement]);

  const stopPreview = useCallback(() => {
    audioPlainRef.current?.pause();
    audioGraphRef.current?.pause();
    playingRef.current = null;
    setPlayingId(null);
    stopMeasurement();
  }, [stopMeasurement]);

  const togglePreview = useStableCallback((voice: VoicePickerVoice) => {
    if (!voice.previewUrl) return;
    if (playingRef.current === voice.id) {
      stopPreview();
      return;
    }
    const { audio, measured } = playbackFor(voice.previewUrl);
    // Switching voices re-points whichever element is needed and pauses the
    // other — single-flight holds across both paths by construction.
    const other = audio === audioPlainRef.current ? audioGraphRef.current : audioPlainRef.current;
    other?.pause();
    // Optimistic state first: the equalizer appears the frame the finger
    // lifts, not when the network shrugs; a failure claws it back through
    // failVoice.
    playingRef.current = voice.id;
    setPlayingId(voice.id);
    if (audio.src !== voice.previewUrl) audio.src = voice.previewUrl;
    audio.currentTime = 0;
    const played = audio.play();
    if (played && typeof played.catch === 'function') {
      played.catch(() => failVoice(voice.id));
    }
    // Measurement binds after the optimistic commit so the bars exist in the
    // DOM when the first frame resolves them. data-eq-measured unbinds the
    // crafted CSS loop for the same bars — one owner per property, always.
    const root = rootRef.current;
    if (measured && root) {
      root.dataset.eqMeasured = '';
      // The bars mount with the state commit, one frame after this handler —
      // defer binding to the next frame rather than querying a stale tree.
      requestAnimationFrame(() => startMeasurement());
    } else if (root) {
      delete root.dataset.eqMeasured;
      stopMeasurement();
    }
  });

  /* ------------------------------ selection ------------------------------- */

  const cards = useCallback((): HTMLElement[] => {
    const root = rootRef.current;
    if (!root) return [];
    return Array.from(root.querySelectorAll<HTMLElement>('[data-slot="voice-picker-card"]'));
  }, []);

  const moveSelection = useStableCallback((nextIndex: number) => {
    const elements = cards();
    const target = elements[nextIndex];
    const voice = voices[nextIndex];
    if (!target || !voice) return;
    target.focus();
    commit(voice.id);
  });

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    const elements = cards();
    if (!elements.length) return;
    // The focused card — or the card owning a focused preview button — is the
    // navigation origin. Anything else and the arrows aren't ours.
    const active = document.activeElement as HTMLElement | null;
    const originCard = active?.closest?.('[data-slot="voice-picker-card"]') as HTMLElement | null;
    if (!originCard) return;
    const index = elements.indexOf(originCard);
    if (index < 0) return;

    let next: number | null = null;
    // Arrow keys are PHYSICAL: right means visually right in every locale —
    // spatiality is the point of arrow navigation. Geometry resolves that
    // without any RTL math.
    if (event.key === 'ArrowRight') next = spatialNeighbor(elements, index, 'x', 1);
    else if (event.key === 'ArrowLeft') next = spatialNeighbor(elements, index, 'x', -1);
    else if (event.key === 'ArrowDown') next = spatialNeighbor(elements, index, 'y', 1);
    else if (event.key === 'ArrowUp') next = spatialNeighbor(elements, index, 'y', -1);
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = elements.length - 1;
    else if (event.key === ' ' && event.shiftKey) {
      // Shift+Space auditions the voice under focus — exploration without
      // commitment, keyboard-native. Checked before plain Space so the
      // modifier never selects by accident; preventDefault also swallows the
      // native button activation when the preview button itself is focused,
      // which is the same outcome through one path.
      const voice = voices[index];
      if (voice && voice.previewUrl && !failedIds.has(voice.id)) {
        event.preventDefault();
        togglePreview(voice);
      }
      return;
    } else if ((event.key === 'Enter' || event.key === ' ') && originCard === active) {
      event.preventDefault();
      commit(voices[index]!.id);
      return;
    }
    if (next === null || next < 0 || next === index) return;
    event.preventDefault();
    moveSelection(next);
  };

  /* -------------------------------- render -------------------------------- */

  const selectedIndex = voices.findIndex((voice) => voice.id === selectedId);
  // Roving tab stop: the selected card, or the first when nothing is selected.
  const tabbableIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const empty = !loading && voices.length === 0;
  const skeletonCount = layout === 'grid' ? 6 : 3;
  const layoutClass = cn(
    layout === 'grid' && 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3',
    layout === 'list' && 'flex flex-col gap-2',
    className
  );

  // Loading and empty are STATIC surfaces — no radios exist, so no radiogroup
  // role either. Splitting the return keeps the interactive tree's ARIA pure:
  // role=radiogroup only ever wraps actual radios.
  if (loading || empty) {
    return (
      <div
        data-slot='voice-picker'
        data-layout={layout}
        aria-busy={loading || undefined}
        className={layoutClass}
        {...props}
      >
        <style href='voice-picker' precedence='default'>
          {VOICE_PICKER_CSS}
        </style>
        {loading &&
          Array.from({ length: skeletonCount }, (_, index) => {
            // Real catalogs are never uniform: bar widths cycle through small
            // variations so the placeholder reads as rows of actual voices,
            // not one stamped clone — while the geometry (the heights and
            // positions the swap depends on) stays identical per row.
            const nameWidth = ['w-1/4', 'w-1/5', 'w-[30%]'][index % 3];
            const descWidth = ['w-3/5', 'w-1/2', 'w-2/3'][index % 3];
            const metaWidth = ['w-16', 'w-12', 'w-20'][index % 3];
            const gridNameWidth = ['w-2/5', 'w-1/3', 'w-1/2'][index % 3];
            return (
            <div
              key={index}
              data-slot='voice-picker-skeleton'
              aria-hidden
              className={cn(
                'border-border bg-card flex rounded-xl border',
                layout === 'grid' ? 'flex-col p-4' : 'flex-row items-center gap-3 p-3'
              )}
            >
              {/* Anatomy-identical to a loaded card, per layout — loading
                  swaps to data with zero layout shift. The disc stands in for
                  the voice disc — intrinsically circular, never flattened;
                  the text bars are generic pills sized to sit inside the real
                  line heights. The pulse staggers per card and per bar: a
                  slow wave of arrival down the list rather than one
                  synchronized blink. */}
              {layout === 'grid' ? (
                <>
                  <div className='flex items-center gap-3'>
                    <div
                      className='bg-muted size-10 shrink-0 animate-pulse rounded-full motion-reduce:animate-none'
                      style={{ animationDelay: `${index * 90}ms` }}
                    />
                    <div className='flex h-6 flex-1 items-center'>
                      <div
                        data-slot='voice-picker-skeleton-line'
                        className={cn(
                          'bg-muted h-3.5 animate-pulse rounded-full motion-reduce:animate-none',
                          gridNameWidth
                        )}
                        style={{ animationDelay: `${index * 90 + 45}ms` }}
                      />
                    </div>
                  </div>
                  <div className='mt-2 flex-1'>
                    <div className='flex h-5 items-center'>
                      <div
                        data-slot='voice-picker-skeleton-line'
                        className='bg-muted/70 h-2.5 w-11/12 animate-pulse rounded-full motion-reduce:animate-none'
                        style={{ animationDelay: `${index * 90 + 90}ms` }}
                      />
                    </div>
                    <div className='flex h-5 items-center'>
                      <div
                        data-slot='voice-picker-skeleton-line'
                        className='bg-muted/70 h-2.5 w-3/5 animate-pulse rounded-full motion-reduce:animate-none'
                        style={{ animationDelay: `${index * 90 + 135}ms` }}
                      />
                    </div>
                    <div className='flex h-5 items-center'>
                      <div
                        data-slot='voice-picker-skeleton-line'
                        className='bg-muted/70 h-2.5 w-4/5 animate-pulse rounded-full motion-reduce:animate-none'
                        style={{ animationDelay: `${index * 90 + 160}ms` }}
                      />
                    </div>
                    <div className='mt-1.5 flex h-4 items-center'>
                      <div
                        data-slot='voice-picker-skeleton-line'
                        className='bg-muted/50 h-2 w-1/3 animate-pulse rounded-full motion-reduce:animate-none'
                        style={{ animationDelay: `${index * 90 + 180}ms` }}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div
                    className='bg-muted size-10 shrink-0 animate-pulse rounded-full motion-reduce:animate-none'
                    style={{ animationDelay: `${index * 90}ms` }}
                  />
                  {/* gap-0.5 exactly matches the loaded row's text column —
                      the swap must not move a single pixel. */}
                  <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
                    <div className='flex h-5 items-center'>
                      <div
                        data-slot='voice-picker-skeleton-line'
                        className={cn(
                          'bg-muted h-3.5 animate-pulse rounded-full motion-reduce:animate-none',
                          nameWidth
                        )}
                        style={{ animationDelay: `${index * 90 + 45}ms` }}
                      />
                    </div>
                    <div className='flex h-4 items-center'>
                      <div
                        data-slot='voice-picker-skeleton-line'
                        className={cn(
                          'bg-muted/70 h-2.5 animate-pulse rounded-full motion-reduce:animate-none',
                          descWidth
                        )}
                        style={{ animationDelay: `${index * 90 + 90}ms` }}
                      />
                    </div>
                  </div>
                  {/* The trailing facet column, matching the loaded row's
                      sm-and-up visibility exactly — the swap moves nothing. */}
                  <div className='flex h-4 shrink-0 items-center max-sm:hidden'>
                    <div
                      data-slot='voice-picker-skeleton-line'
                      className={cn(
                        'bg-muted/50 h-2 animate-pulse rounded-full motion-reduce:animate-none',
                        metaWidth
                      )}
                      style={{ animationDelay: `${index * 90 + 135}ms` }}
                    />
                  </div>
                </>
              )}
            </div>
            );
          })}
        {empty && (
          <div
            data-slot='voice-picker-empty'
            className='border-border col-[1/-1] flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-4 py-12 text-center'
          >
            {/* The empty icon rests on the same muted disc the voice initials
                occupy — the catalog's shape with nothing in it. Not a button,
                not interactive: just the honest silhouette of an absence. */}
            <span className='bg-muted/60 text-muted-foreground/70 inline-flex size-10 items-center justify-center rounded-full'>
              <AudioLines aria-hidden className='size-4' />
            </span>
            <p className='text-muted-foreground m-0 max-w-52 text-xs leading-5 text-pretty'>
              {labels?.empty ?? 'No voices available.'}
            </p>
          </div>
        )}
      </div>
    );
  }

  return (
    // oxlint suppression, justified: roving-tabindex radiogroups put focus on
    // the RADIO children, never the group — the ARIA authoring practice the
    // interactive-supports-focus rule doesn't model. Keyboard events ARE
    // handled for the click, delegated spatially at the group (the rule's
    // click-events-have-key-events can't see delegation).
    // oxlint-disable-next-line jsx-a11y/interactive-supports-focus
    <div
      data-slot='voice-picker'
      data-layout={layout}
      role='radiogroup'
      aria-label={labels?.group ?? 'Voices'}
      ref={rootRef}
      onKeyDown={handleKeyDown}
      className={layoutClass}
      {...props}
    >
      {/* Keyframes and state surfaces — see VOICE_PICKER_CSS. One instance
          per picker is idempotent; the block is tiny and global by nature. */}
      <style href='voice-picker' precedence='default'>
        {VOICE_PICKER_CSS}
      </style>
      {voices.map((voice, index) => {
        const selected = voice.id === selectedId;
        const playing = voice.id === playingId;
        const previewable = Boolean(voice.previewUrl) && !failedIds.has(voice.id);
        const facetEntries = sortFacets(Object.entries(voice.labels ?? {}));
        const initial = voiceInitial(voice.name);
        const check = selected && (
          <span
            data-slot='voice-picker-check'
            aria-hidden
            className='inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--voice-accent,var(--primary))] text-[var(--voice-accent-foreground,var(--primary-foreground))]'
          >
            <Check className='size-3' strokeWidth={3} />
          </span>
        );
        const disc = (
          <VoiceDisc
            voice={voice}
            playing={playing}
            previewable={previewable}
            initial={initial}
            labels={labels}
            onToggle={togglePreview}
          />
        );
        return (
          // Key events for this click live on the radiogroup — roving radios
          // delegate spatially; the lint rule cannot see across the boundary.
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={voice.id}
            data-slot='voice-picker-card'
            data-state={selected ? 'checked' : 'unchecked'}
            data-selected={selected || undefined}
            data-playing={playing || undefined}
            role='radio'
            aria-checked={selected}
            // Without this, the radio's accessible name concatenates ALL
            // descendant text — the preview button label, name, description
            // and every facet glued into one run-on sentence. The name alone
            // is the voice's identity; state (checked/unchecked) is already
            // announced by the role, and the audition button carries its own
            // label independently.
            aria-label={voice.name}
            tabIndex={index === tabbableIndex ? 0 : -1}
            onClick={() => commit(voice.id)}
            style={{ '--card-index': index } as CSSProperties}
            className={cn(
              'group/card relative flex cursor-pointer rounded-xl border border-border bg-card text-start select-none',
              'outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
              'hover:bg-muted/50',
              // The grid card is a column: disc+name head, then description
              // and facets at full card width. The alternative — text beside
              // the disc — costs 52px of column width forever, which at
              // narrow cards crushes descriptions into ellipsized fragments.
              layout === 'grid' && 'flex-col p-4',
              // The list row is horizontal and compact: disc, a two-line text
              // column, facets trailing. Scanning a catalog is a vertical
              // rhythm, not a wall — the row is the unit the eye repeats.
              layout === 'list' && 'flex-row items-center gap-3 p-3'
            )}
          >
            {layout === 'grid' ? (
              <>
                <div data-slot='voice-picker-head' className='flex items-center gap-3'>
                  {disc}
                  <div className='flex min-w-0 flex-1 items-center gap-2'>
                    <span
                      data-slot='voice-picker-name'
                      dir='auto'
                      title={voice.name}
                      className='truncate text-sm leading-6 font-medium text-foreground transition-colors duration-150 [unicode-bidi:isolate]'
                    >
                      {voice.name}
                    </span>
                    {check}
                  </div>
                </div>
                {(voice.description || facetEntries.length > 0) && (
                  // flex-1 + the meta's mt-auto: grid rows stretch every card
                  // in a row to the tallest, and voices with one-line
                  // descriptions would otherwise leave a dead air pocket
                  // mid-card. Pinning the facet line to the card floor gives
                  // every card in the row the same inner bottom margin —
                  // optically even whitespace — while the description keeps
                  // its natural 8px distance from the head.
                  <div data-slot='voice-picker-body' className='mt-2 flex min-w-0 flex-1 flex-col'>
                    {voice.description && (
                      // Clamp depth 3, not 2: at full card width a catalog
                      // line holds roughly 45 latin characters, so depth 2
                      // truncates the MAJORITY of real descriptions at narrow
                      // widths while depth 3 completes nearly all of them at
                      // every width — and still truncates taller prose
                      // cleanly with the same ellipsis, never mid-glyph.
                      <p
                        dir='auto'
                        className='text-muted-foreground m-0 line-clamp-3 text-xs leading-5'
                      >
                        {voice.description}
                      </p>
                    )}
                    {facetEntries.length > 0 && (
                      <FacetLine facetEntries={facetEntries} className='mt-auto pt-1.5' />
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                {disc}
                <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
                  <div className='flex items-center gap-2'>
                    <span
                      data-slot='voice-picker-name'
                      dir='auto'
                      title={voice.name}
                      className='truncate text-sm leading-5 font-medium text-foreground transition-colors duration-150 [unicode-bidi:isolate]'
                    >
                      {voice.name}
                    </span>
                    {check}
                  </div>
                  {voice.description && (
                    // One clamped line: the row's compactness is the layout's
                    // promise, and scanning never needed the second sentence.
                    <p
                      dir='auto'
                      className='text-muted-foreground m-0 truncate text-xs leading-4'
                    >
                      {voice.description}
                    </p>
                  )}
                </div>
                {facetEntries.length > 0 && (
                  // Trailing facets, vertically centered: the scanning
                  // column. It yields width before the middle column does
                  // (max-w + the fade mask eats overflow honestly), and
                  // aligns to the row's inline end in both directions.
                  <FacetLine
                    facetEntries={facetEntries}
                    end
                    // Hidden below sm: a phone-width row composes as
                    // disc + two lines, and the facets would only clip.
                    className='max-w-[38%] shrink justify-end max-sm:hidden'
                  />
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
