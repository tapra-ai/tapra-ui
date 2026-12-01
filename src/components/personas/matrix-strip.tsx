import Link from 'next/link';

import { PERSONAS, jobStatus } from '@/lib/personas';
import { cn } from '@/lib/utils';

// Canonical chrome ease (cubic-bezier(0.22, 1, 0.36, 1)) — literal until the
// token lands in globals.css; shared by every transition in the home surfaces.
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * The matrix strip: the whole matrix at a glance — one row per persona, one
 * cell per job, verdicts carried by texture before color. Solid fill is a
 * shipped answer; dashed is specified-but-unbuilt; the slashed hollow is a
 * principled rejection. Every cell deep-links into the ledger row it audits
 * on the matrix page.
 *
 * This is the same data the audit verifies — the strip cannot drift from the
 * ledger because both render PERSONAS directly.
 */
export function MatrixStrip({ className }: { className?: string }) {
  return (
    <div className={cn('border-border border-t border-l', className)}>
      {PERSONAS.map((persona) => (
        <div
          key={persona.id}
          className='border-border grid grid-cols-[1fr] border-b sm:grid-cols-[12rem_1fr]'
        >
          {/* Row label: the persona, allowed two lines — a truncated name
              reads as careless, and this strip is the page's proof of care. */}
          <div className='border-border flex items-center gap-2 px-3 py-2 max-sm:border-b sm:border-r sm:px-4 sm:py-3'>
            <span className='text-foreground text-[12.5px] leading-4.5 font-medium text-pretty'>
              {persona.name}
            </span>
          </div>
          <ul className='grid flex-1 grid-cols-5'>
            {persona.jobs.map((job) => {
              const status = jobStatus(job);
              return (
                <li key={job.id} className='min-w-0'>
                  <Link
                    href={`/personas#${persona.id}-${job.id}`}
                    aria-label={`${persona.name}: ${job.job} — ${status}`}
                    title={job.job}
                    className='group/cell focus-visible:ring-ring/50 relative flex h-9 items-center justify-center transition-colors duration-150 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset sm:h-11'
                  >
                    <span
                      aria-hidden='true'
                      className={cn(
                        'matrix-cell block size-3.5 transition-[transform] duration-150 group-hover/cell:scale-125 sm:size-4',
                        status === 'covered' && 'bg-foreground',
                        status === 'gap' && 'border-line-strong border border-dashed',
                        status === 'rejected' && 'border-border bg-muted/60 relative border'
                      )}
                    />
                    {status === 'rejected' ? (
                      <span
                        aria-hidden='true'
                        className='bg-line-strong absolute h-px w-3 rotate-45 transition-transform duration-150 group-hover/cell:scale-125 sm:w-3.5'
                      />
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <style>{`
        .matrix-cell { transition-timing-function: ${EASE}; }
        @media (prefers-reduced-motion: reduce) {
          .matrix-cell { transition: none !important; }
        }
      `}</style>
    </div>
  );
}
