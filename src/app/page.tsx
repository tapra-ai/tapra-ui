import type { Metadata } from 'next';

import { CATALOG } from '@/lib/catalog';
import { HomeHero } from '@/components/home/hero';
import { InstallSteps } from '@/components/home/install-steps';
import { Mosaic } from '@/components/home/mosaic';
import { PersonasTeaser } from '@/components/home/personas-teaser';
import { Pillars } from '@/components/home/pillars';
import { HomeFooter } from '@/components/home/footer';
import { Reveal } from '@/components/home/reveal';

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

/**
 * The home page: one serif statement over a performing agent, then the
 * library itself as proof — every claim on this page links to the surface
 * where it is demonstrated.
 */
export default function HomePage() {
  const moduleCount = CATALOG.length;

  return (
    <main>
      <HomeHero moduleCount={moduleCount} />

      <section aria-label='How it works' className='border-border border-b'>
        <InstallSteps />
      </section>

      <section
        id='mosaic'
        aria-label='Live component mosaic'
        className='border-border scroll-mt-16 border-b'
      >
        <div className='mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20'>
          <Reveal className='mb-10 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 sm:mb-12'>
            <div className='max-w-xl'>
              <h2 className='font-display text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl'>
                The library, live.{' '}
                <span className='text-muted-foreground font-light'>Touch everything.</span>
              </h2>
              <p className='text-ink-2 mt-4 text-base leading-7 text-pretty'>
                No screenshots, no videos — every cell below is the component itself, running its
                own deterministic loops. What plays here is what installs.
              </p>
            </div>
            <p
              dir='ltr'
              className='text-muted-foreground shrink-0 pb-1 font-mono text-[10px] tracking-[0.14em] uppercase tabular-nums'
            >
              {moduleCount} modules
            </p>
          </Reveal>
          <Mosaic />
        </div>
      </section>

      <section aria-label='The persona matrix' className='border-border border-b'>
        <PersonasTeaser />
      </section>

      <section aria-label='The contracts' className='border-border border-b'>
        <Pillars />
      </section>

      <HomeFooter />
    </main>
  );
}
