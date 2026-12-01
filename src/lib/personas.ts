/**
 * The persona × job × component matrix, as data.
 *
 * This file is the audit target, not a marketing document. Every job is a
 * real thing the persona's product must do, and every job cell resolves to
 * exactly one verdict:
 *
 * - `coverage` — the registry already ships the pieces. Component names must
 *   be existing registry items (checked against registry-items.mjs).
 * - `gap` — the job is component-shaped but nothing ships it. The spec is
 *   the backlog entry: name, the job the component does, acceptance, priority.
 * - `rejected` — the job is real but product-shaped, not component-shaped.
 *   We don't ship backends, transports or business logic. One line says why.
 *
 * scripts/check-personas.mjs enforces the whole shape mechanically; a blank
 * or dangling cell fails the test suite. When a job maps to a component that
 * doesn't exist yet, you file the gap here — you do not get to wave at it.
 */

export type GapPriority = 'P0' | 'P1' | 'P2';

export interface GapSpec {
  /** kebab-case name the component would ship under. */
  name: string;
  /** The job the COMPONENT does — narrower than the persona's job. */
  job: string;
  /** Testable acceptance criteria. */
  acceptance: string;
  priority: GapPriority;
}

export interface RejectedGap extends GapSpec {
  /** Why this is product-shaped, not component-shaped. One line, honest. */
  rationale: string;
}

export interface JobCoverage {
  /** Existing registry item names covering the job. Never empty. */
  components: string[];
  /** The docs page that best shows the job being done. Optional. */
  demoSlug?: string;
  /** How the pieces combine, when the mapping needs a sentence. */
  note?: string;
}

export interface PersonaJob {
  /** kebab-case, unique within the persona. */
  id: string;
  /** The job, in the persona's product language. */
  job: string;
  /** Exactly one of the three is present. */
  coverage?: JobCoverage;
  gap?: GapSpec;
  rejected?: RejectedGap;
}

export interface Persona {
  /** kebab-case, unique. */
  id: string;
  name: string;
  /** The mono micro-label above the name: who this is, compressed. */
  epithet: string;
  /** Who they are and what their product constraints actually are. */
  context: string;
  jobs: PersonaJob[];
}

/* ------------------------------------------------------------------------ */
/* Shared gap specs: a gap referenced by several personas is defined once.  */
/* ------------------------------------------------------------------------ */

const TRANSCRIPT_CORRECTION_EDITOR: GapSpec = {
  name: 'transcript-correction-editor',
  job: 'Capture human corrections on top of timed transcript words.',
  acceptance:
    'Word-level edit affordance producing TranscriptWord data with correctedFrom set, so transcript-viewer renders the correction underline and supersedes model confidence with zero extra wiring. Keyboard-operable, timing preserved, original text never destroyed.',
  priority: 'P1'
};

const CLIP_RANGE_SELECTOR: GapSpec = {
  name: 'clip-range-selector',
  job: 'Drag in/out handles on a waveform to select a time range.',
  acceptance:
    'Two pointer-captured handles over pre-computed peaks, arrow-key adjustable at ±1s (shift ±5s), committed once on release with zero React renders mid-gesture, dir=ltr physical time, exposes startMs/endMs only — selection, not playback.',
  priority: 'P1'
};

const QUICK_REPLIES: GapSpec = {
  name: 'quick-replies',
  job: 'Tappable suggestion chips that resolve to chat messages inside a conversation.',
  acceptance:
    'A chip row composed with conversation: tap commits as a user message through the host callback, chips direction-isolate per label, keyboard reachable in flow order, and the row dismisses on use. No agent logic inside — the host owns what tapping means.',
  priority: 'P1'
};

const VOICE_NOTE_BUBBLE: GapSpec = {
  name: 'voice-note-bubble',
  job: 'A chat bubble that renders a recorded voice note: peaks, play control, duration.',
  acceptance:
    'message anatomy carrying a waveform rendering of the recording with play/pause, duration and progress in the physical direction, grouping and delivery states intact. Composed, not monolithic: waveform and voice-core inside, no playback logic invented.',
  priority: 'P1'
};

