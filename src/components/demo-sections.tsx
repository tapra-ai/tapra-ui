'use client';

import { demosFor } from '@/lib/demos';
import { PreviewFrame } from '@/components/preview-frame';

/**
 * The demo sections of a component page. Client-side because example modules
 * are client components: their non-component exports (demoMeta) do not cross
 * the RSC boundary as values.
 */
export function DemoSections({ slug }: { slug: string }) {
  const demos = demosFor(slug);
  if (!demos.length) return null;
  return (
    <>
      {demos.map((demo) => (
        <section key={demo.id} className='space-y-3'>
          <h2 className='text-sm font-semibold'>{demo.title}</h2>
          <PreviewFrame>
            <demo.Component />
          </PreviewFrame>
        </section>
      ))}
    </>
  );
}
