'use client';

import { useState, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * The docs demo surface. Every component preview runs inside this frame so
 * the two axes this library is built around are one click away everywhere:
 * direction (LTR/RTL) and theme (light/dark). The dark toggle wraps the
 * preview in the `.dark` scope — tokens are class-scoped, so the frame shows
 * exactly what a user's dark mode will render, independent of the page theme.
 */
export function PreviewFrame({
  children,
  padded = true,
  initialDir = 'ltr',
  allowThemeToggle = true,
  className
}: {
  children: ReactNode;
  padded?: boolean;
  initialDir?: 'ltr' | 'rtl';
  allowThemeToggle?: boolean;
  className?: string;
}) {
  const [dir, setDir] = useState<'ltr' | 'rtl'>(initialDir);
  const [dark, setDark] = useState(false);

  return (
    <div
      data-slot='preview-frame'
      className={cn('overflow-hidden rounded-none border border-border', className)}
    >
      <div className='border-border bg-muted flex items-center gap-1 border-b px-2 py-1.5'>
        <div className='border-border bg-background flex items-center rounded-none border p-0.5 text-[11px] font-medium'>
          {(['ltr', 'rtl'] as const).map((value) => (
            <button
              key={value}
              type='button'
              aria-pressed={dir === value}
              onClick={() => setDir(value)}
              className={cn(
                'rounded-none px-2 py-0.5 uppercase transition-colors',
                dir === value
                  ? 'bg-selection text-selection-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {value}
            </button>
          ))}
        </div>
        {allowThemeToggle && (
          <div className='border-border bg-background flex items-center rounded-none border p-0.5 text-[11px] font-medium'>
            {(['light', 'dark'] as const).map((value) => {
              const active = dark === (value === 'dark');
              return (
                <button
                  key={value}
                  type='button'
                  aria-pressed={active}
                  onClick={() => setDark(value === 'dark')}
                  className={cn(
                    'rounded-none px-2 py-0.5 capitalize transition-colors',
                    active
                      ? 'bg-selection text-selection-foreground'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {value}
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div dir={dir} className={cn(dark && 'dark')}>
        <div
          className={cn(
            'bg-background text-foreground transition-colors',
            padded && 'flex min-h-40 items-center justify-center p-6 sm:p-10'
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
