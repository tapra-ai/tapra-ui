'use client';

import { useEffect } from 'react';
import { useSyncExternalStore } from 'react';
import { Columns2, Link2, Redo2, Shuffle, Square, Undo2 } from 'lucide-react';

import { cn } from '@/lib/utils';

import { CopyAction } from './copy-action';
import { SlidingSegmented } from './controls';
import { generateTheme, randomizeReceipt } from './randomize';
import {
  applyTunable,
  canRedo,
  canUndo,
  getStudioHistory,
  jumpStudioHistory,
  redoStudio,
  subscribeStudioTheme,
  undoStudio,
  getHistoryRevision,
  type StudioTheme
} from './theme-state';
import {
  getMotionPref,
  setMotionPref,
  subscribeMotionPref,
  type MotionPref
} from './motion-pref';

/**
 * The stage bar — the studio's stage-header chrome, home of everything
 * libraries.dev never built: undo/redo with a visible history, shareable
 * links, harmony-constrained randomize, motion judging and the dual-mode
 * split. Their stage bar carries platform tabs and a preset shelf; ours
 * carries TIME TRAVEL. Hairline-flat like all content chrome, controls
 * rectangular, every interactive element keyboard-reachable.
 */

function receiptLine(diffs: { label: string; from: string; to: string }[], fallback: string): string {
  /* Explicit labels win — 'surprise me → triad · hue 204°' says more than
     'radius 10 → 14 +29'. Derived receipts are the fallback for unlabeled
     gestures (slider drags, color edits). */
  if (fallback && fallback !== 'edit') return fallback;
  if (!diffs.length) return fallback;
  const first = diffs[0]!;
  const line = `${first.label} ${first.from} → ${first.to}`;
  return diffs.length > 1 ? `${line} · +${diffs.length - 1}` : line;
}

function IconButton({
  label,
  onClick,
  disabled,
  children
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'border-border bg-background focus-visible:ring-ring/50 inline-flex size-7 items-center justify-center border transition-colors focus-visible:ring-2 focus-visible:outline-none active:scale-95',
        disabled
          ? 'text-muted-foreground/40 cursor-default'
          : 'text-muted-foreground hover:text-foreground hover:border-foreground/40 cursor-pointer'
      )}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/*  The history strip — visible time travel. Mono receipt lines in the       */
/*  applied-change aesthetic libraries.dev invented for their agent chat     */
/*  (`radius 8 → 0` · 12px tabular-nums · 2px start rule — a receipt, not    */
/*  speech), one per undoable gesture, click any step to jump. The strip     */
/*  their agent gets and their manual tuner never did.                       */
/* ------------------------------------------------------------------------ */

