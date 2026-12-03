import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import { matrixStats } from '@/lib/personas';
import { MatrixStrip } from '@/components/personas/matrix-strip';
import { StatusLegend } from '@/components/personas/coverage-summary';
import { Reveal } from '@/components/home/reveal';

/**
 * The matrix teaser: the machine-audited persona matrix in miniature, on the
 * way to the full ledger. The strip itself is the shared component the
 * matrix page renders — same data, same glyphs, one truthful rendering.
 * Counts are derived here from the same helpers the audit uses.
 */
export function PersonasTeaser() {
  const stats = matrixStats();

  return (
    <div className='mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20'>
      <Reveal className='flex flex-wrap items-end justify-between gap-x-8 gap-y-4'>
        <div className='max-w-xl'>
          <h2 className='font-display text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl'>
            {stats.covered} of {stats.jobs} real jobs,{' '}
            <span className='text-muted-foreground font-light'>covered in the open.</span>
          </h2>
          <p className='text-ink-2 mt-4 text-base leading-7 text-pretty'>
            The matrix is data, not marketing: every job a real product hires voice UI for, mapped
            to the components that do it — and the gaps filed as specs with acceptance criteria, in
            public. A test suite entry audits every cell.
          </p>
        </div>
        <Link
          href='/personas'
          className='group/pm border-line-strong hover:border-foreground/40 hover:bg-accent/40 focus-visible:ring-ring/50 inline-flex h-10 items-center border px-4 text-sm font-medium transition-[color,background-color,border-color,transform] duration-150 focus-visible:ring-3 focus-visible:outline-none active:scale-[0.97]'
        >
          Open the matrix
          <ArrowRight
            aria-hidden='true'
            className='ms-2 size-3.5 transition-transform duration-150 group-hover/pm:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover/pm:-translate-x-0.5'
          />
        </Link>
      </Reveal>

      <Reveal className='mt-10' delay={60}>
        <MatrixStrip />
        <div className='mt-4'>
          <StatusLegend />
        </div>
      </Reveal>
    </div>
  );
}
