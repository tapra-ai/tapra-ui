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
    dependencies: ['lucide-react'],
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
    dependencies: ['lucide-react'],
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
      'input',
      'button',
      dep('voice-button'),
      dep('use-stable-callback'),
      dep('use-audio-analyser')
    ]
  },
  response: {
    type: 'registry:ui',
    files: [UI('response')],
    dependencies: ['streamdown'],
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
  'emotion-tag-editor': {
    type: 'registry:ui',
    files: [UI('emotion-tag-editor')],
    dependencies: [],
    registryDependencies: [dep('voice-core'), 'badge']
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
      dep('conversation'),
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
