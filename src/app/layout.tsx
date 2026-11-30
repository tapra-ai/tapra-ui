import type { Metadata } from 'next';
import Link from 'next/link';

import './globals.css';
import { ThemeProvider } from '@/components/theme-provider';
import { ThemeToggle } from '@/components/theme-toggle';
import { DocsSidebar } from '@/components/docs-sidebar';

export const metadata: Metadata = {
  title: {
    default: 'Tapra UI — Voice & agent components, RTL-first',
    template: '%s — Tapra UI'
  },
  description:
    'A copy-paste component registry for voice agents, transcription and audio — RTL-first, bidi-correct, themeable to the bone. Built on shadcn/ui and Base UI.'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang='en' suppressHydrationWarning>
      <body className='bg-background text-foreground min-h-screen antialiased'>
        <ThemeProvider>
          <header className='border-border bg-background/80 sticky top-0 z-40 border-b backdrop-blur'>
            <div className='mx-auto flex h-13 max-w-7xl items-center gap-4 px-4 sm:px-6'>
              <Link
                href='/'
                className='font-display flex items-baseline gap-1.5 text-lg font-semibold'
              >
                Tapra UI
              </Link>
              <span className='text-muted-foreground text-xs'>voice & agent components</span>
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
          <div className='mx-auto flex max-w-7xl gap-8 px-4 sm:px-6'>
            <aside className='sticky top-13 hidden h-[calc(100vh-3.25rem)] w-52 shrink-0 overflow-y-auto py-6 md:block'>
              <DocsSidebar />
            </aside>
            <div className='min-w-0 flex-1 py-6'>{children}</div>
          </div>
        </ThemeProvider>
      </body>
    </html>
  );
}