const VOICE_NOTE_RECORDER: GapSpec = {
  name: 'voice-note-recorder',
  job: 'The hold-or-toggle gesture surface that produces a voice note.',
  acceptance:
    'Press-and-hold recording gesture with slide-to-cancel and lock with a live level readout from the injected analyser, slide-to-cancel affordance, elapsed time, and a MediaRecorder wiring contract where the host still owns getUserMedia. Commits a blob and its peaks, nothing more.',
  priority: 'P1'
};

/* ------------------------------------------------------------------------ */
/* The matrix.                                                               */
/* ------------------------------------------------------------------------ */

export const PERSONAS: Persona[] = [
  {
    id: 'bank-developer',
    name: 'Bank & enterprise developer',
    epithet: 'fintech / compliance-reviewed',
    context:
      'Builds the assistant surface a bank ships in its own app. Every pixel passes a compliance and accessibility review; the word for money is the same in every language and getting it wrong is an incident. The team owns the backend — they buy UI that cannot lie.',
    jobs: [
      {
        id: 'agent-presence',
        job: 'Replace the IVR with a web voice assistant: the customer talks, sees the agent respond, and follows the transaction readout visually.',
        coverage: {
          components: [
            'voice-call',
            'orb',
            'conversation',
            'conversation-bar',
            'response',
            'shimmering-text'
          ],
          demoSlug: 'voice-call',
          note: 'The block composes presence, transcript and composer; the state machine stays controlled by the bank’s own session layer.'
        }
      },
      {
        id: 'disclosure-honesty',
        job: 'Disclosure survives the audit: the user must always know they are talking to a machine, and whether anyone is listening right now.',
        coverage: {
          components: ['voice-button', 'orb', 'transcript-viewer'],
          demoSlug: 'voice-button',
          note: 'One canonical state vocabulary — listening is listening everywhere — and untimed words never fake playback state.'
        }
      },
      {
        id: 'mixed-script-readout',
        job: 'Amounts, references and names in Arabic and French render correctly inside one scripted reply — a reversal is a compliance incident.',
        coverage: {
          components: ['response', 'voice-core', 'message'],
          demoSlug: 'response'
        }
      },
      {
        id: 'form-dictation',
        job: 'Customers dictate complaint details and transfer references into existing web forms instead of typing.',
        coverage: {
          components: ['speech-input', 'mic-selector'],
          demoSlug: 'speech-input'
        }
      },
      {
        id: 'card-capture-mic-pause',
        job: 'While the customer types a card number or PIN, microphone capture must pause for PCI scope.',
        rejected: {
          name: 'secure-input-capture',
          job: 'Pause capture during sensitive input.',
          acceptance: '',
          priority: 'P2',
          rationale:
            'Capture lifecycle belongs to the session transport the bank owns; UI components never acquire hardware, so there is nothing to ship.'
        }
      }
    ]
  },
  {
    id: 'agency-freelancer',
    name: 'Agency freelancer',
    epithet: 'client sites / retheme-or-die',
    context:
      'Ships three client sites at once, in Arabic and French, on deadlines measured in weeks. The differentiator they sell is speed. If a component cannot be re-themed by editing tokens, they fork it once and never update again — breakage is their reputation.',
    jobs: [
      {
        id: 'client-retheme',
        job: 'Re-skin every voice surface per client brand without forking component source.',
        coverage: {
          components: ['orb', 'voice-button', 'waveform', 'bar-visualizer'],
          demoSlug: 'orb',
          note: 'Every state is a data-attribute hook and every color a token with a use-site fallback — retheme means editing CSS, not JSX.'
        }
      },
      {
        id: 'voice-theme-install',
        job: 'Install the semantic voice layer once so every component inherits the client’s agent/user palette in one place.',
        gap: {
          name: 'voice-theme-tokens',
          job: 'The optional global token layer for the voice palette.',
          acceptance:
            'A registry item shipping one CSS file that writes the semantic voice tokens (--voice-user, --voice-agent, orb colors, transcript lanes) as documented globals — the only sanctioned global-write surface, referenced in the design contract but not yet shipped.',
          priority: 'P0'
        }
      },
      {
        id: 'arabic-french-one-build',
        job: 'Deliver the same build to an Arabic-first client and a French-first client without swapping UI kits.',
        coverage: {
          components: ['voice-core', 'message', 'response'],
          demoSlug: 'message',
          note: 'Direction resolves per paragraph and per word — the same thread carries both languages correctly aligned.'
        }
      },
      {
        id: 'metered-conversion',
        job: 'Client demos of the script converter must not burn metered model credits while the client plays with the toggle.',
        coverage: {
          components: ['arabizi-flip'],
          demoSlug: 'arabizi-flip',
          note: 'live={false} freezes conversion behind a commit button and dims stale output instead of lying — built for exactly this billing shape.'
        }
      },
      {
        id: 'usage-metering',
        job: 'Track and invoice voice usage per client across projects.',
        rejected: {
          name: 'usage-metering',
          job: 'Per-client metering and invoicing.',
          acceptance: '',
          priority: 'P2',
          rationale:
            'Metering is a backend concern — providers count minutes server-side, and a component registry ships no billing logic.'
        }
      }
    ]
  },
  {
    id: 'telecom-operator',
    name: 'Telecom operator product team',
    epithet: 'mass-market / weak devices / arabic-first',
    context:
      'Self-service for millions of subscribers: top-ups, plan changes, coverage complaints. The median device is a three-year-old low-end Android on a flaky connection, the first language is Derja written in Arabic script, and a dropped frame reads as a broken network.',
    jobs: [
      {
        id: 'low-end-presence',
        job: 'Agent presence that animates smoothly on a low-end handset — no GPU tier, no dropped frames.',
        coverage: {
          components: ['orb', 'matrix', 'bar-visualizer'],
          demoSlug: 'orb',
          note: 'Pure canvas 2D, DPR capped, loops self-park offscreen — a silent matrix costs zero CPU.'
        }
      },
      {
        id: 'rtl-arabic-first',
        job: 'The interface is Arabic-first in fact, not in a press release: numbers, punctuation and French loanwords stay where they belong.',
        coverage: {
          components: ['voice-core', 'message', 'response', 'conversation'],
          demoSlug: 'voice-core'
        }
      },
      {
        id: 'voice-note-input',
        job: 'Subscribers who would rather speak than type explain their problem by voice inside the support chat.',
        coverage: {
          components: ['speech-input', 'conversation-bar'],
          demoSlug: 'conversation-bar'
        }
      },
      {
        id: 'menu-quick-replies',
        job: 'After the agent names three plans, the subscriber taps one instead of repeating it aloud in a noisy street.',
        gap: QUICK_REPLIES
      },
      {
        id: 'flaky-network-recovery',
        job: 'The session survives the elevator: the conversation heals itself when the connection drops mid-sentence.',
        rejected: {
          name: 'session-recovery',
          job: 'Reconnect and resume a dropped realtime session.',
          acceptance: '',
          priority: 'P1',
          rationale:
            'Reconnection is transport logic inside the realtime client; a UI registry can display the error state — and does — but cannot own the socket.'
        }
      }
    ]
  },
  {
    id: 'content-creator',
    name: 'Content creator / podcaster',
    epithet: 'captions / audiograms / clips',
    context:
      'Turns a one-hour recording into a captioned episode plus five vertical clips. The output is judged frame-by-frame by an audience that screenshots typos. Their toolchain is already full — what they will not tolerate is a caption surface that stutters or guesses.',
    jobs: [
      {
        id: 'audiogram-visual',
        job: 'Audiogram posts: the episode’s waveform animating over the episode artwork.',
        coverage: {
          components: ['waveform', 'bar-visualizer', 'matrix'],
          demoSlug: 'bar-visualizer',
          note: 'The visual layer is covered — deterministic seeds, token-driven color. Pixels-to-video encoding is the creator’s editor, not a component.'
        }
      },
      {
        id: 'caption-review',
        job: 'Karaoke-accurate captions over the episode video, in Derja mixed with French, reviewed before publishing.',
        coverage: {
          components: ['subtitles-preview', 'voice-core'],
          demoSlug: 'subtitles-preview'
        }
      },
      {
        id: 'clip-hunting',
        job: 'Scrub a one-hour file hunting for the clip moment without the browser melting.',
        coverage: {
          components: ['scrub-bar', 'waveform', 'audio-player'],
          demoSlug: 'audio-player',
          note: 'Zero React renders per frame while scrubbing — a feature film costs the same per tick as a clip.'
        }
      },
      {
        id: 'clip-range-select',
        job: 'Drag in/out points on the waveform to mark the exact clip range before cutting.',
        gap: CLIP_RANGE_SELECTOR
      },
      {
        id: 'render-pipeline',
        job: 'Burn the captions in and export the vertical MP4 for each platform.',
        rejected: {
          name: 'render-pipeline',
          job: 'Render and export finished video.',
          acceptance: '',
          priority: 'P2',
          rationale:
            'Encoding is a render farm’s job (ffmpeg, Remotion); a browser component registry ships surfaces, not pipelines.'
        }
      }
    ]
  },
  {
    id: 'journalist',
    name: 'Journalist / media house',
    epithet: 'interviews / quotes / verification',
    context:
      'Publishes under a name that must never misquote. Interviews run long, multilingual and overlapping — a minister in Arabic, a technocrat in French. Correction workflow is the product: every published quote is verified against the audio, and typos in names are editorial errors.',
    jobs: [
      {
        id: 'speaker-transcript',
        job: 'Speaker-attributed transcripts with color lanes, timestamps and overlapping speakers — who said what is never ambiguous.',
        coverage: {
          components: ['transcript-viewer', 'voice-core'],
          demoSlug: 'transcript-viewer',
          note: 'Overlapping speakers can both glow; silence un-highlights honestly instead of holding the last word lit.'
        }
      },
      {
        id: 'quote-verification',
        job: 'Click the printed quote, hear the exact second it was said — verification is one gesture, not a scrubbing session.',
        coverage: {
          components: ['transcript-viewer', 'scrub-bar', 'audio-player'],
          demoSlug: 'transcript-viewer'
        }
      },
      {
        id: 'fix-names',
        job: 'Correct the names the model mangled and have corrections visibly supersede the model’s guess.',
        gap: TRANSCRIPT_CORRECTION_EDITOR
      },
      {
        id: 'long-form-performance',
        job: 'A three-hour interview scrolls, seeks and follows without freezing the browser mid-deadline.',
        coverage: {
          components: ['transcript-viewer', 'waveform'],
          demoSlug: 'transcript-viewer',
          note: 'Windowed virtualization per line and zero renders per playback frame — thousand-word files are the design point, not the edge case.'
        }
      },
      {
        id: 'newsroom-sharing',
        job: 'Share the verified transcript with the desk under newsroom access control.',
        rejected: {
          name: 'newsroom-sharing',
          job: 'Sharing, permissions and source protection.',
          acceptance: '',
          priority: 'P1',
          rationale:
            'Access control and encryption at rest belong to the newsroom CMS; shipping them as components would be security theater.'
        }
      }
    ]
  },
  {
    id: 'merchant',
    name: 'Merchant / small business',
    epithet: 'voice-first / whatsapp-shaped',
    context:
      'Sells through chat. Customers speak voice notes because typing in three scripts is slow and literacy is never a given. The merchant’s mental model of software is the messaging apps they already use — anything that behaves unlike a voice note or a chat bubble is friction they cannot afford.',
    jobs: [
      {
        id: 'voice-ordering',
        job: 'Voice ordering inside the shop chat: the customer talks, the order appears as text they can confirm.',
        coverage: {
          components: ['conversation-bar', 'conversation', 'voice-button'],
          demoSlug: 'conversation-bar'
        }
      },
      {
        id: 'voice-note-rendering',
        job: 'Incoming customer voice notes render like the messaging apps do — waveform bubble, play, duration — inside the merchant’s order thread.',
        gap: VOICE_NOTE_BUBBLE
      },
      {
        id: 'voice-note-recording',
        job: 'Replying with a voice note uses the hold-to-talk gesture customers already know.',
        gap: VOICE_NOTE_RECORDER
      },
      {
        id: 'arabizi-orders',
        job: 'Order text arrives in Arabizi; the fulfillment sheet prints it in Arabic script.',
        coverage: {
          components: ['arabizi-flip'],
          demoSlug: 'arabizi-flip'
        }
      },
      {
        id: 'multi-device-sessions',
        job: 'The conversation continues on the shop tablet when the owner’s phone is busy.',
        rejected: {
          name: 'session-sync',
          job: 'Multi-device session synchronization.',
          acceptance: '',
          priority: 'P1',
          rationale:
            'Session sync is backend state replication; no arrangement of UI components makes two devices share a conversation.'
        }
      }
    ]
  },
  {
    id: 'accessibility-builder',
    name: 'Accessibility tooling builder',
    epithet: 'deaf/hoh surfaces / screenreader correctness',
    context:
      'Builds captioning and assistive surfaces. Their users experience every shortcut the industry takes: decorative captions that lag the speaker, animations that vestibular users cannot disable, transcripts a screenreader announces one word at a time. Correctness here is not a preference — it is the product.',
    jobs: [
      {
        id: 'realtime-captioning',
        job: 'Real-time captions deaf and hard-of-hearing users can actually follow: word-precise, hard-cut, never decorative.',
        coverage: {
          components: ['subtitles-preview', 'transcript-viewer'],
          demoSlug: 'subtitles-preview',
          note: 'The karaoke frontier is data, not animation glitter — cues cut in and out like broadcast, and direction resolves per cue.'
        }
      },
      {
        id: 'screenreader-operability',
        job: 'Every control is screenreader- and keyboard-operable: correct roles, state-adaptive labels, full keyboard transport.',
        coverage: {
          components: ['scrub-bar', 'voice-button', 'audio-player', 'mic-selector'],
          demoSlug: 'scrub-bar',
          note: 'Scrubbers are role=slider with arrow keys; aria-labels adapt to state — “Pause”, not “Voice Button”.'
        }
      },
      {
        id: 'screenreader-announcement',
        job: 'A blind user hears the agent’s streaming reply through their screenreader — batched per sentence, not a word-per-second cascade.',
        gap: {
          name: 'stream-announcer',
          job: 'Announce streaming text to screenreaders without spamming the live region.',
          acceptance:
            'A visually-hidden aria-live surface that batches incoming tokens into sentence-level chunks, never re-announces spoken content, interrupts cleanly when the user does, and steals focus never. Headless: it renders announcements, not chrome.',
          priority: 'P1'
        }
      },
      {
        id: 'reduced-motion',
        job: 'Reduced-motion users get a surface that holds still: no sweeps, no pulses, no smooth-scroll, nothing lost.',
        coverage: {
          components: ['shimmering-text', 'orb', 'conversation'],
          demoSlug: 'shimmering-text',
          note: 'prefers-reduced-motion collapses every animation system to a static, readable state — information never depends on motion.'
        }
      }
    ]
  },
  {
    id: 'indie-hacker',
    name: 'Indie hacker',
    epithet: 'ship tonight / zero backend',
    context:
      'One person, one weekend, one demo video. The provider — OpenAI realtime, a local model, a WebRTC toy — changes twice before launch. What they need is UI that installs in one command, wires to any audio source through one contract, and never makes them read source to theme it.',
    jobs: [
      {
        id: 'copy-paste-install',
        job: 'One-command install that compiles in a stock shadcn project, dependencies honest, nothing missing.',
        coverage: {
          components: ['voice-core', 'use-audio-analyser'],
          demoSlug: 'voice-core',
          note: 'Files land on their authored paths byte-identical — the demo IS the artifact, so install drift is structurally impossible.'
        }
      },
      {
        id: 'weekend-voice-agent',
        job: 'A working voice-agent panel the same evening: presence, transcript, talk button, done.',
        coverage: {
          components: ['voice-call', 'orb', 'conversation-bar'],
          demoSlug: 'voice-call'
        }
      },
      {
        id: 'provider-swap',
        job: 'Swap the realtime provider without touching the UI — audio in, states out, one contract.',
        coverage: {
          components: ['use-audio-analyser', 'voice-button', 'voice-call'],
          demoSlug: 'voice-button',
          note: 'Audio input is injected, never acquired; the canonical state vocabulary is controlled. The provider is a wiring detail.'
        }
      },
      {
        id: 'hosted-demo-backend',
        job: 'A hosted demo backend so the video can be recorded before the real one exists.',
        rejected: {
          name: 'demo-backend',
          job: 'Hosted realtime session for demos.',
          acceptance: '',
          priority: 'P2',
          rationale:
            'Registry components acquire nothing and host nothing — a demo backend is infrastructure, and faking one in a component would violate the honesty contract.'
        }
      }
    ]
  }
];

