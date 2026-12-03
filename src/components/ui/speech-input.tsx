'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject
} from 'react';
import { Mic } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, firstStrongDirection, peakDecay } from '@/lib/voice-core';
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
/* Colocated CSS                                                             */
/* ------------------------------------------------------------------------ */

/**
 * The visual sentence of the state machine, in one stylesheet. Everything
 * here either reads `data-state` or the imperatively-written custom property
 * — zero React renders per frame is the law the loop below keeps. Consumers
 * own the file, so the sheet ships inside the component (React 19 hoists
 * and dedupes it) instead of assuming global CSS a copy-paste registry
 * cannot assume.
 *
 * - DICTATING PRESENCE: the field carries a hairline outline tinted toward
 *   --voice-ring. When real input levels exist, the SAME envelope that drives
 *   the mic bars swells the outline's width and alpha — the field answers
 *   the voice, not just the button. `outline` (never box-shadow) so the
 *   focus ring composes cleanly on top. Entrance is a one-shot keyframe
 *   animating FROM nothing toward the live calc() values — keyframes hand
 *   control back to the custom property the moment they end.
 * - FOCUS COMPOSITION: while dictating, the focus ring itself resolves in
 *   --voice-ring instead of --ring — one color sentence per state, ring
 *   hierarchy unchanged. The border picks up a 35% tint so the ring, border
 *   and outline read as one instrument.
 * - TEXT ENTRY INTIMACY: selection tint and caret color are themed
 *   explicitly — the caret carries the voice accent permanently, a quiet
 *   identity detail that announces what this input is for.
 * - THE ICON HANDOFF: enter (mic retires, the level bars arrive) is eager —
 *   180ms, anticipation must never lag the press — while the return home is
 *   gentler at 240ms, the inverse pair of the library's disclosure timing.
 * - THE BUTTON TRIAD: hover anticipation and press commitment land fast
 *   (110ms / 90ms) and release settles at 190ms, on the canonical ease.
 *
 * Reduced motion: nothing travels, nothing sweeps. The meter loop keeps
 * running because level is measured data (is the microphone hearing me?),
 * not decoration — same contract as the voice-note recorder — but the
 * outline's level response freezes to its resting hairline, and every state
 * stays exactly as composed, just instant.
 */
