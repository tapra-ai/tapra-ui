import type { Metadata } from 'next';

import { ThemeStudio } from '@/components/studio/theme-studio';

export const metadata: Metadata = {
  title: 'Theme Studio',
  description:
    'The live theming workbench: edit the token surface — radius, colors, the voice layer, orb colors — and watch real registry components repaint instantly. Export the generated CSS and paste it into any shadcn project.'
};

/**
 * The studio is the proof of the registry's core contract: structure and
 * behavior are invariant, visuals are parameters. Everything in the preview
 * wall is a real, unmodified registry demo — the workbench never touches a
 * component, it writes tokens onto one scope element.
 */
export default function StudioPage() {
  return (
    <div className='space-y-6 pb-16'>
      <header className='max-w-3xl space-y-3'>
        <p className='text-muted-foreground font-mono text-[10px] tracking-[0.16em] uppercase'>
          the contract, live
        </p>
        <h1 className='font-display text-3xl tracking-tight'>Theme Studio</h1>
        <p className='text-muted-foreground text-sm leading-6'>
          Every panel on the right is a real registry component, unmodified. Pick a preset — the
          docs' own rectangular look, the libraries.dev surface language, the darks and lights
          companies ship in 2026 — or edit a token yourself and watch the wall repaint, because the
          components read their look off CSS custom properties, not because anything re-rendered.
          What you export is exactly what the scope carries: Copy CSS for your globals.css, or Copy
          prompt for a single paste your coding agent turns into install plus theme in one go.
        </p>
      </header>
      <ThemeStudio />
    </div>
  );
}
