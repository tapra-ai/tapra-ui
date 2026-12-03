import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Reveal } from '@/components/home/reveal';

interface Pillar {
  /** The invariant, in mono — evidence before adjectives. */
  invariant: string;
  title: string;
  body: string;
  href?: string;
  hrefLabel?: string;
}

const PILLARS: Pillar[] = [
  {
    invariant: '0 renders / frame',
    title: 'Playback never touches React',
    body: 'Paint, level rings and canvas visuals write imperatively at rAF rate — refs, canvas, DOM attributes. React state commits on gesture end or discrete events only. A feature film scrubs as cheaply as a clip.',
    href: '/transcript-viewer',
    hrefLabel: 'See it in the transcript'
  },
  {
    invariant: 'bidi-resolved / word / line / paragraph',
    title: 'Code-switching renders correctly',
    body: 'Unicode-bidi resolved per word, per line, per paragraph. Derja, French and English in one sentence keep their order and their punctuation; media time stays physical in every locale. Nobody else ships this — it is why the registry exists.',
    href: '/voice-core',
    hrefLabel: 'Read the bidi core'
  },
  {
    invariant: 'input in, never acquired',
    title: 'No component owns your hardware',
    body: 'Nothing here opens a microphone, a socket or an SDK. Audio and transcription arrive through one injected contract, so any provider, any backend, any realtime agent fits — and every demo on this page runs offline.',
    href: '/use-audio-analyser',
    hrefLabel: 'Read the input contract'
  }
];

/**
 * The differentiators as an editorial spread: a serif claim, then the
 * invariants as a hairline ledger — the invariant in mono, the claim in
 * display type, the proof in prose. Vertical hairlines land exactly where
 * columns meet at lg and vanish on small screens, where whitespace alone
 * carries the rhythm.
 */
export function Pillars() {
  return (
    <div className='mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20'>
      <Reveal className='max-w-2xl'>
        <h2 className='font-display text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl'>
          Correct in the ways you will never notice.{' '}
          <span className='text-muted-foreground font-light'>That is the point.</span>
        </h2>
        <p className='text-ink-2 mt-4 text-base leading-7 text-pretty'>
          Three invariants hold across every module — measurable, testable, and enforced before a
          component may ship.
        </p>
      </Reveal>

      <div className='border-border mt-12 grid gap-x-10 gap-y-10 border-t pt-10 lg:grid-cols-3 lg:gap-y-0 lg:pt-0'>
        {PILLARS.map((pillar, index) => (
          /* The invariants walk in sequence — 90ms per column, once, the
             same rhythm the install steps speak. */
          <Reveal
            key={pillar.invariant}
            delay={index * 90}
            className={cn(
              'lg:pt-10',
              index > 0 && 'lg:border-border lg:border-s lg:ps-10',
              index === 0 && 'lg:-me-px'
            )}
          >
            <article>
              <p className='text-muted-foreground font-mono text-[10px] leading-4 tracking-[0.16em] uppercase'>
                {pillar.invariant}
              </p>
              <h3 className='font-display mt-3.5 text-[1.35rem] leading-snug font-semibold tracking-tight text-balance'>
                {pillar.title}
              </h3>
              <p className='text-ink-2 mt-3 text-sm leading-6 text-pretty'>{pillar.body}</p>
              {pillar.href ? (
                <Link
                  href={pillar.href}
                  className='group/link text-primary hover:text-primary-hover focus-visible:ring-ring/50 mt-4 inline-flex items-center text-xs font-medium transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
                >
                  {pillar.hrefLabel}
                  <ArrowRight
                    aria-hidden='true'
                    className='ms-1.5 size-3 transition-transform duration-150 group-hover/link:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover/link:-translate-x-0.5'
                  />
                </Link>
              ) : null}
            </article>
          </Reveal>
        ))}
      </div>
    </div>
  );
}
