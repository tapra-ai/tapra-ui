'use client';

import { useMemo, useState, type HTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ArrowLeftRight } from 'lucide-react';

import { cn } from '@/lib/utils';
import { arabicToArabizi, arabiziToArabic, guessConversionDirection } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';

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

export interface ArabiziFlipProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onChange' | 'defaultValue'
> {
  /** Controlled input text. */
  value?: string;
  /** Uncontrolled initial input text. */
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Pinned direction; default auto-detects from the input's scripts. */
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

  return (
    <div data-slot='arabizi-flip' className={cn('space-y-2', className)} {...props}>
      <div className='flex items-center justify-between gap-2'>
        <span className='text-muted-foreground text-xs font-medium'>
          {labels?.input ?? 'Input'}
          {detected && !direction && !directionOverride && (
            <span className='ms-1.5 opacity-70'>({labels?.autoDetected ?? 'auto-detected'})</span>
          )}
        </span>
        <div className='flex items-center gap-1.5'>
          {canConvert && (
            <button
              type='button'
              onClick={() =>
                setFrozen({
                  source: text,
                  direction: effective,
                  result: convertStable(text, effective)
                })
              }
              className='bg-primary text-primary-foreground focus-visible:ring-ring/50 inline-flex h-7 items-center rounded-none px-2.5 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none'
            >
              {labels?.convert ?? 'Convert'}
            </button>
          )}
          <button
            type='button'
            onClick={() =>
              setDirectionOverride((current) => {
                const now = current ?? detected ?? 'to-arabic';
                return now === 'to-arabic' ? 'to-arabizi' : 'to-arabic';
              })
            }
            aria-label={labels?.swap ?? 'Flip conversion direction'}
            className='border-border hover:bg-muted focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 rounded-none border px-2 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none'
          >
            <ArrowLeftRight className='size-3.5 rtl:-scale-x-100' />
            {effective === 'to-arabic' ? 'Arabizi → عربي' : 'عربي → Arabizi'}
          </button>
        </div>
      </div>

      <div className='grid gap-2 sm:grid-cols-2'>
        <textarea
          data-slot='arabizi-flip-input'
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            // Fresh text resets the manual flip: auto-detection leads again.
            if (!direction) setDirectionOverride(null);
          }}
          rows={rows}
          dir='auto'
          placeholder={placeholder ?? 'nheb nrod 7yetna a7la…'}
          className={cn(
            'w-full resize-y rounded-none border border-input bg-transparent px-3 py-2 text-sm transition-colors',
            'placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none'
          )}
          {...textareaProps}
        />
        <div
          data-slot='arabizi-flip-output'
          dir={outputIsArabic ? 'rtl' : 'ltr'}
          aria-live='polite'
          className={cn(
            'min-h-24 w-full rounded-none border border-border bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap transition-colors',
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
    </div>
  );
}
