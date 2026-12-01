import type { Metadata } from 'next';

import { CATALOG } from '@/lib/catalog';
import { HomeHero } from '@/components/home/hero';
import { Mosaic } from '@/components/home/mosaic';
import { Pillars } from '@/components/home/pillars';
import { HomeFooter } from '@/components/home/footer';

export const metadata: Metadata = {
  title: 'Tapra UI — Voice & agent components, RTL-first',
  description:
    'A copy-paste registry of voice-agent, transcription and audio components. RTL-first, bidi-correct by construction, provider-agnostic — every visual on this page is live.',
  openGraph: {
    title: 'Tapra UI — Voice & agent components, RTL-first',
    description:
      'A copy-paste registry of voice-agent, transcription and audio components. RTL-first, bidi-correct by construction, provider-agnostic.'
  }
};

export default function HomePage() {
  const moduleCount = CATALOG.length;

  return (
    <main>
      <HomeHero />

      <section id='mosaic' aria-label='Live component mosaic' className='scroll-mt-16'>
        <div className='mx-auto max-w-7xl px-4 pt-12 pb-16 sm:px-6 sm:pt-16 sm:pb-20'>
          <div className='mb-8 flex items-end justify-between gap-4 sm:mb-10'>
            <p className='font-display max-w-sm text-xl leading-snug font-medium tracking-tight text-balance sm:text-2xl'>
              Every module below is live — touch it.
            </p>
            <p
              dir='ltr'
              className='text-muted-foreground shrink-0 pb-0.5 font-mono text-[11px] tracking-[0.12em] uppercase'
            >
              {moduleCount} modules
            </p>
          </div>
          <Mosaic />
        </div>
      </section>

      <section aria-label='The contracts' className='border-border border-t'>
        <div className='mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16'>
          <Pillars />
        </div>
      </section>

      <HomeFooter />
    </main>
  );
}
