'use client';

import { Moon, Sun } from 'lucide-react';

import { useTheme } from '@/components/theme-provider';

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  return (
    <button
      type='button'
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      className='text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 inline-flex size-8 items-center justify-center rounded-none transition-colors focus-visible:ring-3 focus-visible:outline-none'
    >
      {theme === 'dark' ? <Sun className='size-4' /> : <Moon className='size-4' />}
    </button>
  );
}
