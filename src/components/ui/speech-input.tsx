'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react';
import { Mic } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01 } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';
import { Input } from '@/components/ui/input';

/**
 * A text input with embedded microphone dictation — provider-agnostic by
 * construction. There is no speech-recognition SDK anywhere in this file:
 * transcripts arrive through wiring the app owns, so the component works with
 * Tapra, a browser SpeechRecognition, a WebSocket service, or a test fake
 * with zero changes.
 *
 * Two layers, exported separately:
 *
 * - `useDictationTarget` — the headless dictation state machine. It owns the
 *   idle/dictating lifecycle (controlled or uncontrolled), the base text
 *   captured when dictation starts, live composition (committed + tentative),
 *   `accept()` for final segments and `setTentative()` for partials. Wire your
 *   provider's events into it and render however you like.
 * - `SpeechInput` — that machine wrapped around the Input primitive's chrome,
 *   with the mic button inside the field and the tentative transcript rendered
 *   as a dimmed ghost suffix overlaying the input text.
 *
 * Composition ownership — the one decision a consumer must make:
 *
 * 1. Headless wiring (simplest): let the hook compose. `accept()` smart-joins
 *    final segments onto the text; the input can stay uncontrolled.
 * 2. Controlled wiring (the common app shape): the parent owns `value` and
 *    appends finals to it itself; partials arrive through the `tentative`
 *    prop. In this mode the hook supplies the dictating lifecycle and the
 *    manual-edit guard only.
 *
 * Pick one. If the parent composes AND `accept()` is also wired, segments land
 * twice — there is no metadata that could disambiguate the two owners.
 *
 * Why manual typing ends dictation: there is no correct answer to merging
 * user edits with in-flight transcription (the provider keeps streaming
 * positions relative to a text the user just changed). Source-agnostically,
 * the only honest resolution is that the human wins and dictation stops.
 * IME composition IS typing, so compositionstart ends it too — that is the
 * IME guard, and it makes a mid-dictation composition state impossible by
 * construction, so no further composition bookkeeping exists on purpose.
 *
 * The tentative ghost overlay is a measured-text mirror: the input text is
 * rendered invisibly into an absolutely positioned twin and the ghost suffix
 * follows it in flow — pixel-perfect alignment in any font, direction or zoom,
 * where padding-math overlays are not. Direction and scroll are mirrored from
 * the input element imperatively, never inferred from the ghost's own content.
 */

/* ------------------------------------------------------------------------ */
/* Smart join                                                                */
/* ------------------------------------------------------------------------ */

/**
 * Join a finalized transcript segment onto existing text. The rule every
 * dictation surface converges on: separate with exactly one space, unless the
 * boundary already carries whitespace or the segment opens with punctuation
 * that glues to the previous word (French and Arabic punctuation included).
 */
export function appendTranscript(base: string, segment: string): string {
  const trimmed = segment.replace(/^\s+/, '');
  if (!trimmed) return base;
  if (!base) return trimmed;
  if (/\s$/.test(base)) return `${base}${trimmed}`;
  if (/^[,.;:!?؟،؛…»)\]]/.test(trimmed)) return `${base}${trimmed}`;
  return `${base} ${trimmed}`;
}

/* ------------------------------------------------------------------------ */
/* useDictationTarget                                                        */
/* ------------------------------------------------------------------------ */

export interface UseDictationTargetOptions {
  /** Controlled input text. */
  value?: string;
  /** Uncontrolled initial input text. */
  defaultValue?: string;
  /** Fired for every text change — user edits and committed segments alike. */
  onValueChange?: (value: string) => void;
  /** Controlled dictating state. */
  dictating?: boolean;
  /** Fired when dictating state should change. With controlled `dictating`,
      the parent must apply it — the machine never overrides the prop. */
  onDictatingChange?: (dictating: boolean) => void;
  /** Called once when a dictation session starts. */
  onDictationStart?: () => void;
  /** Called once when a dictation session ends, for any reason. */
  onDictationStop?: () => void;
}

export interface DictationTarget {
  /** The composed input text: base text plus every committed segment. */
  value: string;
  /** Effective dictating state (controlled prop wins). */
  dictating: boolean;
  /** The live partial transcript, mirrored from `setTentative`. */
  tentative: string;
  /** The text as it was when this session started. */
  base: string;
  /** Everything committed during this session, concatenated. */
  committed: string;
  /** Begin a session. No-op while already dictating. */
  start: () => void;
  /** End a session. `commitTentative` folds the live partial in as a final
      segment first — opt in explicitly, because providers that deliver their
      own final on stop would otherwise duplicate the tail. Default false. */
  stop: (options?: { commitTentative?: boolean }) => void;
  /** End the session and roll the text back to the pre-dictation base. */
  cancel: () => void;
  /** Commit a finalized segment from the provider. Ignored when idle —
      late finals must never corrupt text the user typed after stopping. */
  accept: (finalText: string) => void;
  /** Mirror the provider's current partial. Cleared on every commit/stop. */
  setTentative: (text: string) => void;
  /** Text-change entry point for the input element: applies the edit and,
      mid-dictation, ends the session (the human wins). */
  handleUserChange: (next: string) => void;
}

