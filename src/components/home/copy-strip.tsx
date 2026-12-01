'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * The install command strip: a rectangular mono bar with a copy control.
 * The control cross-fades copy → check through scale + opacity + blur rather
 * than swapping icons outright, then settles back on a timer.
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
      className={cn('border-border bg-card flex h-11 w-full items-stretch border', className)}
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
          'border-border relative flex w-11 shrink-0 items-center justify-center border-s transition-colors duration-150',
          copied
            ? 'text-success'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
          'focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none focus-visible:ring-inset'
        )}
      >
        <Copy
          aria-hidden='true'
          className={cn(
            'size-3.5 transition-[opacity,scale,filter] duration-200 ease-out',
            copied ? 'scale-75 opacity-0 blur-[2px]' : 'scale-100 opacity-100 blur-none'
          )}
        />
        <Check
          aria-hidden='true'
          className={cn(
            'absolute size-3.5 transition-[opacity,scale,filter] duration-200 ease-out',
            copied ? 'scale-100 opacity-100 blur-none' : 'scale-75 opacity-0 blur-[2px]'
          )}
        />
      </button>
    </div>
  );
}