const SPEECH_INPUT_CSS = `
[data-slot='speech-input'] {
  --speech-input-level: 0;
}
[data-slot='speech-input-field'] {
  caret-color: var(--voice-ring, var(--primary));
}
[data-slot='speech-input-field']::selection {
  /* 40% of the voice accent: enough to read as the input's own identity —
     selection is ephemeral chrome, not content — while the ink underneath
     keeps full contrast. At 30% a pale accent family still washed out to a
     cream-on-cream ghost. */
  background: color-mix(in oklab, var(--voice-ring, var(--primary)) 40%, transparent);
}
@keyframes tapra-speech-input-presence-in {
  from {
    outline-width: 0px;
    outline-color: transparent;
  }
}
[data-slot='speech-input'][data-state='dictating'] [data-slot='speech-input-field'] {
  outline-style: solid;
  outline-width: calc(1px + (var(--speech-input-level, 0) * 1px));
  outline-offset: 1px;
  outline-color: color-mix(in oklab, var(--voice-ring, var(--primary)) calc(14% + (var(--speech-input-level, 0) * 34%)), transparent);
  border-color: color-mix(in oklab, var(--input) 68%, var(--voice-ring, var(--primary)));
  animation: tapra-speech-input-presence-in 260ms cubic-bezier(0.22, 1, 0.36, 1) 1;
}
[data-slot='speech-input'][data-state='dictating'] [data-slot='speech-input-field']:focus-visible {
  /* Focus hierarchy, dictated: the ring carries focus in the voice accent at
     a HUSHED alpha — it is the loudest of three orange edges that would
     otherwise stack into a neon frame — the border stays at the tinted
     dictating tone, and the hairline outline keeps owning the session. While
     the ring is up, the outline whispers lower: two full-strength bands in
     the same hue read as one thick neon frame, not as two meanings. */
  --tw-ring-color: color-mix(in oklab, var(--voice-ring, var(--primary)) 30%, transparent);
  outline-color: color-mix(in oklab, var(--voice-ring, var(--primary)) calc(10% + (var(--speech-input-level, 0) * 18%)), transparent);
}
[data-slot='speech-input-field'] {
  transition-property: border-color, outline-color;
  transition-duration: 180ms, 200ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='speech-input'][data-state='dictating'] [data-slot='speech-input-field'] {
    animation: none;
    outline-width: 1.5px;
    outline-color: color-mix(in oklab, var(--voice-ring, var(--primary)) 34%, transparent);
  }
  [data-slot='speech-input-field'] {
    transition: none;
  }
}
/* The mic button: rest → hover → press as one physical sentence. Hover and
   press arrive fast — 110ms and 90ms, the pointer is already there — and
   everything settles back at 190ms, emphasis dissolving while the eye
   watches. The engaged (dictating) surface tint is the button's own
   acknowledgment of the state it controls. */
[data-slot='speech-input-button'] {
  transition-property: color, background-color, scale;
  transition-duration: 190ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='speech-input-button']:hover {
  transition-duration: 110ms;
}
[data-slot='speech-input-button']:active {
  transition-duration: 90ms;
}
[data-slot='speech-input-button'][aria-pressed='true'] {
  background: color-mix(in oklab, var(--voice-ring, var(--primary)) 4.5%, transparent);
}
/* The pressed-in surface still answers hover: the engagement tint deepens
   rather than being clobbered by the generic hover wash — the unlayered
   sheet would otherwise win over the utility and the affordance would die
   exactly where the interaction is live. */
[data-slot='speech-input-button'][aria-pressed='true']:hover {
  background: color-mix(in oklab, var(--voice-ring, var(--primary)) 9%, transparent);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='speech-input-button'] {
    transition: none;
  }
}
/* The icon handoff. Both layers are permanent residents of the DOM trading
   opacity/scale/blur, so enter AND exit always animate; the asymmetry lives
   in the state: entering dictation is eager (180ms), leaving it is gentle
   (240ms). scale and blur drive transform/filter only — compositor work. */
[data-slot='speech-input-icon-layer'] {
  transition-property: opacity, scale, filter;
  transition-duration: 240ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='speech-input'][data-state='dictating'] [data-slot='speech-input-icon-layer'] {
  transition-duration: 180ms;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='speech-input-icon-layer'] {
    transition: none;
  }
}
/* The level bars: one measured envelope, three heights. The transform is
   pure scaleY on the compositor — the rAF loop writes the custom property,
   CSS does the geometry, no paint happens per frame. Per-bar weights break
   the lockstep: center strongest, edges quieter — the classic meter arc. */
[data-slot='speech-input-level'] > span {
  transform: scaleY(calc(0.22 + var(--speech-input-level, 0) * 0.78));
}
[data-slot='speech-input-level'] > span:nth-child(1) {
  transform: scaleY(calc(0.22 + (var(--speech-input-level, 0) * 0.72) * 0.78));
}
[data-slot='speech-input-level'] > span:nth-child(3) {
  transform: scaleY(calc(0.22 + (var(--speech-input-level, 0) * 0.5) * 0.78));
}
/* The hint line arrives as content, not as a layout jump: the copy fades in
   after it exists. Updates to already-visible text mutate in place — no
   animation, per motion restraint. */
[data-slot='speech-input-hint'] {
  transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
@starting-style {
  [data-slot='speech-input-hint'] {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='speech-input-hint'] {
    transition: none;
  }
}
`;