export function useDictationTarget({
  value: valueProp,
  defaultValue,
  onValueChange,
  dictating: dictatingProp,
  onDictatingChange,
  onDictationStart,
  onDictationStop
}: UseDictationTargetOptions = {}): DictationTarget {
  const [internalValue, setInternalValue] = useState(defaultValue ?? '');
  const [internalDictating, setInternalDictating] = useState(false);
  const [tentative, setTentativeState] = useState('');

  const controlledValue = valueProp !== undefined;
  const value = controlledValue ? valueProp : internalValue;
  const controlledDictating = dictatingProp !== undefined;
  const dictating = controlledDictating ? dictatingProp : internalDictating;

  // Everything the state machine reads lives in refs: accept() fires from
  // provider sockets and timers, not just renders — reading state captured at
  // render time there would compose against a stale text. Latest-ref mirrors
  // are the library-wide answer to anything long-lived.
  const valueRef = useRef(value);
  valueRef.current = value;
  const tentativeRef = useRef(tentative);
  const dictatingRef = useRef(dictating);
  dictatingRef.current = dictating;
  const baseRef = useRef('');
  const committedRef = useRef('');

  const changeStable = useStableCallback((next: string) => onValueChange?.(next));
  const dictatingChangeStable = useStableCallback((next: boolean) => onDictatingChange?.(next));
  const startStable = useStableCallback(() => onDictationStart?.());
  const stopStable = useStableCallback(() => onDictationStop?.());

  const writeValue = useCallback(
    (next: string) => {
      valueRef.current = next;
      if (!controlledValue) setInternalValue(next);
      changeStable(next);
    },
    [controlledValue, changeStable]
  );

  const setDictatingBoth = useCallback(
    (next: boolean) => {
      dictatingRef.current = next;
      if (!controlledDictating) setInternalDictating(next);
      dictatingChangeStable(next);
    },
    [controlledDictating, dictatingChangeStable]
  );

  const setTentative = useCallback((text: string) => {
    tentativeRef.current = text;
    setTentativeState(text);
  }, []);

  const start = useCallback(() => {
    if (dictatingRef.current) return;
    baseRef.current = valueRef.current;
    committedRef.current = '';
    setTentative('');
    setDictatingBoth(true);
    startStable();
  }, [setDictatingBoth, startStable, setTentative]);

  const stop = useCallback(
    (options?: { commitTentative?: boolean }) => {
      if (!dictatingRef.current) return;
      const pending = tentativeRef.current;
      if (options?.commitTentative && pending.trim()) {
        committedRef.current = appendTranscript(committedRef.current, pending);
        writeValue(appendTranscript(valueRef.current, pending));
      }
      setTentative('');
      setDictatingBoth(false);
      stopStable();
    },
    [setDictatingBoth, stopStable, setTentative, writeValue]
  );

  const cancel = useCallback(() => {
    if (!dictatingRef.current) return;
    writeValue(baseRef.current);
    committedRef.current = '';
    setTentative('');
    setDictatingBoth(false);
    stopStable();
  }, [setDictatingBoth, stopStable, setTentative, writeValue]);

  const accept = useCallback(
    (finalText: string) => {
      // Idle commits are dropped: a provider final arriving after stop must
      // never corrupt whatever the user typed in the meantime.
      if (!dictatingRef.current) return;
      committedRef.current = appendTranscript(committedRef.current, finalText);
      writeValue(appendTranscript(valueRef.current, finalText));
      // A final supersedes whatever partial covered the same audio.
      setTentative('');
    },
    [writeValue, setTentative]
  );

  const handleUserChange = useCallback(
    (next: string) => {
      if (dictatingRef.current) {
        // The human wins: merging keystrokes with in-flight transcription has
        // no correct answer, so dictation ends and the edit stands as-is.
        setTentative('');
        committedRef.current = '';
        setDictatingBoth(false);
        stopStable();
      }
      writeValue(next);
    },
    [setDictatingBoth, stopStable, setTentative, writeValue]
  );

  return {
    value,
    dictating,
    tentative,
    base: baseRef.current,
    committed: committedRef.current,
    start,
    stop,
    cancel,
    accept,
    setTentative,
    handleUserChange
  };
}

