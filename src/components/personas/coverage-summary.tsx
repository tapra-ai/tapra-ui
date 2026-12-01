import type { MatrixStats } from '@/lib/personas';
import { cn } from '@/lib/utils';

interface Cell {
  value: number | string;
  label: string;
}

/**
 * The coverage ledger: the matrix reduced to counts, in hairline cells.
 * Numbers come from the same derived stats the audit verifies, so the header
 * cannot drift from the data below. Numerals are display-serif — the one
 * place the matrix speaks in the brand voice — the labels stay instrument
 * mono.
 */
export function CoverageSummary({ stats }: { stats: MatrixStats }) {
  const cells: Cell[] = [
    { value: stats.personas, label: 'personas' },
    { value: stats.jobs, label: 'jobs mapped' },
    { value: stats.covered, label: 'covered by the registry' },
    { value: stats.gaps, label: 'gaps filed' },
    { value: stats.rejected, label: 'rejected, out of scope' }
  ];

  return (
    <div
      role='group'
      aria-label='Matrix coverage summary'
      className='border-border grid grid-cols-2 border-t border-l sm:grid-cols-5'
    >
      {cells.map((cell) => (
        <div key={cell.label} className='border-border border-r border-b px-4 py-4 sm:px-5'>
          <p className='font-display text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums'>
            {cell.value}
          </p>
          <p className='text-muted-foreground mt-2.5 font-mono text-[10px] leading-4 tracking-[0.14em] uppercase'>
            {cell.label}
          </p>
        </div>
      ))}
    </div>
  );
}

/**
 * The verdict key. Covered is a solid fill — the answer exists. Gap is a
 * dashed outline — the answer is specified but unbuilt. Rejected is muted —
 * the question is out of scope.
 */
export function StatusChip({
  status,
  className
}: {
  status: 'covered' | 'gap' | 'rejected';
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center px-1.5 py-px font-mono text-[10px] font-semibold tracking-[0.14em] uppercase',
        status === 'covered' && 'bg-foreground text-background',
        status === 'gap' && 'border-line-strong text-foreground border border-dashed',
        status === 'rejected' && 'text-muted-foreground/80',
        className
      )}
    >
      {status === 'covered' ? 'covered' : status === 'gap' ? 'gap' : 'rejected'}
    </span>
  );
}

export function StatusLegend() {
  return (
    <dl className='flex flex-wrap items-center gap-x-6 gap-y-2'>
      {(
        [
          ['covered', 'ships today — install and compose'],
          ['gap', 'component-shaped, specified, not yet built'],
          ['rejected', 'real need, wrong layer — we ship no backends']
        ] as const
      ).map(([status, meaning]) => (
        <div key={status} className='flex items-center gap-2'>
          <dt>
            <StatusChip status={status} />
          </dt>
          <dd className='text-muted-foreground text-xs'>{meaning}</dd>
        </div>
      ))}
    </dl>
  );
}
