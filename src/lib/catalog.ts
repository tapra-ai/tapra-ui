/**
 * The component catalog: metadata driving the docs sidebar, the per-component
 * pages and the registry build. One entry per shippable registry item.
 * `tier` marks parity with ElevenLabs UI (parity) or Tapra-only additions (beyond).
 */
export interface CatalogEntry {
  slug: string;
  name: string;
  tier: 'foundation' | 'parity' | 'beyond';
  kind: 'lib' | 'hook' | 'component' | 'block' | 'theme';
  tagline: string;
  description: string;
  dependencies?: string[];
  registryDependencies?: string[];
}

export const CATALOG: CatalogEntry[] = [
  {
    slug: 'voice-theme-tokens',
    name: 'Voice Theme Tokens',
    tier: 'foundation',
    kind: 'theme',
    tagline: 'The semantic voice layer, installable as globals',
    description:
      'The optional global token layer the design contract sanctions: --voice-user/--voice-agent bubble lanes, ring/read/accent surfaces, the transcript honesty palette, speaker lanes and orb colors — pure aliases over your own shadcn tokens, registered as Tailwind utilities too. Components read every token through use-site fallbacks and work without this item; install it when you want one place to re-theme every voice surface at once.'
  },
  {
    slug: 'voice-core',
    name: 'Voice Core',
    tier: 'foundation',
    kind: 'lib',
    tagline: 'Bidi, timing and scrub math every component shares',
    description:
      'Pure logic the interactive components are built on: Unicode-bidi resolution for code-switched text (Arabic/French/English in one line), speaker-turn grouping and sentence-aware transcript splitting, media-time formatters, physical scrub math, the envelope-physics followers every canvas instrument shares, streaming sentence segmentation, and honest Arabizi conversion. Everything here is pure and unit-tested without a browser.'
  },
  {
    slug: 'use-audio-analyser',
    name: 'useAudioAnalyser',
    tier: 'foundation',
    kind: 'hook',
    tagline: 'One imperative audio-input contract for every visualizer',
    description:
      'Three hooks, one binding contract: useStreamAnalyser owns the WebAudio graph for any MediaStream, useElementAnalyser adapts a media element (track timing included), useMicrophoneStream captures the mic with correct cancellation. Frequency and time-domain data land in caller buffers at rAF rate — never through React state — so a waveform, an orb and a bar visualizer can share one analyser.'
  },
  {
    slug: 'waveform',
    name: 'Waveform',
    tier: 'parity',
    kind: 'component',
    tagline: 'Static audio waveform, canvas-rendered',
    description:
      'Canvas waveform for pre-computed peaks. Press-to-seek with continuous interaction light — hover lanes and commit pulses are exponential followers painted imperatively — device-pixel-snapped bars crisp at every DPR, super-linear loudness separation, and an optional power-on entrance sweep. Renders thousands of bars without touching React per frame.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'live-waveform',
    name: 'Live Waveform',
    tier: 'parity',
    kind: 'component',
    tagline: 'Real-time microphone waveform with a scrolling history',
    description:
      'Live waveform driven by useAudioAnalyser: a scrolling tape in wall-clock time, or a mirrored static spectrum. Bars conduct light as far as they reach — luminance-independent in both themes — behind a hairline axis rail. Asymmetric envelope physics: speech heard instantly, silence decays like a hardware meter, with a soft-knee noise gate. Reduced motion gets the truth in stepped meter updates, not a frozen lie. Time never mirrors in RTL. All colors token-driven.',
    registryDependencies: ['voice-core', 'use-audio-analyser']
  },
  {
    slug: 'bar-visualizer',
    name: 'Bar Visualizer',
    tier: 'parity',
    kind: 'component',
    tagline: 'Frequency-bar audio visualizer, static or live',
    description:
      'Classic spectrum-bar visualizer. Accepts a frequency data array (static) or a live analyser binding. Live bindings carry disciplined peak-hold caps — instant pin, timed hold, physical fall — because a cap on measured motion is measurement. Device-pixel-snapped bars, super-linear loudness separation, bar count adapting to width, self-parking included.',
    registryDependencies: ['voice-core', 'use-audio-analyser', 'live-waveform']
  },
  {
    slug: 'matrix',
    name: 'Matrix',
    tier: 'parity',
    kind: 'component',
    tagline: 'Dot-matrix audio-reactive visual',
    description:
      'LED dot-matrix display with phosphor envelope physics: animated frame sequences, static patterns, digits (plus a true colon glyph, so timers never fake separators), and VU metering with peak-hold segments. Coronas bloom past emitter rims the way real LEDs photograph — dense digits stay crisp discs, never fogged slabs. Self-parking — a silent matrix costs zero CPU.',
    registryDependencies: ['voice-core', 'live-waveform']
  },
  {
    slug: 'orb',
    name: 'Orb',
    tier: 'parity',
    kind: 'component',
    tagline: 'The voice-agent presence: reactive sphere with agent states',
    description:
      'The ambient heart of a voice UI — lit, not painted: dual-physics emission shells that glow toward incandescence over dark and die in daylight exactly as emission does, an ember core igniting with output volume, a heartbeat whose waveform morphs continuously per state. Idle, connecting, listening, thinking, speaking, error — fifteen continuous fields crossfaded over 600ms, so the organism relights rather than switching clips. Error is composed urgency: the interior light gutters and sputters. No WebGL — pure canvas 2D, so it runs everywhere.',
    registryDependencies: ['voice-core', 'use-audio-analyser', 'live-waveform']
  },
  {
    slug: 'audio-player',
    name: 'Audio Player',
    tier: 'parity',
    kind: 'component',
    tagline: 'Composable audio player with waveform scrubbing',
    description:
      'Compound-component audio player: provider + play/pause morphing through a mid-scale crossfade, mono tabular time display, waveform scrubber with the karaoke wipe and edge hairline, a real speed menu with honest current-value display, and volume tiers that tell the loudness truth. Zero-render scrubbing, keyboard transport, media time always left-to-right. Compose only the parts you need.',
    registryDependencies: ['voice-core', 'use-stable-callback', 'scrub-bar', 'waveform']
  },
  {
    slug: 'scrub-bar',
    name: 'Scrub Bar',
    tier: 'parity',
    kind: 'component',
    tagline: 'The zero-render draggable playhead slider',
    description:
      'The precision scrub control: pointer-capture dragging that writes straight to the DOM — no React renders mid-gesture, commit exactly once on release. The thumb earns its elevation: a flat nub at rest that lifts to meet the hand on grab, track layers blooming as one vertical gesture. An optional hover-mark part rides exactly where a press would land. Time labels chase the finger live, buffered display composes in. dir=ltr always: media time never mirrors.',
    registryDependencies: ['voice-core', 'use-stable-callback']
  },
  {
    slug: 'voice-button',
    name: 'Voice Button',
    tier: 'parity',
    kind: 'component',
    tagline: 'The push-to-talk button with a full state machine',
    description:
      'One button that carries the whole voice interaction: idle → connecting → listening → thinking → speaking, plus the error state (denied mic included) as one-shot guttering urgency. Icons cross-fade asymmetrically, the waveform slot glides open in mirror choreography with the trailing hint, and a level-reactive ring breathes with your voice — and retreats when you stop instead of vanishing in a frame. Every state is a data-attribute hook for styling.',
    registryDependencies: ['button', 'use-audio-analyser', 'live-waveform', 'voice-core']
  },
  {
    slug: 'speech-input',
    name: 'Speech Input',
    tier: 'parity',
    kind: 'component',
    tagline: 'Text input with embedded dictation',
    description:
      'A text input with a microphone affordance: tap to dictate, live transcription streaming into the field, bidi-aware down to the mic button following the content\'s own direction. While dictating, the field answers the voice — a level-reactive hairline outline on the same envelope as the mic bars. A hint slot carries status and error-recovery copy. Provider-agnostic: wire any streaming transcription source through controlled value + tentative props.',
    registryDependencies: ['input', 'use-audio-analyser', 'use-stable-callback', 'voice-core']
  },
  {
    slug: 'mic-selector',
    name: 'Mic Selector',
    tier: 'parity',
    kind: 'component',
    tagline: 'Microphone picker with live level metering',
    description:
      'Enumerate input devices, pick one, and compare them honestly: a dB-scaled meter with fast attack ballistics, peak-hold and clipping detection reads raw hardware — and dims until capture spins up, because an inert meter claiming silence would be a lie. Denied-permission recovery, labels-locked hints, hardware dedupe and hot-unplug handling included.',
    registryDependencies: ['select', 'use-audio-analyser', 'use-stable-callback', 'voice-core']
  },
  {
    slug: 'voice-picker',
    name: 'Voice Picker',
    tier: 'parity',
    kind: 'component',
    tagline: 'Voice gallery with audition playback',
    description:
      'Grid or list of TTS voices where auditioning never selects: hover morphs the initial into play, and the audition disc fills with an equalizer that measures the actual audio through WebAudio — cross-origin previews get a crafted loop because capturing them would mute playback, the honest engineering trade. Selection is its own accent surface; loading skeletons shape-match the rows exactly. Data-driven: pass any voice catalog.',
    registryDependencies: ['use-stable-callback']
  },
  {
    slug: 'message',
    name: 'Message',
    tier: 'parity',
    kind: 'component',
    tagline: 'Chat message primitives, user/agent aligned, bidi-correct',
    description:
      'Composable chat bubble with iMessage-grade anatomy: asymmetric tail corners (logical — they mirror themselves in RTL), automatic grouping of consecutive same-sender runs (tightened rhythm, relaxed mid-run corners, per-run avatars), delivery-state timestamps (sending → sent → delivered → read → error) with edited markers, a typing indicator measured to exactly one bubble-line so the reply lands without a jump, and hover-revealed actions. Text direction re-resolves per paragraph — a Derja message and a French message share one thread, each correctly aligned, tails on the correct side in RTL. Server-renderable structure; client JavaScript only where you wire actions.',
    registryDependencies: ['avatar', 'button']
  },
  {
    slug: 'conversation',
    name: 'Conversation',
    tier: 'parity',
    kind: 'component',
    tagline: 'The streaming chat container with stick-to-bottom',
    description:
      'Scrolling conversation surface with gesture-intent follow: sticks to the bottom while streaming, releases only on real user intent — wheel-up, touch drags, scrollbar drags (RTL-aware), keyboard — never on browser anchoring noise or programmatic growth. Edge fades interpolate open and closed as honest scroll-position information, the glass jump-back pill animates in and re-engages follow on a smooth chase, and a ConversationSeparator part divides days in long threads. Scroll-selection protected, nested scrollers respected, keyboard-focusable log.',
    registryDependencies: ['button', 'use-stable-callback']
  },
  {
    slug: 'conversation-bar',
    name: 'Conversation Bar',
    tier: 'parity',
    kind: 'component',
    tagline: 'The voice-first input bar: type, talk, interrupt',
    description:
      'Composer for multimodal agents as one unified control strip: autogrowing textarea measured imperatively — a keystroke never round-trips layout through React, the voice button with its waveform gliding open live inside the bar, and send morphing into interrupt — one persistent button whose surface interpolates primary to destructive. IME-composition-safe Enter-to-send, single continuous focus ring, exact 36px optical centerline.',
    registryDependencies: ['button', 'voice-button', 'voice-core', 'use-audio-analyser']
  },
  {
    slug: 'response',
    name: 'Response',
    tier: 'parity',
    kind: 'component',
    tagline: 'Streaming markdown renderer with bidi-correct flow',
    description:
      'Streaming markdown surface for agent replies: per-element first-strong direction resolution (the only markdown renderer in any registry that shapes a Derja/French/English answer correctly), chat-scale typographic rhythm in ems, code blocks with working line numbers, progressive-disclosure copy/download chrome, and reduced-motion respected everywhere streamdown forgot. Copy-paste installs can never break — no scanning of streamdown internals required.'
  },
  {
    slug: 'shimmering-text',
    name: 'Shimmering Text',
    tier: 'parity',
    kind: 'component',
    tagline: 'The thinking indicator: light passing through text',
    description:
      'A shine sweeping through text while the agent thinks — a raised-cosine lobe, not a scanline. Direction resolves per text via :dir(), so a Latin fragment in an RTL page sweeps correctly; spread scales with rendered width, the first painted frame already glows, and reduced motion freezes to solid readable text. Zero dependencies, RSC-compatible.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'transcript-viewer',
    name: 'Transcript Viewer',
    tier: 'parity',
    kind: 'component',
    tagline: 'The crown jewel: word-timed interactive transcript, bidi-correct',
    description:
      'Word-timed transcript with playback follow, click-to-seek and speaker turns that carry color lanes, hashed auto-colors and timestamps. Karaoke is a continuous intra-word sweep traveling in each word\'s own writing direction, and bidi structure is run-grouped: maximal same-direction runs isolate as islands, so multi-word language inserts never reverse. Honesty is structural: confidence tiers mark uncertain words, corrections supersede them, untimed words never fake playback state, silence un-highlights honestly — overlapping speakers can both glow. The tentative streaming tail continues the last committed line inline, direction-seeded from it. Progressive word mounting with per-line render skipping for thousand-word files, gesture-intent follow, zero React renders per playback frame, and full Unicode-bidi correctness for code-switched speech. Nothing else on the internet does this.',
    registryDependencies: ['voice-core', 'use-stable-callback']
  },
  {
    slug: 'subtitles-preview',
    name: 'Subtitles Preview',
    tier: 'beyond',
    kind: 'component',
    tagline: 'Karaoke caption overlay for video and audio',
    description:
      'Caption overlay surface: timed cues over media with a three-state karaoke frontier — the word being spoken lights behind a bloom fill that never shifts the line a pixel, spoken words return to full strength, the rest wait at 75%. Cues resolve their own direction per script weight, hard-cut in and out like broadcast, and playback paint is fully imperative: a feature film costs the same per tick as a clip.',
    registryDependencies: ['voice-core', 'use-stable-callback']
  },
  {
    slug: 'arabizi-flip',
    name: 'Arabizi Flip',
    tier: 'beyond',
    kind: 'component',
    tagline: 'Arabizi ↔ Arabic script converter field',
    description:
      'The Tapra-only primitive: a two-panel converter between Arabizi (Latin-script Derja) and Arabic script. Composition anchors to input/output lanes, never scripts — your hands stay put when direction flips; instrument lane chips name the script in its own typography. Direction auto-detects from the first strong character, output renders as a document surface in its own direction, and live={false} freezes conversion behind a commit button for metered model backends — stale output dims instead of lying. The convert contract is synchronous: async backends commit through the manual mode.',
    registryDependencies: ['voice-core', 'button', 'use-stable-callback']
  },
  {
    slug: 'emotion-tag-editor',
    name: 'Emotion Tag Editor',
    tier: 'beyond',
    kind: 'component',
    tagline: 'TTS script editor with inline emotion tags',
    description:
      'Composer for expressive TTS scripts: insert [whisper], [happy], [sad] through the filterable menu or type [ mid-script for caret-anchored completion — both land in native undo. Tags render as chips that delete with one click — exact source surgery, no hidden editor model. Unknown bracketed tags show as broken chips instead of hiding in the flow. Billing-accurate character counts strip markup honestly.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'voice-note-bubble',
    name: 'Voice Note Bubble',
    tier: 'beyond',
    kind: 'component',
    tagline: 'The voice note as a chat artifact: peaks, play, duration',
    description:
      'The rendering messaging apps converged on: a chat bubble carrying the recording’s measured waveform with play/pause, a physical-time readout and paint-only progress — zero React renders per playback frame. Rides the Message grouping cascade and voice lanes; without peaks it stays playable but honestly flat, because inventing loudness would be a lie.',
    registryDependencies: ['voice-core', 'waveform', 'use-stable-callback']
  },
  {
    slug: 'voice-note-recorder',
    name: 'Voice Note Recorder',
    tier: 'beyond',
    kind: 'component',
    tagline: 'Hold-to-talk capture surface over an injected stream',
    description:
      'The gesture the world already knows: hold to record, release to send, slide to cancel, slide up to lock hands-free — with explicit Send/Discard controls for keyboard users. The injection boundary inverted honestly: the host owns getUserMedia, the component owns the MediaRecorder wiring, the level metering and the measured peaks it commits with the blob.',
    registryDependencies: [
      'button',
      'voice-core',
      'live-waveform',
      'use-audio-analyser',
      'use-stable-callback'
    ]
  },
  {
    slug: 'stream-announcer',
    name: 'Stream Announcer',
    tier: 'beyond',
    kind: 'component',
    tagline: 'Screenreader sentence-batching for streaming replies',
    description:
      'A visually-hidden aria-live surface that turns a token stream into sentence-level announcements — spoken once each, in order, polite by default. Barge-in kills the dead reply\'s speech for good; retried streams pass over already-heard openings in silence and resume at the first divergent character; stream errors announce in place of silence. Headless: it renders audible truth, not chrome.',
    registryDependencies: ['voice-core']
  },
  {
    slug: 'voice-call',
    name: 'Voice Call',
    tier: 'beyond',
    kind: 'block',
    tagline: 'The full voice-agent surface: orb, transcript, controls',
    description:
      'A complete voice-agent panel composed from the library: orb presence, live transcript, conversation bar, call controls and elapsed timer. Provider-agnostic — wire any realtime agent backend through the state/words/position props.',
    registryDependencies: [
      'orb',
      'conversation-bar',
      'transcript-viewer',
      'use-audio-analyser',
      'button',
      'voice-core'
    ]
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
