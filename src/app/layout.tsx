import type { Metadata } from 'next';
import Link from 'next/link';

import './globals.css';
import { ThemeProvider } from '@/components/theme-provider';
import { ThemeToggle } from '@/components/theme-toggle';

export const metadata: Metadata = {
  title: {
    default: 'Tapra UI — Voice & agent components, RTL-first',
    template: '%s — Tapra UI'
  },
  description:
    'A copy-paste component registry for voice agents, transcription and audio — RTL-first, bidi-correct, themeable to the bone. Built on shadcn/ui and Base UI.'
};

/**
 * Reads the stored theme before first paint so a dark-mode user never sees a
 * light flash. Mirrored by ThemeProvider's own initialization logic.
 */
const themeInitScript = `(function(){try{var stored=window.localStorage.getItem('tapra-ui-theme');var dark=stored==='dark'||(stored!=='light'&&window.matchMedia('(prefers-color-scheme: dark)').matches);if(dark)document.documentElement.classList.add('dark')}catch(error){}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    /* data-radius='0' is the flattening control plane: the rectangular
       preset's shape tables in globals.css only engage inside a subtree
       whose nearest data-radius carrier says '0'. Carrying it on <html>
       makes flat the site-wide default — a subtree (the theme studio's
       preview scope) opts out by re-declaring the attribute non-zero.
       Static markup, so hydration never mismatches. */
    <html lang='en' data-radius='0' suppressHydrationWarning>
      <head>
        {/* Exposure is the brand face AND font-display: optional — that
            pairing only works if the font arrives inside the first-render
            window. Preloading pulls the fetch before CSS parse, so optional
            finds it ready: no flaky sans-first hero, and no late repaint
            either (the reason optional was chosen). React hoists this into
            the document head. */}
        <link
          rel='preload'
          href='/fonts/exposure/Exposure-latin.s0.woff2'
          as='font'
          type='font/woff2'
          crossOrigin='anonymous'
        />
      </head>
      <body className='bg-background text-foreground min-h-screen antialiased'>
        {/* Blocking one-liner: theme class before first paint, no flash. */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        {/* Skip link: visually hidden until it takes focus — the first tab
            stop on every page, so keyboard users never walk the chrome to
            reach the content. It composes like a dropdown when it appears:
            the open duration, the canonical ease, the floating elevation. */}
        <a
          href='#content'
          className='bg-foreground text-background ease-chrome sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:start-3 focus-visible:top-3 focus-visible:z-50 focus-visible:px-3.5 focus-visible:py-2 focus-visible:text-[13px] focus-visible:font-medium focus-visible:outline-none'
        >
          Skip to content
        </a>
        <ThemeProvider>
          {/* The header floats on translucency rather than a solid bar: the
              backdrop blur carries the separation and the hairline only
              confirms it — the quietest possible chrome over scrolling docs. */}
          <header
            data-chrome='header'
            className='border-border bg-background/80 sticky top-0 z-40 border-b backdrop-blur'
          >
            <div className='mx-auto flex h-13 max-w-7xl items-center gap-4 px-4 sm:px-6'>
              <Link
                href='/'
                dir='ltr'
                className='font-display ease-chrome focus-visible:ring-ring/60 flex items-baseline gap-1.5 text-lg tracking-[-0.01em] transition-colors duration-[var(--chrome-micro-dur)] focus-visible:ring-2 focus-visible:outline-none'
              >
                <span className='font-semibold'>Tapra</span>
                <span className='text-muted-foreground font-light'>UI</span>
              </Link>
              <div className='flex-1' />
              <a
                href='https://tapra.tn'
                dir='ltr'
                className='text-muted-foreground hover:text-foreground ease-chrome focus-visible:ring-ring/60 hidden text-xs tracking-[-0.01em] transition-colors duration-[var(--chrome-micro-dur)] focus-visible:ring-2 focus-visible:outline-none sm:block'
              >
                tapra.tn
              </a>
              <ThemeToggle />
            </div>
          </header>
          {/* The skip-link target: position-static so the anchor lands at
              the top of whatever the page renders, and never a flex/grid
              break — it is layout-transparent by construction. */}
          <div id='content'>{children}</div>
        </ThemeProvider>
      </body>
    </html>
  );
}
