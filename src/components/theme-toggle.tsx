'use client';

import { Moon, Sun } from 'lucide-react';

import { useTheme } from '@/components/theme-provider';
import { cn } from '@/lib/utils';

/**
 * Light/dark toggle. Sun and moon are one clipped crossfade pair — the
 * outgoing icon shrinks into a blur while the incoming one grows out of it,
 * so the swap reads as a morph, never a cut. The page's own theme flip is
 * suppressed in the provider (theme switches must snap, not smear), so the
 * only motion here is the icon — exactly where the eye is.
 */
export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const dark = theme === 'dark';
  return (
    <button
      type='button'
      onClick={() => {
        /* Theme-flip suppression: the flip recolors nearly every element at
           once, and if color transitions are live they all fire together —
           the page smears instead of snapping. Freeze every transition for
           exactly the swap, force a reflow so the freeze is committed, then
           restore on the next frame. */
        const style = document.createElement('style');
        style.appendChild(
          document.createTextNode('*,*::before,*::after{transition:none !important}')
        );
        document.head.appendChild(style);
        toggle();
        void document.documentElement.offsetHeight;
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => style.remove());
        });
      }}
      aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
      className={cn(
        'text-muted-foreground hover:bg-accent hover:text-foreground relative inline-flex size-8 items-center justify-center transition-[color,background-color,transform] duration-[var(--chrome-micro-dur)] ease-chrome focus-visible:outline-none active:scale-95',
        /* Hit expansion past the visual box — the 32px control keeps its
           quiet proportions but meets the 40px touch floor. */
        'before:absolute before:-inset-1 before:content-[""]'
      )}
    >
      <span className='relative size-4'>
        <span
          aria-hidden='true'
          className={cn(
            'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity,filter] duration-[var(--chrome-micro-dur)] ease-chrome',
            dark ? 'scale-100 opacity-100 blur-none' : 'scale-[0.25] opacity-0 blur-[4px]'
          )}
        >
          <Sun className='size-4' />
        </span>
        <span
          aria-hidden='true'
          className={cn(
            'absolute inset-0 inline-flex items-center justify-center transition-[transform,opacity,filter] duration-[var(--chrome-micro-dur)] ease-chrome',
            dark ? 'scale-[0.25] opacity-0 blur-[4px]' : 'scale-100 opacity-100 blur-none'
          )}
        >
          <Moon className='size-4' />
        </span>
      </span>
    </button>
  );
}
