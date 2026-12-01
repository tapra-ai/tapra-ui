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
import { ArrowLeftRight } from 'lucide-react';

import { cn } from '@/lib/utils';
import { arabicToArabizi, arabiziToArabic, guessConversionDirection } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { Button } from '@/components/ui/button';

/**
 * Arabizi ↔ Arabic script converter field — the Tapra-native primitive.
 *
 * Tunisians write Derja in Latin letters on phones (7, 3, 9 carry the Arabic
 * sounds) and in Arabic script everywhere else. This component is the bridge:
 * type on one side, read the other. The direction of each panel follows its
 * own script: input is dir=auto (mixed Derja is normal), output is pinned to
 * the target script's direction — Arabic output renders right-to-left with
 * the correct font shaping, Arabizi left-to-right.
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
    outputArabic?: string;
    outputArabizi?: string;
    swap?: string;
    autoDetected?: string;
    convert?: string;
  };
  textareaProps?: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange' | 'dir'>;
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

  return (
    <div data-slot='arabizi-flip' className={cn('space-y-2', className)} {...props}>
      <div className='flex items-center justify-between gap-2'>
        <label
          htmlFor={inputId}
          className='text-muted-foreground min-w-0 flex-1 truncate text-xs font-medium'
        >
          {labels?.input ?? 'Input'}
          {detected && !direction && !directionOverride && (
            // The chip is a nicety, not the contract: below ~380px it yields
            // to the buttons — the flip control's own label already says
            // which way conversion runs.
            <span className='ms-1.5 opacity-70 max-[380px]:hidden'>
              ({labels?.autoDetected ?? 'auto-detected'})
            </span>
          )}
        </label>
        <div className='flex shrink-0 items-center gap-1.5'>
          {canConvert && (
            <Button
              type='button'
              size='sm'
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
          {!direction && (
            <Button
              type='button'
              variant='outline'
              size='sm'
              onClick={() => {
                interactedRef.current = true;
                setDirectionOverride((current) => {
                  const now = current ?? detected ?? 'to-arabic';
                  return now === 'to-arabic' ? 'to-arabizi' : 'to-arabic';
                });
              }}
              aria-label={labels?.swap ?? 'Flip conversion direction'}
            >
              <ArrowLeftRight className='rtl:-scale-x-100' />
              {effective === 'to-arabic' ? 'Arabizi → عربي' : 'عربي → Arabizi'}
            </Button>
          )}
        </div>
      </div>

      <div className='grid gap-2 sm:grid-cols-2'>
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
            'w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-sm transition-colors',
            'placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none'
          )}
          {...textareaProps}
        />
        <div
          data-slot='arabizi-flip-output'
          dir={outputIsArabic ? 'rtl' : 'ltr'}
          className={cn(
            'min-h-24 w-full rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap transition-[color,background-color,border-color,opacity]',
            outputIsArabic && 'text-base leading-8',
            // Frozen output gone stale (input edited after the manual commit)
            // must not read as a current answer.
            staleResult && 'opacity-40'
          )}
        >
          {output || (
            <span className='text-muted-foreground'>
              {outputIsArabic
                ? (labels?.outputArabic ?? 'Arabic script appears here')
                : (labels?.outputArabizi ?? 'Arabizi appears here')}
            </span>
          )}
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
