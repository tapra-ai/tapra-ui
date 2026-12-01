'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * The install command strip: a rectangular mono bar with a copy control.
 * The control cross-fades copy → check through scale + opacity + blur rather
 * than swapping icons outright (scale 0.75→1, blur 2px→0, the canonical
 * chrome ease), then settles back on a timer. Pressing scales the button
 * down a touch — the interface confirms it heard the hand before the
 * clipboard answers.
 */
export function CopyStrip({ command, className }: { command: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const copy = () => {
    void navigator.clipboard?.writeText(command).then(() => {
      setCopied(true);
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div
      dir='ltr'
      className={cn(
        'border-line-strong bg-card flex h-11 w-full items-stretch border shadow-[0_1px_2px_color-mix(in_oklab,#4a3018_8%,transparent)] dark:shadow-[0_1px_2px_oklch(0_0_0/0.4)]',
        className
      )}
    >
      <div className='flex min-w-0 flex-1 [scrollbar-width:none] items-center overflow-x-auto px-4 [&::-webkit-scrollbar]:hidden'>
        <code className='text-foreground font-mono text-xs whitespace-nowrap sm:text-[13px]'>
          {command}
        </code>
      </div>
      <button
        type='button'
        onClick={copy}
        aria-label={copied ? 'Copied to clipboard' : 'Copy install command'}
        className={cn(
          'border-border relative flex w-11 shrink-0 items-center justify-center border-s transition-[color,background-color,transform] duration-150 active:scale-[0.92]',
          copied
            ? 'text-success'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
          'focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none focus-visible:ring-inset',
          '[-webkit-tap-highlight-color:transparent]'
        )}
      >
        <Copy
          aria-hidden='true'
          className={cn(
            // scale+opacity+blur cross-fade, canonical chrome ease (0.22,1,0.36,1)
            'size-3.5 transition-[opacity,scale,filter] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
            copied ? 'scale-75 opacity-0 blur-[2px]' : 'scale-100 opacity-100 blur-none'
          )}
        />
        <Check
          aria-hidden='true'
          className={cn(
            'absolute size-3.5 transition-[opacity,scale,filter] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
            copied ? 'scale-100 opacity-100 blur-none' : 'scale-75 opacity-0 blur-[2px]'
          )}
        />
      </button>
    </div>
  );
}
