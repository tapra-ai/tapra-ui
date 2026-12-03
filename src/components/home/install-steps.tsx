import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { CopyStrip } from '@/components/home/copy-strip';
import { Reveal } from '@/components/home/reveal';

const INSTALL_COMMAND = 'npx shadcn@latest add https://ui.tapra.tn/r/orb.json';

const STEPS: Array<{ title: string; body: React.ReactNode }> = [
  {
    title: 'Install with one command',
    body: (
      <>
        The files land in your project byte-identical to the ones rendering this page — the demo is
        the artifact, so install drift is structurally impossible. Internal items chain through the
        same registry; the primitives resolve against your own.
      </>
    )
  },
  {
    title: 'Theme by editing tokens',
    body: (
      <>
        Structure and behavior are invariant; visuals are parameters. Radius, palette and the
        semantic voice layer are CSS you own —{' '}
        <Link
          href='/studio'
          className='text-primary hover:text-primary-hover focus-visible:ring-ring/50 font-medium underline decoration-current/40 underline-offset-2 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
        >
          tune them live in the studio
        </Link>
        , then copy the sheet.
      </>
    )
  },
  {
    title: 'Wire your own provider',
    body: (
      <>
        No component opens a microphone, a socket or an SDK. Audio and transcription arrive through
        one injected contract — OpenAI realtime, ElevenLabs, a local model — so the swap never
        touches the UI.
      </>
    )
  }
];

/**
 * The how-it-works spread: the command itself, then the three moves as an
 * editorial row — numbered because the sequence IS the information. Copy is
 * prose, honest about what the registry does not do.
 */
export function InstallSteps() {
  return (
    <div className='mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20'>
      <Reveal className='max-w-xl'>
        <h2 className='font-display text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl'>
          Your agent speaks tonight.
        </h2>
        <p className='text-ink-2 mt-4 text-base leading-7 text-pretty'>
          Copy-paste, not a dependency: the source becomes yours, the registry is a delivery
          mechanism with an honesty contract. Three moves and the panel runs.
        </p>
      </Reveal>

      <Reveal className='mt-8 max-w-xl' delay={60}>
        <CopyStrip command={INSTALL_COMMAND} />
      </Reveal>

      <ol className='border-border mt-12 grid gap-x-8 gap-y-8 border-t pt-10 sm:grid-cols-3'>
        {STEPS.map((step, index) => (
          /* The steps walk in sequence — the stagger IS the numbering,
             90ms per ordinal, once. */
          <Reveal as='li' key={step.title} delay={index * 90} className='flex gap-4 sm:block'>
            <span
              aria-hidden='true'
              className='border-line-strong text-muted-foreground flex size-7 shrink-0 items-center justify-center border font-mono text-[11px] font-medium tabular-nums'
            >
              {index + 1}
            </span>
            <div>
              <h3 className='text-[15px] leading-6 font-semibold text-balance max-sm:pt-0.5 sm:mt-4'>
                {step.title}
              </h3>
              <p className='text-muted-foreground mt-2 text-sm leading-6 text-pretty'>
                {step.body}
              </p>
            </div>
          </Reveal>
        ))}
      </ol>

      <p className='mt-10'>
        <Link
          href='/voice-core'
          className='group/how text-primary hover:text-primary-hover focus-visible:ring-ring/50 inline-flex items-center text-sm font-medium transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
        >
          Start with the voice core
          <ArrowRight
            aria-hidden='true'
            className='ms-1.5 size-3.5 transition-transform duration-150 group-hover/how:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover/how:-translate-x-0.5'
          />
        </Link>
      </p>
    </div>
  );
}
