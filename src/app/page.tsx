import Link from 'next/link';

import { CATALOG, TIERS } from '@/lib/catalog';
import { HomeHero, HomeMicDemo } from '@/components/home-hero';
import { CopyButton } from '@/components/copy-button';

export default function HomePage() {
  return (
    <main className='mx-auto max-w-3xl py-10 sm:py-14'>
      <div className='max-w-2xl'>
        <p className='text-primary text-sm font-medium'>Tapra UI</p>
        <h1 className='font-display mt-3 text-4xl tracking-tight text-balance sm:text-5xl'>
          Voice and agent components, RTL-first.
        </h1>
        <p className='text-muted-foreground mt-4 text-lg leading-8'>
          A copy-paste component registry for voice agents, transcription and audio — built on
          shadcn/ui and Base UI. Unicode-bidi-correct for code-switched speech out of the box,
          because the world&apos;s conversations don&apos;t happen in one script.
        </p>
      </div>

      <div className='border-border bg-card mt-12 flex flex-col items-center gap-8 rounded-2xl border py-10'>
        <HomeHero />
        <div className='border-border bg-muted/50 flex w-full max-w-md items-center gap-2 rounded-lg border px-3 py-2'>
          <code dir='ltr' className='text-foreground min-w-0 flex-1 truncate font-mono text-xs'>
            npx shadcn@latest add https://ui.tapra.tn/r/orb.json
          </code>
          <CopyButton text='npx shadcn@latest add https://ui.tapra.tn/r/orb.json' />
        </div>
      </div>

      <div className='mt-6 grid gap-3 sm:grid-cols-3'>
        {[
          {
            title: 'Zero renders per frame',
            body: 'Playback paint, level rings and canvas visuals write imperatively at rAF rate. React never re-renders for motion — the zero-render contract is enforced, not aspirational.'
          },
          {
            title: 'Bidi-correct, really',
            body: 'Unicode-bidi resolved per word, per line, per paragraph. Code-switched Derja/French/English keeps its order; media time stays physical in every locale.'
          },
          {
            title: 'Input injected, never acquired',
            body: 'No component touches a microphone, a socket or an SDK. Transcription and audio arrive through the contracts you wire — any provider, any backend.'
          }
        ].map((feature) => (
          <div key={feature.title} className='border-border bg-card rounded-xl border p-4'>
            <h2 className='text-sm font-semibold'>{feature.title}</h2>
            <p className='text-muted-foreground mt-1.5 text-xs leading-5'>{feature.body}</p>
          </div>
        ))}
      </div>

      <div className='border-border bg-card mt-12 flex flex-col items-center rounded-2xl border py-8'>
        <HomeMicDemo />
      </div>

      <div className='mt-16 space-y-12'>
        {TIERS.map((tier) => {
          const entries = CATALOG.filter((entry) => entry.tier === tier.id);
          if (!entries.length) return null;
          return (
            <section key={tier.id}>
              <h2 className='text-muted-foreground text-xs font-semibold tracking-widest uppercase'>
                {tier.label}
              </h2>
              <div className='mt-4 grid gap-3 sm:grid-cols-2'>
                {entries.map((entry) => (
                  <Link
                    key={entry.slug}
                    href={`/${entry.slug}`}
                    className='group border-border bg-card hover:border-line-strong hover:bg-accent/50 rounded-xl border p-4 transition-colors'
                  >
                    <div className='flex items-baseline justify-between gap-3'>
                      <h3 className='text-card-foreground group-hover:text-primary font-medium'>
                        {entry.name}
                      </h3>
                      <span className='text-muted-foreground text-[11px]'>{entry.kind}</span>
                    </div>
                    <p className='text-muted-foreground mt-1 text-sm leading-6'>{entry.tagline}</p>
                  </Link>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </main>
  );
}
