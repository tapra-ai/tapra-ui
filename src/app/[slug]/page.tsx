import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { catalogEntry, CATALOG } from '@/lib/catalog';
import { generateComponentPrompt } from '@/lib/copy-prompt';
import { registryFilesFor } from '@/lib/registry-source';
import { DemoSections } from '@/components/demo-sections';
import { CopyButton } from '@/components/copy-button';
import { CopyPromptButton } from '@/components/copy-prompt';

export function generateStaticParams() {
  return CATALOG.map((entry) => ({ slug: entry.slug }));
}

export async function generateMetadata({
  params
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const entry = catalogEntry(slug);
  if (!entry) return {};
  return { title: entry.name, description: entry.tagline };
}

export default async function ComponentPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const entry = catalogEntry(slug);
  if (!entry) notFound();

  const files = registryFilesFor(slug);
  const install = `npx shadcn@latest add https://ui.tapra.tn/r/${slug}.json`;
  const prompt = generateComponentPrompt(slug);

  return (
    <article className='mx-auto max-w-3xl space-y-10 pb-16'>
      <header className='space-y-3'>
        <div className='flex flex-wrap items-baseline gap-x-3 gap-y-1'>
          <h1 className='font-display text-3xl font-semibold tracking-tight'>{entry.name}</h1>
          {/* The kind chip is a micro-label, not a badge: caps mono at the
              optical step below body text, so it reads as metadata riding
              the title rather than a second headline. */}
          <span
            data-slot='docs-kind-chip'
            className='bg-muted text-muted-foreground rounded-full px-2 py-0.5 font-mono text-[10px] font-medium tracking-[0.12em] uppercase'
          >
            {entry.tier === 'parity' ? 'component' : entry.kind}
          </span>
        </div>
        <p dir='auto' className='text-muted-foreground text-lg text-pretty'>
          {entry.tagline}
        </p>
        <p dir='auto' className='text-muted-foreground text-sm leading-6 text-pretty'>
          {entry.description}
        </p>
      </header>

      <DemoSections slug={slug} />

      <section className='space-y-3'>
        <h2 className='text-sm font-semibold'>Installation</h2>
        <div className='border-border bg-muted flex items-center gap-2 rounded-lg border px-3 py-2.5'>
          <code dir='ltr' className='flex-1 overflow-x-auto font-mono text-xs whitespace-nowrap'>
            {install}
          </code>
          <CopyButton text={install} />
        </div>
        {/* The agent-first export: one paste carrying install + usage +
            props + theming + RTL truth for Claude Code, Cursor or Codex —
            generated from the shipped sources, so it can never drift. */}
        {prompt && (
          <div className='flex flex-wrap items-center gap-2.5'>
            <CopyPromptButton text={prompt.markdown} />
            <span className='text-muted-foreground text-xs leading-5'>
              For Claude Code, Cursor or Codex — install, usage, props and theming in one paste.
            </span>
          </div>
        )}
        <p className='text-muted-foreground text-xs leading-5'>
          Copy-paste, not a dependency: the source lands in your project and you own it.
          Dependencies are installed automatically; internal items chain through the same registry.
        </p>
        {entry.registryDependencies && entry.registryDependencies.length > 0 && (
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='text-muted-foreground text-xs'>Installs with:</span>
            {entry.registryDependencies.map((dep) => (
              <Link
                key={dep}
                href={`/${dep}`}
                data-slot='docs-dep-chip'
                className='border-border bg-card hover:border-line-strong hover:bg-accent/50 ease-chrome rounded-full border px-2 py-0.5 font-mono text-[11px] transition-colors duration-[var(--chrome-micro-dur)]'
              >
                {dep}
              </Link>
            ))}
          </div>
        )}
      </section>

      {files.length > 0 && (
        <section className='space-y-3'>
          <h2 className='text-sm font-semibold'>Source</h2>
          {files.map((file) => (
            <details key={file.target} className='group border-border rounded-lg border'>
              <summary className='text-muted-foreground hover:text-foreground ease-chrome flex cursor-pointer items-center gap-2 px-3 py-2 text-xs font-medium transition-colors duration-[var(--chrome-micro-dur)] select-none'>
                <span className='ease-chrome transition-transform duration-[var(--chrome-micro-dur)] group-open:rotate-90 rtl:-scale-x-100'>
                  ▸
                </span>
                <code dir='ltr'>{file.target}</code>
              </summary>
              <pre
                dir='ltr'
                className='border-border bg-muted/50 max-h-96 overflow-auto border-t p-3 font-mono text-[11px] leading-5'
              >
                {file.content}
              </pre>
            </details>
          ))}
        </section>
      )}
    </article>
  );
}
