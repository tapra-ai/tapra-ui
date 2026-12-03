'use client';

import { useEffect, useId, useRef, useState, type HTMLAttributes } from 'react';
import { ChevronUp, Loader2, Mic, MicOff, Pause, Send, Trash2, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, downsamplePeaks, formatClock } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { useStreamAnalyser, type AudioAnalyserBinding } from '@/hooks/use-audio-analyser';
import { Button } from '@/components/ui/button';
import { LiveWaveform } from '@/components/ui/live-waveform';

/**
 * The voice-note capture surface: the hold-to-talk gesture messaging apps
 * taught the world, composed as one continuous instrument.
 *
 * THE BOUNDARY, exactly: this component never calls getUserMedia. The host
 * owns microphone acquisition — permission UX, constraints, device selection,
 * lifecycle — and injects the result as `stream`. What the component DOES own
 * is everything downstream of the stream: the MediaRecorder wiring, the
 * gesture state machine, the level measurement and the peaks accumulation.
 * That is the inverse of the visualizer contract and it is deliberate:
 * encoding and gesture UX are component-shaped; capture policy is not.
 *
 * The state machine is one object, never swapped skins:
 *
 *   idle → arming → held/locked → processing → idle
 *                 ↘ (denied/failed) → idle + honest card
 *
 * - HELD: press and hold records. Release commits. Slide toward inline-start
 *   (left in LTR, right in RTL — direction resolved from the DOM, never from
 *   a prop) past the cancel threshold and release discards. The feedback is
 *   continuous: the cancel hint reddens progressively, the strip drains as
 *   the zone nears — the instrument admits the audio is about to die before
 *   it does. Slide UP past the lock threshold and the recording goes
 *   hands-free.
 * - LOCKED: explicit Discard, Pause/Resume and Send buttons — the
 *   discoverable surface keyboard users get too. Pausing is real:
 *   MediaRecorder.pause() suspends the encoder, the tape drains (a paused
 *   channel is not capturing — the meter must not lie), the timer freezes
 *   at exactly the recorded length, and peaks accumulation skips the
 *   suspended span so the committed waveform matches the encoded audio.
 * - PROCESSING: the commit resolution — the encoder flushes and the blob
 *   assembles. Usually tens of milliseconds, but honestly composed: the
 *   tape drains to zero (recording HAS stopped), the controls settle
 *   inert, and the mic face morphs to a spinner for exactly as long as the
 *   work takes. Nothing theatrical — the state exists while the work does.
 *   Escape cannot recall it: the commit decision was already made.
 * - ARMING: pointer-down with no stream fires `onStartRequested` — the host
 *   starts acquisition inside the user gesture — and the mic face morphs to
 *   the spinner. When the stream arrives while the press is still held,
 *   recording starts seamlessly; release first and the pending start dies
 *   silently. If the acquisition fails (`captureBlocked` arrives), arming
 *   exits into the honest card instead of spinning forever — the one frame
 *   this machine must never show is a lie about a microphone it does not
 *   have.
 *
 * Capture honesty, the instrument's core law:
 *
 * - The strip meter is a live-waveform tape — the family's capture language:
 *   the same envelope physics, noise gate and wall-clock honesty as every
 *   capture surface in the registry, in `--voice-ring` ink (capture presence
 *   is ink-level, never a lane surface token, never destructive — red is
 *   reserved for the cancel semantics). What you see while recording IS the
 *   shape the committed bubble renders: both derive from the same analyser
 *   samples.
 * - `peaks` are measured loudness at ~100ms intervals of recorded time —
 *   best-effort: timers throttle in backgrounded tabs and the peaks thin
 *   honestly rather than interpolating fiction. They are NOT normalized — a
 *   quiet voice note renders quiet.
 * - Recordings shorter than `minDurationMs` are discarded silently on both
 *   commit paths, exactly like the messaging apps: an accidental tap must
 *   never produce an empty bubble.
 * - A microphone that dies mid-recording (track ended — unplug, Bluetooth
 *   dropout) discards the session and surfaces the failure. Silently
 *   committing a truncated note would be a lie about what was said.
 * - Failure copy never implies access exists when it does not: denial,
 *   missing hardware, unsupported encoders and encoder failures each get
 *   their own composed card with the recovery that actually applies, and
 *   the mic face admits the blockage (MicOff) for as long as it lasts.
 *
 * Elapsed time counts RECORDED time — encoded audio, matching what the
 * recipient will hear — never wall time: it freezes while paused, and the
 * duration cap, the minimum length and the committed durationMs all agree
 * with it. The readout is mono tabular at a stable width; a number that
 * jitters sideways as it counts is an unfinished instrument.
 *
 * Gesture and measurement are imperative: pointermove writes custom
 * properties and data attributes directly, the tape is canvas — zero React
 * renders per move or frame. React state changes only at state-machine
 * transitions.
 */

export type VoiceNoteRecorderState = 'idle' | 'arming' | 'held' | 'locked' | 'processing';

/** Why capture is blocked — the host's acquisition failure, distilled. Each
    flavor owns its honest copy. 'failure' is the component's own fourth
    flavor, surfaced internally when the encoder or the capture itself dies. */
export type VoiceNoteCaptureBlock = 'denied' | 'unavailable' | 'unsupported';

export interface VoiceNoteCommit {
  /** The recorded audio. Type matches the negotiated mimeType. */
  blob: Blob;
  /** The MIME type actually used (e.g. "audio/webm;codecs=opus"). */
  mimeType: string;
  /** RECORDED duration in milliseconds — pauses excluded, matching the
      encoded audio the recipient hears. */
  durationMs: number;
  /** Measured loudness peaks in [0,1] at ~100ms intervals of recorded time,
      downsampled to at most 320 entries — render-ready for voice-note-bubble
      or Waveform. */
  peaks: number[];
}

export interface VoiceNoteRecorderLabels {
  /** aria-label of the mic button while idle. Default "Record voice note". */
  record?: string;
  /** aria-label while waiting for the microphone. Default "Starting microphone". */
  arming?: string;
  /** aria-label while held-recording. Default "Recording — release to send". */
  recording?: string;
  /** aria-label while the commit resolves. Default "Finishing voice note". */
  processing?: string;
  /** aria-label while capture is blocked. Default "Microphone unavailable — press for details". */
  blocked?: string;
  /** Visible cancel-zone hint. Default "Slide to cancel". */
  slideToCancel?: string;
  /** Visible lock hint above the mic button. Default "Slide up to lock". */
  slideToLock?: string;
  /** aria-label of the locked-mode discard button. Default "Discard voice note". */
  discard?: string;
  /** aria-label of the pause button. Default "Pause recording". */
  pause?: string;
  /** aria-label of the resume button. Default "Resume recording". */
  resume?: string;
  /** aria-label of the locked-mode send button. Default "Send voice note". */
  send?: string;
  /** aria-label of the failure card's dismiss button. Default "Dismiss". */
  dismiss?: string;
  /** Card title when the browser blocks microphone access. Default "Microphone access blocked". */
  deniedTitle?: string;
  /** Card body for a denial — the recovery that actually applies. Default
      "Allow microphone access in your browser's site settings, then press the mic to retry." */
  deniedBody?: string;
  /** Card title when no microphone can be captured. Default "No microphone available". */
  unavailableTitle?: string;
  /** Card body for missing or busy hardware. Default
      "Check that a microphone is connected and not in use elsewhere, then press the mic to retry." */
  unavailableBody?: string;
  /** Card title when the platform cannot encode audio. Default "Recording not supported". */
  unsupportedTitle?: string;
  /** Card body for unsupported capture. Default
      "This browser or context cannot record audio — try a current browser on a secure (HTTPS) page." */
  unsupportedBody?: string;
  /** Card title when the encoder or the capture itself failed mid-flight. Default "Recording failed". */
  failureTitle?: string;
  /** Card body for capture/encoder failure. Default
      "The recording could not be captured — press the mic to try again." */
  failureBody?: string;
  /** Screen-reader announcement when recording starts. Default "Recording". */
  announcementRecording?: string;
  /** Screen-reader announcement when recording pauses. Default "Recording paused". */
  announcementPaused?: string;
  /** Screen-reader announcement when recording resumes. Default "Recording resumed". */
  announcementResumed?: string;
  /** Screen-reader announcement when a note is sent. Default "Voice note sent". */
  announcementSent?: string;
  /** Screen-reader announcement when a recording is discarded. Default "Recording discarded". */
  announcementDiscarded?: string;
}