/* ------------------------------------------------------------------------ */
/* Derived views. Pure functions over the data — the docs page and the audit */
/* both consume these, so they can never disagree about the counts.          */
/* ------------------------------------------------------------------------ */

export type JobStatus = 'covered' | 'gap' | 'rejected';

export function jobStatus(job: PersonaJob): JobStatus {
  if (job.coverage) return 'covered';
  if (job.rejected) return 'rejected';
  return 'gap';
}

export interface MatrixStats {
  personas: number;
  jobs: number;
  covered: number;
  gaps: number;
  rejected: number;
}

export function matrixStats(personas: Persona[] = PERSONAS): MatrixStats {
  const stats: MatrixStats = {
    personas: personas.length,
    jobs: 0,
    covered: 0,
    gaps: 0,
    rejected: 0
  };
  for (const persona of personas) {
    for (const job of persona.jobs) {
      stats.jobs += 1;
      if (jobStatus(job) === 'covered') stats.covered += 1;
      else if (jobStatus(job) === 'gap') stats.gaps += 1;
      else stats.rejected += 1;
    }
  }
  return stats;
}

export interface FiledGap {
  spec: GapSpec;
  /** Persona ids that need this gap, in matrix order. */
  personas: string[];
}

/**
 * Unique filed (non-rejected) gaps in matrix order. Deduplication keys on the
 * gap name: shared specs are the same object, and the audit verifies that any
 * two gaps sharing a name are byte-identical.
 */
export function filedGaps(personas: Persona[] = PERSONAS): FiledGap[] {
  const byName = new Map<string, FiledGap>();
  for (const persona of personas) {
    for (const job of persona.jobs) {
      if (!job.gap) continue;
      const existing = byName.get(job.gap.name);
      if (existing) {
        if (!existing.personas.includes(persona.id)) existing.personas.push(persona.id);
      } else {
        byName.set(job.gap.name, { spec: job.gap, personas: [persona.id] });
      }
    }
  }
  return [...byName.values()];
}

export interface FiledRejection {
  spec: RejectedGap;
  persona: string;
  /** The persona-level job the rejection answers. */
  job: string;
}

/** Every rejected cell in matrix order — the boundary of what this registry is. */
export function filedRejections(personas: Persona[] = PERSONAS): FiledRejection[] {
  const out: FiledRejection[] = [];
  for (const persona of personas) {
    for (const job of persona.jobs) {
      if (job.rejected) out.push({ spec: job.rejected, persona: persona.id, job: job.job });
    }
  }
  return out;
}
