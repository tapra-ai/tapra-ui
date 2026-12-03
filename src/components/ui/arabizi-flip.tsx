'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type TextareaHTMLAttributes
} from 'react';
import { ArrowRight } from 'lucide-react';

import { cn } from '@/lib/utils';
import { arabicToArabizi, arabiziToArabic, guessConversionDirection } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { Button } from '@/components/ui/button';

/**
 * Arabizi ↔ Arabic script converter field — the Tapra-native primitive.
 *
 * Tunisians write Derja in Latin letters on phones (7, 3, 9 carry the Arabic
 * sounds) and in Arabic script everywhere else. This component is the bridge:
 * type on one side, read the other.
 *
 * The composition is script-honest, not symmetric decoration:
 *
 * - The layout is INPUT/OUTPUT-anchored, never script-anchored: your hands
 *   stay put when the direction flips — input at the inline-start, output at
 *   the inline-end, in every page direction. What crosses the gutter is the
 *   script pair, and the lane chips are what move. The connector arrow points
 *   permanently input → output (inline-end): it is a flow statement, not a
 *   state display, so it never has to re-orient itself.
 * - Each panel carries an instrument chip naming the script it currently
 *   holds — mono, uppercase, tracked for Latin script names; plain Arabic
 *   typography for عربي, because letter-spacing breaks the joining. The
 *   :dir(rtl) reset is content-resolved, so a localized Arabic chip-label
 *   anywhere in this file drops its own tracking automatically.
 * - The output is a DOCUMENT surface: Arabic output renders at text-base
 *   with 1.7 leading — Arabic ascenders and kasra crowd each other below
 *   ~1.5, and conversion output is read, not typed. Per-paragraph bidi
 *   discipline (plaintext) keeps a French line inside Arabic output
 *   left-aligned instead of dragging it to the wrong edge.
 * - Direction flips are toggles, so they are INSTANT — except the output
 *   content itself, which arrives with a 140ms opacity settle (never a
 *   transform: this is text). Per-keystroke conversion never animates:
 *   the answer keeping up with your fingers IS the event, and any
 *   transition on it would be lag dressed as care.
 *
 * The bundled converter is a documented offline heuristic; production apps
 * inject their model-backed converter through the `convert` prop — the
 * component never assumes a backend exists.
 */

export type ArabiziDirection = 'to-arabic' | 'to-arabizi';

export type ArabiziConverter = (text: string, direction: ArabiziDirection) => string;

function bundledConverter(text: string, direction: ArabiziDirection): string {
  return direction === 'to-arabic' ? arabiziToArabic(text) : arabicToArabizi(text);
}

/** Typing-idle window before the screenreader announcer speaks a live result. */
const LIVE_ANNOUNCE_DEBOUNCE_MS = 700;

/**
 * The output-arrive keyframes, colocated and hoisted once per page by React
 * 19. One keyframe, one job: when the conversion DIRECTION changes, the new
 * output settles in over 140ms at the canonical ease — opacity only, because
 * this is text and transforms on text are cheapness. It fires exclusively on
 * a direction-change remount (the content wrapper is keyed by direction);
 * keystroke updates never remount, so typing never flickers. Reduced motion
 * parks it: the settle is a nicety, and the information never depended on it.
 */
const ARABIZI_FLIP_CSS = `
@keyframes tapra-flip-arrive {
  from { opacity: 0.2; }
  to { opacity: 1; }
}
[data-slot='arabizi-flip-output-content'] {
  animation: tapra-flip-arrive 140ms cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='arabizi-flip-output-content'] {
    animation: none;
  }
}
/* The chip's Arabic escape hatch, content-resolved. Tailwind cannot emit
   :dir() as an arbitrary variant — it silently drops the rule — so this
   lives in the colocated sheet where :dir() is honored. :dir(rtl) matches
   on the CONTENT's resolved direction for dir='auto' (Baseline 2023): an
   Arabic chip label drops the mono instrument styling that would break its
   joining — tracking, uppercase, mono — in favor of plain Arabic text
   typography. Zero specificity (:where) means a consumer's own className
   still wins over every line here. */
:where([data-slot='arabizi-flip-chip']):dir(rtl) {
  font-family: inherit;
  font-size: 12px;
  letter-spacing: normal;
  text-transform: none;
}
`;

