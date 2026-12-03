/**
 * The registry build manifest: which source files make each distributable
 * item, what it depends on, and where files land in the consumer's project.
 *
 * Import fidelity is structural: files install onto the exact alias paths
 * they are authored at (`@/components/ui/x` → `components/ui/x`), so shipped
 * code is byte-identical to what the docs app renders — the demo IS the
 * artifact, and no import rewriting can ever drift.
 *
 * Two kinds of registryDependencies:
 * - bare names ('button') resolve against the consumer's own base registry:
 *   users compose Tapra UI onto THEIR shadcn primitives, already themed.
 * - absolute URLs (this registry's items) chain Tapra items together. The
 *   base URL is REGISTRY_BASE_URL at build time, default production.
 */

export const REGISTRY_NAMESPACE = 'tapra-ui';

const UI = (name) => ({
  path: `src/components/ui/${name}.tsx`,
  target: `components/ui/${name}.tsx`,
  type: 'registry:ui'
});
const LIB = (name) => ({
  path: `src/lib/${name}.ts`,
  target: `lib/${name}.ts`,
  type: 'registry:lib'
});
const HOOK = (name) => ({
  path: `src/hooks/${name}.ts`,
  target: `hooks/${name}.ts`,
  type: 'registry:hook'
});

/** '@tapra-ui/x' in item definitions → absolute URL at build time. */
const dep = (name) => `@tapra-ui/${name}`;

/**
 * Items keyed by slug. `hidden` items ship in the registry but get no docs
 * page (internal building blocks).
 */
