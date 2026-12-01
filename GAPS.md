# Gap inventory — what the wild has, what this registry still owes

Systematic enumeration of voice/audio/transcription UI in the wild, cross-referenced
against the personas matrix backlog (`src/lib/personas.ts`). Verdicts use the
personas vocabulary: a **gap** is component-shaped and shippable; **rejected** means
product-shaped — real need, wrong artifact for a copy-paste UI registry.

Inventory sources (December 2026):

1. **ElevenLabs UI** — the closest competitor registry, fully mirrored locally
   (`registry/elevenlabs-ui/`): 22 voice-specific ui/ items + ~50 stock shadcn
   primitives + 11 blocks + 5 hooks.
2. **Vercel AI Elements** — public registry, incl. the January 2026 "AI Voice
   Elements" drop (persona, speech-input, transcription, audio-player,
   mic-selector, voice-selector) and the ~40 text-chat-era components.
3. **Production voice products** — what shipped UIs actually contain: voice-note
   anatomy in messaging apps (WhatsApp/Telegram/iMessage), caption editors in
   podcast tools (Descript, CapCut, Riverside), voice-agent consoles in
   contact-center products.

## Part 1 — what the wild ships

### ElevenLabs UI components (ui/), parity baseline — all already covered here

voice-button, orb, waveform, live-waveform, bar-visualizer, matrix, scrub-bar,
audio-player, speech-input, mic-selector, voice-picker, message, conversation,
conversation-bar, response, shimmering-text, transcript-viewer. Tapra UI ships
parity-or-better for every one (RTL/bidi, zero-render discipline, honesty tiers
ElevenLabs lacks).

### ElevenLabs UI blocks — classified

| Block | What it is | Shape |
| --- | --- | --- |
| voice-chat-01/02/03 | Agent panel wired to `@elevenlabs/react` ConversationProvider — SDK-coupled product assembly | product-shaped (provider SDK) — tapra `voice-call` block covers the provider-agnostic version |
| voice-form-01 | Voice-to-form-fill: MediaRecorder + server action + react-hook-form schema extraction | product-shaped (backend extraction logic) |
| voice-nav-01 | Voice navigation commands wired to a site map + server action | product-shaped |
| realtime-transcriber-01 | `useScribe` (ElevenLabs SDK) streaming transcript page with token vending | product-shaped (SDK + token server) |
| transcriber-01 | File-upload transcription wired to Scribe API | product-shaped |
| speaker-01 / music-player-01/02 | Playlist shells over audio-player with `exampleTracks` demo data | product-shaped assembly; also violates honesty (`exampleTracks` baked in) — nothing component-shaped left after removing demo data |
| pong-01 | Voice-controlled pong demo | demo toy, not a component |

ElevenLabs hooks: `use-scribe` (SDK transport — rejected by definition here),
`use-debounce`/`use-previous` (generic React, not voice), `use-transcript-viewer`
(demo data plumbing — not component logic).

### Vercel AI Elements — voice-relevant delta

The six Voice Elements (persona/speech-input/transcription/audio-player/
mic-selector/voice-selector) map 1:1 onto items this registry already ships
at parity or beyond (orb ⊃ persona, transcript-viewer ⊃ transcription,
voice-picker ⊃ voice-selector). The remaining ~40 components are the text-chat
era (chain-of-thought, tool, sources, artifact, prompt-input, branch…). Notably:
`transcription` highlights at SEGMENT level and re-renders per time update —
no word timing, no bidi, no virtualization. `speech-input` is Web-Speech-API
+ MediaRecorder capture built INTO the component (violates the injection
contract). `persona` is Rive WebGL2 (violates canvas-2D policy).

## Part 2 — the gap table

Accepted gaps marked with priority; personas-matrix backlog entries cross-referenced.

