'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Terminal } from 'lucide-react';

import { cn } from '@/lib/utils';

/* The confirmation micro-interaction, shared recipe with the studio's copy
   actions: both icons live in the DOM as one stacked pair and cross-fade —
   scale 0.25→1, opacity, 4px blur clearing — so the swap is a morph, never
   a visibility cut. The label joins it (color is never the only channel)
   and the success tint holds a breath longer than the animation, because
   the eye needs the state to outlive its own arrival. */
function IconLayer({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span
      aria-hidden='true'
      className={cn(
        'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity,filter] duration-[var(--chrome-micro-dur)] ease-chrome',
        on ? 'scale-100 opacity-100 blur-none' : 'scale-[0.25] opacity-0 blur-[4px]'
      )}
    >
      {children}
    </span>
  );
}

/**
 * Copy-prompt with a width-tweened confirmation. The libraries.dev tooltip
 * trick, applied to the button itself: both label widths are measured off
   hidden twin spans (never written as 0, re-measured when fonts settle),
   and the shell animates width between them on the canonical ease — so the
   state change reads as the control re-composing, never as a layout jump.
 */
export function CopyPromptButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const labelWrapRef = useRef<HTMLSpanElement | null>(null);
  const restRef = useRef<HTMLSpanElement | null>(null);
  const doneRef = useRef<HTMLSpanElement | null>(null);
  const [widths, setWidths] = useState<{ rest: number; done: number } | null>(null);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  /* Measure both label widths after mount and whenever fonts finish
     loading — the tween is geometry, and geometry that lies about the
     first frame is worse than no tween at all. Before measurement the
     shell is width:auto: the rest label is what renders anyway. */
  useLayoutEffect(() => {
    const measure = () => {
      const rest = restRef.current?.offsetWidth ?? 0;
      const done = doneRef.current?.offsetWidth ?? 0;
      if (rest > 0 && done > 0) setWidths({ rest, done });
    };
    measure();
    const fonts = document.fonts;
    fonts?.ready?.then(measure).catch(() => {});
    fonts?.addEventListener?.('loadingdone', measure);
    return () => fonts?.removeEventListener?.('loadingdone', measure);
  }, []);

  const width = widths ? (copied ? widths.done : widths.rest) : undefined;

  return (
    <button
      type='button'
      aria-label={copied ? 'Prompt copied' : 'Copy prompt for coding agents'}
      onClick={() => {
        /* Never fake the confirmation: a rejected write settles silently. */
        void navigator.clipboard
          ?.writeText(text)
          .then(() => {
            setCopied(true);
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => setCopied(false), 1600);
          })
          .catch(() => {});
      }}
      className={cn(
        'border-border inline-flex h-7 items-center gap-1.5 border ps-2.5 pe-2.5 text-[12px] font-medium tracking-[-0.01em] transition-[color,background-color,border-color,transform] duration-[var(--chrome-micro-dur)] ease-chrome focus-visible:outline-none active:scale-[0.98]',
        'focus-visible:ring-ring/60 focus-visible:ring-2',
        copied
          ? 'border-transparent bg-success-tint text-success'
          : 'bg-background text-foreground hover:border-line-strong'
      )}
    >
      <span className='relative inline-flex size-3.5 items-center justify-center'>
        <IconLayer on={copied}>
          <Check className='size-3.5' />
        </IconLayer>
        <IconLayer on={!copied}>
          <Terminal className='size-3.5' />
        </IconLayer>
      </span>
      {/* The measured-width label shell: one line, no wrap, tweened between
          the two measured states on the micro duration — a re-composition,
          not a pop. overflow hidden so the longer label never bleeds while
          the shell is mid-travel. */}
      <span
        ref={labelWrapRef}
        className='ease-chrome relative block overflow-hidden text-left whitespace-nowrap transition-[width] duration-[var(--chrome-micro-dur)]'
        style={width ? { width } : undefined}
      >
        <span ref={restRef} className={cn('block w-max', copied && 'invisible')}>
          Copy prompt
        </span>
        <span
          ref={doneRef}
          aria-hidden={!copied}
          className={cn('absolute inset-y-0 start-0 block w-max', !copied && 'invisible')}
        >
          Copied
        </span>
      </span>
    </button>
  );
}