/**
 * The direction the input's content resolves to — the same rule the input's
 * own `dir='auto'` applies: first strong character of the value, then of the
 * tentative partial (the first strong of the text as it will commit), and
 * null when nothing strong exists yet — the inherited direction then rules,
 * which the absence of a `dir` attribute expresses exactly.
 *
 * Why the input's OWN resolution must drive the mic button: `dir='auto'`
 * re-resolves the input's CSS direction with its content (RTL text flips
 * the padding edge), while the button's logical `end` would otherwise
 * inherit the PAGE direction. An Arabic sentence inside an LTR page then
 * grows under the button that sits on the wrong edge — measured against
 * real Derja dictation, this is the default case, not an edge case.
 */
function contentDirection(value: string, tentative: string): 'ltr' | 'rtl' | null {
  return firstStrongDirection(value) ?? firstStrongDirection(tentative) ?? null;
}

/* ------------------------------------------------------------------------ */
/* Level indicator                                                           */
/* ------------------------------------------------------------------------ */

/**
 * Miniature live level: three DOM bars reading one measured envelope. The
 * rAF loop writes `--speech-input-level` on the component root imperatively
 * — zero React renders, zero per-frame layout or paint: the bars' scaleY
 * and the field outline's swell both consume the property in CSS, which is
 * why the meter is DOM rather than canvas. The envelope is dt-aware
 * peak-tracing decay: speech onset attacks instantly, release settles
 * smoothly, and the reading is identical at 30Hz and 144Hz. The loop pauses
 * hidden/offscreen and freezes to its floor when `active` goes false, so
 * the bars cross-fading out never snap mid-flight.
 *
 * Deliberately NOT disabled under prefers-reduced-motion: the meter is
 * measured data (is the microphone hearing me?), not decoration — freezing
 * it at a fixed height would print a loudness lie. Reduced motion governs
 * sweeps and pulses; a truthful instrument is neither.
 */