const DEFAULT_LABELS: Required<VoiceNoteRecorderLabels> = {
  record: 'Record voice note',
  arming: 'Starting microphone',
  recording: 'Recording — release to send',
  processing: 'Finishing voice note',
  blocked: 'Microphone unavailable — press for details',
  slideToCancel: 'Slide to cancel',
  slideToLock: 'Slide up to lock',
  discard: 'Discard voice note',
  pause: 'Pause recording',
  resume: 'Resume recording',
  send: 'Send voice note',
  dismiss: 'Dismiss',
  deniedTitle: 'Microphone access blocked',
  deniedBody:
    "Allow microphone access in your browser's site settings, then press the mic to retry.",
  unavailableTitle: 'No microphone available',
  unavailableBody:
    'Check that a microphone is connected and not in use elsewhere, then press the mic to retry.',
  unsupportedTitle: 'Recording not supported',
  unsupportedBody:
    'This browser or context cannot record audio — try a current browser on a secure (HTTPS) page.',
  failureTitle: 'Recording failed',
  failureBody: 'The recording could not be captured — press the mic to try again.',
  announcementRecording: 'Recording',
  announcementPaused: 'Recording paused',
  announcementResumed: 'Recording resumed',
  announcementSent: 'Voice note sent',
  announcementDiscarded: 'Recording discarded'
};

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus'
];

/** Peaks accumulation cadence — the committed waveform resolution. */
const PEAK_INTERVAL_MS = 100;
/** Committed peaks are capped for rendering: ~32s of raw resolution, loudest-
    in-bucket beyond — a ten-minute rant still renders a faithful envelope. */
const PEAK_CAP = 320;
/** RMS gain: speech sits low in normalized float audio. */
const LEVEL_GAIN = 2.5;
/** Encoder flush timeout: the 'stop' event virtually always fires, but a
    machine that waits forever on a dead encoder is a machine that lies about
    processing. Past this, the session finalizes from the chunks it has. */
const STOP_GUARD_MS = 1500;

/**
 * Colocated CSS: everything utilities cannot express.
 *
 * - The press triad on every recorder button, the family sentence: colors
 *   snap in fast on hover (100ms) and settle out slow (150ms), scale presses
 *   in fast (110ms) and releases slow (200ms) — rest/hover/press/release as
 *   one continuous physical gesture, all on the canonical ease.
 * - --voice-note-cancel and --voice-note-lock are written imperatively per
 *   pointermove (0..1 proximity): the cancel hint reddens CONTINUOUSLY
 *   toward destructive instead of snapping at the threshold, and the strip
 *   drains as the zone nears — gesture truth, visible before the fact.
 * - The recording presence dot breathes — capture is a living channel —
 *   but freezes solid and dim while paused, and static-composed under
 *   reduced motion.
 * - Strip arrivals are one-shot keyframes (rise 3px + fade): elements that
 *   mount compose into place. They never replay — a state that did not
 *   change re-mounts nothing.
 * - The failure card arrives once with the same sentence, slightly larger.
 */
