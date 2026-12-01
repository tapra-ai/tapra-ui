/**
 * The demo manifest: component slug → lazily-imported example module.
 *
 * Every entry is a `next/dynamic` boundary, one per example module. This is
 * the splitting contract of the docs app:
 *
 * - A component page ships ONLY its own demos. Before this manifest went
 *   dynamic, the static module graph merged every example module (and with
 *   them streamdown, shiki, every shipped component) into shared chunks that
 *   Turbopack hoisted app-wide: 429 KiB of initial JS on every route,
 *   including routes that render zero demos.
 * - SSR stays ON (the default): dynamic chunks are preloaded and rendered
 *   on the server for the page that mounts them, so demos paint with the
 *   initial HTML exactly as before — no pop-in, no layout shift. The split
 *   changes WHO pays for the bytes, not WHEN they render.
 * - The `import()` must sit syntactically inside `dynamic()` with the exact
 *   specifier spelled out: that is how Next matches chunks to the dynamic
 *   call for preloading. Never rewrite this map as a runtime lookup.
 *
 * The wrapper component is created inside the `.then()` so `demoMeta` and
 * the demo ordering travel WITH the module they describe — the manifest
 * duplicates nothing and cannot drift.
 *
 * Example modules live outside the shipped registry — they are docs-only
 * and must never be referenced by registry source.
 */
import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';

import { PreviewFrame } from '@/components/preview-frame';

interface DemoMetaEntry {
  id: string;
  title: string;
  component: string;
}

type ExampleModule = Record<string, unknown> & { demoMeta: DemoMetaEntry[] };

/**
 * Build the sections component for one loaded example module: every demo in
 * `demoMeta` order, titled, inside its PreviewFrame. Created once per module
 * load — the identity is stable for the lifetime of the dynamic component.
 */
function sectionsForModule(exampleModule: ExampleModule): ComponentType {
  const demos = exampleModule.demoMeta
    .map((meta) => ({
      id: meta.id,
      title: meta.title,
      Component: exampleModule[meta.component] as ComponentType | undefined
    }))
    .filter(
      (demo): demo is { id: string; title: string; Component: ComponentType } =>
        typeof demo.Component === 'function'
    );

  function ExampleModuleSections() {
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
  ExampleModuleSections.displayName = 'ExampleModuleSections';
  return ExampleModuleSections;
}

const MODULES: Record<string, ComponentType> = {
  waveform: dynamic(() =>
    import('@/registry/examples/waveform').then((mod) => sectionsForModule(mod))
  ),
  'live-waveform': dynamic(() =>
    import('@/registry/examples/live-waveform').then((mod) => sectionsForModule(mod))
  ),
  'bar-visualizer': dynamic(() =>
    import('@/registry/examples/bar-visualizer').then((mod) => sectionsForModule(mod))
  ),
  matrix: dynamic(() => import('@/registry/examples/matrix').then((mod) => sectionsForModule(mod))),
  orb: dynamic(() => import('@/registry/examples/orb').then((mod) => sectionsForModule(mod))),
  'scrub-bar': dynamic(() =>
    import('@/registry/examples/scrub-bar').then((mod) => sectionsForModule(mod))
  ),
  'audio-player': dynamic(() =>
    import('@/registry/examples/audio-player').then((mod) => sectionsForModule(mod))
  ),
  'transcript-viewer': dynamic(() =>
    import('@/registry/examples/transcript-viewer').then((mod) => sectionsForModule(mod))
  ),
  'subtitles-preview': dynamic(() =>
    import('@/registry/examples/subtitles-preview').then((mod) => sectionsForModule(mod))
  ),
  'arabizi-flip': dynamic(() =>
    import('@/registry/examples/arabizi-flip').then((mod) => sectionsForModule(mod))
  ),
  'emotion-tag-editor': dynamic(() =>
    import('@/registry/examples/emotion-tag-editor').then((mod) => sectionsForModule(mod))
  ),
  'voice-call': dynamic(() =>
    import('@/registry/examples/voice-call').then((mod) => sectionsForModule(mod))
  ),
  message: dynamic(() =>
    import('@/registry/examples/message').then((mod) => sectionsForModule(mod))
  ),
  conversation: dynamic(() =>
    import('@/registry/examples/conversation').then((mod) => sectionsForModule(mod))
  ),
  'conversation-bar': dynamic(() =>
    import('@/registry/examples/conversation-bar').then((mod) => sectionsForModule(mod))
  ),
  'shimmering-text': dynamic(() =>
    import('@/registry/examples/shimmering-text').then((mod) => sectionsForModule(mod))
  ),
  'voice-button': dynamic(() =>
    import('@/registry/examples/voice-button').then((mod) => sectionsForModule(mod))
  ),
  response: dynamic(() =>
    import('@/registry/examples/response').then((mod) => sectionsForModule(mod))
  ),
  'speech-input': dynamic(() =>
    import('@/registry/examples/speech-input').then((mod) => sectionsForModule(mod))
  ),
  'mic-selector': dynamic(() =>
    import('@/registry/examples/mic-selector').then((mod) => sectionsForModule(mod))
  ),
  'voice-picker': dynamic(() =>
    import('@/registry/examples/voice-picker').then((mod) => sectionsForModule(mod))
  ),
  'voice-note-bubble': dynamic(() =>
    import('@/registry/examples/voice-note-bubble').then((mod) => sectionsForModule(mod))
  ),
  'voice-note-recorder': dynamic(() =>
    import('@/registry/examples/voice-note-recorder').then((mod) => sectionsForModule(mod))
  ),
  'stream-announcer': dynamic(() =>
    import('@/registry/examples/stream-announcer').then((mod) => sectionsForModule(mod))
  ),
  'voice-theme-tokens': dynamic(() =>
    import('@/registry/examples/voice-theme-tokens').then((mod) => sectionsForModule(mod))
  )
};

/**
 * The lazy sections component for one slug, or null when the catalog entry
 * carries no demos (foundations: voice-core, use-audio-analyser). The import
 * fires only when the component actually renders — a page without demos
 * never pays for the manifest's chunk references.
 */
export function demoSectionsFor(slug: string): ComponentType | null {
  return MODULES[slug] ?? null;
}
