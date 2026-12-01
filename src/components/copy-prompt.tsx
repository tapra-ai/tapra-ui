'use client';

import { useEffect, useRef, useState } from 'react';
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

export function CopyPromptButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type='button'
      aria-label={copied ? 'Prompt copied' : 'Copy prompt for coding agents'}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1600);
        });
      }}
      className={cn(
        'border-border inline-flex h-7 items-center gap-1.5 border px-2.5 text-[12px] font-medium tracking-[-0.01em] transition-[color,background-color,border-color,transform] duration-[var(--chrome-micro-dur)] ease-chrome focus-visible:outline-none active:scale-[0.98]',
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
      {copied ? 'Copied' : 'Copy prompt'}
    </button>
  );
}