const VOICE_NOTE_RECORDER_CSS = `
[data-slot='voice-note-recorder'] {
  --voice-note-cancel: 0;
  --voice-note-lock: 0;
}

/* The interaction triad, per-property asymmetric — the family sentence at
   capture size. Scale rides the independent CSS property so it composes
   with the primitive's active translate. */
[data-slot='voice-note-mic'],
[data-slot='voice-note-discard'],
[data-slot='voice-note-pause'],
[data-slot='voice-note-send'] {
  transition-property: color, background-color, border-color, box-shadow, opacity, translate, scale;
  transition-duration: 150ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-note-mic']:hover,
[data-slot='voice-note-discard']:hover,
[data-slot='voice-note-pause']:hover,
[data-slot='voice-note-send']:hover {
  transition-duration: 100ms, 100ms, 100ms, 100ms, 100ms, 150ms, 200ms;
}
[data-slot='voice-note-mic']:active,
[data-slot='voice-note-discard']:active,
[data-slot='voice-note-pause']:active,
[data-slot='voice-note-send']:active {
  scale: 0.96;
  transition-duration: 110ms;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-mic'],
  [data-slot='voice-note-discard'],
  [data-slot='voice-note-pause'],
  [data-slot='voice-note-send'] {
    scale: 1 !important;
    transition-duration: 100ms;
  }
}

/* Strip arrivals: one-shot composition, never a replay. The stagger is
   positional — the readout arrives first, the tape follows — because the
   strip grows outward from the timer the way the gesture grows outward
   from the thumb. */
@keyframes tapra-vn-strip-in {
  from {
    opacity: 0;
    translate: 0 3px;
  }
}
[data-slot='voice-note-meter'],
[data-slot='voice-note-discard'],
[data-slot='voice-note-pause'],
[data-slot='voice-note-send'],
[data-slot='voice-note-cancel-hint'] {
  animation: tapra-vn-strip-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
[data-slot='voice-note-pause'] {
  animation-delay: 30ms;
}
[data-slot='voice-note-send'] {
  animation-delay: 50ms;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-meter'],
  [data-slot='voice-note-discard'],
  [data-slot='voice-note-pause'],
  [data-slot='voice-note-send'],
  [data-slot='voice-note-cancel-hint'] {
    animation: none;
  }
}

/* The cancel approach, continuous. The hint reddens progressively with
   proximity — color-mix proportional to the gesture, no threshold snap —
   and the strip drains: the instrument admits the audio is dying before it
   dies. The hint's lateral drift rides the gesture toward the zone. */
[data-slot='voice-note-cancel-hint'] {
  color: color-mix(
    in oklab,
    var(--destructive) calc(var(--voice-note-cancel, 0) * 100%),
    var(--muted-foreground)
  );
  opacity: calc(1 - var(--voice-note-cancel, 0) * 0.25);
  transform: translateX(calc(var(--voice-note-cancel, 0) * -0.375rem));
}
[dir='rtl'] [data-slot='voice-note-cancel-hint'] {
  transform: translateX(calc(var(--voice-note-cancel, 0) * 0.375rem));
}
[data-slot='voice-note-meter'] {
  opacity: calc(1 - var(--voice-note-cancel, 0) * 0.55);
}
[data-slot='voice-note-recorder'][data-paused] [data-slot='voice-note-meter'] {
  opacity: calc((1 - var(--voice-note-cancel, 0) * 0.55) * 0.55);
}

/* The mic itself commits to the discard semantics at the zone edge — the
   finger's destination, admitted on the surface under it. */
[data-slot='voice-note-recorder'][data-cancel-zone] [data-slot='voice-note-mic'] {
  background-color: var(--destructive);
  color: var(--destructive-foreground);
}

/* The lock hint: present at rest (discoverability) but quiet, strengthening
   with proximity — affordance, then confirmation. Anchored to the mic's
   inline-end rather than centered on it: a centered pill overflows the
   composer edge in narrow rows (the mic IS the edge), while the chevron —
   the part that must read centered — holds its position over the mic with
   fixed logical margin. */
[data-slot='voice-note-lock-hint'] {
  opacity: calc(0.5 + var(--voice-note-lock, 0) * 0.5);
  transform: translateY(calc((1 - var(--voice-note-lock, 0)) * 0.375rem));
}
[data-slot='voice-note-lock-hint'] [data-slot='voice-note-lock-chevron'] {
  color: color-mix(
    in oklab,
    var(--voice-ring, var(--primary)) calc(var(--voice-note-lock, 0) * 100%),
    var(--muted-foreground)
  );
  transform: translateY(calc(var(--voice-note-lock, 0) * -2px));
}
[data-slot='voice-note-recorder'][data-state='locked'] [data-slot='voice-note-lock-hint'],
[data-slot='voice-note-recorder'][data-state='processing'] [data-slot='voice-note-lock-hint'],
[data-slot='voice-note-recorder'][data-state='idle'] [data-slot='voice-note-cancel-hint'],
[data-slot='voice-note-recorder'][data-state='arming'] [data-slot='voice-note-cancel-hint'] {
  opacity: 0;
}

/* The presence dot: capture is a living channel, so it breathes — slowly,
   once per 1.6s, inside a tight alpha band. Paused it holds solid and dim:
   the channel is open but suspended, neither live nor dead. Processing
   settles it lower still: the channel is closed, the artifact is what
   remains. Reduced motion keeps it static at full presence — the
   information (capturing / suspended / finishing) never lived in the
   motion, it lives in the value. */
@keyframes tapra-vn-presence {
  0%, 100% {
    opacity: 1;
  }
  50% {
    opacity: 0.42;
  }
}
[data-slot='voice-note-presence'] {
  animation: tapra-vn-presence 1.6s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}
[data-slot='voice-note-recorder'][data-paused] [data-slot='voice-note-presence'] {
  animation: none;
  opacity: 0.45;
}
[data-slot='voice-note-recorder'][data-state='processing'] [data-slot='voice-note-presence'] {
  animation: none;
  opacity: 0.3;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-presence'] {
    animation: none;
  }
}

/* The tape dims while paused — suspended, not silent: the difference
   between a channel on hold and a microphone hearing nothing. */
[data-slot='voice-note-meter'] [data-slot='live-waveform'] {
  transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-note-recorder'][data-paused] [data-slot='voice-note-meter'] [data-slot='live-waveform'] {
  opacity: 0.35;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-meter'] [data-slot='live-waveform'] {
    transition: none;
  }
}

/* The face morphs — mic/spinner/blocked on the mic button, pause/mic on the
   pause control, send/spinner on the commit: glyphs share one center and
   crossfade through a mid-scale, the family's icon sentence at capture
   size. The departing glyph clears fast, the arriving one settles slow, so
   no state ever pops the glyph the user is looking at. */
[data-slot='voice-note-mic-face'],
[data-slot='voice-note-pause-face'],
[data-slot='voice-note-send-face'] {
  transition-property: opacity, scale;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-note-mic-face'][data-active],
[data-slot='voice-note-pause-face'][data-active],
[data-slot='voice-note-send-face'][data-active] {
  transition-duration: 240ms;
}
[data-slot='voice-note-mic-face']:not([data-active]),
[data-slot='voice-note-pause-face']:not([data-active]),
[data-slot='voice-note-send-face']:not([data-active]) {
  transition-duration: 130ms;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-mic-face'],
  [data-slot='voice-note-pause-face'],
  [data-slot='voice-note-send-face'] {
    transition-duration: 100ms !important;
    scale: 1 !important;
  }
}

/* The failure card: one composed arrival — rise and fade, once. */
@keyframes tapra-vn-card-in {
  from {
    opacity: 0;
    translate: 0 6px;
  }
}
[data-slot='voice-note-card'] {
  animation: tapra-vn-card-in 200ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-note-card'] {
    animation: none;
  }
}
`;

export interface VoiceNoteRecorderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onError'> {
  /**
   * The injected microphone stream — the host owns getUserMedia entirely.
   * May be null while idle: pressing the mic button then fires
   * onStartRequested and arms the recorder instead.
   */
  stream?: MediaStream | null;
  /** Optional pre-built analyser binding. When omitted, one is created
      internally from the injected stream — the component never acquires
      audio input, only analyzes what it is given. */
  binding?: AudioAnalyserBinding | null;
  /**
   * The host's acquisition verdict, when acquisition has failed. Pass the
   * distilled form of your capture hook's error: 'denied' for permission
   * refusals (NotAllowedError), 'unavailable' for missing or busy hardware
   * (NotFoundError/NotReadableError), 'unsupported' for insecure contexts
   * or absent mediaDevices. While set, the recorder exits any pending
   * arming and composes the honest card — with the recovery that actually
   * applies. Pressing the mic still fires onStartRequested: the press IS
   * the retry. Clear the verdict when acquisition becomes possible again.
   */
  captureBlocked?: VoiceNoteCaptureBlock | null;
  /** Fires once per press that finds no stream — the host's cue to start
      microphone acquisition inside the user gesture. */
  onStartRequested?: () => void;
  /** Fires with the finished recording: blob, mimeType, duration and the
      measured peaks. Assembled asynchronously right after the gesture ends. */
  onCommit?: (commit: VoiceNoteCommit) => void;
  /** Fires when a recording or pending start is discarded — by slide, by
      Escape, by discard button, by an under-length accidental tap, or by a
      capture failure mid-flight. */
  onCancel?: () => void;
  /** Fires on every state-machine transition — the host's cue to compose
      around the recorder: collapse the text input while recording, disable
      sibling sends, mirror the machine elsewhere. */
  onStateChange?: (state: VoiceNoteRecorderState) => void;
  /** Recording surface errors (unsupported MediaRecorder, encoder failure,
      capture dying mid-recording). User-facing wording is the host's — the
      Error message is technical. The component composes its own honest card
      for every one of these regardless; this callback is for hosts that log
      or mirror. */
  onError?: (error: Error) => void;
  /** Maximum recorded length in ms — committing automatically when reached.
      Default 120000 (two minutes, the messaging-app norm). Pauses do not
      consume the budget: it counts recorded time. */
  maxDurationMs?: number;
  /** Recordings shorter than this are discarded silently. Default 500ms. */
  minDurationMs?: number;
  /** Horizontal slide distance in px that arms the cancel zone. Default 88. */
  cancelThresholdPx?: number;
  /** Upward slide distance in px that locks the recording. Default 72. */
  lockThresholdPx?: number;
  /** Disables the mic button — the host's stream lifecycle may require it. */
  disabled?: boolean;
  /** aria-label and visible-copy overrides. */
  labels?: VoiceNoteRecorderLabels;
  /** Level gain for the measured peaks and the tape alike — raise for quiet
      microphones. Default 2.5. */
  sensitivity?: number;
}