export const REGISTRY_ITEMS = {
  'voice-theme-tokens': {
    type: 'registry:theme',
    title: 'Voice Theme Tokens',
    description:
      'The semantic voice token layer as installable globals: --voice-user/--voice-agent bubble lanes, ring/read/accent surfaces, the transcript honesty palette and orb colors. Pure aliases over the consumer’s own shadcn tokens — nothing is hard-coded, so the layer re-themes itself when the base theme changes. The only sanctioned global-write surface in the registry; every component also works without it through use-site fallbacks.',
    docs: 'These tokens are OPTIONAL. Every tapra-ui component reads them through use-site fallbacks (var(--voice-user, var(--primary))) and renders correctly without this item. Install it when you want one place to re-theme every voice surface at once — or copy the variables and re-point them at your brand tokens.',
    files: [],
    dependencies: [],
    registryDependencies: [],
    // The payload splits across two schema fields because the CLI transforms
    // them differently — verified against @shadcn/registry@0.2.2:
    //
    // - cssVars.light/dark is USELESS for an alias layer: the CLI's
    //   update-theme plugin auto-derives @theme entries per light key, and
    //   any non-color value (which aliases are, by definition) degenerates
    //   into broken var(----x) self-references. So light/dark stays empty.
    // - cssVars.theme writes verbatim into the consumer's @theme block —
    //   exactly right for the utility registrations.
    // - css.@layer base is verbatim rule injection — exactly right for the
    //   semantic layer itself, and layered so the consumer's own unlayered
    //   variables always win over the item's defaults.
    //
    // The semantic values are aliases only — no dark section needed: every
    // value references the consumer's own tokens, which already carry their
    // light/dark pairing. They mirror each component's documented fallback
    // chain EXACTLY, so installing this item changes nothing visually until
    // the consumer re-points a token — installation is a no-op by design.
    // (--orb-color-a/b included: the component's un-themed chain already
    // resolves --primary/--chart-2 before its neutral hard floor, which is
    // exactly what these aliases restate — installation stays a visual no-op.)
    cssVars: {
      theme: {
        // Utility registration: bg-voice-user, text-voice-agent-foreground …
        // become real Tailwind utilities for consumers building custom chrome.
        '--color-voice-user': 'var(--voice-user)',
        '--color-voice-user-foreground': 'var(--voice-user-foreground)',
        '--color-voice-agent': 'var(--voice-agent)',
        '--color-voice-agent-foreground': 'var(--voice-agent-foreground)',
        '--color-voice-ring': 'var(--voice-ring)',
        '--color-voice-read': 'var(--voice-read)',
        '--color-voice-accent': 'var(--voice-accent)',
        '--color-voice-accent-foreground': 'var(--voice-accent-foreground)',
        '--color-transcript-active': 'var(--transcript-active)',
        '--color-transcript-tentative': 'var(--transcript-tentative)',
        '--color-transcript-match': 'var(--transcript-match)',
        '--color-transcript-corrected': 'var(--transcript-corrected)',
        '--color-transcript-confidence-low': 'var(--transcript-confidence-low)',
        '--color-transcript-speaker-1': 'var(--transcript-speaker-1)',
        '--color-transcript-speaker-2': 'var(--transcript-speaker-2)',
        '--color-transcript-speaker-3': 'var(--transcript-speaker-3)',
        '--color-transcript-speaker-4': 'var(--transcript-speaker-4)',
        '--color-transcript-speaker-5': 'var(--transcript-speaker-5)'
        // No orb utilities by design: orb colors are canvas-resolved inputs,
        // not CSS surfaces — a bg-orb-color-a utility would paint a meaning
        // the token does not have.
      }
    },
    css: {
      '@layer base': {
        ':root': {
          '--voice-user': 'var(--primary)',
          '--voice-user-foreground': 'var(--primary-foreground)',
          '--voice-agent': 'var(--muted)',
          '--voice-agent-foreground': 'var(--foreground)',
          '--voice-ring': 'var(--primary)',
          '--voice-read': 'var(--primary)',
          '--voice-accent': 'var(--primary)',
          '--voice-accent-foreground': 'var(--primary-foreground)',
          '--transcript-active': 'var(--primary)',
          '--transcript-tentative': 'var(--muted-foreground)',
          // These two chain through --transcript-active because that IS the
          // component fallback chain: match/corrected default to the active
          // color, which itself defaults to primary. Mirroring the chain
          // keeps installation a visual no-op; pointing them at chart colors
          // (the earlier mistake) silently re-tinted every transcript.
          '--transcript-match': 'var(--transcript-active)',
          '--transcript-corrected': 'var(--transcript-active)',
          // Mirrors the component chain: --warning when the consumer's theme
          // has one, --destructive otherwise.
          '--transcript-confidence-low': 'var(--warning, var(--destructive))',
          '--transcript-speaker-1': 'var(--chart-1, var(--muted-foreground))',
          '--transcript-speaker-2': 'var(--chart-2, var(--muted-foreground))',
          '--transcript-speaker-3': 'var(--chart-3, var(--muted-foreground))',
          '--transcript-speaker-4': 'var(--chart-4, var(--muted-foreground))',
          '--transcript-speaker-5': 'var(--chart-5, var(--muted-foreground))',
          '--orb-color-a': 'var(--primary)',
          '--orb-color-b': 'var(--chart-2, #2a9d8f)'
        }
      }
    }
  },
  'voice-core': {
    type: 'registry:lib',
    files: [LIB('voice-core')],
    dependencies: [],
    registryDependencies: []
  },
  'use-stable-callback': {
    type: 'registry:hook',
    hidden: true,
    files: [HOOK('use-stable-callback')],
    dependencies: [],
    registryDependencies: []
  },
  'use-audio-analyser': {
    type: 'registry:hook',
    files: [HOOK('use-audio-analyser')],
    dependencies: [],
    registryDependencies: []
  },
  waveform: {
    type: 'registry:ui',
    files: [UI('waveform')],
    dependencies: [],
    registryDependencies: [dep('voice-core')]
  },
  'live-waveform': {
    type: 'registry:ui',
    files: [UI('live-waveform')],
    dependencies: [],
    registryDependencies: [dep('voice-core'), dep('use-audio-analyser')]
  },
  'bar-visualizer': {
    type: 'registry:ui',
    files: [UI('bar-visualizer')],
    dependencies: [],
    registryDependencies: [dep('voice-core'), dep('use-audio-analyser'), dep('live-waveform')]
  },
  matrix: {
    type: 'registry:ui',
    files: [UI('matrix')],
    dependencies: [],
    registryDependencies: [dep('voice-core'), dep('live-waveform')]
  },
  orb: {
    type: 'registry:ui',
    files: [UI('orb')],
    dependencies: [],
    registryDependencies: [dep('voice-core'), dep('use-audio-analyser'), dep('live-waveform')]
  },
  'scrub-bar': {
    type: 'registry:ui',
    files: [UI('scrub-bar')],
    dependencies: [],
    registryDependencies: [dep('voice-core'), dep('use-stable-callback')]
  },
  'audio-player': {
    type: 'registry:ui',
    files: [UI('audio-player')],
    dependencies: ['lucide-react', '@base-ui/react'],
    registryDependencies: [
      dep('voice-core'),
      dep('use-stable-callback'),
      dep('scrub-bar'),
      dep('waveform')
    ]
  },
  'voice-button': {
    type: 'registry:ui',
    files: [UI('voice-button')],
    dependencies: ['lucide-react'],
    registryDependencies: [
      'button',
      dep('use-audio-analyser'),
      dep('live-waveform'),
      dep('voice-core')
    ]
  },
  'speech-input': {
    type: 'registry:ui',
    files: [UI('speech-input')],
    dependencies: ['lucide-react'],
    registryDependencies: [
      'input',
      dep('use-audio-analyser'),
      dep('use-stable-callback'),
      dep('voice-core')
    ]
  },
  'mic-selector': {
    type: 'registry:ui',
    files: [UI('mic-selector')],
    dependencies: ['lucide-react', '@base-ui/react'],
    registryDependencies: [
      'select',
      dep('use-audio-analyser'),
      dep('use-stable-callback'),
      dep('voice-core')
    ]
  },
  'voice-picker': {
    type: 'registry:ui',
    files: [UI('voice-picker')],
    dependencies: ['lucide-react'],
    registryDependencies: [dep('use-stable-callback')]
  },
  message: {
    type: 'registry:ui',
    files: [UI('message')],
    dependencies: ['lucide-react'],
    registryDependencies: ['avatar', 'button']
  },
  conversation: {
    type: 'registry:ui',
    files: [UI('conversation')],
    dependencies: ['lucide-react'],
    registryDependencies: ['button', dep('use-stable-callback')]
  },
  'conversation-bar': {
    type: 'registry:ui',
    files: [UI('conversation-bar')],
    dependencies: ['lucide-react'],
    registryDependencies: [
      'button',
      dep('voice-button'),
      dep('voice-core'),
      dep('use-audio-analyser')
    ]
  },
  response: {
    type: 'registry:ui',
    files: [UI('response')],
    dependencies: ['streamdown', '@streamdown/code'],
    registryDependencies: []
  },
  'shimmering-text': {
    type: 'registry:ui',
    files: [UI('shimmering-text')],
    dependencies: [],
    registryDependencies: [dep('voice-core')]
  },
  'transcript-viewer': {
    type: 'registry:ui',
    files: [UI('transcript-viewer')],
    dependencies: ['lucide-react'],
    registryDependencies: [dep('voice-core'), dep('use-stable-callback')]
  },
  'subtitles-preview': {
    type: 'registry:ui',
    files: [UI('subtitles-preview')],
    dependencies: [],
    registryDependencies: [dep('voice-core'), dep('use-stable-callback')]
  },
  'arabizi-flip': {
    type: 'registry:ui',
    files: [UI('arabizi-flip')],
    dependencies: ['lucide-react'],
    registryDependencies: [dep('voice-core'), 'button', dep('use-stable-callback')]
  },
  'voice-note-bubble': {
    type: 'registry:ui',
    files: [UI('voice-note-bubble')],
    dependencies: ['lucide-react'],
    registryDependencies: [dep('voice-core'), dep('waveform'), dep('use-stable-callback')]
  },
  'voice-note-recorder': {
    type: 'registry:ui',
    files: [UI('voice-note-recorder')],
    dependencies: ['lucide-react'],
    registryDependencies: [
      'button',
      dep('voice-core'),
      dep('live-waveform'),
      dep('use-audio-analyser'),
      dep('use-stable-callback')
    ]
  },
  'stream-announcer': {
    type: 'registry:ui',
    files: [UI('stream-announcer')],
    dependencies: [],
    registryDependencies: [dep('voice-core')]
  },
  'emotion-tag-editor': {
    type: 'registry:ui',
    files: [UI('emotion-tag-editor')],
    dependencies: ['@base-ui/react', 'lucide-react'],
    registryDependencies: [dep('voice-core')]
  },
  'voice-call': {
    type: 'registry:block',
    files: [
      {
        path: 'src/blocks/voice-call/voice-call.tsx',
        target: 'components/voice-call.tsx',
        type: 'registry:block'
      }
    ],
    dependencies: ['lucide-react'],
    registryDependencies: [
      dep('orb'),
      dep('conversation-bar'),
      dep('transcript-viewer'),
      dep('voice-core'),
      dep('use-audio-analyser'),
      'button'
    ]
  }
};

/**
 * Resolve the dependency list for one item: '@tapra-ui/x' entries become
 * absolute registry URLs, everything else stays bare.
 */
export function resolveRegistryDependencies(slug, baseUrl) {
  const item = REGISTRY_ITEMS[slug];
  if (!item) throw new Error(`Unknown registry item: ${slug}`);
  const base = baseUrl.replace(/\/$/, '');
  return item.registryDependencies.map((entry) =>
    entry.startsWith('@tapra-ui/') ? `${base}/r/${entry.slice('@tapra-ui/'.length)}.json` : entry
  );
}
