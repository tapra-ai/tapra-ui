'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react';
import { Mic } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, firstStrongDirection } from '@/lib/voice-core';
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
 * Enter and the IME: this component never submits anything, but consumers
 * almost always wire Enter-to-send themselves. The Enter that CONFIRMS an
 * IME composition must never trigger that send — guard with
 * `event.nativeEvent.isComposing` in the consumer's own keydown (the examples
 * ship exactly this wiring). Internally the same guard keeps an Escape meant
 * for the candidate window from ending dictation.
 *
 * The tentative ghost overlay is a measured-text mirror: the input text is
 * rendered invisibly into an absolutely positioned twin and the ghost suffix
 * follows it in flow — pixel-perfect alignment in any font, direction or zoom,
 * where padding-math overlays are not. Direction and scroll are mirrored from
 * the input element imperatively, never inferred from the ghost's own content.
 * The suffix is the smart-join preview: exactly what `appendTranscript` would
 * commit, including the inserted space — never a concatenation lie.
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
 * happens per frame at all. Pauses hidden/offscreen, when the surrounding
 * state says inactive (the mic icon is cross-fading back in — frozen bars
 * fade out with it instead of snapping), and freezes to a static reading
 * under prefers-reduced-motion.
 */
function LevelBars({ binding, active }: { binding: AudioAnalyserBinding | null; active: boolean }) {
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
      const shouldRun = active && !document.hidden && inView && !reduced;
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
  }, [active]);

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
          className='h-full w-[3px] origin-center rounded-full bg-[var(--voice-ring,var(--primary))]'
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

  // Selection snapshot across programmatic value writes. Reading the DOM
  // during render is what makes this possible at all: at render time the
  // input element still holds the PRE-write text, so a mismatch with the
  // incoming value means React is about to write — and Chrome collapses any
  // user selection to the end of the string on programmatic writes (baseline
  // behavior of every controlled input, verified against a bare one). The
  // pinning effect below restores a non-collapsed selection exactly, so
  // selecting-to-copy survives final commits, not just partial updates.
  // Collapsed carets are deliberately NOT restored: dictation appends at the
  // end, and the end is where the caret belongs while it grows.
  const selectionSnapshotRef = useRef<[number, number] | null>(null);
  if (
    inputRef.current &&
    inputRef.current.value !== dictation.value &&
    typeof inputRef.current.selectionStart === 'number'
  ) {
    selectionSnapshotRef.current = [
      inputRef.current.selectionStart,
      inputRef.current.selectionEnd ?? inputRef.current.selectionStart
    ];
  }

  // The prop wins when present; otherwise the machine's own mirror (headless wiring).
  const shownTentative = tentative !== undefined ? tentative : dictation.tentative;
  const ghostActive = dictation.dictating && Boolean(shownTentative);

  // The ghost suffix is the smart-join PREVIEW: exactly what a commit would
  // append. Rendering raw `value + tentative` would show "helloworld" while
  // a commit produces "hello world" — a preview that lies about its own
  // outcome. Whitespace-only partials collapse to nothing, so the ghost
  // never shows a stray leading gap.
  const ghostSuffix = useMemo(() => {
    if (!ghostActive) return '';
    return appendTranscript(dictation.value, shownTentative).slice(dictation.value.length);
  }, [ghostActive, dictation.value, shownTentative]);

  // The joiner (at most one space) renders inside the INVISIBLE mirror rather
  // than inside the tentative isolate: a neutral leading a directional
  // isolate is exactly the input the bidi algorithm positions unpredictably —
  // in an LTR base with an Arabic partial, the space can end up at the far
  // edge of the run instead of against the committed text. Carried by the
  // mirror, the gap is plain flow width: correct in every direction mix.
  const trimmedTentative = shownTentative.replace(/^\s+/, '');
  const ghostJoiner = ghostSuffix.slice(
    0,
    Math.max(0, ghostSuffix.length - trimmedTentative.length)
  );
  const ghostText = ghostSuffix.slice(ghostJoiner.length);

  // Ghost sync: the overlay copies the input's font onto itself (inputs don't
  // inherit page fonts, so without this the measured width lies), resolves
  // its direction the way the input RESOLVES it (never trusting the computed
  // CSS direction), and tracks the input's horizontal scroll. Runs on text
  // changes only — never per frame. The font longhands go on after the
  // shorthand: a shorthand the browser declines to serialize (some longhand
  // it cannot represent) must not lose the copy.
  //
  // Why not getComputedStyle(input).direction: for an EMPTY or neutral-only
  // dir='auto' input, Chrome reports 'ltr' regardless of the inherited
  // direction — while committed Arabic text lands right-aligned in an RTL
  // context regardless. A ghost trusting the computed direction parks the
  // partial on the wrong side, then the final jumps edges on commit. So the
  // resolution reproduces the input's own rule instead: first strong
  // character of the value; when the value is empty or neutral, the first
  // strong of the tentative — which IS the first strong of the text as it
  // will commit; and failing both (neutral-only dictation), the direction
  // the input inherits. Direction re-resolves per text change: dir='auto'
  // re-resolves as content's first strong character changes mid-session.
  const syncGhost = useCallback(() => {
    const input = inputRef.current;
    const ghost = ghostRef.current;
    if (!input || !ghost) return;
    const computed = getComputedStyle(input);
    ghost.style.font = computed.font;
    ghost.style.fontFamily = computed.fontFamily;
    ghost.style.fontSize = computed.fontSize;
    ghost.style.fontWeight = computed.fontWeight;
    ghost.style.letterSpacing = computed.letterSpacing;
    ghost.style.fontFeatureSettings = computed.fontFeatureSettings;
    const resolved =
      firstStrongDirection(input.value) ??
      firstStrongDirection(shownTentative) ??
      (computed.direction === 'rtl' ? 'rtl' : 'ltr');
    ghost.dir = resolved;
    ghost.scrollLeft = input.scrollLeft;
  }, [shownTentative]);

  // The first sync happens in the ref callback: refs attach during commit,
  // before paint — so the ghost's very first visible frame is already
  // measured, with no one-frame flash of the suffix at the wrong offset.
  const attachGhost = useCallback(
    (element: HTMLDivElement | null) => {
      ghostRef.current = element;
      if (element) syncGhost();
    },
    [syncGhost]
  );

  useEffect(() => {
    const input = inputRef.current;
    if (!input || !ghostRef.current) return;
    syncGhost();
    input.addEventListener('scroll', syncGhost);
    return () => input.removeEventListener('scroll', syncGhost);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [syncGhost, dictation.dictating, dictation.value, shownTentative]);

  // Caret-to-end while dictating: committed text always appends at the end of
  // the string, but the browser keeps the caret (and therefore the scroll
  // position) wherever it last was — long dictations would grow off-screen
  // while the user stares at the frozen middle. Since typing is impossible
  // mid-dictation (any keystroke ends the session), the end is the only
  // meaningful caret position, so each growth re-pins it — which is also the
  // browser-native way to scroll the end into view. The scrollLeft line is
  // the belt for unfocused inputs: the negative range is correct for RTL in
  // every current engine (Firefox went negative in v97), and clamping makes
  // the write a no-op anywhere it does not apply.
  useEffect(() => {
    // The snapshot belongs to exactly one write: this run consumes it always,
    // even when idle, so a selection captured before a write that landed
    // outside dictation can never replay against a later session.
    const snapshot = selectionSnapshotRef.current;
    selectionSnapshotRef.current = null;
    if (!dictation.dictating) return;
    const input = inputRef.current;
    if (!input) return;
    const end = input.value.length;
    try {
      // Non-text input types (number, email…) throw on selection access:
      // the scroll is best-effort chrome, never worth breaking a session.
      if (snapshot && snapshot[0] !== snapshot[1]) {
        // The user had a non-collapsed selection before this write (selecting
        // text to copy, most likely). The write collapsed it; restore the
        // highlight exactly, clamped to the grown text — or copying anything
        // out of a live dictation becomes a race against the next final.
        input.setSelectionRange(Math.min(snapshot[0], end), Math.min(snapshot[1], end));
      } else {
        // A non-collapsed selection in the DOM means the user STARTED
        // selecting after the last write: hands off — yanking their highlight
        // to the end on every partial would make copying impossible.
        if (input.selectionStart !== input.selectionEnd) return;
        input.setSelectionRange(end, end);
      }
    } catch {
      // Selection unsupported on this input type — scrolling still applies.
    }
    input.scrollLeft =
      getComputedStyle(input).direction === 'rtl' ? -input.scrollWidth : input.scrollWidth;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [dictation.dictating, dictation.value, shownTentative]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    // User edits route through the machine: mid-dictation they end the session.
    dictation.handleUserChange(event.target.value);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented) return;
    // Keys the IME consumes (confirming a candidate, closing the window with
    // Escape) belong to the composition, never to the component. Dictation
    // normally already ended at compositionstart, so this guard matters for
    // exactly one case: Escape meant for the candidate window must not also
    // end dictation in controlled wirings where the prop is slow to apply.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && dictation.dictating) {
      // Escape is the universal "stop listening" — and inside a dictating
      // field it must not close a dialog behind the user's back. preventDefault
      // carries the real weight: dialog primitives (Base UI among them,
      // verified) skip their escape-dismiss on defaultPrevented keydowns.
      // stopPropagation covers React-tree listeners in the same root. Neither
      // reaches a NATIVE document-level listener — stopPropagation can never
      // suppress other listeners on React's own dispatch node — which is why
      // the prevented default is the honest part of the contract.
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
      data-state={dictation.dictating ? 'dictating' : 'idle'}
      className={cn('relative', className)}
    >
      <Input
        ref={inputRef}
        type={type ?? 'text'}
        data-slot='speech-input-field'
        dir='auto'
        value={dictation.value}
        disabled={disabled}
        // The placeholder retires for the whole session: keyed on the ghost
        // instead, it would flicker back in at every commit boundary — the
        // brief moment one partial has finalized and the next has not started.
        placeholder={dictation.dictating ? undefined : placeholder}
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
        // Logical — not physical — because the button sits at the END of the
        // reading order: whichever direction the content resolves to, the
        // padding and the clip track the same edge.
        className='pe-9'
      />
      {dictation.dictating && (
        <div
          ref={attachGhost}
          data-slot='speech-input-ghost'
          aria-hidden='true'
          className='pointer-events-none absolute inset-y-0 start-px end-[calc(var(--spacing)*9_+_1px)] flex items-center overflow-hidden ps-2.5 whitespace-nowrap'
        >
          {/* Invisible mirror of the input text: the ghost suffix hangs off its
              end in flow, so alignment is measured, never computed. shrink-0 on
              both: the mirror must never compress below the input's own text
              width, or the suffix parks short of where the text truly ends.
              start-px positions the overlay on the input's content box: the
              primitive's 1px border plus px-2.5 padding is where text begins.
              The end offset is pe-9 PLUS the same 1px border — so the ghost's
              scrollable padding box is exactly as wide as the input's content
              box. A one-pixel mismatch there clamps the copied scrollLeft one
              pixel short at maximum scroll (negative range in RTL), which is
              a lateral misalignment precisely at the moment long dictations
              pin to the end. */}
          <span data-slot='speech-input-mirror' className='invisible shrink-0 whitespace-pre'>
            {dictation.value}
            {ghostText && ghostJoiner}
          </span>
          {ghostText && (
            <span
              data-slot='speech-input-tentative'
              dir='auto'
              className={cn(
                'shrink-0 whitespace-pre text-[var(--transcript-tentative,var(--muted-foreground))] [unicode-bidi:isolate]',
                // @starting-style fades the suffix in only after a real gap:
                // updates to an already-visible partial mutate the text in
                // place (no animation, per motion restraint — partials stream
                // several times a second), while the first text of a session
                // or of a commit boundary arrives gently.
                'transition-opacity duration-150 ease-out starting:opacity-0 motion-reduce:transition-none'
              )}
            >
              {ghostText}
            </span>
          )}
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
        // Dictation is for hands-free typing: the mic press must not pull
        // focus out of the input, or the user's caret context (and the
        // dictation-into-this-field mental model) is lost. Keyboard users
        // are unaffected — Space/Enter never produce a mousedown.
        onMouseDown={(event) => event.preventDefault()}
        className={cn(
          'absolute end-1 top-1/2 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md',
          // A 28px control is the right VISUAL size inside a 32px field, but a
          // finger is not 28px: the press zone extends 6px past the box in
          // every direction (40px effective) through the pseudo-element — the
          // same invisible-growth idiom the audio player uses on its
          // transport buttons. Layout and the focus ring keep the tight box.
          'before:absolute before:-inset-1.5 before:content-[""]',
          // Explicit property list only: color/background for the hover tint,
          // scale for the press feedback. transform is untouched — it carries
          // the vertical centering and must never transition.
          'transition-[color,background-color,scale] duration-150 ease-out active:scale-[0.96] motion-reduce:transition-none',
          'text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
          dictation.dictating && 'text-[var(--voice-ring,var(--primary))]'
        )}
      >
        {/* Contextual icon cross-fade: both states persist in the DOM and
            trade opacity/scale/blur, so enter AND exit animate — a mount/
            unmount swap can only ever animate one direction. The mic layer
            defines the layout size; the stop/level layer overlays it. */}
        <span
          className={cn(
            'flex items-center justify-center transition-[opacity,scale,filter] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
            dictation.dictating
              ? 'scale-[0.25] opacity-0 blur-[4px]'
              : 'scale-100 opacity-100 blur-0'
          )}
        >
          <Mic aria-hidden='true' className='size-4' />
        </span>
        <span
          className={cn(
            'absolute inset-0 flex items-center justify-center transition-[opacity,scale,filter] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:transition-none',
            dictation.dictating
              ? 'scale-100 opacity-100 blur-0'
              : 'scale-[0.25] opacity-0 blur-[4px]'
          )}
        >
          {binding?.node ? (
            <LevelBars binding={binding} active={dictation.dictating} />
          ) : (
            <span
              data-slot='speech-input-stop-glyph'
              aria-hidden='true'
              className='size-2 rounded-[2px] bg-current'
            />
          )}
        </span>
      </button>
    </div>
  );
}