function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const candidate of MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate)) return candidate;
    } catch {
      // isTypeSupported throwing is a malformed-candidate signal, not fatal.
    }
  }
  return '';
}

export function VoiceNoteRecorder({
  stream = null,
  binding: injectedBinding = null,
  captureBlocked = null,
  onStartRequested,
  onCommit,
  onCancel,
  onStateChange,
  onError,
  maxDurationMs = 120_000,
  minDurationMs = 500,
  cancelThresholdPx = 88,
  lockThresholdPx = 72,
  disabled = false,
  labels,
  sensitivity = LEVEL_GAIN,
  className,
  ...props
}: VoiceNoteRecorderProps) {
  const merged = { ...DEFAULT_LABELS, ...labels };
  const [state, setState] = useState<VoiceNoteRecorderState>('idle');
  const stateRef = useRef(state);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const ownerPointerRef = useRef<number | null>(null);
  const gestureStartRef = useRef<{ x: number; y: number } | null>(null);
  const cancelZoneRef = useRef(false);
  /** Set at the moment a lock transition is initiated while focus sat on the
      mic button. Cannot be derived after the fact: the mic unmounts in the
      same commit and activeElement falls back to <body> before any effect
      runs — the one-frame-old rescue read focus that was already gone. */
  const focusSendOnLockRef = useRef(false);

  // Recording internals — refs, never React state: they mutate per frame.
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const peaksRef = useRef<number[]>([]);
  /** Recorded-time bookkeeping: `recordedMs` is frozen encoded time from
      completed segments; `resumedAtRef` starts the live one. Pauses suspend
      the live segment, so elapsed, the cap and durationMs all count exactly
      what the recipient will hear. */
  const recordedMsRef = useRef(0);
  const resumedAtRef = useRef(0);
  /** Frozen at commit time: the duration the session resolution reports.
      Reading the clock at 'stop'-event time would inflate the duration by
      the encoder's own flush latency — time the artifact does not contain. */
  const finalDurationRef = useRef<number | null>(null);
  /** When processing began: the dwell floor is measured from here. */
  const processingStartedAtRef = useRef(0);
  const processingSettleTimerRef = useRef<number | null>(null);
  const discardRef = useRef(false);
  const peakTimerRef = useRef<number | null>(null);
  const stopGuardRef = useRef<number | null>(null);

  // The failure surface: internal capture/encoder verdicts compose through
  // the same card as the host's captureBlocked.
  const [internalBlock, setInternalBlock] = useState<VoiceNoteCaptureBlock | 'failure' | null>(
    null
  );
  /** The flavor the user dismissed — re-shown only when a NEW verdict of a
      different flavor arrives, or the user retries (press) and fails again. */
  const [dismissedBlock, setDismissedBlock] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const announceFlipRef = useRef(false);
  const cardId = useId();

  const stableCommit = useStableCallback((commit: VoiceNoteCommit) => onCommit?.(commit));
  const stableCancel = useStableCallback(() => onCancel?.());
  const stableError = useStableCallback((error: Error) => onError?.(error));
  const stableStartRequest = useStableCallback(() => onStartRequested?.());

  // The analyser: injected binding wins; otherwise one is derived from the
  // injected stream internally. Audio input is never acquired here.
  const { binding: internalBinding } = useStreamAnalyser(injectedBinding ? null : stream);
  const binding = injectedBinding ?? internalBinding;
  const bindingRef = useRef(binding);
  const sensitivityRef = useRef(sensitivity);
  const streamRef = useRef(stream);

  // Ref mirrors sync in effects, never during render: an abandoned concurrent
  // render would otherwise leak its values into live gesture handlers (the
  // same rule use-stable-callback documents for closures).
  useEffect(() => {
    stateRef.current = state;
    onStateChange?.(state);
    // onStateChange is not in the deps: a parent passing an inline arrow must
    // not re-fire the notification on unrelated renders — it fires on
    // transitions, by definition of the machine.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
  }, [state]);
  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => {
    bindingRef.current = binding;
  }, [binding]);
  useEffect(() => {
    sensitivityRef.current = sensitivity;
  }, [sensitivity]);
  useEffect(() => {
    streamRef.current = stream;
  }, [stream]);

  const mergedRef = useRef(merged);
  useEffect(() => {
    mergedRef.current = merged;
  });

  /** State transitions speak once, politely — never the ticking clock. The
      alternating zero-width non-joiner forces re-announcement when the same
      sentence repeats in consecutive sessions. */
  const announce = useStableCallback((text: string) => {
    announceFlipRef.current = !announceFlipRef.current;
    // ‌ is a zero-width non-joiner: invisible, and it makes two
    // consecutive identical sentences differ so the live region re-speaks.
    setAnnouncement(announceFlipRef.current ? `${text}‌` : text);
  });

  const writeGesture = useStableCallback((cancelProgress: number, lockProgress: number) => {
    const root = rootRef.current;
    if (!root) return;
    root.style.setProperty('--voice-note-cancel', cancelProgress.toFixed(3));
    root.style.setProperty('--voice-note-lock', lockProgress.toFixed(3));
    if (cancelProgress >= 1 !== cancelZoneRef.current) {
      cancelZoneRef.current = cancelProgress >= 1;
      if (cancelZoneRef.current) root.setAttribute('data-cancel-zone', '');
      else root.removeAttribute('data-cancel-zone');
    }
  });

  const resetGesturePaint = useStableCallback(() => {
    cancelZoneRef.current = false;
    const root = rootRef.current;
    if (!root) return;
    root.style.setProperty('--voice-note-cancel', '0');
    root.style.setProperty('--voice-note-lock', '0');
    root.removeAttribute('data-cancel-zone');
  });

  const encodedElapsedMs = useStableCallback(() => {
    const live = pausedRef.current ? 0 : performance.now() - resumedAtRef.current;
    return recordedMsRef.current + Math.max(0, live);
  });

  const clearStopGuard = useStableCallback(() => {
    if (stopGuardRef.current !== null) {
      window.clearTimeout(stopGuardRef.current);
      stopGuardRef.current = null;
    }
  });

  /** Tear down the active MediaRecorder session exactly once. */
  const stopRecorderSession = useStableCallback((discard: boolean) => {
    discardRef.current = discard;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (peakTimerRef.current !== null) {
      window.clearInterval(peakTimerRef.current);
      peakTimerRef.current = null;
    }
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // An already-stopped encoder is the discard path's happiest outcome.
      }
    } else if (discard) {
      // Nothing was ever encoded — chunks and peaks die here.
      chunksRef.current = [];
      peaksRef.current = [];
    }
  });

  const finishTo = useStableCallback((next: 'idle', cancelled: boolean) => {
    setState(next);
    setPaused(false);
    ownerPointerRef.current = null;
    gestureStartRef.current = null;
    resetGesturePaint();
    if (cancelled) stableCancel();
  });

  /** Leave processing. The work ends when the encoder says so — but the
      COMPOSITION has a floor: a flush that resolves in 40ms must not read
      as the strip popping out of existence. The dwell is presentational,
      never informational: the machine is genuinely done, the controls are
      genuinely inert — the floor only holds the finished frame long enough
      for the eye to read "finishing" before "finished". 240ms: one beat of
      the canonical 200ms close plus margin. */
  const settleProcessing = useStableCallback(() => {
    const elapsed = performance.now() - processingStartedAtRef.current;
    const remaining = 240 - elapsed;
    if (remaining <= 0) {
      setState((current) => (current === 'processing' ? 'idle' : current));
      return;
    }
    if (processingSettleTimerRef.current !== null) return;
    processingSettleTimerRef.current = window.setTimeout(() => {
      processingSettleTimerRef.current = null;
      setState((current) => (current === 'processing' ? 'idle' : current));
    }, remaining);
  });

  /** Cancel the recording or pending start, discarding everything. Never
      fires in processing: the commit decision was already made and the
      machine owes the artifact. */
  const cancelRecording = useStableCallback(() => {
    if (stateRef.current === 'idle' || stateRef.current === 'processing') return;
    focusSendOnLockRef.current = false; // dead sessions carry no focus intent
    stopRecorderSession(true);
    finishTo('idle', true);
    announce(mergedRef.current.announcementDiscarded);
  });

  /** Commit: stop the encoder; the blob assembles in the stop resolution.
      The processing state is the honest gap between the gesture and the
      artifact — entered immediately so the machine never appears idle
      while it is still working. */
  const commitRecording = useStableCallback(() => {
    if (stateRef.current !== 'held' && stateRef.current !== 'locked') return;
    // Freeze the recorded total BEFORE the flush: the duration the commit
    // reports is the recording's length at the moment of the decision, never
    // inflated by the encoder's own flush latency — time the artifact does
    // not contain.
    if (!pausedRef.current) {
      recordedMsRef.current += performance.now() - resumedAtRef.current;
    }
    finalDurationRef.current = recordedMsRef.current;
    processingStartedAtRef.current = performance.now();
    setPaused(false);
    stopRecorderSession(false);
    setState('processing');
    ownerPointerRef.current = null;
    gestureStartRef.current = null;
    resetGesturePaint();
    clearStopGuard();
    stopGuardRef.current = window.setTimeout(() => {
      // The encoder never confirmed. Finalize from whatever landed and let
      // the machine leave processing — waiting forever would be the lie.
      settleProcessing();
    }, STOP_GUARD_MS);
  });

  /** Pause or resume a locked recording — the encoder itself suspends, so
      the gap never exists in the artifact. Held recordings cannot pause:
      the finger is already the commitment. */
  const togglePause = useStableCallback(() => {
    if (stateRef.current !== 'locked') return;
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (pausedRef.current) {
      try {
        recorder.resume();
        resumedAtRef.current = performance.now();
        setPaused(false);
        announce(mergedRef.current.announcementResumed);
      } catch {
        // A resume failure keeps the pause — the frozen timer stays honest.
      }
    } else {
      try {
        recorder.pause();
        recordedMsRef.current += performance.now() - resumedAtRef.current;
        setPaused(true);
        announce(mergedRef.current.announcementPaused);
      } catch {
        // A pause failure keeps the recording live — same honesty, other side.
      }
    }
  });

  /** Compose a new internal verdict. Any failure is a NEW truth: the
      dismissal of an older verdict never hides it. */
  const failCapture = useStableCallback((flavor: VoiceNoteCaptureBlock | 'failure') => {
    setDismissedBlock(null);
    setInternalBlock(flavor);
  });

  /** Begin encoding against the current stream. Precondition: stream exists. */
  const beginRecording = useStableCallback((mode: 'held' | 'locked') => {
    const mediaStream = streamRef.current;
    if (!mediaStream) return false;
    if (typeof MediaRecorder === 'undefined') {
      failCapture('unsupported');
      stableError(new Error('MediaRecorder is not supported in this browser.'));
      return false;
    }
    const mimeType = pickMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(mediaStream, { mimeType })
        : new MediaRecorder(mediaStream);
    } catch (cause) {
      failCapture('failure');
      stableError(cause instanceof Error ? cause : new Error('Could not start the recorder.'));
      return false;
    }

    chunksRef.current = [];
    peaksRef.current = [];
    discardRef.current = false;
    recordedMsRef.current = 0;
    resumedAtRef.current = performance.now();
    finalDurationRef.current = null;
    recorderRef.current = recorder;

    // A microphone dying mid-recording (unplug, Bluetooth dropout) ends its
    // tracks. Silently encoding the silence that follows would produce a
    // truncated note indistinguishable from an intentional one — the worst
    // lie a capture surface can tell. Discard and report instead.
    const onTrackEnded = () => {
      if (stateRef.current !== 'held' && stateRef.current !== 'locked') return;
      failCapture('failure');
      stableError(new Error('The microphone disconnected during recording.'));
      stopRecorderSession(true);
      finishTo('idle', true);
      announce(mergedRef.current.announcementDiscarded);
    };
    for (const track of mediaStream.getAudioTracks()) {
      track.addEventListener('ended', onTrackEnded);
    }
    const detachTrackListeners = () => {
      for (const track of mediaStream.getAudioTracks()) {
        track.removeEventListener('ended', onTrackEnded);
      }
    };

    /** The commit resolution, exactly once — encoder flush or guard timeout. */
    let resolved = false;
    const resolveSession = () => {
      if (resolved) return;
      resolved = true;
      detachTrackListeners();
      clearStopGuard();
      const durationMs = finalDurationRef.current ?? encodedElapsedMs();
      const chunks = chunksRef.current;
      const peaks = downsamplePeaks(peaksRef.current, PEAK_CAP);
      chunksRef.current = [];
      peaksRef.current = [];
      if (discardRef.current) return;
      // Under-length accidental taps discard silently — the universal
      // messaging-app rule: a slip must never produce an empty bubble.
      if (durationMs < minDurationMs || chunks.length === 0) {
        stableCancel();
        return;
      }
      const type = recorder.mimeType || mimeType || 'audio/webm';
      stableCommit({
        blob: new Blob(chunks, { type }),
        mimeType: type,
        durationMs,
        peaks
      });
      // "Sent" speaks when the artifact EXISTS, never at the gesture —
      // an under-length slip announces nothing, because nothing happened.
      announce(mergedRef.current.announcementSent);
    };

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    });
    recorder.addEventListener('stop', () => {
      resolveSession();
      // The machine leaves processing when its work ends — through the
      // dwell floor, so a fast flush still reads as a composed beat rather
      // than the strip popping out of existence.
      settleProcessing();
    });
    recorder.addEventListener('error', (event) => {
      // A dead encoder will never flush: stop waiting on it. Discard the
      // partial session — a truncated note is a lie — and compose the
      // failure card. finishTo runs here because 'stop' may never come.
      detachTrackListeners();
      failCapture('failure');
      stableError(
        event instanceof ErrorEvent && event.error instanceof Error
          ? event.error
          : new Error('The recorder failed.')
      );
      stopRecorderSession(true);
      finishTo('idle', true);
      announce(mergedRef.current.announcementDiscarded);
    });

    try {
      recorder.start(250);
    } catch (cause) {
      recorderRef.current = null;
      detachTrackListeners();
      failCapture('failure');
      stableError(cause instanceof Error ? cause : new Error('Could not start the recorder.'));
      return false;
    }

    // Peaks accumulation: interval-driven so it survives rAF throttling
    // honestly (samples thin in backgrounded tabs — measured, never
    // invented). Paused spans push nothing: the committed waveform matches
    // the encoded audio, which suspended too.
    const scratch = new Float32Array(2048) as Float32Array<ArrayBuffer>;
    peakTimerRef.current = window.setInterval(() => {
      if (pausedRef.current) return;
      const analyser = bindingRef.current;
      let level = 0;
      if (analyser?.node) {
        const length = analyser.readTimeDomain(scratch);
        let power = 0;
        for (let index = 0; index < length; index += 1) {
          power += scratch[index] * scratch[index];
        }
        level = length ? Math.sqrt(power / length) : 0;
      }
      if (peaksRef.current.length < 6000) {
        peaksRef.current.push(clamp01(level * sensitivityRef.current));
      }
      // The auto-commit cap lives here because the interval already ticks —
      // and it counts RECORDED time, so pauses never eat the budget.
      if (encodedElapsedMs() >= maxDurationMs) {
        commitRecording();
      }
    }, PEAK_INTERVAL_MS);

    setState(mode);
    announce(mergedRef.current.announcementRecording);
    return true;
  });

  // Arming resolution: the stream arrived while the press is still held —
  // the recording begins mid-gesture, seamless. Pointer-armed gestures stay
  // held recordings; keyboard-armed starts are locked from birth.
  useEffect(() => {
    if (state !== 'arming' || !stream) return;
    const mode = ownerPointerRef.current !== null ? 'held' : 'locked';
    if (!beginRecording(mode)) finishTo('idle', false);
  }, [stream, state, beginRecording, finishTo]);

  // Arming failure resolution: the host's verdict arriving mid-arm exits the
  // spinner into the honest card. A machine that keeps spinning for a
  // microphone it will never get is the exact lie this surface exists
  // never to tell.
  useEffect(() => {
    if (!captureBlocked) return;
    if (stateRef.current === 'arming') {
      ownerPointerRef.current = null;
      gestureStartRef.current = null;
      resetGesturePaint();
      setState('idle');
    }
  }, [captureBlocked, resetGesturePaint]);

  // A working stream clears the machine's own verdicts: capture exists,
  // so every "cannot capture" truth has expired. The host's captureBlocked
  // is the host's to clear.
  useEffect(() => {
    if (stream) setInternalBlock(null);
  }, [stream]);

  // The host verdict's dismissal is per-VERDICT, not per-flavor-name: a new
  // failure — even the same flavor, a failed retry — is a new truth and
  // re-composes its card. Only exact repetition (the verdict never changed)
  // stays dismissed.
  const previousCaptureBlockedRef = useRef(captureBlocked);
  useEffect(() => {
    if (captureBlocked !== previousCaptureBlockedRef.current) {
      previousCaptureBlockedRef.current = captureBlocked;
      if (captureBlocked) setDismissedBlock(null);
    }
  }, [captureBlocked]);

  // Elapsed time: imperative text writes — no React renders for a ticking
  // clock. Counts RECORDED time: frozen while paused, matching the encoded
  // audio the recipient will hear, so the number never claims time the
  // artifact does not contain. Processing paints its final value once and
  // holds it: the recording ended at the commit decision, and a timer that
  // kept climbing while the encoder flushed would be billing the artifact
  // for the machine's own overhead.
  useEffect(() => {
    if (state !== 'held' && state !== 'locked' && state !== 'processing') return;
    const paint = () => {
      const node = elapsedRef.current;
      if (!node) return;
      const ms =
        state === 'processing' ? (finalDurationRef.current ?? encodedElapsedMs()) : encodedElapsedMs();
      node.textContent = formatClock(ms / 1000);
    };
    paint();
    if (state === 'processing') return;
    const timer = window.setInterval(paint, 200);
    return () => window.clearInterval(timer);
  }, [state, encodedElapsedMs]);

  // Unmount mid-recording: the encoder stops and the audio discards — a
  // destroyed composer must never leak a mic session or commit a ghost note.
  useEffect(() => {
    return () => {
      discardRef.current = true;
      if (peakTimerRef.current !== null) window.clearInterval(peakTimerRef.current);
      if (stopGuardRef.current !== null) window.clearTimeout(stopGuardRef.current);
      if (processingSettleTimerRef.current !== null) {
        window.clearTimeout(processingSettleTimerRef.current);
      }
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // best effort on teardown
        }
      }
    };
  }, []);

  /* ---------------------------- gesture wiring --------------------------- */

  const handlePointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || event.button !== 0) return;
    if (ownerPointerRef.current !== null) return; // multi-touch never hijacks
    ownerPointerRef.current = event.pointerId;
    gestureStartRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);

    if (stateRef.current !== 'idle') return;
    // A fresh pointer session never inherits a previous session's keyboard
    // focus intent: the slide-to-lock overwrite below re-derives it live.
    focusSendOnLockRef.current = false;
    // Every genuine attempt clears the machine's old verdict: the retry IS
    // the recovery the card promised.
    setInternalBlock(null);
    setDismissedBlock(null);
    if (streamRef.current) {
      beginRecording('held');
    } else {
      stableStartRequest();
      setState('arming');
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerId !== ownerPointerRef.current) return;
    const start = gestureStartRef.current;
    if (!start || (stateRef.current !== 'held' && stateRef.current !== 'arming')) return;

    // Cancel progress: distance toward inline-start, resolved physically from
    // the element's own direction — left in LTR, right in RTL, never a prop.
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const dx = (event.clientX - start.x) * (rtl ? 1 : -1);
    const dy = start.y - event.clientY;
    const cancelProgress = clamp01(dx / Math.max(1, cancelThresholdPx));
    const lockProgress = clamp01(dy / Math.max(1, lockThresholdPx));
    writeGesture(cancelProgress, lockProgress);

    if (lockProgress >= 1 && stateRef.current === 'held') {
      // Hands-free: the gesture ends logically — release means nothing now.
      // Capture focus intent NOW: the mic unmounts in the lock commit and
      // activeElement collapses to <body> before any effect can check it.
      focusSendOnLockRef.current = document.activeElement === event.currentTarget;
      ownerPointerRef.current = null;
      gestureStartRef.current = null;
      resetGesturePaint();
      setState('locked');
    }
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.pointerId !== ownerPointerRef.current) return;
    const cancelledByGesture = cancelZoneRef.current;
    ownerPointerRef.current = null;
    gestureStartRef.current = null;

    if (stateRef.current === 'arming') {
      finishTo('idle', true);
      return;
    }
    if (stateRef.current !== 'held') return;
    if (event.type === 'pointercancel' || cancelledByGesture) {
      cancelRecording();
    } else {
      commitRecording();
    }
  };

  const activeBlock = internalBlock ?? captureBlocked;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      if (stateRef.current !== 'idle' && stateRef.current !== 'processing') {
        event.preventDefault();
        cancelRecording();
        return;
      }
      // Escape at rest dismisses the failure card — the small honest exit.
      if (activeBlock) {
        event.preventDefault();
        setDismissedBlock(activeBlock);
      }
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (disabled) return;
    // Enter/Space activation is handled manually ONLY on the mic button —
    // the locked-mode Send/Discard/Pause buttons keep their native click
    // trains, and intercepting their keys here would double-commit.
    const target = event.target as HTMLElement | null;
    if (!target?.closest('[data-slot="voice-note-mic"]')) return;
    // Keyboard is always toggle semantics: a key cannot hold. Prevent the
    // native click train so the press never double-fires.
    event.preventDefault();
    if (event.repeat) return;
    if (stateRef.current === 'idle') {
      ownerPointerRef.current = null;
      gestureStartRef.current = null;
      // Keyboard starts are locked (or lock-resolving arming) by definition,
      // and the keydown's target IS the focused element — capture the focus
      // intent before the commit, because the unmount erases the evidence.
      focusSendOnLockRef.current = true;
      setInternalBlock(null);
      setDismissedBlock(null);
      if (streamRef.current) {
        beginRecording('locked');
      } else {
        stableStartRequest();
        setState('arming');
      }
    } else if (stateRef.current === 'held' || stateRef.current === 'locked') {
      commitRecording();
    }
  };

  const recording = state === 'held' || state === 'locked';

  // The card composes whenever a live verdict exists — unless the user
  // dismissed THIS verdict. Pressing the mic (the retry) re-arms it.
  const cardVisible = activeBlock !== null && dismissedBlock !== activeBlock;

  const micLabel = activeBlock
    ? merged.blocked
    : state === 'arming'
      ? merged.arming
      : state === 'processing'
        ? merged.processing
        : recording
          ? merged.recording
          : merged.record;

  // Locking hides the mic button. If the gesture that locked it started from
  // focus ON the mic, focus must not collapse to <body>: keyboard users would
  // lose their place (and their Escape) inside their own recording. The send
  // button is the action the lock gesture means, so it inherits the focus —
  // but only when the mic had it; a mouse-driven lock must never steal it.
  // The intent is captured at transition time (see focusSendOnLockRef): the
  // mic unmounts in this same commit, so activeElement can no longer testify.
  // No reset in the non-locked branch: the arming commit passes through this
  // effect BEFORE the stream resolves the lock, and clearing there would
  // erase the intent mid-flight (the exact failure this ref exists to fix).
  // The flag is consumed on use and re-armed at the next gesture start.
  useEffect(() => {
    if (state !== 'locked') return;
    if (!focusSendOnLockRef.current) return;
    focusSendOnLockRef.current = false;
    rootRef.current?.querySelector<HTMLElement>('[data-slot="voice-note-send"]')?.focus();
  }, [state]);

  const blockCopy = activeBlock
    ? {
        denied: { title: merged.deniedTitle, body: merged.deniedBody },
        unavailable: { title: merged.unavailableTitle, body: merged.unavailableBody },
        unsupported: { title: merged.unsupportedTitle, body: merged.unsupportedBody },
        failure: { title: merged.failureTitle, body: merged.failureBody }
      }[activeBlock]
    : null;

  return (
    // Gesture capture lives on the mic button itself; the root carries the
    // state machine for CSS. Keyboard activation is handled manually on both
    // the button and the strip so Escape reaches every recording surface.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={rootRef}
      data-slot='voice-note-recorder'
      data-state={state}
      data-paused={paused || undefined}
      data-capture={activeBlock ?? undefined}
      className={cn('relative flex min-w-0 flex-1 items-center justify-end gap-2', className)}
      onKeyDown={handleKeyDown}
      {...props}
    >
      {/* React 19 hoists and dedupes <style> only when BOTH href and
          precedence are present — precedence alone renders inline per
          instance, once per recorder on the page. */}
      <style href='tapra-voice-note-recorder' precedence='tapra-registry'>
        {VOICE_NOTE_RECORDER_CSS}
      </style>
      {recording || state === 'processing' ? (
        <>
          {state === 'held' ? (
            <span
              data-slot='voice-note-cancel-hint'
              className='text-muted-foreground flex shrink-0 items-center gap-1 text-xs font-medium select-none'
            >
              <Trash2 aria-hidden='true' className='size-3.5' />
              {merged.slideToCancel}
            </span>
          ) : (
            <Button
              type='button'
              variant='ghost'
              size='icon'
              data-slot='voice-note-discard'
              aria-label={merged.discard}
              disabled={state === 'processing'}
              onClick={cancelRecording}
              className='text-destructive hover:bg-destructive/10 size-9 shrink-0 rounded-full'
            >
              <X aria-hidden='true' className='size-4' />
            </Button>
          )}
          <div data-slot='voice-note-meter' className='flex min-w-0 flex-1 items-center gap-1.5'>
            {/* The presence dot: capture's pulse — 5px, inside the keep-list's
                tiny-status-dot exemption, so it stays circular in every theme. */}
            <span
              data-slot='voice-note-presence'
              aria-hidden='true'
              className='size-[5px] shrink-0 rounded-full bg-[var(--voice-ring,var(--primary))]'
            />
            <span
              data-slot='voice-note-elapsed'
              ref={elapsedRef}
              dir='ltr'
              className='shrink-0 font-mono text-[11px] leading-none font-medium tabular-nums opacity-80'
            >
              0:00
            </span>
            {/* The tape: the family's capture language, measuring the same
                analyser the peaks accumulate from — what you see while
                recording IS the shape the committed bubble renders. Paused or
                processing, its binding cuts to null and the tape drains
                honestly: a suspended (or finished) channel is not capturing,
                and a meter that kept dancing would be lying. Capture presence
                inks in --voice-ring, never destructive — red belongs to the
                cancel semantics alone. */}
            <LiveWaveform
              binding={paused || state === 'processing' ? null : binding}
              mode='scrolling'
              height={18}
              barWidth={2}
              barGap={1}
              barRadius={1}
              minBarHeight={2}
              fadeWidth={12}
              sensitivity={sensitivity / LEVEL_GAIN}
              className='min-w-16 flex-1 text-[var(--voice-ring,var(--primary))] [--waveform-color:var(--voice-ring,var(--primary))]'
            />
          </div>
          {state !== 'held' && (
            <>
              {state === 'processing' ? null : (
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  data-slot='voice-note-pause'
                  aria-label={paused ? merged.resume : merged.pause}
                  aria-pressed={paused}
                  onClick={togglePause}
                  className='size-9 shrink-0 rounded-full'
                >
                  {/* The pause face is a composed morph: pause bars and the mic
                      share one center, crossfading through a mid-scale — the
                      transport family sentence. Neither glyph ever mirrors:
                      pause and mic are directionless. */}
                  <span className='relative grid size-4 place-items-center'>
                    <span
                      data-slot='voice-note-pause-face'
                      data-active={!paused || undefined}
                      aria-hidden='true'
                      className={cn(
                        'col-start-1 row-start-1 flex items-center justify-center',
                        paused ? 'scale-[0.55] opacity-0' : 'scale-100 opacity-100'
                      )}
                    >
                      <Pause className='size-4 fill-current' />
                    </span>
                    <span
                      data-slot='voice-note-pause-face'
                      data-active={paused || undefined}
                      aria-hidden='true'
                      className={cn(
                        'col-start-1 row-start-1 flex items-center justify-center',
                        paused ? 'scale-100 opacity-100' : 'scale-[0.55] opacity-0'
                      )}
                    >
                      <Mic className='size-4' />
                    </span>
                  </span>
                </Button>
              )}
              <Button
                type='button'
                data-slot='voice-note-send'
                aria-label={state === 'processing' ? merged.processing : merged.send}
                disabled={state === 'processing'}
                onClick={commitRecording}
                className='size-9 shrink-0 rounded-full'
              >
                {/* The send face morphs too: in processing the action the
                    user pressed becomes the spinner — the machine working on
                    exactly the request it was given, in exactly the place it
                    was asked. Send mirrors (forward IS a direction); the
                    spinner is directionless. */}
                <span className='relative grid size-4 place-items-center'>
                  <span
                    data-slot='voice-note-send-face'
                    data-active={state !== 'processing' || undefined}
                    aria-hidden='true'
                    className={cn(
                      'col-start-1 row-start-1 flex items-center justify-center',
                      state === 'processing' ? 'scale-[0.55] opacity-0' : 'scale-100 opacity-100'
                    )}
                  >
                    <Send className='size-4 rtl:-scale-x-100' />
                  </span>
                  <span
                    data-slot='voice-note-send-face'
                    data-active={state === 'processing' || undefined}
                    aria-hidden='true'
                    className={cn(
                      'col-start-1 row-start-1 flex items-center justify-center',
                      state === 'processing' ? 'scale-100 opacity-100' : 'scale-[0.55] opacity-0'
                    )}
                  >
                    <Loader2 className='size-4 animate-spin motion-reduce:animate-none' />
                  </span>
                </span>
              </Button>
            </>
          )}
        </>
      ) : null}
      <span className='relative inline-flex shrink-0'>
        {state === 'held' && (
          <span
            data-slot='voice-note-lock-hint'
            aria-hidden='true'
            className='pointer-events-none absolute -top-9 end-0 flex flex-col items-end'
          >
            <ChevronUp data-slot='voice-note-lock-chevron' className='me-[11px] size-3.5' />
            <span className='bg-muted rounded-full px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap'>
              {merged.slideToLock}
            </span>
          </span>
        )}
        {state !== 'locked' && state !== 'processing' && (
          <Button
            type='button'
            data-slot='voice-note-mic'
            data-state={state}
            variant={recording ? 'destructive' : 'ghost'}
            size='icon'
            aria-label={micLabel}
            aria-describedby={cardVisible ? cardId : undefined}
            disabled={disabled}
            // touch-none is load-bearing, not polish: the hold-and-slide
            // gestures die the moment the browser claims the touch for
            // scrolling or overscroll navigation — the finger's moves never
            // arrive and the release lands as a commit the user meant as a
            // cancel. The gesture surface owns the touch from pointerdown.
            className='size-9 touch-none rounded-full'
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
          >
            {/* The mic face is a composed morph, not a swap: mic, spinner and
                blocked share one center, each crossfading through a mid-scale —
                every transition has both an enter and an exit, so arming into
                recording (or failing into blocked) never pops the glyph the
                user is looking at. Processing never reaches this button: the
                mic steps out while the commit resolves, and the send face
                carries the spinner instead. */}
            <span className='relative grid size-4 place-items-center'>
              <span
                data-slot='voice-note-mic-face'
                data-active={
                  state !== 'arming' && !activeBlock ? true : undefined
                }
                aria-hidden='true'
                className={cn(
                  'col-start-1 row-start-1 flex items-center justify-center',
                  state !== 'arming' && !activeBlock
                    ? 'scale-100 opacity-100'
                    : 'scale-[0.55] opacity-0'
                )}
              >
                <Mic className='size-4' />
              </span>
              <span
                data-slot='voice-note-mic-face'
                data-active={state === 'arming' ? true : undefined}
                aria-hidden='true'
                className={cn(
                  'col-start-1 row-start-1 flex items-center justify-center',
                  state === 'arming' ? 'scale-100 opacity-100' : 'scale-[0.55] opacity-0'
                )}
              >
                <Loader2 className='size-4 animate-spin motion-reduce:animate-none' />
              </span>
              <span
                data-slot='voice-note-mic-face'
                data-active={
                  activeBlock && state !== 'arming' ? true : undefined
                }
                aria-hidden='true'
                className={cn(
                  'col-start-1 row-start-1 flex items-center justify-center text-destructive',
                  activeBlock && state !== 'arming'
                    ? 'scale-100 opacity-100'
                    : 'scale-[0.55] opacity-0'
                )}
              >
                <MicOff className='size-4' />
              </span>
            </span>
          </Button>
        )}
      </span>
      {cardVisible && blockCopy ? (
        // The failure card: composed honesty, floating above the mic it
        // belongs to. role='alert' because the verdict arriving IS the
        // announcement — the card mounts exactly once per failure.
        <div
          data-slot='voice-note-card'
          id={cardId}
          role='alert'
          className='border-border bg-popover text-popover-foreground absolute end-0 bottom-full z-20 mb-2 w-64 rounded-lg border p-3 shadow-md'
        >
          <div className='flex items-start gap-2.5'>
            <span className='bg-destructive/10 text-destructive mt-0.5 grid size-6 shrink-0 place-items-center rounded-full'>
              <MicOff aria-hidden='true' className='size-3.5' />
            </span>
            <div className='min-w-0 flex-1 space-y-1'>
              <p className='text-xs leading-4 font-medium'>{blockCopy.title}</p>
              <p className='text-muted-foreground text-[11px] leading-4'>{blockCopy.body}</p>
            </div>
            <button
              type='button'
              data-slot='voice-note-card-dismiss'
              aria-label={merged.dismiss}
              onClick={() => activeBlock && setDismissedBlock(activeBlock)}
              className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 -m-1 grid size-6 shrink-0 place-items-center rounded-full transition-colors duration-150 hover:duration-100 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none'
            >
              <X aria-hidden='true' className='size-3' />
            </button>
          </div>
        </div>
      ) : null}
      {/* State transitions speak once — never the ticking clock. */}
      <span role='status' aria-live='polite' className='sr-only'>
        {announcement}
      </span>
    </div>
  );
}
