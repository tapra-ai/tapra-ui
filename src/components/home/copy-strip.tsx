'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * The install command strip: a rectangular mono bar with a copy control.
 * The control cross-fades copy → check through scale + opacity + blur rather
 * than swapping icons outright (scale 0.25→1, blur 4px→0, the canonical
 * chrome recipe — shared with every copy surface in the docs), then settles
 * back on a timer. Pressing scales the button down a touch — the interface
 * confirms it heard the hand before the clipboard answers.
 *
 * The command scrolls horizontally on narrow screens, and the scroll is
 * honest about it: an eased mask fade on the trailing edge appears exactly
 * when content extends past it and dies the moment the end is reached —
 * a fade as information, not decoration.
 */
export function CopyStrip({ command, className }: { command: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [atEnd, setAtEnd] = useState(false);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => {
      /* 2px of slack: sub-pixel rounding must never flicker the fade. */
      setOverflowing(el.scrollWidth > el.clientWidth + 2);
      setAtEnd(el.scrollLeft >= el.scrollWidth - el.clientWidth - 2);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, []);

  const copy = () => {
    void navigator.clipboard
      ?.writeText(command)
      .then(() => {
        setCopied(true);
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {
        /* Permission denied or no clipboard: never fake the confirmation.
           The honest recovery is selecting the command, so the manual copy
           is one keystroke away instead of a drag across the whole line. */
        const el = scrollRef.current?.querySelector('code');
        if (!el) return;
        const range = document.createRange();
        range.selectNodeContents(el);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      });
  };

  const faded = overflowing && !atEnd;

  return (
    <div
      dir='ltr'
      className={cn(
        'group/strip border-line-strong bg-card hover:border-foreground/40 flex h-11 w-full items-stretch border shadow-[0_1px_2px_color-mix(in_oklab,#4a3018_8%,transparent)] transition-[border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] dark:shadow-[0_1px_2px_oklch(0_0_0/0.4)]',
        className
      )}
    >
      <div
        ref={scrollRef}
        className={cn(
          'flex min-w-0 flex-1 [scrollbar-width:none] items-center overflow-x-auto px-4 [&::-webkit-scrollbar]:hidden',
          /* The fade masks content exactly while more of it exists past the
             edge. 44px of ramp: long enough to read as a continuum, short
             enough that a one-line command keeps most of its glyphs whole. */
          faded &&
            '[mask-image:linear-gradient(to_right,black_calc(100%-44px),transparent)]'
        )}
      >
        <code className='text-foreground font-mono text-xs whitespace-nowrap transition-colors duration-150 sm:text-[13px]'>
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
            /* The canonical confirmation recipe: scale 0.25→1, opacity,
               4px of blur clearing — the outgoing icon recedes into a blur
               while the incoming one grows out of it, so the swap reads as
               a morph, never a visibility cut. */
            'size-3.5 transition-[opacity,scale,filter] duration-[var(--chrome-micro-dur)] ease-[cubic-bezier(0.22,1,0.36,1)]',
            copied ? 'scale-[0.25] opacity-0 blur-[4px]' : 'scale-100 opacity-100 blur-none'
          )}
        />
        <Check
          aria-hidden='true'
          className={cn(
            'absolute size-3.5 transition-[opacity,scale,filter] duration-[var(--chrome-micro-dur)] ease-[cubic-bezier(0.22,1,0.36,1)]',
            copied ? 'scale-100 opacity-100 blur-none' : 'scale-[0.25] opacity-0 blur-[4px]'
          )}
        />
      </button>
    </div>
  );
}