function HistoryStrip() {
  useSyncExternalStore(subscribeStudioTheme, getHistoryRevision, () => 0);
  const history = getStudioHistory();
  if (history.entries.length <= 1) return null;

  return (
    <div
      data-slot='studio-history'
      className='border-border mt-2 flex max-h-[4.5rem] flex-col overflow-y-auto border'
      role='listbox'
      aria-label='Edit history — pick a step to jump to it'
    >
      {history.entries.map((entry, index) => {
        const active = index === history.index;
        return (
          <button
            key={entry.id}
            type='button'
            role='option'
            aria-selected={active}
            data-slot='studio-history-step'
            data-active={active ? 'true' : undefined}
            onClick={() => jumpStudioHistory(index)}
            className={cn(
              'focus-visible:ring-ring/50 flex w-full cursor-pointer items-center gap-2 px-2 py-1 text-start font-mono text-[10.5px] leading-4 tabular-nums transition-colors focus-visible:ring-2 focus-visible:outline-none',
              active
                ? 'bg-foreground/[0.06] text-foreground'
                : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground/80'
            )}
          >
            {/* The 2px receipt rule — active in editing ink, ghost otherwise. */}
            <span
              aria-hidden='true'
              className={cn('h-3.5 w-[2px] shrink-0', active ? 'bg-primary' : 'bg-border')}
            />
            <span className='truncate' dir='ltr'>
              {receiptLine(entry.diffs, entry.label)}
            </span>
            {active && <span className='text-muted-foreground/70 ms-auto shrink-0'>now</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  The bar                                                                  */
/* ------------------------------------------------------------------------ */

export function StageBar({
  theme,
  split,
  onSplitChange
}: {
  theme: StudioTheme;
  split: boolean;
  onSplitChange: (split: boolean) => void;
}) {
  useSyncExternalStore(subscribeStudioTheme, getHistoryRevision, () => 0);
  const motion = useSyncExternalStore(subscribeMotionPref, getMotionPref, () => 'system' as MotionPref);

  /* ⌘Z / ⇧⌘Z — the keyboard contract. Skips editable fields so native text
     undo survives; the studio's time travel belongs to the canvas of the
     workbench, not to a hex field's caret. */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
      const target = event.target as HTMLElement | null;
      /* Text-editing surfaces keep their native caret undo: text inputs,
         textareas, contenteditable. Range inputs, buttons and the canvas
         of the workbench belong to the studio's time travel. */
      const tag = target?.tagName ?? '';
      const type = target instanceof HTMLInputElement ? target.type : '';
      const textInput =
        tag === 'TEXTAREA' ||
        target?.isContentEditable ||
        (tag === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'color'].includes(type));
      if (textInput) return;
      event.preventDefault();
      if (event.shiftKey) redoStudio();
      else undoStudio();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const surprise = () => {
    /* Seed from the clock: determinism lives in generateTheme(seed) — same
       seed same theme — while the roll itself stays a surprise. The whole
       result lands as ONE history step, undoable like any single edit. */
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    const generated = generateTheme(seed);
    const colors = {
      light: { ...generated.tokens.light },
      dark: { ...generated.tokens.dark }
    };
    applyTunable(
      {
        preset: null,
        /* A rolled theme IS its own base: the dirty ledger reads changes
           from the roll, and revert-all returns to the roll — the honest
           reading of "this is where your work started". */
        edited: false,
        radius: generated.radius,
        colors,
        /* Elevation is structural, orthogonal to color — the roll keeps the
           surface system the user already chose. */
        elevation: theme.elevation,
        base: {
          preset: null,
          radius: generated.radius,
          colors: {
            light: { ...generated.tokens.light },
            dark: { ...generated.tokens.dark }
          },
          elevation: theme.elevation
        }
      },
      'randomize',
      randomizeReceipt(generated)
    );
  };

  return (
    <div data-slot='studio-stage-bar' className='mb-3'>
      <div className='border-border bg-card/40 flex flex-wrap items-center gap-1.5 border px-2 py-1.5'>
        {/* Time travel. */}
        <div className='flex items-center gap-1' role='group' aria-label='Undo and redo'>
          <IconButton label='Undo (⌘Z)' onClick={undoStudio} disabled={!canUndo()}>
            <Undo2 className='size-3.5' aria-hidden='true' />
          </IconButton>
          <IconButton label='Redo (⇧⌘Z)' onClick={redoStudio} disabled={!canRedo()}>
            <Redo2 className='size-3.5' aria-hidden='true' />
          </IconButton>
        </div>

        <span className='bg-border mx-0.5 h-4.5 w-px' aria-hidden='true' />

        {/* View: one wall, or both modes side by side — the judgment they
            cannot offer because their stage is one surface. */}
        <div className='w-[7.5rem]' data-slot='studio-view-toggle'>
          <SlidingSegmented
            hideLabel
            label='Preview layout'
            value={split ? 'split' : 'single'}
            options={[
              { value: 'single', label: 'single' },
              { value: 'split', label: 'split' }
            ]}
            onChange={(value) => onSplitChange(value === 'split')}
          />
        </div>

        {/* Motion judging — the session override. Page-wide mechanism,
            documented honestly in the title. */}
        <div className='w-[12.5rem]' data-slot='studio-motion-toggle'>
          <SlidingSegmented
            hideLabel
            label='Motion judging — session override, affects this page'
            value={motion}
            options={[
              { value: 'system', label: 'os' },
              { value: 'play', label: 'play' },
              { value: 'reduced', label: 'calm' },
              { value: 'freeze', label: 'freeze' }
            ]}
            onChange={(value) => setMotionPref(value)}
          />
        </div>

        <span className='bg-border mx-0.5 hidden h-4.5 w-px sm:block' aria-hidden='true' />

        {/* Surprise me — harmony-constrained, contrast-enforced, undoable. */}
        <button
          type='button'
          onClick={surprise}
          data-slot='studio-surprise'
          className='border-border bg-background text-muted-foreground hover:text-foreground hover:border-foreground/40 focus-visible:ring-ring/50 inline-flex h-7 cursor-pointer items-center gap-1.5 border px-2 text-[11px] font-medium transition-colors focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98]'
        >
          <Shuffle className='size-3' aria-hidden='true' />
          surprise
        </button>

        {/* The shareable link — the feature libraries.dev never built. The
            hash always carries the live tuning; copying the URL is copying
            the exact workbench state. */}
        <CopyAction
          text={() => window.location.href}
          label='Copy link'
          copiedLabel='Link copied'
          icon={<Link2 className='size-3.5' aria-hidden='true' />}
          className='h-7 px-2 text-[11px]'
        />

        <span className='text-muted-foreground/70 ms-auto hidden items-center gap-1 font-mono text-[9.5px] tracking-[0.08em] uppercase xl:flex'>
          <Columns2 className='size-3' aria-hidden='true' />
          {split ? 'dual' : 'single'} · {theme.mode} · {theme.dir}
          {motion !== 'system' && (
            <>
              <Square className='size-2 fill-current' aria-hidden='true' />
              motion {motion}
            </>
          )}
        </span>
      </div>

      <HistoryStrip />
    </div>
  );
}
