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
 * - Audition is single-flight and shared-element: one lazily created Audio
 *   node serves every card. Starting a voice stops whichever was playing —
 *   parallel previews are never what a picker user wants, and one element
 *   means one cleanup path. Playback failures (bad URL, codec, autoplay
 *   policy) are remembered per voice and the button degrades to a static
 *   avatar: a preview button that errors on every click is worse than none.
 *   Missing previewUrl hides the affordance for the same reason. The
 *   component never crashes over audio.
 * - Previewing does NOT select. Auditioning is exploration; selection is a
 *   commitment. Users routinely sample five voices before choosing one, and
 *   every click changing app state underneath them is the failure mode. The
 *   play button stops propagation precisely so the card's selection gesture
 *   stays pure.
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
 * - Playing feedback is redundant by design: the disc fills with the voice
 *   accent and breathes an equalizer, the card border warms, and the button's
 *   aria-label flips to its stop phrasing — motion is never the only channel.
 *   Reduced-motion freezes the equalizer into static bars of uneven heights,
 *   which still reads as "sound" without animating.
 * - Names, descriptions and facet values render dir="auto" — Arabic voice
 *   names shape and align correctly without the picker knowing the catalog's
 *   languages.
 *
 * The accent color is the semantic voice layer: `--voice-accent` with a
 * `--primary` fallback everywhere it appears, so a stock shadcn theme needs
 * zero global writes and one variable re-themes selection, playing and the
 * check chip together.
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

/**
 * The colocated CSS: everything utilities cannot express in a copy-paste
 * registry. Keyframes are global by nature and redefining identical ones is
 * idempotent, so every instance emitting the same block costs nothing — the
 * same argument as shimmering-text and voice-button.
 *
 * What lives here and why:
 *
 * - Card entrance: one-shot stagger keyed off `--card-index` (inline custom
 *   property, capped at 12 so long catalogs never delay the last card beyond
 *   half a second). Decorative only: cards are interactive during the entrance
 *   and reduced-motion skips it entirely.
 * - Selection and playing surfaces: color-mix against `--voice-accent` with a
 *   `--primary` fallback. Doing this in CSS — not utilities — is what lets the
 *   tint compose with `--card` in any theme without hardcoding a brand color,
 *   and it lets the selected hover deepen instead of fighting the hover
 *   utility for the background.
 * - The equalizer: constant-motion keyframes (the one place keyframes are
 *   correct — there is nothing to interrupt). Reduced-motion freezes it into
 *   uneven static bars.
 * - The check chip entrance: scale/blur/opacity one-shot, never from zero —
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
  animation: tapra-voice-card-in 320ms cubic-bezier(0.23, 1, 0.32, 1) both;
  animation-delay: calc(min(var(--card-index, 0), 12) * 40ms);
}
[data-slot='voice-picker-card'][data-playing] {
  border-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 30%, transparent);
}
[data-slot='voice-picker-card'][data-selected] {
  border-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 55%, transparent);
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 5%, var(--card, transparent));
}
[data-slot='voice-picker-card'][data-selected]:hover {
  background-color: color-mix(in oklab, var(--voice-accent, var(--primary)) 8%, var(--card, transparent));
}
@keyframes tapra-voice-check-in {
  from {
    opacity: 0;
    scale: 0.5;
    filter: blur(2px);
  }
}
[data-slot='voice-picker-check'] {
  animation: tapra-voice-check-in 180ms cubic-bezier(0.23, 1, 0.32, 1);
}
@keyframes tapra-voice-eq {
  0%, 100% {
    transform: scaleY(0.3);
  }
  50% {
    transform: scaleY(1);
  }
}
[data-slot='voice-picker-eq'] > span {
  width: 2px;
  height: 11px;
  border-radius: 1px;
  background: currentColor;
}
/*
 * The animation binds only while the bars are visible. Animating invisible
 * bars (opacity 0 at rest) is pure cost: paint work for zero pixels, per
 * card, forever — and this library's constant-motion rule is that motion
 * exists only where it is seen. Constant motion is the one place keyframes
 * are correct — there is nothing to interrupt.
 */
