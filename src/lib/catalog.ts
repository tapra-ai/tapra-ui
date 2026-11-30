/**
 * The component catalog: metadata driving the docs sidebar, the per-component
 * pages and the registry build. One entry per shippable registry item.
 * `tier` marks parity with ElevenLabs UI (parity) or Tapra-only additions (beyond).
 */
export interface CatalogEntry {
  slug: string;
  name: string;
  tier: 'foundation' | 'parity' | 'beyond';
  kind: 'lib' | 'hook' | 'component' | 'block';
  tagline: string;
  description: string;
  dependencies?: string[];
  registryDependencies?: string[];
}

export const CATALOG: CatalogEntry[] = [
  {
    slug: 'voice-core',
    name: 'Voice Core',
    tier: 'foundation',
    kind: 'lib',
    tagline: 'Bidi, timing and scrub math every component shares',
    description:
      'Pure logic the interactive components are built on: Unicode-bidi resolution for code-switched text (Arabic/French/English in one line), direction-aware transcript grouping, word-timing helpers, scrub physics math and formatters. Everything here is pure and unit-tested without a browser.'
  },
  {
    slug: 'use-audio-analyser',
    name: 'useAudioAnalyser',
    tier: 'foundation',
    kind: 'hook',
    tagline: 'One imperative audio-input contract for every visualizer',
    description:
      'Single hook that owns the WebAudio graph: microphone or media element in, frequency/time-domain data out, written into refs at rAF rate — never through React state. Every visual component consumes the same contract, so a waveform, an orb and a bar visualizer can share one analyser.'
  },
  {
    slug: 'waveform',
    name: 'Waveform',
    tier: 'parity',
    kind: 'component',
    tagline: 'Static and animated audio waveform, canvas-rendered',
    description:
      'Canvas waveform for pre-computed peaks or live data. DPR-aware, resize-observed, edge-faded, clickable. Renders thousands of bars without touching React per frame.'
  },
  {
    slug: 'live-waveform',
    name: 'Live Waveform',
    tier: 'parity',
    kind: 'component',
    tagline: 'Real-time microphone waveform with a scrolling history',
    description:
      'Scrolling live waveform driven by useAudioAnalyser. History scrolls right-to-left in every locale — time is a physical quantity. Multiple rendering modes (bars, line, mirror), smoothing controls, all colors token-driven.',
    registryDependencies: ['voice-core', 'use-audio-analyser']
  },
  {
    slug: 'bar-visualizer',
    name: 'Bar Visualizer',
    tier: 'parity',
    kind: 'component',
    tagline: 'Frequency-bar audio visualizer, static or live',
    description:
      'Classic spectrum-bar visualizer. Accepts a frequency data array (static) or a live analyser binding. Bar count adapts to width; peaks decay physics included.',
    registryDependencies: ['voice-core', 'use-audio-analyser']
  },
  {
    slug: 'matrix',
    name: 'Matrix',
    tier: 'parity',
    kind: 'component',
    tagline: 'Dot-matrix audio-reactive visual',
    description:
      'Grid of dots whose intensity follows audio energy per band — a compact alternative visualization for voice agents.',
    registryDependencies: ['use-audio-analyser']
  },
  {
    slug: 'orb',
    name: 'Orb',
    tier: 'parity',
    kind: 'component',
    tagline: 'The voice-agent presence: reactive sphere with agent states',
    description:
      'The ambient heart of a voice UI. A layered gradient orb that idles with a slow breath, ripples when the agent talks, sharpens when the user talks. States: idle, connecting, listening, thinking, speaking, error. Colors via --orb-color-a/b or props; volume input prop-driven or analyser-driven. No WebGL — pure canvas 2D, so it runs everywhere.',
    registryDependencies: ['use-audio-analyser']
  },
  {
    slug: 'audio-player',
    name: 'Audio Player',
    tier: 'parity',
    kind: 'component',
    tagline: 'Composable audio player with waveform scrubbing',
    description:
      'Compound-component audio player: provider + play/pause, time display, waveform scrubber, volume, speed, download. Zero-render scrubbing, keyboard transport, media time always left-to-right. Compose only the parts you need.',
    registryDependencies: ['voice-core', 'waveform']
  },
  {
    slug: 'scrub-bar',
    name: 'Scrub Bar',
    tier: 'parity',
    kind: 'component',
    tagline: 'The zero-render draggable playhead slider',
    description:
      'The precision scrub control: pointer-capture dragging that writes straight to the DOM — no React renders mid-gesture, commit exactly once on release. Keyboard arrows step, Home/End jump. dir=ltr always: media time never mirrors.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'voice-button',
    name: 'Voice Button',
    tier: 'parity',
    kind: 'component',
    tagline: 'The push-to-talk button with a full state machine',
    description:
      'One button that carries the whole voice interaction: idle → connecting → listening → thinking → speaking, plus error and denied-mic states. Live level ring when recording. Every state is a data-attribute hook for styling.',
    registryDependencies: ['use-audio-analyser']
  },
  {
    slug: 'speech-input',
    name: 'Speech Input',
    tier: 'parity',
    kind: 'component',
    tagline: 'Text input with embedded dictation',
    description:
      'A text input with a microphone affordance: tap to dictate, live transcription streaming into the field, bidi-aware. Provider-agnostic: wire any streaming transcription source through one callback prop.'
  },
  {
    slug: 'mic-selector',
    name: 'Mic Selector',
    tier: 'parity',
    kind: 'component',
    tagline: 'Microphone picker with live level metering',
    description:
      'Enumerate input devices, pick one, watch its level live. Handles the browser permission dance with explicit states — prompt, granted, denied — and hot device changes.',
    registryDependencies: ['use-audio-analyser']
  },
  {
    slug: 'voice-picker',
    name: 'Voice Picker',
    tier: 'parity',
    kind: 'component',
    tagline: 'Voice gallery with audition playback',
    description:
      'Grid or list of TTS voices with play-to-audition, gender/language badges and selection state. Data-driven: pass any voice catalog.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'message',
    name: 'Message',
    tier: 'parity',
    kind: 'component',
    tagline: 'Chat message primitives, user/agent aligned, bidi-correct',
    description:
      'Composable message bubble: avatar, content, actions. User and agent surfaces come from the --voice-user/--voice-agent semantic tokens. Text direction resolves per message with dir=auto — a Derja message and a French message can share one thread, each correctly aligned.'
  },
  {
    slug: 'conversation',
    name: 'Conversation',
    tier: 'parity',
    kind: 'component',
    tagline: 'The streaming chat container with stick-to-bottom',
    description:
      'Scrolling conversation surface with smart follow: sticks to the bottom while streaming, releases when the user scrolls up, offers a jump-back pill. aria-live polite announcements for new messages.',
    registryDependencies: ['message']
  },
  {
    slug: 'conversation-bar',
    name: 'Conversation Bar',
    tier: 'parity',
    kind: 'component',
    tagline: 'The voice-first input bar: type, talk, interrupt',
    description:
      'Composer for multimodal agents: text input, voice button, send, and an interrupt control while the agent talks. Compact and full widths.',
    registryDependencies: ['voice-button']
  },
  {
    slug: 'response',
    name: 'Response',
    tier: 'parity',
    kind: 'component',
    tagline: 'Streaming markdown renderer with bidi-correct flow',
    description:
      'Markdown streaming surface for agent text: incremental, memoized per block, with dir=auto on every block so mixed-script replies shape correctly. Code blocks, lists, tables.'
  },
  {
    slug: 'shimmering-text',
    name: 'Shimmering Text',
    tier: 'parity',
    kind: 'component',
    tagline: 'The thinking indicator: light passing through text',
    description:
      'A shimmer sweep across text while the agent thinks. CSS-only, gradient-mask based, honors prefers-reduced-motion, direction-aware sweep (right-to-left in RTL text).'
  },
  {
    slug: 'transcript-viewer',
    name: 'Transcript Viewer',
    tier: 'parity',
    kind: 'component',
    tagline: 'The crown jewel: word-timed interactive transcript, bidi-correct',
    description:
      'Word-timed transcript with playback follow, click-to-seek, speaker grouping, tentative-vs-final styling, and full Unicode-bidi correctness for code-switched Derja/French/English: mixed lines keep their order, punctuation never jumps to the wrong edge, playback paint never re-renders React. Nothing else on the internet does this.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'subtitles-preview',
    name: 'Subtitles Preview',
    tier: 'beyond',
    kind: 'component',
    tagline: 'Karaoke caption overlay for video and audio',
    description:
      'Caption preview surface: timed cues rendered over media with word-level karaoke highlighting, position controls, and research-backed line breaking for code-switched speech.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'arabizi-flip',
    name: 'Arabizi Flip',
    tier: 'beyond',
    kind: 'component',
    tagline: 'Arabizi ↔ Arabic script converter field',
    description:
      'The Tapra-only primitive: a two-panel converter between Arabizi (Latin-script Derja) and Arabic script, with automatic direction detection and correct mirroring per side.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'emotion-tag-editor',
    name: 'Emotion Tag Editor',
    tier: 'beyond',
    kind: 'component',
    tagline: 'TTS script editor with inline emotion tags',
    description:
      'Composer for expressive TTS scripts: insert [whisper], [happy], [sad] inline, see them chipified, strip them for billing-accurate character counts.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'voice-call',
    name: 'Voice Call',
    tier: 'beyond',
    kind: 'block',
    tagline: 'The full voice-agent surface: orb, transcript, controls',
    description:
      'A complete voice-agent panel composed from the library: orb presence, live transcript, conversation bar, call controls and elapsed timer. Provider-agnostic — wire any realtime agent backend through the useVoiceSession contract.',
    registryDependencies: ['orb', 'conversation', 'conversation-bar', 'voice-core']
  }
];

export function catalogEntry(slug: string): CatalogEntry | undefined {
  return CATALOG.find((entry) => entry.slug === slug);
}

export const TIERS: Array<{ id: CatalogEntry['tier']; label: string }> = [
  { id: 'foundation', label: 'Foundation' },
  { id: 'parity', label: 'Components' },
  { id: 'beyond', label: 'Beyond' }
];
