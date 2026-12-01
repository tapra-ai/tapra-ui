import Link from 'next/link';
import { ArrowRight } from 'lucide-react';

import type { Persona, PersonaJob } from '@/lib/personas';
import { jobStatus } from '@/lib/personas';
import { catalogEntry } from '@/lib/catalog';
import { StatusChip } from '@/components/personas/coverage-summary';

/**
 * One chip per covering component, linked to its docs page. Names resolve
 * through the catalog so the link text is the component's display name and
 * the audit's guarantee (documented items only) shows up as real links.
 */
function ComponentLinks({ job }: { job: PersonaJob }) {
  const coverage = job.coverage;
  if (!coverage) return null;
  return (
    <div className='flex flex-wrap items-center gap-1.5'>
      {coverage.components.map((name) => (
        <Link
          key={name}
          href={`/${name}`}
          className='border-border bg-card hover:border-line-strong hover:bg-accent/50 rounded-none border px-2 py-0.5 font-mono text-[11px] transition-colors'
        >
          {catalogEntry(name)?.name ?? name}
        </Link>
      ))}
      {coverage.demoSlug ? (
        <Link
          href={`/${coverage.demoSlug}`}
          className='group/demo text-primary hover:text-primary-hover inline-flex items-center px-1 py-0.5 text-[11px] font-medium transition-colors'
        >
          see it live
          <ArrowRight
            aria-hidden='true'
            className='ms-1 size-3 transition-transform duration-150 group-hover/demo:translate-x-0.5'
          />
        </Link>
      ) : null}
    </div>
  );
}

/**
 * One job row: the job in the persona's product language, then the verdict.
 * Covered rows end in component links; gap rows point at the filed spec in
 * the index; rejected rows say why in one muted line.
 */
function JobRow({ job, index }: { job: PersonaJob; index: number }) {
  const status = jobStatus(job);
  return (
    <li className='border-border grid gap-x-6 border-t px-4 py-4 sm:grid-cols-[2.5rem_1fr] sm:px-5'>
      <p
        aria-hidden='true'
        className='text-muted-foreground/60 hidden pt-0.5 font-mono text-[10px] tracking-[0.14em] sm:block'
      >
        {String(index + 1).padStart(2, '0')}
      </p>
      <div className='min-w-0 space-y-2.5'>
        <div className='flex flex-wrap items-baseline gap-x-3 gap-y-1.5'>
          <StatusChip status={status} />
          <p className='min-w-0 flex-1 text-sm leading-6 text-balance'>{job.job}</p>
        </div>

        {job.coverage ? (
          <div className='space-y-2'>
            <ComponentLinks job={job} />
            {job.coverage.note ? (
              <p className='text-muted-foreground text-xs leading-5'>{job.coverage.note}</p>
            ) : null}
          </div>
        ) : null}

        {job.gap ? (
          <p className='text-muted-foreground text-xs leading-5'>
            <span className='text-foreground font-mono text-[11px]'>{job.gap.name}</span>
            {' — '}
            {job.gap.job}{' '}
            <a
              href={`#gap-${job.gap.name}`}
              className='text-primary hover:text-primary-hover font-medium transition-colors'
            >
              spec below
            </a>
            {' · '}
            <span className='font-mono text-[10px] tracking-[0.1em]'>{job.gap.priority}</span>
          </p>
        ) : null}

        {job.rejected ? (
          <p className='text-muted-foreground/90 text-xs leading-5 text-pretty italic'>
            {job.rejected.rationale}
          </p>
        ) : null}
      </div>
    </li>
  );
}

/**
 * One persona: serif name, mono epithet, context in prose, then the jobs as
 * a hairline ledger. The per-persona count line is derived with the same
 * helpers as the page header — no hand-written numbers anywhere.
 */
export function PersonaSection({ persona, index }: { persona: Persona; index: number }) {
  const covered = persona.jobs.filter((job) => jobStatus(job) === 'covered').length;
  const gaps = persona.jobs.filter((job) => jobStatus(job) === 'gap').length;
  const rejected = persona.jobs.length - covered - gaps;

  return (
    <section id={persona.id} aria-label={persona.name} className='scroll-mt-16'>
      <header className='space-y-2'>
        <p className='text-muted-foreground font-mono text-[10px] tracking-[0.16em] uppercase'>
          {String(index + 1).padStart(2, '0')} — {persona.epithet}
        </p>
        <div className='flex flex-wrap items-baseline gap-x-4 gap-y-1'>
          <h2 className='font-display text-2xl font-semibold tracking-tight text-balance'>
            {persona.name}
          </h2>
          <p className='text-muted-foreground font-mono text-[10px] tracking-[0.12em] uppercase'>
            {covered} covered · {gaps} gap{gaps === 1 ? '' : 's'} · {rejected} rejected
          </p>
        </div>
        <p className='text-muted-foreground max-w-2xl text-sm leading-6'>{persona.context}</p>
      </header>

      <ul className='border-border mt-5 border-y'>
        {persona.jobs.map((job, jobIndex) => (
          <JobRow key={job.id} job={job} index={jobIndex} />
        ))}
      </ul>
    </section>
  );
}
