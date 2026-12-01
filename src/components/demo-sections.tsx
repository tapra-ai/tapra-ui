'use client';

import { demoSectionsFor } from '@/lib/demos';

/**
 * The demo sections of a component page. Each slug resolves to one
 * next/dynamic component that renders the whole example module's sections
 * (titles + PreviewFrames) in the module's own demoMeta order. Dynamic per
 * module: the page ships only its own demos, SSR'd — see lib/demos.ts.
 */
export function DemoSections({ slug }: { slug: string }) {
  const Sections = demoSectionsFor(slug);
  if (!Sections) return null;
  return <Sections />;
}