/* ------------------------------------------------------------------------ */
/* Level indicator                                                           */
/* ------------------------------------------------------------------------ */

/**
 * Miniature live level: three DOM bars scaled imperatively at rAF rate.
 * DOM-measured rather than canvas on purpose: three elements cost less than a
 * canvas context, scaleY transforms stay on the compositor, and no paint work
 * happens per frame at all. Pauses hidden/offscreen; freezes to a static
 * reading under prefers-reduced-motion.
 */
function LevelBars({ binding }: { binding: AudioAnalyserBinding | null }) {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const scratchRef = useRef<Float32Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let raf = 0;
    let running = false;
    let inView = true;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!scratchRef.current) {
      scratchRef.current = new Float32Array(1024) as Float32Array<ArrayBuffer>;
    }
    // Per-bar weights so the bars don't move in lockstep: one smoothed RMS
    // value fluctuates slower than speech reads.
    const weights = [1, 0.72, 0.5];
    const smoothed = [0, 0, 0];

    const tick = () => {
      const live = bindingRef.current;
      const scratch = scratchRef.current!;
      let level = 0;
      if (live?.node) {
        // readTimeDomain is what refreshes binding.level() — the RMS is a
        // byproduct of the read, so one pass feeds both.
        live.readTimeDomain(scratch);
        level = clamp01(live.level() * 2.4);
      }
      for (let index = 0; index < 3; index += 1) {
        // Peak-follow per bar: rise instantly, decay gently — reads as live
        // without jitter. The floor keeps idle bars visible but quiet.
        const target = Math.max(level * (weights[index] ?? 1), 0.18);
        smoothed[index] = Math.max(target, (smoothed[index] ?? 0) - 0.04);
        const bar = barRefs.current[index];
        if (bar) {
          bar.style.transform = `scaleY(${(0.25 + clamp01(smoothed[index] ?? 0) * 0.75).toFixed(3)})`;
        }
      }
      if (!live?.node) {
        for (let index = 0; index < 3; index += 1) smoothed[index] = 0;
      }
    };

    const loop = () => {
      tick();
      if (running) raf = requestAnimationFrame(loop);
    };
    const evaluate = () => {
      const shouldRun = !document.hidden && inView && !reduced;
      if (shouldRun && !running) {
        running = true;
        raf = requestAnimationFrame(loop);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
      if (reduced) tick();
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
    };
  }, []);

  return (
    <span
      data-slot='speech-input-level'
      ref={rootRef}
      aria-hidden='true'
      className='flex h-3.5 items-center gap-[3px]'
    >
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          ref={(element) => {
            barRefs.current[index] = element;
          }}
          className='h-full w-[3px] origin-center rounded-full bg-[var(--voice-user,var(--primary))]'
          style={{ transform: 'scaleY(0.25)' }}
        />
      ))}
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/* SpeechInput                                                               */
/* ------------------------------------------------------------------------ */

export interface SpeechInputLabels {
  /** aria-label of the mic button while idle. Default "Start dictation". */
  startDictation?: string;
  /** aria-label of the mic button while dictating. Default "Stop dictation". */
  stopDictation?: string;
  /** aria-label of the input itself, for fields without a visible label. */
  input?: string;
}

export interface SpeechInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'onChange' | 'dir'
> {
  /** Controlled input text. */
  value?: string;
  /** Uncontrolled initial input text. */
  defaultValue?: string;
  /** Fired for every text change: user edits and committed segments alike. */
  onValueChange?: (value: string) => void;
  /** Controlled dictating state. */
  dictating?: boolean;
  /** Fired when dictating state should change. In controlled mode the parent
      must apply it — including the `false` fired when the user types
      mid-dictation (the documented end-of-dictation signal). */
  onDictatingChange?: (dictating: boolean) => void;
  /** Called once when a dictation session starts. */
  onDictationStart?: () => void;
  /** Called once when a dictation session ends, for any reason. */
  onDictationStop?: () => void;
  /** The provider's current partial transcript. Rendered as a dimmed ghost
      suffix overlaying the input while dictating — never part of the value,
      so committing or discarding it stays a composition decision the wiring
      owns. When passed, overrides the internal machine's tentative mirror. */
  tentative?: string;
  /** Injected analyser for the mini live level indicator inside the button
      while dictating. Null/absent renders a static stop square instead. */
  binding?: AudioAnalyserBinding | null;
  placeholder?: string;
  labels?: SpeechInputLabels;
  disabled?: boolean;
  className?: string;
}

