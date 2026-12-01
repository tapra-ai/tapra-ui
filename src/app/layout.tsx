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
    <html lang='en' suppressHydrationWarning>
      <body className='bg-background text-foreground min-h-screen antialiased'>
        {/* Blocking one-liner: theme class before first paint, no flash. */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
        <ThemeProvider>
          <header className='border-border bg-background/80 sticky top-0 z-40 border-b backdrop-blur'>
            <div className='mx-auto flex h-13 max-w-7xl items-center gap-4 px-4 sm:px-6'>
              <Link href='/' className='font-display flex items-baseline gap-1.5 text-lg'>
                <span className='font-semibold tracking-tight'>Tapra</span>
                <span className='text-muted-foreground font-light'>UI</span>
              </Link>
              <div className='flex-1' />
              <a
                href='https://tapra.tn'
                className='text-muted-foreground hover:text-foreground hidden text-xs transition-colors sm:block'
              >
                tapra.tn
              </a>
              <ThemeToggle />
            </div>
          </header>
          {children}
        </ThemeProvider>
      </body>
    </html>
  );
}
