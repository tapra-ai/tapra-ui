import type { Metadata } from 'next';
import Link from 'next/link';

import { PERSONAS, filedGaps, filedRejections, matrixStats } from '@/lib/personas';
import { CoverageSummary, StatusLegend } from '@/components/personas/coverage-summary';
import { PersonaSection } from '@/components/personas/persona-section';
import { GapIndex, RejectionIndex } from '@/components/personas/gap-index';

export const metadata: Metadata = {
  title: 'Personas',
  description:
    'The persona × job × component matrix: who this registry serves, which of their jobs it covers, which gaps are filed with acceptance criteria, and which needs are rejected as out of scope — machine-audited, never a marketing exercise.'
};

/**
 * The matrix page: eight personas, every job they hire voice UI to do, and a
 * machine-audited verdict per job — covered, gap or rejected. All numbers on
 * this page derive from src/lib/personas.ts; the audit in
 * scripts/check-personas.mjs fails the test suite when the data rots.
 */
export default function PersonasPage() {
  const stats = matrixStats();
  const gaps = filedGaps();
  const rejections = filedRejections();

  return (
    <article className='mx-auto max-w-3xl space-y-14 pb-16'>
      <header className='space-y-4'>
        <p className='text-muted-foreground font-mono text-[10px] tracking-[0.16em] uppercase'>
          persona × job × component
        </p>
        <h1 className='font-display text-3xl tracking-tight'>Who this registry serves</h1>
        <p className='text-muted-foreground text-lg'>
          {stats.covered} of {stats.jobs} real jobs are covered by what ships today.
        </p>
        <p className='text-muted-foreground max-w-2xl text-sm leading-6'>
          Every cell below is a job a real product must do — transcribing the interview, captioning
          the episode, answering the subscriber in Arabic on a weak handset. Covered jobs link to
          the components that do them. Jobs the registry cannot do yet are filed as gap specs with
          acceptance criteria, not smoothed over. Jobs that were never a component&rsquo;s job are
          rejected out loud. The matrix is data, and a test suite entry fails the moment a link
          rots, a cell blanks or a gap loses its spec.
        </p>
        <StatusLegend />
      </header>

      <CoverageSummary stats={stats} />

      <nav aria-label='Jump to a persona' className='border-border border-y py-3'>
        <ul className='flex flex-wrap gap-x-5 gap-y-1.5 px-1'>
          {PERSONAS.map((persona, index) => (
            <li key={persona.id}>
              <a
                href={`#${persona.id}`}
                className='text-muted-foreground hover:text-foreground text-xs font-medium transition-colors'
              >
                <span className='text-muted-foreground/60 font-mono text-[10px]'>
                  {String(index + 1).padStart(2, '0')}{' '}
                </span>
                {persona.name}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {PERSONAS.map((persona, index) => (
        <PersonaSection key={persona.id} persona={persona} index={index} />
      ))}

      <GapIndex gaps={gaps} personas={PERSONAS} />

      <RejectionIndex rejections={rejections} personas={PERSONAS} />

      <footer className='border-border border-t pt-5'>
        <p className='text-muted-foreground text-xs leading-5'>
          This page renders <code className='font-mono text-[11px]'>src/lib/personas.ts</code> and
          nothing else — the same data{' '}
          <code className='font-mono text-[11px]'>scripts/check-personas.mjs</code> audits in the
          test suite. Coverage claims link only to documented registry items; rejected cells carry
          their rationale in the open. If a job is missing, the honest move is to file it in the
          data — the page, the counts and the audit follow automatically. Component verdicts presume
          composition: read the{' '}
          <Link
            href='/voice-call'
            className='text-primary hover:text-primary-hover font-medium transition-colors'
          >
            Voice Call block
          </Link>{' '}
          for how far composition already goes.
        </p>
      </footer>
    </article>
  );
}
