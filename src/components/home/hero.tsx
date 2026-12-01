'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { CopyStrip } from '@/components/home/copy-strip';

const INSTALL_COMMAND = 'npx shadcn@latest add https://ui.tapra.tn/r/orb.json';

/**
 * The hero performance: one orb walking the canonical voice-agent cycle on a
 * choreographed loop — breathe, connect, listen, think (the shimmer turns on
 * for exactly this beat), answer. Reduced motion holds a single listening
 * pose instead of looping.
 */
const PERFORMANCE: Array<{ state: OrbAgentState; duration: number }> = [
  { state: 'idle', duration: 2400 },
  { state: 'connecting', duration: 1200 },
  { state: 'listening', duration: 3000 },
  { state: 'thinking', duration: 2200 },
  { state: 'speaking', duration: 3200 }
];

function useAgentCycle(): OrbAgentState {
  const [state, setState] = useState<OrbAgentState>('idle');

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setState('listening');
      return;
    }
    let index = 0;
    let timer = 0;
    const advance = () => {
      index = (index + 1) % PERFORMANCE.length;
      const step = PERFORMANCE[index]!;
      setState(step.state);
      timer = window.setTimeout(advance, step.duration);
    };
    timer = window.setTimeout(advance, PERFORMANCE[0]!.duration);
    return () => window.clearTimeout(timer);
  }, []);

  return state;
}

const primaryCta =
  'group/cta bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-active inline-flex h-10 items-center ps-4 pe-3.5 text-sm font-medium transition-colors duration-150 focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none';
const secondaryCta =
  'border-border hover:border-line-strong hover:bg-accent/40 inline-flex h-10 items-center px-4 text-sm font-medium transition-colors duration-150 border focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none';

export function HomeHero() {
  const state = useAgentCycle();

  return (
    <section className='border-border relative overflow-hidden border-b'>
      {/* Warm radial wash, masked down into the canvas: the hero carries the
          brand's heat at its center and lets the limestone edge take over. */}
      <div
        aria-hidden='true'
        className='pointer-events-none absolute inset-0'
        style={{
          background:
            'radial-gradient(ellipse 80% 62% at 50% -12%, color-mix(in oklab, var(--brand) 13%, transparent), transparent 72%), radial-gradient(ellipse 46% 32% at 50% 108%, color-mix(in oklab, var(--brand-tint) 55%, transparent), transparent 70%)',
          maskImage: 'radial-gradient(ellipse 96% 88% at 50% 34%, black 55%, transparent 100%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 96% 88% at 50% 34%, black 55%, transparent 100%)'
        }}
      />

      <div className='relative mx-auto flex max-w-4xl flex-col items-center px-4 pt-16 pb-14 sm:pt-24 sm:pb-20'>
        <Link
          href='/voice-call'
          className='group border-line-strong bg-card hover:border-foreground/40 focus-visible:ring-ring/50 inline-flex items-center gap-2.5 border py-1 ps-1 pe-2.5 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
        >
          <span className='bg-brand-tint text-primary px-1.5 py-px font-mono text-[10px] font-semibold tracking-[0.14em] uppercase'>
            new
          </span>
          <span className='text-muted-foreground group-hover:text-foreground text-xs font-medium transition-colors duration-150'>
            The Voice Call block — a full agent session, composed
          </span>
          <ArrowRight
            aria-hidden='true'
            className='text-muted-foreground size-3 transition-transform duration-150 group-hover:translate-x-0.5'
          />
        </Link>

        <h1 className='font-display mt-8 flex items-baseline justify-center gap-3 text-center text-6xl leading-[0.95] tracking-[-0.025em] text-balance sm:gap-4 sm:text-7xl md:text-8xl'>
          <span className='font-semibold'>Tapra</span>
          <span className='text-muted-foreground/80 font-light'>UI</span>
        </h1>

        <p className='text-ink-2 mt-6 max-w-xl text-center text-base leading-7 text-balance sm:text-lg sm:leading-8'>
          A copy-paste registry of voice-agent, transcription and audio components. RTL-first,
          bidi-correct by construction, provider-agnostic — every visual below is live on this page.
        </p>

        <div className='mt-8 flex flex-wrap items-center justify-center gap-3'>
          <Link href='/voice-core' className={primaryCta}>
            Get started
            <ArrowRight
              aria-hidden='true'
              className='ms-2 size-3.5 transition-transform duration-150 group-hover/cta:translate-x-0.5'
            />
          </Link>
          <Link href='#mosaic' className={secondaryCta}>
            Browse components
          </Link>
        </div>

        <div className='mt-6 w-full max-w-md'>
          <CopyStrip command={INSTALL_COMMAND} />
        </div>

        <div className='mt-12 flex flex-col items-center gap-3'>
          <div className='size-24 sm:size-28'>
            <Orb agentState={state} seed={3} />
          </div>
          {state === 'thinking' ? (
            <ShimmeringText text='thinking' className='text-muted-foreground text-xs' />
          ) : (
            <span
              key={state}
              className='hero-state-enter text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase'
            >
              {state}
            </span>
          )}
        </div>
      </div>

      {/* Scoped keyframes: the state readout enters through blur, once per
          state change. Reduced-motion users never cycle, so it never fires. */}
      <style>{`
        @keyframes home-hero-state-in {
          from { opacity: 0; filter: blur(3px); transform: translateY(3px); }
          to { opacity: 1; filter: blur(0); transform: translateY(0); }
        }
        .hero-state-enter { animation: home-hero-state-in 260ms cubic-bezier(0.23, 1, 0.32, 1) both; }
      `}</style>
    </section>
  );
}