export interface ArabiziFlipProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onChange' | 'defaultValue'
> {
  /** Controlled input text. */
  value?: string;
  /** Uncontrolled initial input text. */
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Pinned direction; default auto-detects from the input's scripts. Pinning
   *  hides the flip button: a control that cannot change anything is a lie. */
  direction?: ArabiziDirection;
  /** Custom converter. Default: the bundled offline heuristic. */
  convert?: ArabiziConverter;
  /** Conversion is cheap and immediate by default. With `live={false}` the
   *  output only updates when the convert button is pressed — for expensive
   *  model-backed converters where per-keystroke calls cost money. */
  live?: boolean;
  placeholder?: string;
  /** Textarea rows. Default 4. */
  rows?: number;
  /** Labels for localization. */
  labels?: {
    input?: string;
    output?: string;
    outputArabic?: string;
    outputArabizi?: string;
    /** Script names for the lane chips — each in its own script by default,
     *  so the chip itself demonstrates what the lane holds. */
    scriptArabic?: string;
    scriptArabizi?: string;
    swap?: string;
    autoDetected?: string;
    manual?: string;
    convert?: string;
  };
  textareaProps?: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'dir'>;
}

/**
 * One instrument chip: mono, uppercase, tracked — the registry's caption
 * voice — with the content-direction escape hatch. dir='auto' plus the
 * :dir(rtl) reset means Arabic chip content (the default عربي, or any
 * localized Arabic label) automatically drops the letter-spacing that would
 * break its joining and the uppercase transform it doesn't need, with zero
 * script-detection logic in JS. CSS direction resolution is exactly what
 * :dir() exists for.
 */
function LaneChip({ children, className }: { children: string; className?: string }) {
  return (
    <span
      dir='auto'
      data-slot='arabizi-flip-chip'
      className={cn(
        'font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none',
        className
      )}
    >
      {children}
    </span>
  );
}

