'use client';

import { useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { ChevronUp, Loader2, Mic, Send, Trash2, X } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, downsamplePeaks, formatClock, peakDecay } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { useStreamAnalyser, type AudioAnalyserBinding } from '@/hooks/use-audio-analyser';
import { Button } from '@/components/ui/button';

/**
 * The voice-note capture surface: the hold-to-talk gesture messaging apps
 * taught the world, with the injection boundary kept honest.
 *
 * THE BOUNDARY, exactly: this component never calls getUserMedia. The host
 * owns microphone acquisition — permission UX, constraints, device selection,
 * lifecycle — and injects the result as `stream`. What the component DOES own
 * is everything downstream of the stream: the MediaRecorder wiring, the
 * gesture state machine, the level metering and the peaks accumulation. That
 * is the inverse of the visualizer contract and it is deliberate: encoding
 * and gesture UX are component-shaped; capture policy is not.
 *
 * The arming protocol: the mic button is pressable before any stream exists.
 * Pointer-down with no stream fires `onStartRequested` — the host starts
 * acquisition then, inside the user gesture — and the recorder enters
 * `arming`. When the stream arrives while the press is still held, recording
 * starts seamlessly; release first and the pending start dies silently.
 *
 * Gestures, all physical-direction-correct:
 *
 * - HOLD: press and hold records. Release commits. Slide toward inline-start
 *   (left in LTR, right in RTL — direction resolved from the DOM, never from
 *   a prop) past the cancel threshold and release discards: the cancel zone
 *   is where your finger is, not where a button was. Slide UP past the lock
 *   threshold and the recording goes hands-free.
 * - LOCKED: hands-free recording shows explicit Cancel and Send buttons —
 *   the discoverable surface keyboard users get too. Escape cancels from
 *   anywhere inside the component.
 * - KEYBOARD: Enter/Space start hands-free recording directly (a key cannot
 *   "hold"), Enter/Space again or the Send button commits. Slide gestures are
 *   pointer-only; keyboard users never need them.
 * - Multi-touch cannot hijack the owning pointer; pointercancel (the browser
 *   stealing the gesture for scroll) cancels rather than committing audio
 *   the user did not mean to send.
 *
 * Honesty rules:
 *
 * - `peaks` are measured loudness at ~100ms intervals while recording —
 *   the same data the live level meter shows, so the committed waveform can
 *   never disagree with what the user saw. Sampling is best-effort: timers
 *   throttle in backgrounded tabs and the peaks thin honestly rather than
 *   interpolating fiction. They are NOT normalized — a quiet voice note
 *   renders quiet.
 * - Recordings shorter than `minDurationMs` are discarded silently on both
 *   commit paths, exactly like the messaging apps: an accidental tap must
 *   never produce an empty bubble.
 * - The strip hides nothing: elapsed time ticks live, the level meter reads
 *   the real injected audio, and the cancel affordance strengthens the
 *   closer the finger gets to the threshold.
 *
 * The live meter and gesture progress are imperative: pointermove and rAF
 * write custom properties and data attributes directly — zero React renders
 * per move or frame. React state changes only at state-machine transitions.
 */

export type VoiceNoteRecorderState = 'idle' | 'arming' | 'held' | 'locked';

export interface VoiceNoteCommit {
  /** The recorded audio. Type matches the negotiated mimeType. */
  blob: Blob;
  /** The MIME type actually used (e.g. "audio/webm;codecs=opus"). */
  mimeType: string;
  /** Wall-clock recording duration in milliseconds. */
  durationMs: number;
  /** Measured loudness peaks in [0,1] at ~100ms intervals, downsampled to at
      most 320 entries — render-ready for voice-note-bubble or Waveform. */
  peaks: number[];
}

export interface VoiceNoteRecorderLabels {
  /** aria-label of the mic button while idle. Default "Record voice note". */
  record?: string;
  /** aria-label while waiting for the microphone. Default "Starting microphone". */
  arming?: string;
  /** aria-label while held-recording. Default "Recording — release to send". */
  recording?: string;
  /** Visible cancel-zone hint. Default "Slide to cancel". */
  slideToCancel?: string;
  /** Visible lock hint above the mic button. Default "Slide up to lock". */
  slideToLock?: string;
  /** aria-label of the locked-mode cancel button. Default "Discard voice note". */
  discard?: string;
  /** aria-label of the locked-mode send button. Default "Send voice note". */
  send?: string;
}

