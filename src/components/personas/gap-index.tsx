import type { FiledGap, FiledRejection, Persona } from '@/lib/personas';

function personaName(personas: Persona[], id: string): string {
  return personas.find((persona) => persona.id === id)?.name ?? id;
}

/**
 * The gap backlog: every specified-but-unbuilt component, deduplicated across
 * personas, with its acceptance criteria in mono. Dashed hairlines carry the
 * same visual verdict as the gap chips in the matrix above — specified, not
 * yet real. Anchored per name so matrix rows can deep-link here.
 */
export function GapIndex({ gaps, personas }: { gaps: FiledGap[]; personas: Persona[] }) {
  if (!gaps.length) return null;
  return (
    <section aria-label='Filed gaps' className='scroll-mt-16'>
      <header className='space-y-2.5'>
        <h2 className='font-display text-2xl font-semibold tracking-tight text-balance sm:text-[1.7rem]'>
          Filed gaps, specified —{' '}
          <span className='text-muted-foreground font-light'>not wished for.</span>
        </h2>
        <p className='text-muted-foreground max-w-2xl text-sm leading-6 text-pretty'>
          Each gap is a component the registry should ship, written as an acceptance contract. When
          two personas need the same piece, it is filed once.
        </p>
      </header>

      <ul className='border-border mt-6 grid border-t border-l sm:grid-cols-2'>
        {gaps.map(({ spec, personas: neededBy }) => (
          <li
            key={spec.name}
            id={`gap-${spec.name}`}
            className='border-border scroll-mt-20 border-r border-b border-dashed px-4 py-4 sm:px-5 sm:py-5'
          >
            <div className='flex flex-wrap items-baseline gap-x-3 gap-y-1'>
              <h3 className='font-mono text-sm font-semibold'>{spec.name}</h3>
              <span className='text-muted-foreground font-mono text-[10px] tracking-[0.14em] uppercase'>
                {spec.priority}
              </span>
            </div>
            <p className='mt-2 text-sm leading-6 text-pretty'>{spec.job}</p>
            <p className='text-muted-foreground mt-2.5 font-mono text-[11px] leading-5'>
              {spec.acceptance}
            </p>
            <p className='text-muted-foreground/80 mt-3.5 font-mono text-[10px] tracking-[0.1em] uppercase'>
              needed by {neededBy.map((id) => personaName(personas, id)).join(' · ')}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The scope boundary: real jobs the registry refuses on principle. Muted,
 * unadorned — these are not failures of coverage, they are the definition of
 * what a component registry is.
 */
export function RejectionIndex({
  rejections,
  personas
}: {
  rejections: FiledRejection[];
  personas: Persona[];
}) {
  if (!rejections.length) return null;
  return (
    <section aria-label='Rejected as out of scope' className='scroll-mt-16'>
      <header className='space-y-2.5'>
        <h2 className='font-display text-2xl font-semibold tracking-tight text-balance sm:text-[1.7rem]'>
          Rejected —{' '}
          <span className='text-muted-foreground font-light'>real jobs, wrong layer.</span>
        </h2>
        <p className='text-muted-foreground max-w-2xl text-sm leading-6 text-pretty'>
          These needs are genuine. They are also backends, transports and pipelines, and a
          copy-paste component registry that shipped them would be lying about what it is.
        </p>
      </header>

      <ul className='border-border mt-6 border-t'>
        {rejections.map(({ spec, persona, job }) => (
          <li
            key={`${persona}-${spec.name}`}
            className='border-border grid gap-x-6 gap-y-1 border-b px-4 py-3.5 sm:grid-cols-[11rem_1fr] sm:px-5'
          >
            <div className='min-w-0'>
              <p className='truncate font-mono text-xs font-medium'>{spec.name}</p>
              <p className='text-muted-foreground/80 font-mono text-[10px] tracking-[0.1em] uppercase'>
                {personaName(personas, persona)}
              </p>
            </div>
            <div className='min-w-0'>
              <p className='text-muted-foreground text-xs leading-5 text-pretty'>
                <span className='text-foreground/80'>{spec.job}</span> —{' '}
                <span className='italic'>{spec.rationale}</span>
              </p>
              <span className='sr-only'>For the job: {job}</span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
