'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { matrixStats } from '@/lib/personas';
import { CopyStrip } from '@/components/home/copy-strip';
import { HeroTiles } from '@/components/home/hero-tiles';

const INSTALL_COMMAND = 'npx shadcn@latest add https://ui.tapra.tn/r/orb.json';

// Canonical chrome ease (cubic-bezier(0.22, 1, 0.36, 1)) — declared here as a
// literal until the token lands in globals.css; every transition in the home
// surfaces uses this exact curve.
export const HOME_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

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
  'group/cta bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-active inline-flex h-11 items-center ps-5 pe-4 text-sm font-medium transition-[background-color,transform] duration-150 focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none active:scale-[0.97]';
const secondaryCta =
  'border-line-strong hover:border-foreground/40 hover:bg-accent/40 inline-flex h-11 items-center px-5 text-sm font-medium transition-[color,background-color,border-color,transform] duration-150 border focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none active:scale-[0.97]';

interface HeroFact {
  value: string;
  label: string;
  href: string;
}

/**
 * The hero: one serif statement, one live agent performing its state machine,
 * a scatter of four live component tiles on wide screens. Everything moving
 * on this page is the product moving — no decoration.
 */
export function HomeHero({ moduleCount }: { moduleCount: number }) {
  const state = useAgentCycle();
  // Every numeral derives from the data it cites: the catalog, the persona
  // matrix. A hand-written count here is a lie waiting to happen.
  const facts: HeroFact[] = [
    { value: String(moduleCount), label: 'copy-paste modules', href: '#mosaic' },
    { value: '0', label: 'react renders per playback frame', href: '/transcript-viewer' },
    {
      value: String(matrixStats().jobs),
      label: 'cells in the machine-audited matrix',
      href: '/personas'
    },
    { value: 'rtl', label: 'first, not mirrored after', href: '/voice-core' }
  ];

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

      <div className='relative mx-auto flex max-w-3xl flex-col items-center px-4 pt-12 pb-14 sm:pt-14 sm:pb-16 xl:pb-20'>
        <Link
          href='/voice-call'
          className='hero-enter border-line-strong bg-card hover:border-foreground/40 focus-visible:ring-ring/50 group inline-flex items-center gap-2.5 border py-1 ps-1 pe-3 transition-[border-color] duration-150 focus-visible:ring-3 focus-visible:outline-none'
          style={{ animationDelay: '0ms', animationDuration: '380ms' }}
        >
          <span className='bg-brand-tint text-primary px-1.5 py-px font-mono text-[10px] font-semibold tracking-[0.14em] whitespace-nowrap uppercase'>
            new block
          </span>
          <span className='text-muted-foreground group-hover:text-foreground text-xs font-medium transition-colors duration-150'>
            Voice Call — a complete agent session, composed
          </span>
          <ArrowRight
            aria-hidden='true'
            className='text-muted-foreground size-3 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover:-translate-x-0.5'
          />
        </Link>

        <h1
          dir='auto'
          className='hero-enter font-display mt-8 max-w-xl text-center text-[2.4rem] leading-[1.05] font-semibold tracking-[-0.02em] text-balance sm:text-6xl sm:leading-[1.02] lg:text-[4.35rem]'
          style={{ animationDelay: '50ms', animationDuration: '460ms' }}
        >
          Voice interfaces that carry every script they hear
        </h1>

        <p
          dir='auto'
          className='hero-enter text-ink-2 mt-5 max-w-xl text-center text-base leading-7 text-pretty sm:text-lg sm:leading-8'
          style={{ animationDelay: '130ms', animationDuration: '440ms' }}
        >
          A copy-paste registry of voice-agent, transcription and audio components — RTL-first,
          bidi-correct by construction, provider-agnostic. Every visual on this page is live.
        </p>

        <div
          className='hero-enter mt-7 flex flex-wrap items-center justify-center gap-3'
          style={{ animationDelay: '200ms', animationDuration: '420ms' }}
        >
          <Link href='/voice-core' className={primaryCta}>
            Read the docs
            <ArrowRight
              aria-hidden='true'
              className='ms-2.5 size-3.5 transition-transform duration-150 group-hover/cta:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover/cta:-translate-x-0.5'
            />
          </Link>
          <Link href='#mosaic' className={secondaryCta}>
            Browse the library
          </Link>
        </div>

        <div
          className='hero-enter mt-5 w-full max-w-lg'
          style={{ animationDelay: '255ms', animationDuration: '400ms' }}
        >
          <CopyStrip command={INSTALL_COMMAND} />
        </div>

        {/* The performance: the orb cycles its canonical states and the mono
            readout names the beat. One vocabulary across the whole library —
            the tiles, the mosaic and every docs demo walk the same machine. */}
        <div
          className='hero-enter mt-8 flex flex-col items-center gap-2.5'
          style={{ animationDelay: '310ms', animationDuration: '420ms' }}
        >
          <div className='size-24 sm:size-28'>
            <Orb agentState={state} seed={3} />
          </div>
          {state === 'thinking' ? (
            <ShimmeringText text='thinking' className='text-muted-foreground text-xs' />
          ) : (
            <span
              key={state}
              dir='ltr'
              className='hero-state-enter text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase'
            >
              {state}
            </span>
          )}
        </div>

        {/* Proof points as bare numerals — the honest receipts of the design
            contract. One link per fact: value and label are one promise, so
            they are one tab stop, and the pair answers hover together. */}
        <dl
          className='hero-enter border-border mt-8 grid w-full max-w-2xl grid-cols-2 border-t sm:grid-cols-4 sm:gap-x-6'
          style={{ animationDelay: '370ms', animationDuration: '400ms' }}
        >
          {facts.map((fact) => (
            <div key={fact.label} className='flex flex-col max-sm:pb-1'>
              <Link
                href={fact.href}
                className='group/fact focus-visible:ring-ring/50 flex flex-col pt-4 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none max-sm:odd:me-1.5 max-sm:even:ms-1.5'
              >
                <dt
                  dir='auto'
                  className='text-muted-foreground group-hover/fact:text-foreground order-2 mt-1.5 font-mono text-[10px] leading-4 tracking-[0.1em] uppercase transition-colors duration-150'
                >
                  {fact.label}
                </dt>
                <dd className='font-display group-hover/fact:text-primary order-1 text-[1.7rem] leading-none font-semibold tracking-tight tabular-nums transition-colors duration-150'>
                  {fact.value}
                </dd>
              </Link>
            </div>
          ))}
        </dl>
      </div>

      {/* The scatter: library modules running their own loops, anchored to
          the centered composition plane. xl and up only — the composition
          plane needs its full width to keep tiles clear of the copy; below
          it, the hero is one calm column and the mosaic carries the proof.
          The field itself is pointer-transparent so it can never swallow a
          CTA click; only the tiles take input. Rendered AFTER the copy
          column in the DOM: later-in-document positioned elements hit-test
          first, so a tile overlapping the copy column's empty air is
          clickable through it — the column never swallows a tile press,
          and where a tile overlaps an actual link the tile wins (it is
          drawn on top, so the eye and the hand agree). */}
      <div className='pointer-events-none absolute inset-0 hidden xl:block'>
        <HeroTiles />
      </div>

      {/* Scoped keyframes. The entrance is ONE gesture, not a sequence of
          independent pops: the pill announces, the statement lands large
          (14px of rise, the longest duration), and each subsequent element
          arrives a touch smaller and quicker — a decelerating rhythm that
          reads as the page settling onto its ground rather than a list
          fading in. Per-element delays/durations live inline so the rhythm
          is data next to its element. Reduced motion collapses the whole
          sequence to nothing: the content is never hidden behind an effect. */}
      <style>{`
        @keyframes home-hero-state-in {
          from { opacity: 0; filter: blur(2px); transform: translateY(2px); }
          to { opacity: 1; filter: blur(0); transform: translateY(0); }
        }
        .hero-state-enter { animation: home-hero-state-in var(--chrome-open-dur) ${HOME_EASE} both; }

        @keyframes home-hero-enter {
          from { opacity: 0; filter: blur(2px); transform: translateY(14px); }
          to { opacity: 1; filter: blur(0); transform: translateY(0); }
        }
        .hero-enter { animation: home-hero-enter 420ms ${HOME_EASE} backwards; }
        @media (prefers-reduced-motion: reduce) {
          .hero-enter, .hero-state-enter { animation: none !important; }
        }
      `}</style>
    </section>
  );
}
