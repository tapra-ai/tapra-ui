'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { cn } from '@/lib/utils';

/* Icon swap per the contextual-icon recipe: both icons stay in the DOM, one
   absolutely positioned over the other, and they cross-fade with scale
   0.25→1, opacity 0→1 and a 4px blur that clears — never a visibility
   toggle, so the swap reads as a morph rather than a cut. The blur bridges
   the two overlapping states the eye would otherwise read as a double
   image. */
function SwapIcon({ on, children }: { on: boolean; children: React.ReactNode }) {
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
 * Copy-to-clipboard icon button with a brief confirmation state. The
 * confirmation is a static cue AND a motion cue: the success tint arrives
 * with the check (color is never the only channel — the icon morph carries
 * it too), holds long enough to be registered, then returns.
 */
export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type='button'
      aria-label={copied ? 'Copied' : 'Copy to clipboard'}
      onClick={() => {
        /* Never fake the confirmation: a rejected write (denied
           permission, insecure context) settles silently — no check for a
           copy that did not happen, no unhandled rejection either. */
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
        /* Visual size unchanged (28px box); the pseudo-element grows the
           effective hit area past the 40px floor on coarse pointers without
           inflating the row it sits in. */
        'relative inline-flex size-7 items-center justify-center transition-[color,background-color,transform] duration-[var(--chrome-micro-dur)] ease-chrome focus-visible:outline-none active:scale-95',
        'before:absolute before:-inset-1.5 before:content-[""]',
        copied
          ? 'bg-success-tint text-success'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        className
      )}
    >
      <span className='relative size-3.5'>
        <SwapIcon on={copied}>
          <Check className='size-3.5' />
        </SwapIcon>
        <SwapIcon on={!copied}>
          <Copy className='size-3.5' />
        </SwapIcon>
      </span>
    </button>
  );
}