export function ArabiziFlip({
  value,
  defaultValue,
  onValueChange,
  direction,
  convert,
  live = true,
  placeholder,
  rows = 4,
  labels,
  textareaProps,
  className,
  ...props
}: ArabiziFlipProps) {
  const inputId = useId();
  const outputLabelId = useId();
  const [internal, setInternal] = useState(defaultValue ?? '');
  const [directionOverride, setDirectionOverride] = useState<ArabiziDirection | null>(null);
  const text = value !== undefined ? value : internal;

  const convertStable = useStableCallback((input: string, dir: ArabiziDirection) =>
    (convert ?? bundledConverter)(input, dir)
  );

  const detected = useMemo(() => guessConversionDirection(text), [text]);
  const effective: ArabiziDirection = direction ?? directionOverride ?? detected ?? 'to-arabic';

  // live=false: conversion freezes at the last explicit commit — the convert
  // button is the commit point. Editing the input afterwards keeps the frozen
  // result visible but DIMMED (staleResult): a vanished answer reads as a bug,
  // a dimmed one reads as what it is — the conversion of an older draft.
  const [frozen, setFrozen] = useState<{
    source: string;
    direction: ArabiziDirection;
    result: string;
  } | null>(null);

  const staleResult =
    !live && !!frozen && (frozen.source !== text || frozen.direction !== effective);

  const output = useMemo(() => {
    if (!text.trim()) return '';
    if (live) return convertStable(text, effective);
    return frozen?.result ?? '';
  }, [live, text, effective, convertStable, frozen]);

  const canConvert = !live && !!text.trim() && (!frozen || staleResult);

  const setText = (next: string) => {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  };

  const outputIsArabic = effective === 'to-arabic';

  const scriptArabic = labels?.scriptArabic ?? 'عربي';
  const scriptArabizi = labels?.scriptArabizi ?? 'Arabizi';

  // The INPUT chip answers "what is in this lane", never "what does the
  // direction expect". The two normally agree — but flip an Arabic draft
  // toward to-arabic and the direction expects Arabizi while the lane is
  // still holding Arabic: a chip that reads the direction would be lying
  // about the text in front of you. Detection wins whenever there is text
  // to detect from; the direction-implied script is only the label of an
  // empty lane, where expectation is all there is to say. The OUTPUT chip
  // needs no such logic: conversion output is always the target script by
  // construction.
  const inputIsArabic = detected ? detected === 'to-arabizi' : !outputIsArabic;

  // Screenreader announcements live on a separate sr-only region, never on
  // the output panel itself: an aria-live region that re-renders on every
  // keystroke reads the whole conversion aloud per character — the typing
  // storm is worse than silence. Live mode announces once typing pauses;
  // manual mode announces at the commit press. Mount state is not user
  // intent: prefilled values stay silent until the user acts.
  const announcerRef = useRef<HTMLSpanElement>(null);
  const interactedRef = useRef(false);
  useEffect(() => {
    if (!output) {
      // No answer on screen means no answer for the ear either: clearing the
      // input (or an empty commit) must not leave the last conversion
      // speaking to anyone who revisits the region.
      if (announcerRef.current) announcerRef.current.textContent = '';
      return;
    }
    if (!live) {
      if (frozen && interactedRef.current && announcerRef.current) {
        announcerRef.current.textContent = frozen.result;
      }
      return;
    }
    if (!interactedRef.current) return;
    const timer = setTimeout(() => {
      if (announcerRef.current) announcerRef.current.textContent = output;
    }, LIVE_ANNOUNCE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [output, live, frozen]);

  // How the direction was decided — the small-print honesty of the lane
  // header. Pinned direction (the prop) gets no marker: the consumer owns
  // that state and the chip needs no apology. Auto-detection and manual
  // override both declare themselves, because the next keystroke can
  // re-decide the first and never re-decides the second.
  const decisionMarker = direction
    ? null
    : directionOverride
      ? (labels?.manual ?? 'manual')
      : detected
        ? (labels?.autoDetected ?? 'auto')
        : null;

  const flippable = !direction;

  return (
    <div data-slot='arabizi-flip' className={cn('space-y-2', className)} {...props}>
      <style href='tapra-arabizi-flip' precedence='tapra-registry'>
        {ARABIZI_FLIP_CSS}
      </style>
      {/* The conversion grid: input lane, connector gutter, output lane.
          Three columns at sm+ — the connector owns its gutter instead of
          floating over anyone's text — and one column stacked below that,
          where the same arrow rotates to point down the flow. Physical
          rotation math composes through the individual transform properties
          (rotate resolves before scale per spec), so max-sm:rotate-90 and
          rtl:-scale-x-100 can never fight: down stays down in every page
          direction, and inline-end mirroring stays correct in both. */}
      <div className='grid gap-x-1 gap-y-1.5 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-y-2'>
        {/* ------------------------------------------------ input lane */}
        <div className='flex min-w-0 flex-col gap-1.5'>
          <div className='flex min-h-6 items-baseline gap-2'>
            <label htmlFor={inputId} className='text-muted-foreground'>
              <LaneChip>{labels?.input ?? 'Input'}</LaneChip>
            </label>
            <LaneChip className='text-foreground/70'>
              {inputIsArabic ? scriptArabic : scriptArabizi}
            </LaneChip>
            {decisionMarker && (
              <span
                dir='auto'
                className='text-muted-foreground/60 font-mono text-[9px] tracking-[0.12em] uppercase select-none'
              >
                {decisionMarker}
              </span>
            )}
          </div>
          <textarea
            id={inputId}
            data-slot='arabizi-flip-input'
            value={text}
            onChange={(event) => {
              interactedRef.current = true;
              setText(event.target.value);
              // The manual flip is a decision about THIS draft, not the next
              // one: it persists while the user keeps typing, and only a full
              // clear hands direction back to auto-detection.
              if (event.target.value === '' && !direction) setDirectionOverride(null);
            }}
            rows={rows}
            dir='auto'
            placeholder={placeholder ?? 'nheb nrod 7yetna a7la…'}
            className={cn(
              // No min-height beyond what rows asks for: the rows prop IS
              // the height contract, and a floor sized for four rows would
              // make rows={1} impossible — the compact single-line form is
              // a real use (quick conversion strips), not an edge case.
              'w-full flex-1 resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm leading-6 transition-colors',
              'placeholder:text-muted-foreground/70 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none'
            )}
            {...textareaProps}
          />
        </div>

        {/* -------------------------------------------- connector gutter.
            Optical centering: the arrow belongs to the PANELS, not the whole
            grid height — grid-center would park it half a label-row high.
            The label block above each panel measures exactly 30px (min-h-6
            + gap-1.5), so padding the gutter by the same amount re-centers
            the arrow on the panel height — centered arithmetic, no magic
            number that could drift. Mobile stacks the lanes with the arrow
            rotated downward between them, where no shift applies.

            Transform discipline: the downward rotation lives on the SVG and
            the RTL mirror on the wrapper span — never both on one element.
            CSS individual transform properties compose in inverse order
            (rotate + scale on ONE element mirrors first, then rotates the
            mirror upward in mobile RTL — verified empirically); nesting
            makes the composition structural instead: rotate inside, mirror
            outside. Mirroring is vertical-axis, so it leaves the downward
            rotation invariant in mobile RTL — the arrow points down the
            stacked flow in every page direction, and inline-end elsewhere. */}
        <div
          className='flex items-center justify-center sm:px-0.5 sm:pt-[30px]'
          aria-hidden={!flippable}
        >
          {flippable ? (
            // The flip IS the arrow: the connector glyph and the direction
            // control are one object, so the flow statement and its toggle
            // can never disagree. Ghost icon Button — the registry's own
            // triad (fast hover in, slower out, 1px press nudge) — with the
            // hit area pseudo-expanded upward, never shrunk.
            <Button
              type='button'
              variant='ghost'
              size='icon-sm'
              data-slot='arabizi-flip-swap'
              onClick={() => {
                interactedRef.current = true;
                setDirectionOverride((current) => {
                  const now = current ?? detected ?? 'to-arabic';
                  return now === 'to-arabic' ? 'to-arabizi' : 'to-arabic';
                });
              }}
              aria-label={labels?.swap ?? 'Flip conversion direction'}
              title={labels?.swap ?? 'Flip conversion direction'}
              className='text-muted-foreground relative before:absolute before:-inset-1 before:content-[""]'
            >
              <span className='flex rtl:-scale-x-100' aria-hidden='true'>
                <ArrowRight className='size-4 max-sm:rotate-90' />
              </span>
            </Button>
          ) : (
            <span className='flex rtl:-scale-x-100' aria-hidden='true'>
              <ArrowRight
                data-slot='arabizi-flip-flow'
                className='text-muted-foreground/50 size-4 max-sm:rotate-90'
              />
            </span>
          )}
        </div>

        {/* ----------------------------------------------- output lane */}
        <div className='flex h-full min-w-0 flex-col gap-1.5'>
          <div className='flex min-h-6 items-baseline gap-2'>
            <span id={outputLabelId} className='text-muted-foreground'>
              <LaneChip>{labels?.output ?? 'Output'}</LaneChip>
            </span>
            <LaneChip className='text-foreground/70'>
              {outputIsArabic ? scriptArabic : scriptArabizi}
            </LaneChip>
            {canConvert && (
              <Button
                type='button'
                size='xs'
                className='ms-auto self-center'
                onClick={() => {
                  interactedRef.current = true;
                  setFrozen({
                    source: text,
                    direction: effective,
                    result: convertStable(text, effective)
                  });
                }}
              >
                {labels?.convert ?? 'Convert'}
              </Button>
            )}
          </div>
          <div
            data-slot='arabizi-flip-output'
            aria-labelledby={outputLabelId}
            dir={outputIsArabic ? 'rtl' : 'ltr'}
            style={{
              // The output floor mirrors the textarea's own height contract:
              // rows × line-height + vertical padding. Input and output
              // stand at the same height at every rows value — a conversion
              // pair, not two unrelated boxes. flex-1 above this floor lets
              // a taller resized input stretch the pair together.
              minHeight: `calc(${rows} * 1.5rem + 1rem)`
            }}
            className={cn(
              'w-full flex-1 rounded-lg border border-border bg-muted/40 px-3 py-2 whitespace-pre-wrap',
              'transition-[color,background-color,border-color,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]',
              outputIsArabic
                ? // The document surface: Arabic output is read, not typed.
                  // text-base because complex glyphs need the pixels, 1.7
                  // because ascenders and kasra crowd each other below ~1.5,
                  // plaintext because a French line inside Arabic output is
                  // still French — it aligns itself, per paragraph.
                  'text-base leading-[1.7] [unicode-bidi:plaintext]'
                : 'text-sm leading-[1.55] [unicode-bidi:plaintext]',
              // Frozen output gone stale (input edited after the manual
              // commit) must not read as a current answer.
              staleResult && 'opacity-40'
            )}
          >
            {/* Keyed by direction: a flip remounts this wrapper and the
                arrive animation fires once — the ONLY motion conversion
                output ever gets. Keystrokes re-render inside the same key,
                so typing never flickers; reduced motion parks the keyframe
                and loses nothing, because nothing positional ever moved. */}
            <div key={effective} data-slot='arabizi-flip-output-content'>
              {output || (
                // The empty lane speaks in the script it is waiting for:
                // Latin placeholder text inside an RTL panel would render on
                // the wrong edge, a small lie about the surface's direction.
                <span className='text-muted-foreground/70'>
                  {outputIsArabic
                    ? (labels?.outputArabic ?? 'النص بالعربية يظهر هنا')
                    : (labels?.outputArabizi ?? 'the arabizi text appears here')}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
      <span
        ref={announcerRef}
        role='status'
        aria-live='polite'
        data-slot='arabizi-flip-announcer'
        className='sr-only'
      />
    </div>
  );
}