| # | Candidate gap | Verdict | Rationale (one line) | Priority |
| --- | --- | --- | --- | --- |
| 1 | voice-theme-tokens | **accept** | personas P0: the only sanctioned global-write surface, promised by DESIGN.md, still unshipped | **P0** |
| 2 | voice-note-bubble | **accept** | personas P1 (merchant + everyone-with-a-phone): the most common voice artifact on earth has no registry rendering anywhere | **P1** |
| 3 | voice-note-recorder | **accept** | personas P1: hold/lock-to-talk gesture surface; the injection-boundary inverse (host owns getUserMedia, component owns MediaRecorder wiring) | **P1** |
| 4 | stream-announcer | **accept** | personas P1 (accessibility): screenreader sentence-batching for streaming replies; nobody ships it, blind users get word-per-second spam | **P1** |
| 5 | quick-replies | **accept (deferred)** | personas P1 (telecom/bank): real component, but composition-simple (chip row + commit); yields implementation bandwidth to 2–4 this wave | P1 |
| 6 | transcript-correction-editor | **accept (deferred)** | personas P1 (journalist): real but the largest surface in the backlog — word-level edit mode, selection model, capture UX; deserves its own wave | P1 |
| 7 | clip-range-selector | **accept (deferred)** | personas P1 (creator): two-handle range selection over peaks; real, but narrower audience than voice notes | P1 |
| 8 | voice-form-fill | reject | voice-form-01's core is schema extraction — backend logic; the UI half is speech-input, already shipped | — |
| 9 | realtime-transcriber transport | reject | useScribe-style streaming is provider SDK wiring; transcript-viewer already renders any committed/tentative word stream | — |
| 10 | speaker/music playlist blocks | reject | track queues are product state; ElevenLabs ships them with baked demo data, an honesty-contract violation | — |
| 11 | voice-nav command surface | reject | navigation intents are app routing; the capture half is speech-input/voice-button | — |
| 12 | persona-rive-style avatar | reject | WebGL/Rive violates the canvas-2D policy; orb covers presence | — |
| 13 | caption-burn / render pipeline | reject | ffmpeg/Remotion render-farm territory (already rejected in personas) | — |
| 14 | playback-speed control | reject-as-item | one `<select>` against audio.playbackRate; an audio-player composition recipe, not a component | — |
| 15 | voice-note speed control | reject-as-item | same — composition detail of voice-note-bubble hosts, not a registry item | — |
| 16 | download/share transcript export | reject | serialization is data logic; a menu of `<button>`s calling host exporters | — |
| 17 | latency/connection indicator | **candidate, unfiled** | realtime consoles all show one; but it is a composed badge over `data-state`, not yet demonstrated as component-shaped — file in personas first if it survives scrutiny | P2 |
| 18 | voice-activity-detector visual | reject | VAD is DSP logic in the capture layer; visualizers already render whatever the analyser carries | — |
| 19 | noise-suppression toggle | reject | a switch bound to getUserMedia constraints — capture acquisition, host-owned | — |
| 20 | audiogram/video export surface | reject | encoding pipeline (personas already rejected) | — |
| 21 | multi-track mixer | reject | DAW product surface, not a voice-agent component | — |
| 22 | sentence-level streaming renderer | covered | response + shimmering-text already stream markdown honestly | — |
| 23 | wake-word affordance | reject | wake-word detection is DSP/SDK; the button states already express it | — |

Counts: **accepted 7** (1 implemented-wave P0 + 3 implemented-wave P1 + 3 deferred P1),
**rejected 14** (incl. 2 reject-as-item composition recipes), **covered elsewhere 1**,
**1 unfiled candidate** referred back to the personas matrix.

## This wave implements (4/4 cap)

1. **voice-theme-tokens** (P0, mandatory) — `registry:theme` item, pure `cssVars`
   payload, zero files: semantic voice layer as documented globals.
2. **voice-note-recorder** — gesture surface + MediaRecorder wiring over an
   INJECTED stream: hold-with-slide-to-cancel, slide-up-to-lock, live level,
   elapsed time, commits `{ blob, mimeType, durationMs, peaks }`.
3. **voice-note-bubble** — chat-anatomy rendering of the recording: composed
   waveform + imperative progress layer, play/pause, physical-time readout,
   delivery states through the message cascade.
4. **stream-announcer** — visually-hidden aria-live sentence batcher; voice-core
   gains the incremental sentence splitter (unit-tested, RTL-aware).

Rationale for skipping quick-replies/transcript-correction-editor/clip-range-selector
this wave: voice-note pair + announcer cover more personas (merchant, telecom,
accessibility-builder, plus every chat product) and exercise harder contracts
(injection inversion, imperative playback, screenreader batching). Correction
editing is the next-largest surface and deserves a dedicated wave rather than
a compressed one.
