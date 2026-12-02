'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * The studio's copy button — the libraries.dev confirmation choreography
 * completed. Theirs has two halves; we ship both:
 *
 * 1. THE WIDTH-TWEEN (what we were missing). The label morphs "Copy CSS" →
 *    "Copied" not by swapping text but by tweening the container between
 *    the two MEASURED widths while the labels cross-blur in place — the
 *    button never jumps, the text never reflows. Widths are measured once
 *    per label (fonts.ready re-measure, because the fallback face measures
 *    wider), never written as 0, and the morph rides the canonical ease at
 *    200ms. Reduced motion snaps instantly.
 * 2. THE ICON MORPH (what we already had): copy and check cross-fade with
 *    scale 0.25→1 and a 4px blur that clears — a morph, not a cut.
 *
 * Static cues are never color-only: icon, label AND tint change together,
 * and the confirmation holds exactly 1600ms — their measured dwell time,
 * long enough to register, short enough to feel instant.
 */
export function CopyAction({
  text,
  label,
  copiedLabel = 'Copied',
  icon,
  className,
  onCopied
}: {
  text: string | (() => string);
  label: string;
  copiedLabel?: string;
  icon?: React.ReactNode;
  className?: string;
  onCopied?: (text: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const swapRef = useRef<HTMLSpanElement | null>(null);
  const aRef = useRef<HTMLSpanElement | null>(null);
  const bRef = useRef<HTMLSpanElement | null>(null);

  /* Measure both label widths up front: .tt-b is absolutely positioned for
     the crossfade, so it is briefly made static (with .tt-a hidden) to take
     a real width — their exact measuring dance. The container tweens
     between the two through CSS custom properties. */
  useLayoutEffect(() => {
    const measure = () => {
      const swap = swapRef.current;
      const a = aRef.current;
      const b = bRef.current;
      if (!swap || !a || !b) return;
      const wa = a.getBoundingClientRect().width;
      const previousPosition = b.style.position;
      b.style.position = 'static';
      a.style.display = 'none';
      const wb = b.getBoundingClientRect().width;
      a.style.display = '';
      b.style.position = previousPosition;
      if (wa > 0) swap.style.setProperty('--tt-w-a', `${wa}px`);
      if (wb > 0) swap.style.setProperty('--tt-w-b', `${wb}px`);
    };
    measure();
    if (document.fonts?.ready) void document.fonts.ready.then(measure);
  }, [label, copiedLabel]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const iconBox = (children: React.ReactNode, on: boolean) => (
    <span
      aria-hidden='true'
      className={cn(
        'inline-flex size-3.5 items-center justify-center transition-[transform,opacity,filter] duration-150 ease-out motion-reduce:transition-none',
        on ? 'scale-100 opacity-100 blur-none' : 'scale-[0.25] opacity-0 blur-[4px]'
      )}
    >
      {children}
    </span>
  );

  return (
    <button
      type='button'
      aria-label={copied ? copiedLabel : label}
      data-copied={copied ? 'true' : undefined}
      onClick={() => {
        const payload = typeof text === 'function' ? text() : text;
        void navigator.clipboard?.writeText(payload).then(() => {
          setCopied(true);
          onCopied?.(payload);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1600);
        });
      }}
      className={cn(
        'border-border focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 border px-2.5 text-[12px] font-medium transition-[color,background-color,border-color,transform] focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98]',
        copied
          ? 'border-transparent bg-[#e5ebd8] text-[#4f6b2c] dark:bg-[#252c19] dark:text-[#a7c27a]'
          : 'bg-background text-foreground hover:border-foreground/40',
        className
      )}
    >
      <span className='relative inline-flex size-3.5 items-center justify-center'>
        <span className='absolute inset-0'>{iconBox(<Check className='size-3.5' />, copied)}</span>
        <span className='absolute inset-0'>
          {iconBox(icon ?? <Copy className='size-3.5' />, !copied)}
        </span>
      </span>
      {/* The measured width-tween: the container animates its width between
          the two label widths while the labels cross-blur in place. Width
          as a transition property is layout-work, but this runs once per
          copy on a 7px-high button — the morph is worth the frame. */}
      <span
        ref={swapRef}
        aria-hidden='true'
        data-copied={copied ? 'true' : undefined}
        className='relative inline-block overflow-hidden whitespace-nowrap transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
        style={{ width: copied ? 'var(--tt-w-b, auto)' : 'var(--tt-w-a, auto)' }}
      >
        <span
          ref={aRef}
          className={cn(
            'inline-block transition-[opacity,filter] duration-150 motion-reduce:transition-none',
            copied ? 'opacity-0 blur-[3px]' : 'opacity-100 blur-none'
          )}
        >
          {label}
        </span>
        <span
          ref={bRef}
          className={cn(
            'absolute inset-y-0 start-0 inline-block transition-[opacity,filter] duration-150 motion-reduce:transition-none',
            copied ? 'opacity-100 blur-none' : 'opacity-0 blur-[3px]'
          )}
        >
          {copiedLabel}
        </span>
      </span>
    </button>
  );
}