function LevelBars({
  binding,
  active,
  levelRootRef
}: {
  binding: AudioAnalyserBinding | null;
  active: boolean;
  /** The ancestor that receives the custom property — custom properties
      inherit DOWN the tree, so the field outline and the bars can only
      share one envelope if it is written above both. */
  levelRootRef: RefObject<HTMLElement | null>;
}) {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const scratchRef = useRef<Float32Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // Snapshot the write target once per effect run: reading the prop ref in
    // the cleanup would follow the ref, not the element this effect wrote to.
    const levelRoot = levelRootRef.current;
    let raf = 0;
    let running = false;
    let inView = true;
    if (!scratchRef.current) {
      scratchRef.current = new Float32Array(1024) as Float32Array<ArrayBuffer>;
    }
    let display = 0;
    let lastNow = 0;

    const tick = (now: number) => {
      const dtMs = lastNow === 0 ? undefined : now - lastNow;
      lastNow = now;
      const live = bindingRef.current;
      const scratch = scratchRef.current!;
      let level = 0;
      if (live?.node) {
        // readTimeDomain is what refreshes binding.level() — the RMS is a
        // byproduct of the read, so one pass feeds both.
        live.readTimeDomain(scratch);
        level = clamp01(live.level() * 2.4);
      }
      display = peakDecay(display, level, 0.05, dtMs);
      levelRootRef.current?.style.setProperty('--speech-input-level', display.toFixed(3));
    };

    const loop = (now: number) => {
      tick(now);
      if (running) raf = requestAnimationFrame(loop);
    };
    const evaluate = () => {
      const shouldRun = active && !document.hidden && inView;
      if (shouldRun && !running) {
        running = true;
        lastNow = 0;
        raf = requestAnimationFrame(loop);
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
      levelRoot?.style.setProperty('--speech-input-level', '0');
    };
  }, [active, levelRootRef]);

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
          className='h-full w-[3px] origin-center rounded-full bg-[var(--voice-ring,var(--primary))]'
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
  /** Status line under the field: dictation status, provider errors, recovery
      guidance — whatever the wiring needs to say. Rendered as-is and inert;
      the content is entirely the consumer's, including its styling. The row
      only exists while `hint` is non-null, so layouts never pay for a slot
      they do not use. */
  hint?: ReactNode;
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
  hint,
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
  // The property write target: custom properties inherit DOWN, so the level
  // envelope must be written on the shared ancestor of the field outline and
  // the mic bars for both to read the same measurement.
  const fieldWrapRef = useRef<HTMLDivElement | null>(null);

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

  // The direction the mic button belongs to: the input's own resolved
  // direction, so the button rides the same edge the input's end-padding
  // clears. Null while nothing strong exists — the attribute is then simply
  // absent and the inherited chrome direction rules, which is correct for
  // an empty field.
  const inputDirection = contentDirection(dictation.value, shownTentative);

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
    <div data-slot='speech-input-root' className={className}>
      {/* React 19 hoists and dedupes <style> only when BOTH href and
          precedence are present — without them every mounted SpeechInput
          inlines a duplicate copy of the stylesheet. */}
      <style href='tapra-speech-input' precedence='tapra-registry'>
        {SPEECH_INPUT_CSS}
      </style>
      <div
        ref={fieldWrapRef}
        data-slot='speech-input'
        data-state={dictation.dictating ? 'dictating' : 'idle'}
        className='relative'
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
          // The button is input chrome: it belongs at the end of the text it
          // serves. dir here is pure direction wiring (the content is icons) —
          // it exists so logical `end` resolves against the input's OWN
          // direction rather than the page's, the same edge the input's
          // end-padding clears. Without it, RTL-resolved text grows under
          // the button inside an LTR page — the default Derja case.
          dir={inputDirection ?? undefined}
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
            // The triad's timing lives in the colocated sheet (inverse pairs
            // per state); here only WHAT animates: press scale on the
            // canonical 0.96, reduced motion honest.
            'active:scale-[0.96] motion-reduce:active:scale-100',
            'text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50',
            dictation.dictating && 'text-[var(--voice-ring,var(--primary))]'
          )}
        >
          {/* Contextual icon cross-fade: both states persist in the DOM and
              trade opacity/scale/blur, so enter AND exit animate — a mount/
              unmount swap can only ever animate one direction. The mic layer
              defines the layout size; the stop/level layer overlays it.
              Enter and exit durations are state-dependent (eager in, gentle
              home) — the inverse pair lives in the colocated sheet. */}
          <span
            data-slot='speech-input-icon-layer'
            className={cn(
              'flex items-center justify-center',
              dictation.dictating
                ? 'scale-[0.25] opacity-0 blur-[4px]'
                : 'scale-100 opacity-100 blur-0'
            )}
          >
            <Mic aria-hidden='true' className='size-4' />
          </span>
          <span
            data-slot='speech-input-icon-layer'
            className={cn(
              'absolute inset-0 flex items-center justify-center',
              dictation.dictating
                ? 'scale-100 opacity-100 blur-0'
                : 'scale-[0.25] opacity-0 blur-[4px]'
            )}
          >
            {binding?.node ? (
              <LevelBars
                binding={binding}
                active={dictation.dictating}
                levelRootRef={fieldWrapRef}
              />
            ) : (
              <span
                data-slot='speech-input-stop-glyph'
                aria-hidden='true'
                className='size-2 rounded-[2px] bg-current/85'
              />
            )}
          </span>
        </button>
      </div>
      {hint ? (
        // The status line: content is entirely the consumer's — dictation
        // status, provider errors, recovery guidance. Aligned to the input's
        // text column (ps-2.5 like the field padding), not the border.
        <div
          data-slot='speech-input-hint'
          className='text-muted-foreground mt-1.5 ps-2.5 pe-2.5 text-xs leading-5'
        >
          {hint}
        </div>
      ) : null}
    </div>
  );
}