const DEFAULT_LABELS: Required<VoiceNoteRecorderLabels> = {
  record: 'Record voice note',
  arming: 'Starting microphone',
  recording: 'Recording — release to send',
  slideToCancel: 'Slide to cancel',
  slideToLock: 'Slide up to lock',
  discard: 'Discard voice note',
  send: 'Send voice note'
};

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus'
];

/** Peaks accumulation cadence — the meter sample rate and the committed
    waveform resolution in one. */
const PEAK_INTERVAL_MS = 100;
/** Committed peaks are capped for rendering: ~32s of raw resolution, loudest-
    in-bucket beyond — a ten-minute rant still renders a faithful envelope. */
const PEAK_CAP = 320;
/** RMS gain: speech sits low in normalized float audio. */
const LEVEL_GAIN = 2.5;

/**
 * Colocated CSS: the gesture-progress visuals that cannot live in utilities.
 * --voice-note-cancel and --voice-note-lock are written imperatively per
 * pointermove (0..1 proximity); --voice-note-level per animation frame. The
 * cancel hint slides in from inline-start — logical, so it mirrors into RTL
 * with the gesture that triggers it.
 */
const VOICE_NOTE_RECORDER_CSS = `
[data-slot='voice-note-recorder'] {
  --voice-note-level: 0;
  --voice-note-cancel: 0;
  --voice-note-lock: 0;
}
[data-slot='voice-note-level-fill'] {
  transform: scaleX(max(0.04, var(--voice-note-level, 0)));
  transition: none;
}
[data-slot='voice-note-cancel-hint'] {
  opacity: calc(0.35 + var(--voice-note-cancel, 0) * 0.65);
  transform: translateX(calc((1 - var(--voice-note-cancel, 0)) * -0.5rem));
}
[dir='rtl'] [data-slot='voice-note-cancel-hint'] {
  transform: translateX(calc((1 - var(--voice-note-cancel, 0)) * 0.5rem));
}
[data-slot='voice-note-recorder'][data-cancel-zone] [data-slot='voice-note-cancel-hint'] {
  color: var(--destructive);
}
[data-slot='voice-note-lock-hint'] {
  opacity: var(--voice-note-lock, 0);
  transform: translateY(calc((1 - var(--voice-note-lock, 0)) * 0.5rem));
}
[data-slot='voice-note-recorder'][data-state='locked'] [data-slot='voice-note-lock-hint'],
[data-slot='voice-note-recorder'][data-state='idle'] [data-slot='voice-note-cancel-hint'],
[data-slot='voice-note-recorder'][data-state='arming'] [data-slot='voice-note-cancel-hint'] {
  opacity: 0;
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
  /** Fires once per press that finds no stream — the host's cue to start
      microphone acquisition inside the user gesture. */
  onStartRequested?: () => void;
  /** Fires with the finished recording: blob, mimeType, duration and the
      measured peaks. Assembled asynchronously right after the gesture ends. */
  onCommit?: (commit: VoiceNoteCommit) => void;
  /** Fires when a recording or pending start is discarded — by slide, by
      Escape, by cancel button, or by an under-length accidental tap. */
  onCancel?: () => void;
  /** Recording surface errors (unsupported MediaRecorder, encoder failure).
      User-facing wording is the host's — the Error message is technical. */
  onError?: (error: Error) => void;
  /** Maximum recording length in ms — committing automatically when reached.
      Default 120000 (two minutes, the messaging-app norm). */
  maxDurationMs?: number;
  /** Recordings shorter than this are discarded silently. Default 500ms. */
  minDurationMs?: number;
  /** Horizontal slide distance in px that arms the cancel zone. Default 88. */
  cancelThresholdPx?: number;
  /** Upward slide distance in px that locks the recording. Default 72. */
  lockThresholdPx?: number;
  /** Disables the mic button — the host's stream lifecycle may require it. */
  disabled?: boolean;
  /** aria-label and visible-hint overrides. */
  labels?: VoiceNoteRecorderLabels;
  /** Level meter gain — raise for quiet microphones. Default 2.5. */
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
  onStartRequested,
  onCommit,
  onCancel,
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
  const startedAtRef = useRef(0);
  const discardRef = useRef(false);
  const peakTimerRef = useRef<number | null>(null);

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
  }, [state]);
  useEffect(() => {
    bindingRef.current = binding;
  }, [binding]);
  useEffect(() => {
    sensitivityRef.current = sensitivity;
  }, [sensitivity]);
  useEffect(() => {
    streamRef.current = stream;
  }, [stream]);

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
    ownerPointerRef.current = null;
    gestureStartRef.current = null;
    resetGesturePaint();
    if (cancelled) stableCancel();
  });

  /** Begin encoding against the current stream. Precondition: stream exists. */
  const beginRecording = useStableCallback((mode: 'held' | 'locked') => {
    const mediaStream = streamRef.current;
    if (!mediaStream) return false;
    if (typeof MediaRecorder === 'undefined') {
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
      stableError(cause instanceof Error ? cause : new Error('Could not start the recorder.'));
      return false;
    }

    chunksRef.current = [];
    peaksRef.current = [];
    discardRef.current = false;
    startedAtRef.current = performance.now();
    recorderRef.current = recorder;

    recorder.addEventListener('dataavailable', (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    });
    recorder.addEventListener('stop', () => {
      const durationMs = performance.now() - startedAtRef.current;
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
    });
    recorder.addEventListener('error', (event) => {
      stableError(
        event instanceof ErrorEvent && event.error instanceof Error
          ? event.error
          : new Error('The recorder failed.')
      );
    });

    try {
      recorder.start(250);
    } catch (cause) {
      recorderRef.current = null;
      stableError(cause instanceof Error ? cause : new Error('Could not start the recorder.'));
      return false;
    }

    // Peaks accumulation: interval-driven so it survives rAF throttling
    // honestly (samples thin in backgrounded tabs — measured, never invented).
    const scratch = new Float32Array(2048) as Float32Array<ArrayBuffer>;
    peakTimerRef.current = window.setInterval(() => {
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
      // The auto-commit cap lives here because the interval already ticks.
      if (performance.now() - startedAtRef.current >= maxDurationMs) {
        stopRecorderSession(false);
        finishTo('idle', false);
      }
    }, PEAK_INTERVAL_MS);

    setState(mode);
    return true;
  });

  /** Cancel the recording or pending start, discarding everything. */
  const cancelRecording = useStableCallback(() => {
    if (stateRef.current === 'idle') return;
    focusSendOnLockRef.current = false; // dead sessions carry no focus intent
    stopRecorderSession(true);
    finishTo('idle', true);
  });

  /** Commit: stop the encoder; the blob assembles in the stop handler. */
  const commitRecording = useStableCallback(() => {
    if (stateRef.current !== 'held' && stateRef.current !== 'locked') return;
    stopRecorderSession(false);
    finishTo('idle', false);
  });

  // Arming resolution: the stream arrived while the press is still held —
  // the recording begins mid-gesture, seamless. Pointer-armed gestures stay
  // held recordings; keyboard-armed starts are locked from birth.
  useEffect(() => {
    if (state !== 'arming' || !stream) return;
    const mode = ownerPointerRef.current !== null ? 'held' : 'locked';
    if (!beginRecording(mode)) finishTo('idle', false);
  }, [stream, state, beginRecording, finishTo]);

  // The level meter paint loop: rAF writes --voice-note-level, zero renders.
  // Deliberately NOT disabled under prefers-reduced-motion: the meter is
  // measured data (is the microphone hearing me?), not decoration — freezing
  // it at a fixed fill would print a loudness lie. Reduced motion governs
  // sweeps and pulses; a truthful instrument is neither.
  useEffect(() => {
    if (state !== 'held' && state !== 'locked') return;
    const root = rootRef.current;
    if (!root) return;
    let raf = 0;
    let running = false;
    let inView = true;
    let display = 0;
    let lastNow = 0;
    const scratch = new Float32Array(2048) as Float32Array<ArrayBuffer>;

    const tick = (now: number) => {
      if (!running) return;
      const dtMs = lastNow === 0 ? undefined : now - lastNow;
      lastNow = now;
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
      // dt-aware decay: at 120Hz a per-tick constant decays twice as fast —
      // an instrument may not lie about time. Degenerate first-frame deltas
      // fall back to one nominal tick inside peakDecay.
      display = peakDecay(display, clamp01(level * sensitivityRef.current), 0.06, dtMs);
      root.style.setProperty('--voice-note-level', display.toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    const evaluate = () => {
      const shouldRun = !document.hidden && inView;
      if (shouldRun && !running) {
        running = true;
        raf = requestAnimationFrame(tick);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
    };
    const observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      evaluate();
    });
    observer.observe(root);
    document.addEventListener('visibilitychange', evaluate);
    evaluate();
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', evaluate);
      root.style.setProperty('--voice-note-level', '0');
    };
  }, [state]);

  // Elapsed time: imperative text writes on the same cadence as peaks —
  // no React renders for a ticking clock.
  useEffect(() => {
    if (state !== 'held' && state !== 'locked') return;
    const timer = window.setInterval(() => {
      const node = elapsedRef.current;
      if (node) {
        node.textContent = formatClock((performance.now() - startedAtRef.current) / 1000);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [state]);

  // Unmount mid-recording: the encoder stops and the audio discards — a
  // destroyed composer must never leak a mic session or commit a ghost note.
  useEffect(() => {
    return () => {
      discardRef.current = true;
      if (peakTimerRef.current !== null) window.clearInterval(peakTimerRef.current);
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

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      if (stateRef.current !== 'idle') {
        event.preventDefault();
        cancelRecording();
      }
      return;
    }
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (disabled) return;
    // Enter/Space activation is handled manually ONLY on the mic button —
    // the locked-mode Send/Discard buttons keep their native click trains,
    // and intercepting their keys here would double-commit.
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
  const micLabel =
    state === 'arming' ? merged.arming : recording ? merged.recording : merged.record;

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

  return (
    // Gesture capture lives on the mic button itself; the root carries the
    // state machine for CSS. Keyboard activation is handled manually on both
    // the button and the strip so Escape reaches every recording surface.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={rootRef}
      data-slot='voice-note-recorder'
      data-state={state}
      className={cn('flex items-center gap-2', className)}
      onKeyDown={handleKeyDown}
      {...props}
    >
      {/* React 19 hoists and dedupes <style> only when BOTH href and
          precedence are present — precedence alone renders inline per
          instance, once per recorder on the page. */}
      <style href='tapra-voice-note-recorder' precedence='tapra-registry'>
        {VOICE_NOTE_RECORDER_CSS}
      </style>
      {recording ? (
        <>
          {state === 'held' ? (
            <span
              data-slot='voice-note-cancel-hint'
              className='text-muted-foreground flex items-center gap-1 text-xs font-medium select-none'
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
              onClick={cancelRecording}
              className='text-destructive hover:bg-destructive/10 size-9 rounded-full'
            >
              <X aria-hidden='true' className='size-4' />
            </Button>
          )}
          <div data-slot='voice-note-meter' className='flex min-w-0 flex-1 items-center gap-2'>
            <span
              data-slot='voice-note-elapsed'
              ref={elapsedRef}
              dir='ltr'
              className='text-destructive shrink-0 text-xs font-medium tabular-nums'
            >
              0:00
            </span>
            <span
              data-slot='voice-note-level'
              aria-hidden='true'
              className='bg-muted relative h-1 min-w-8 flex-1 overflow-hidden rounded-full'
            >
              <span
                data-slot='voice-note-level-fill'
                className='bg-destructive absolute inset-0 origin-left rounded-full rtl:origin-right'
              />
            </span>
          </div>
          {state === 'locked' && (
            <Button
              type='button'
              data-slot='voice-note-send'
              aria-label={merged.send}
              onClick={commitRecording}
              className='size-9 rounded-full'
            >
              <Send aria-hidden='true' className='size-4 rtl:-scale-x-100' />
            </Button>
          )}
        </>
      ) : null}
      <span className='relative inline-flex'>
        {state === 'held' && (
          <span
            data-slot='voice-note-lock-hint'
            aria-hidden='true'
            className='text-muted-foreground pointer-events-none absolute -top-9 left-1/2 flex -translate-x-1/2 flex-col items-center'
          >
            <ChevronUp className='size-3.5' />
            <span className='bg-muted rounded-full px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap'>
              {merged.slideToLock}
            </span>
          </span>
        )}
        {state !== 'locked' && (
          <Button
            type='button'
            data-slot='voice-note-mic'
            data-state={state}
            variant={recording ? 'destructive' : 'ghost'}
            size='icon'
            aria-label={micLabel}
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
            {state === 'arming' ? (
              <Loader2 aria-hidden='true' className='size-4 animate-spin' />
            ) : (
              <Mic aria-hidden='true' className='size-4' />
            )}
          </Button>
        )}
      </span>
    </div>
  );
}
