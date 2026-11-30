'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent
} from 'react';
import { Play, Square } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { Badge } from '@/components/ui/badge';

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
 *   policy) are remembered per voice and the button disappears: a preview
 *   button that errors on every click is worse than none. Missing previewUrl
 *   hides the button for the same reason. The component never crashes over audio.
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
 *   activation gesture. Enter/Space select for click-parity.
 * - Names and descriptions render dir="auto" — Arabic voice names shape and
 *   align correctly without the picker knowing the catalog's languages.
 */

/** The minimal voice shape the picker needs. Extend it freely — unknown keys pass through your own code, not this component. */
export interface VoicePickerVoice {
  id: string;
  name: string;
  description?: string;
  /** Audio clip to audition. Absent hides the preview button. */
  previewUrl?: string;
  /** Free-form facets, e.g. { gender: 'female', accent: 'Tunisian' } — rendered as badges, values only. */
  labels?: Record<string, string>;
}

export interface VoicePickerLabels {
  /** aria-label of the radiogroup. Default "Voices". */
  group?: string;
  /** aria-label of a card's preview button. Default `Preview ${name}`. */
  preview?: (name: string) => string;
  /** aria-label while that voice is playing. Default `Stop preview ${name}`. */
  stopPreview?: (name: string) => string;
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
  className?: string;
  labels?: VoicePickerLabels;
}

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

export function VoicePicker({
  voices,
  value,
  defaultValue,
  onValueChange,
  layout = 'grid',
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
    if (playingRef.current === voiceId) setPlayingId(null);
  });

  const ensureAudio = useCallback((): HTMLAudioElement => {
    if (audioRef.current) return audioRef.current;
    const audio = new Audio();
    audio.preload = 'none';
    audio.addEventListener('ended', () => setPlayingId(null));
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

  const stopPreview = useCallback(() => {
    audioRef.current?.pause();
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
    // stops by construction, honoring single-flight.
    if (audio.src !== voice.previewUrl) audio.src = voice.previewUrl;
    audio.currentTime = 0;
    playingRef.current = voice.id;
    setPlayingId(voice.id);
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
    else if ((event.key === 'Enter' || event.key === ' ') && originCard === active) {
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
      className={cn(
        layout === 'grid' && 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3',
        layout === 'list' && 'flex flex-col gap-2',
        className
      )}
      {...props}
    >
      {voices.map((voice, index) => {
        const selected = voice.id === selectedId;
        const playing = voice.id === playingId;
        const previewable = Boolean(voice.previewUrl) && !failedIds.has(voice.id);
        const facetEntries = Object.entries(voice.labels ?? {});
        return (
          // Key events for this click live on the radiogroup — roving radios
          // delegate spatially; the lint rule cannot see across the boundary.
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={voice.id}
            data-slot='voice-picker-card'
            data-selected={selected || undefined}
            data-playing={playing || undefined}
            role='radio'
            aria-checked={selected}
            tabIndex={index === tabbableIndex ? 0 : -1}
            onClick={() => commit(voice.id)}
            className={cn(
              'relative flex cursor-pointer gap-3 rounded-xl border border-border bg-card p-4 text-start transition-colors outline-none select-none',
              'hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50',
              layout === 'grid' ? 'flex-col' : 'flex-row items-center',
              // Ring, not recolor: selection composes with whatever theme the
              // consumer runs, and never hardcodes a brand color.
              selected && 'border-transparent ring-2 ring-ring'
            )}
          >
            <div className='min-w-0 flex-1 space-y-1'>
              <div className='flex items-center gap-2'>
                <span dir='auto' className='truncate text-sm font-medium [unicode-bidi:isolate]'>
                  {voice.name}
                </span>
              </div>
              {voice.description && (
                <p dir='auto' className='text-muted-foreground m-0 line-clamp-2 text-xs leading-5'>
                  {voice.description}
                </p>
              )}
              {facetEntries.length > 0 && (
                <div className='flex flex-wrap gap-1 pt-1'>
                  {facetEntries.map(([key, facet]) => (
                    <Badge key={key} variant='secondary' title={key} className='font-normal'>
                      <span dir='auto'>{facet}</span>
                    </Badge>
                  ))}
                </div>
              )}
            </div>
            {previewable && (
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
                  'inline-flex size-8 shrink-0 items-center justify-center self-center rounded-full border border-border transition-colors',
                  'text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
                  playing &&
                    'border-transparent bg-[var(--voice-user,var(--primary))] text-[var(--voice-user-foreground,var(--primary-foreground))]'
                )}
              >
                {playing ? (
                  <Square className='size-3 fill-current' />
                ) : (
                  // Forward-in-time is physical right in EVERY locale — media
                  // direction never mirrors (the library's core bidi rule), so
                  // no rtl: inversion here on purpose.
                  <Play className='size-3.5 fill-current' />
                )}
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