[data-playing] [data-slot='voice-picker-eq'] > span {
  animation: tapra-voice-eq 0.9s ease-in-out infinite;
}
[data-playing] [data-slot='voice-picker-eq'] > span:nth-child(2) {
  animation-delay: 0.3s;
}
[data-playing] [data-slot='voice-picker-eq'] > span:nth-child(3) {
  animation-delay: 0.15s;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-picker-card'],
  [data-slot='voice-picker-check'] {
    animation: none;
  }
  [data-playing] [data-slot='voice-picker-eq'] > span {
    animation: none;
    transform: scaleY(0.6);
  }
  [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(2) {
    transform: scaleY(1);
  }
  [data-playing] [data-slot='voice-picker-eq'] > span:nth-child(3) {
    transform: scaleY(0.45);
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
[data-slot='voice-picker-meta'] {
  mask-image: linear-gradient(to right, black calc(100% - 2rem), transparent);
}
[data-slot='voice-picker-meta']:dir(rtl) {
  mask-image: linear-gradient(to left, black calc(100% - 2rem), transparent);
}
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
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playingRef = useRef<string | null>(null);
  playingRef.current = playingId;

  const commit = useStableCallback((voiceId: string) => {
    if (!controlled) setInternal(voiceId);
    onValueChange?.(voiceId);
  });

  /* ------------------------------- audition ------------------------------- */

  // The audio element is created lazily on first audition: zero cost for
  // pickers that never preview, one element to clean up for those that do.
  // Listeners attach once and read the live voice id through a ref — never
  // re-subscribed per voice.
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

  const ensureAudio = useCallback((): HTMLAudioElement => {
    if (audioRef.current) return audioRef.current;
    const audio = new Audio();
    audio.preload = 'none';
    audio.addEventListener('ended', () => {
      playingRef.current = null;
      setPlayingId(null);
    });
    audio.addEventListener('error', () => {
      const id = playingRef.current;
      if (id) failVoice(id);
    });
    audioRef.current = audio;
    return audio;
  }, [failVoice]);

  useEffect(
    () => () => {
      const audio = audioRef.current;
      if (!audio) return;
      audio.pause();
      audio.removeAttribute('src');
      audioRef.current = null;
    },
    []
  );

  // A catalog swap can remove the voice that is sounding — silence it rather
  // than leaving a ghost preview playing with no card to stop it.
  useEffect(() => {
    if (playingId && !voices.some((voice) => voice.id === playingId)) {
      audioRef.current?.pause();
      playingRef.current = null;
      setPlayingId(null);
    }
  }, [voices, playingId]);

  const stopPreview = useCallback(() => {
    audioRef.current?.pause();
    playingRef.current = null;
    setPlayingId(null);
  }, []);

  const togglePreview = useStableCallback((voice: VoicePickerVoice) => {
    if (!voice.previewUrl) return;
    if (playingRef.current === voice.id) {
      stopPreview();
      return;
    }
    const audio = ensureAudio();
    // Switching voices re-points the shared element — the previous playback
    // stops by construction, honoring single-flight. Optimistic state first:
    // the equalizer appears the frame the finger lifts, not when the network
    // shrugs; a failure claws it back through failVoice.
    playingRef.current = voice.id;
    setPlayingId(voice.id);
    if (audio.src !== voice.previewUrl) audio.src = voice.previewUrl;
    audio.currentTime = 0;
    const played = audio.play();
    if (played && typeof played.catch === 'function') {
      played.catch(() => failVoice(voice.id));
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
        aria-busy={loading || undefined}
        className={layoutClass}
        {...props}
      >
        <style href='voice-picker' precedence='default'>
          {VOICE_PICKER_CSS}
        </style>
        {loading &&
          Array.from({ length: skeletonCount }, (_, index) => (
            <div
              key={index}
              data-slot='voice-picker-skeleton'
              aria-hidden
              className='border-border bg-card flex flex-col rounded-xl border p-4'
            >
              {/* Anatomy-identical to a loaded card: disc+name head row, then
                  description and meta lines at full width — loading swaps to
                  data with zero layout shift. The disc stands in for the
                  voice disc — intrinsically circular, never flattened; the
                  text bars are generic pills sized to sit inside the real
                  line heights (14px bar in a 24px name row, 10px bars in
                  20px description lines, 8px in the 16px meta line). */}
              <div className='flex items-center gap-3'>
                <div
                  className='bg-muted size-10 shrink-0 animate-pulse rounded-full motion-reduce:animate-none'
                  style={{ animationDelay: `${index * 90}ms` }}
                />
                <div className='flex h-6 flex-1 items-center'>
                  <div
                    data-slot='voice-picker-skeleton-line'
                    className='bg-muted h-3.5 w-2/5 animate-pulse rounded-full motion-reduce:animate-none'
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
            </div>
          ))}
        {empty && (
          <div
            data-slot='voice-picker-empty'
            className='border-border col-[1/-1] flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center'
          >
            <AudioLines aria-hidden className='text-muted-foreground/60 size-5' />
            <p className='text-muted-foreground m-0 text-sm'>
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
              // Column anatomy at every width: disc+name head, then the
              // description and facets at full card width. The alternative —
              // text beside the disc — costs 52px of column width forever,
              // which at narrow cards (and every card in a 2-3 column grid)
              // crushes descriptions into ellipsized fragments. The disc's
              // horizontal home is beside the NAME: the pair reads as one
              // identity unit, and the prose owns the width it needs.
              'group/card relative flex cursor-pointer flex-col rounded-xl border border-border bg-card p-4 text-start select-none',
              'transition-[background-color,border-color,scale] duration-150 outline-none',
              'hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
              'active:scale-[0.985] motion-reduce:active:scale-100'
            )}
          >
            <div data-slot='voice-picker-head' className='flex items-center gap-3'>
              {previewable ? (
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
                    // Auditioning is exploration, not commitment: the click must
                    // not fall through to the card's selection gesture.
                    event.stopPropagation();
                    togglePreview(voice);
                  }}
                  className={cn(
                    'group/disc relative inline-flex size-10 shrink-0 items-center justify-center self-center rounded-full border border-border bg-muted/60 text-muted-foreground',
                    'transition-[color,background-color,border-color,scale] duration-150',
                    // No active:scale here: the disc lives INSIDE the card's
                    // press-scale, and nested scales compound into mush. The
                    // press feedback is the audition itself — sound starts.
                    'hover:border-foreground/25 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                    playing &&
                      'border-transparent bg-[var(--voice-accent,var(--primary))] text-[var(--voice-accent-foreground,var(--primary-foreground))]'
                  )}
                >
                  {/* Resting face: the voice initial. Fades out on hover/focus
                    (or while playing) as the control glyph crossfades in —
                    both layers stay in the DOM so the swap always has an
                    enter AND an exit. */}
                  <span
                    data-slot='voice-picker-initial'
                    aria-hidden
                    dir='auto'
                    className={cn(
                      'absolute inset-0 flex items-center justify-center text-sm font-semibold uppercase transition-[opacity,scale] duration-150 motion-reduce:transition-none',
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
                      'absolute inset-0 flex items-center justify-center transition-[opacity,scale] duration-150 motion-reduce:transition-none',
                      playing
                        ? 'scale-100 opacity-100'
                        : 'scale-75 opacity-0 group-hover/card:scale-100 group-hover/card:opacity-100 group-focus-visible/disc:scale-100 group-focus-visible/disc:opacity-100'
                    )}
                  >
                    {/* Forward-in-time is physical right in EVERY locale —
                      media direction never mirrors, so no rtl: inversion
                      here on purpose. The translate is PHYSICAL for the same
                      reason: a triangle's visual center sits right of its
                      box center in both writing directions, so the nudge
                      must not flip with the locale. */}
                    <Play
                      className={cn(
                        'size-4 translate-x-[0.5px] fill-current transition-[opacity,scale] duration-150 motion-reduce:transition-none',
                        playing && 'scale-50 opacity-0'
                      )}
                    />
                    <span
                      data-slot='voice-picker-eq'
                      aria-hidden
                      className={cn(
                        'absolute inset-0 flex items-center justify-center gap-[1.5px] transition-[opacity,scale] duration-150 motion-reduce:transition-none',
                        playing ? 'scale-100 opacity-100' : 'scale-50 opacity-0'
                      )}
                    >
                      <span />
                      <span />
                      <span />
                    </span>
                  </span>
                </button>
              ) : (
                // No preview — or a preview that already failed — degrades to
                // the same disc as a static avatar. The grid keeps its rhythm
                // and nothing invites a click that cannot work.
                <span
                  data-slot='voice-picker-avatar'
                  aria-hidden
                  className='border-border bg-muted/60 text-muted-foreground/70 inline-flex size-10 shrink-0 items-center justify-center self-center rounded-full border'
                >
                  <span dir='auto' className='text-sm font-semibold uppercase'>
                    {initial}
                  </span>
                </span>
              )}
              <div className='flex min-w-0 flex-1 items-center gap-2'>
                <span
                  dir='auto'
                  title={voice.name}
                  className='truncate text-sm leading-6 font-medium [unicode-bidi:isolate]'
                >
                  {voice.name}
                </span>
                {selected && (
                  <span
                    data-slot='voice-picker-check'
                    aria-hidden
                    className='inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--voice-accent,var(--primary))] text-[var(--voice-accent-foreground,var(--primary-foreground))]'
                  >
                    <Check className='size-3' strokeWidth={3} />
                  </span>
                )}
              </div>
            </div>
            {(voice.description || facetEntries.length > 0) && (
              // flex-1 + the meta's mt-auto: grid rows stretch every card in
              // a row to the tallest, and voices with one-line descriptions
              // would otherwise leave a dead air pocket mid-card. Pinning the
              // facet line to the card floor gives every card in the row the
              // same inner bottom margin — optically even whitespace — while
              // the description keeps its natural 8px distance from the head.
              <div data-slot='voice-picker-body' className='mt-2 flex min-w-0 flex-1 flex-col'>
                {voice.description && (
                  // Clamp depth 3, not 2: at full card width a catalog line
                  // holds roughly 45 latin characters, so depth 2 truncates
                  // the MAJORITY of real descriptions at narrow widths while
                  // depth 3 completes nearly all of them at every width —
                  // and still truncates taller prose cleanly with the same
                  // ellipsis, never mid-glyph.
                  <p
                    dir='auto'
                    className='text-muted-foreground m-0 line-clamp-3 text-xs leading-5'
                  >
                    {voice.description}
                  </p>
                )}
                {facetEntries.length > 0 && (
                  // Vendor values arrive machine-shaped ("middle_aged") — the
                  // underscore swap is display-only. The mask fades the
                  // overflowing end instead of clipping mid-word; the fade
                  // direction keys off the element's OWN direction (:dir in
                  // the colocated CSS), because a Latin facet list is LTR
                  // content even inside an RTL page — overflow happens at the
                  // content's inline end, not the page's.
                  <div
                    data-slot='voice-picker-meta'
                    dir='auto'
                    className='text-muted-foreground/80 mt-auto flex items-center gap-1.5 overflow-hidden pt-1.5 text-xs whitespace-nowrap'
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
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
