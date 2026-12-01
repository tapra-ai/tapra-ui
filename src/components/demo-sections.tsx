'use client';

import { demoSectionsFor } from '@/lib/demos';

/**
 * The demo sections of a component page. Each slug resolves to one
 * next/dynamic component that renders the whole example module's sections
 * (titles + PreviewFrames) in the module's own demoMeta order. Dynamic per
 * module: the page ships only its own demos, SSR'd — see lib/demos.ts.
 *
 * The composition layer below is scoped to the demo block and structural
 * only: spacing rhythm between demos, the ordinal + label treatment, and
 * the hairline that ties a label to the frame under it. Example internals
 * and the preview frame itself are untouched — this is the binding,
 * not the pages.
 */
export function DemoSections({ slug }: { slug: string }) {
  const Sections = demoSectionsFor(slug);
  if (!Sections) return null;
  return (
    <div data-slot='demo-sections'>
      <Sections />
      <style>{`
        /* The demo block as an editorial series: demos separated by air,
           never by rules — the frame is the only container on the page. */
        [data-slot='demo-sections'] { counter-reset: demo; }
        [data-slot='demo-sections'] > section {
          margin-top: 2.75rem;
        }
        [data-slot='demo-sections'] > section:first-child { margin-top: 0; }
        [data-slot='demo-sections'] > section > h2 {
          /* The label row: ordinal (the demo's index in the series — sequence
             is wayfinding information, not decoration), the title in quiet
             mono-uppercase, and a hairline filling the remaining width so the
             label visually binds to the full-width frame beneath it. space-y
             on the section is cancelled here: the 0.875rem below is the one
             gap the pair gets. */
          counter-increment: demo;
          display: flex;
          align-items: center;
          gap: 0.75rem;
          margin-bottom: 0;
          font-family: var(--font-mono);
          font-size: 11px;
          font-weight: 500;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--ink-2);
          scroll-margin-top: 4rem;
        }
        [data-slot='demo-sections'] > section > h2::before {
          content: counter(demo, decimal-leading-zero);
          font-size: 10px;
          font-weight: 400;
          letter-spacing: 0.12em;
          color: var(--muted-foreground);
        }
        [data-slot='demo-sections'] > section > h2::after {
          content: '';
          flex: 1;
          height: 1px;
          background: var(--border);
        }
        /* The frame follows its label closely — the pair reads as one unit
           before the next gap of air. */
        [data-slot='demo-sections'] > section > [data-slot='preview-frame'] {
          margin-top: 0.875rem;
        }
      `}</style>
    </div>
  );
}