export function SpeechInput({
  value,
  defaultValue,
  onValueChange,
  dictating: dictatingProp,
  onDictatingChange,
  onDictationStart,
  onDictationStop,
  tentative,
  binding = null,
  placeholder,
  labels,
  disabled = false,
  className,
  type,
  onKeyDown,
  onCompositionStart,
  onCompositionEnd,
  ...props
}: SpeechInputProps) {
  const dictation = useDictationTarget({
    value,
    defaultValue,
    onValueChange,
    dictating: dictatingProp,
    onDictatingChange,
    onDictationStart,
    onDictationStop
  });

  const inputRef = useRef<HTMLInputElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const mirrorRef = useRef<HTMLSpanElement | null>(null);

  // The prop wins when present; otherwise the machine's own mirror (headless wiring).
  const shownTentative = tentative !== undefined ? tentative : dictation.tentative;
  const ghostActive = dictation.dictating && Boolean(shownTentative);

  // Ghost sync: the overlay copies the input's font onto the mirror (inputs
  // don't inherit page fonts, so without this the measured width lies), pins
  // its direction to the input's RESOLVED direction (its own first-strong
  // content would resolve differently and break alignment), and tracks the
  // input's horizontal scroll. Runs on text changes only — never per frame.
  useEffect(() => {
    const input = inputRef.current;
    const ghost = ghostRef.current;
    const mirror = mirrorRef.current;
    if (!input || !ghost || !mirror) return;

    const sync = () => {
      const computed = getComputedStyle(input);
      mirror.style.font = computed.font;
      mirror.style.letterSpacing = computed.letterSpacing;
      ghost.dir = computed.direction === 'rtl' ? 'rtl' : 'ltr';
      ghost.scrollLeft = input.scrollLeft;
    };

    sync();
    input.addEventListener('scroll', sync);
    return () => input.removeEventListener('scroll', sync);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [ghostActive, dictation.value, shownTentative]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    // User edits route through the machine: mid-dictation they end the session.
    dictation.handleUserChange(event.target.value);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    if (event.key === 'Escape' && dictation.dictating) {
      // Escape is the universal "stop listening" — and inside a dictating
      // field it must not bubble into a dialog close behind the user's back.
      event.preventDefault();
      event.stopPropagation();
      dictation.stop();
    }
  };

  const toggleDictation = () => {
    if (dictation.dictating) dictation.stop();
    else dictation.start();
  };

  return (
    <div
      data-slot='speech-input'
      data-state={dictation.dictating ? 'dictating' : undefined}
      className={cn('relative', className)}
    >
      <Input
        ref={inputRef}
        type={type ?? 'text'}
        data-slot='speech-input-field'
        dir='auto'
        value={dictation.value}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={labels?.input}
        {...props}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onCompositionStart={(event) => {
          onCompositionStart?.(event);
          // An IME session IS typing: transcription cannot merge with composed
          // text, so dictation ends before the first candidate window appears.
          if (dictation.dictating) dictation.stop();
        }}
        onCompositionEnd={(event) => {
          onCompositionEnd?.(event);
        }}
        // pe-9 clears the primitive's px-2.5 end padding (Tailwind sorts logical
        // longhands after axis shorthands) so text never runs under the button.
        className='pe-9'
      />
      {ghostActive && (
        <div
          ref={ghostRef}
          data-slot='speech-input-ghost'
          aria-hidden='true'
          className='pointer-events-none absolute inset-y-0 start-0 end-9 flex items-center overflow-hidden ps-2.5 whitespace-nowrap'
        >
          {/* Invisible mirror of the input text: the ghost suffix hangs off its
              end in flow, so alignment is measured, never computed. shrink-0 on
              both: the mirror must never compress below the input's own text
              width, or the suffix parks short of where the text truly ends. */}
          <span ref={mirrorRef} className='invisible shrink-0 whitespace-pre'>
            {dictation.value}
          </span>
          <span
            dir='auto'
            className='shrink-0 whitespace-pre text-[var(--transcript-tentative,var(--muted-foreground))] [unicode-bidi:isolate]'
          >
            {shownTentative}
          </span>
        </div>
      )}
      <button
        type='button'
        data-slot='speech-input-button'
        aria-label={
          dictation.dictating
            ? (labels?.stopDictation ?? 'Stop dictation')
            : (labels?.startDictation ?? 'Start dictation')
        }
        aria-pressed={dictation.dictating}
        disabled={disabled}
        onClick={toggleDictation}
        className={cn(
          'absolute end-1 top-1/2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors',
          'text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
          dictation.dictating && 'text-[var(--voice-user,var(--primary))]'
        )}
      >
        {dictation.dictating ? (
          binding?.node ? (
            <LevelBars binding={binding} />
          ) : (
            <span aria-hidden='true' className='size-2 rounded-[2px] bg-current' />
          )
        ) : (
          <Mic className='size-4' />
        )}
      </button>
    </div>
  );
}
