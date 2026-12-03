'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode
} from 'react';
import { AudioLines, Ellipsis, Loader2, Mic, MicOff } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, peakDecay } from '@/lib/voice-core';
import { Button } from '@/components/ui/button';
import { LiveWaveform } from '@/components/ui/live-waveform';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * The canonical voice control: one button that carries the whole agent state
 * machine on its surface.
 *
 * The state machine is CONTROLLED — the button renders `state`, it never
 * infers or advances it. Deliberate consequences:
 *
 * - The button is never disabled by `connecting`/`thinking`: a user who wants
 *   to barge in on a thinking agent needs the press to land. What a press
 *   MEANS in each state (start, stop, interrupt, cancel) is the parent's
 *   decision — `onPress` fires in every state and the aria label describes
 *   the state, not the action. Override `labels` to taste.
 * - All state styling flows through `data-state` on the root: CSS owns the
 *   visuals, the attribute is the single source of truth, and users can
 *   restyle any state without touching behavior.
 * - The listening ring is level-reactive with ZERO React renders: a rAF loop
 *   (paused when hidden or offscreen) reads the injected binding's level and
 *   writes the `--voice-level` custom property imperatively; the colocated
 *   style block consumes it. `outline` carries the ring rather than
 *   box-shadow so it composes with the focus ring instead of clobbering it.
 *   The tiny style tag ships inside the component for the same reason as
 *   shimmering-text: a continuously-updated custom property cannot exist in
 *   precompiled utility CSS, and a copy-paste registry cannot assume global
 *   styles.
 *
 * The motion language, all CSS and interruptible:
 *
 * - State icons never toggle — they cross-fade through opacity/scale/blur
 *   layers that all live in the DOM, so every transition has both an enter
 *   and an exit, and interrupting one state mid-fade retargets smoothly
 *   instead of restarting from zero. idle and listening share the mic layer,
 *   so starting a session doesn't pop the one thing the user is looking at;
 *   the ring and the waveform carry that transition instead.
 * - The media slot's width glides between its icon width and its waveform
 *   width (never auto, so the transition actually runs): the button grows
 *   organically instead of jumping 80px the moment audio starts, and on exit
 *   the waveform stays mounted for exactly the width transition's duration,
 *   so the closing slot visibly wipes it away — re-entering a wave state
 *   mid-wipe cancels the unmount, so the reversal is continuous.
 * - The ring enters with a one-shot keyframe that animates outline-width
 *   FROM zero-width/transparent TOWARD the live calc() values — keyframes
 *   run once and hand control back to the per-frame custom property, so the
 *   entrance is staged and the physics is never overridden.
 * - Press feedback is a scale(0.96): tactile, instant, and composes with the
 *   Button primitive's translate because Tailwind v4 writes `scale` as its
 *   own CSS property.
 *
 * Audio is injected, never acquired: pass an AudioAnalyserBinding. The button
 * works with none — the ring rests at its baseline and the waveform idles.
 */

export type VoiceButtonState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

export interface VoiceButtonLabels {
  idle?: string;
  connecting?: string;
  listening?: string;
  thinking?: string;
  speaking?: string;
  error?: string;
}

const DEFAULT_LABELS: Required<VoiceButtonLabels> = {
  idle: 'Start voice input',
  connecting: 'Connecting',
  listening: 'Listening',
  thinking: 'Thinking',
  speaking: 'Speaking',
  error: 'Voice input error — press to retry'
};

type VoiceButtonSize = 'default' | 'sm' | 'lg' | 'icon';

/**
 * The colocated CSS: everything that cannot live in utilities. The ring
 * recipe uses `outline` — not box-shadow — so focus-visible rings keep
 * working untouched. Width and alpha both ride `--voice-level`: silence is a
 * faint baseline ring (the affordance that listening is live), speech swells
 * it. Invalid/no binding degrades to the baseline, never to absence.
 *
 * The ring entrance is a one-shot keyframe animating width and color FROM
 * nothing: keyframes with only a `from` interpolate toward the element's
 * natural (animated custom-property) value, so 420ms after entry the live
 * calc() owns the ring again with no discontinuity.
 */
const VOICE_BUTTON_CSS = `
[data-slot='voice-button'] {
  --voice-level: 0;
  position: relative;

  /* The interaction physics, owned here rather than in utilities because
     the asymmetric inverse pair cannot be expressed in them: hover and
     press are fast ARRIVALS (110ms) and slow DEPARTURES (the 230ms base),
     so the gesture reads as anticipation → commitment → settle — one
     sentence, not three words. Per-property durations are pinned in full
     because positional rules cannot express the conflict: while hovered,
     color channels must arrive fast (110ms) yet scale and translate must
     release slow (230ms). The canonical ease throughout. */
  transition-property: color, background-color, border-color, box-shadow, opacity, translate, scale;
  transition-duration: 230ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-button']:hover {
  transition-duration: 110ms, 110ms, 110ms, 110ms, 110ms, 230ms, 230ms;
}
[data-slot='voice-button']:active {
  /* 85ms, measured: the canonical ease reaches its visual asymptote near
     120ms of wall time once input latency is accounted — the press commits
     inside the anticipation window the hover opened. */
  transition-duration: 85ms;
}

/* The failure arrives faster than it recovers. A machine admitting a fault
   does so promptly (150ms on the surface channels — the inverse pair the
   press physics already speaks), while the path back to health travels at
   the base 230ms: urgency in, composure out. Surface channels only —
   geometry and opacity keep the base timing. Declared after :hover/:active
   so state wins over gesture on entry, while :active still owns the press
   itself through the flat list above. */
[data-slot='voice-button'][data-state='error']:not(:active) {
  transition-duration: 150ms, 150ms, 150ms, 150ms, 230ms, 230ms, 230ms;
}

/* Hit-area floor: at least 40px in both axes without inflating the visual
   chrome — the pseudo-element extends the clickable region invisibly, and
   the expansion stays inside the standard 12px layout gap so neighbors are
   never overlapped. lg is 40px tall and wider than 40 already. The values
   carry a +1px compensation: the pseudo resolves against the padding box,
   so the 1px border eats into the expansion otherwise. */
[data-slot='voice-button'][data-size='default']::before {
  content: '';
  position: absolute;
  inset-block: -3px;
  inset-inline: 0;
}
[data-slot='voice-button'][data-size='sm']::before {
  content: '';
  position: absolute;
  inset-block: -7px;
  inset-inline: -4px;
}
[data-slot='voice-button'][data-size='icon']::before {
  content: '';
  position: absolute;
  inset: -3px;
}

/* The listening ring lives on ::after, its own transition channel. The
   ring used to ride the button's own outline — which made a retreat
   impossible: the ring's width and alpha are rewritten per frame from
   --voice-level, so any transition on the same element smears the live
   signal into a permanent lag. On the pseudo the division of labor is
   clean: in the listening state the transition duration is zeroed and the
   calc() paints exactly what the rAF loop writes; in every other state the
   transition owns outline-width and outline-color, so leaving listening
   RETREATS (240ms collapse + fade) instead of the ring vanishing in one
   frame. The entrance stays a one-shot keyframe animating FROM nothing
   toward the live calc() values — keyframes hand control back to the
   per-frame custom property when they end, so the staged entrance never
   overrides the physics. radius:inherit keeps the ring concentric in any
   theme — the rectangular preset included. */
@keyframes tapra-voice-button-ring-in {
  from {
    outline-width: 0px;
    outline-color: transparent;
  }
}
[data-slot='voice-button']::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  outline-style: solid;
  outline-offset: 2px;
  outline-width: 0px;
  outline-color: transparent;
  transition-property: outline-width, outline-color;
  transition-duration: 240ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-button'][data-state='listening']::after {
  outline-width: calc(1.5px + (var(--voice-level, 0) * 3px));
  outline-color: color-mix(in oklab, var(--voice-ring, var(--primary)) calc(30% + (var(--voice-level, 0) * 60%)), transparent);
  transition-duration: 0ms;
  animation: tapra-voice-button-ring-in 420ms cubic-bezier(0.22, 1, 0.36, 1) 1;
}

[data-slot='voice-button-media'] {
  transition-property: width;
  transition-duration: 280ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
  /* Container for the compressed-slot rule below: when a parent flex row
     squeezes the slot toward its icon floor, the resting mic overlay and
     the baseline bars paint the same few pixels into noise. Below 40px the
     glyph fades out and the bars carry the truth alone — at that width the
     mic was never legible anyway, only loud. Widths here are fixed px per
     size, never content-driven, so making the slot a query container
     changes nothing else. */
  container-type: inline-size;
}
[data-slot='voice-button'][data-state='speaking'] [data-slot='live-waveform'] {
  /* Ink-level presence chains --voice-ring, never --voice-agent: the agent
     token is a SURFACE color (lane backgrounds) that merges into the very
     fills it would paint on — meter bars are ink and must stay legible on
     every variant, saturated fills included. */
  --waveform-color: var(--voice-ring, var(--primary));
}

/* The resting-listening contract, written as one composition across two
   layers. Silence is the most-seen listening frame in production, and the
   flat baseline alone reads as dead space — worst in a ghost-variant
   composer strip, where nothing else signals a live voice control. So the
   silence has a protagonist and a recession:
   - the mic glyph (the button's own resting icon) rides the slot until
     real speech arrives. Its opacity AND its scale retreat together on
     --voice-level — the mic does not just fade, it steps back, handing the
     surface to the waveform. The 5x multiplier puts the retreat well
     inside speech levels.
   - the waveform itself dims to 0.42 while silent, so the baseline bars
     read as the instrument's rest texture behind the mic instead of
     fighting the glyph for the same pixels. Speech returns it to full ink
     on the same signal — the handoff is one continuous gesture.
   Both calc()s ride the custom property the rAF loop writes imperatively
   (zero React renders), and the 240ms transitions smooth the per-frame
   calc so speech-pause resurfacing breathes instead of flickering. The
   mic's mount is staged — a 380ms fade-rise — because it always appears
   exactly when the state flips to listening, and nothing in this machine
   pops into existence. Under reduced motion there is no level loop: the
   mic simply stays, matching the waveform's own static instrument frame. */
@keyframes tapra-voice-button-resting-mic-in {
  from {
    opacity: 0;
    scale: 0.82;
  }
}
[data-slot='voice-button-resting-mic'] {
  opacity: calc(1 - (var(--voice-level, 0) * 5));
  scale: calc(1 - (var(--voice-level, 0) * 0.14));
  transition-property: opacity, scale;
  transition-duration: 240ms;
  transition-timing-function: ease;
  animation: tapra-voice-button-resting-mic-in 380ms cubic-bezier(0.22, 1, 0.36, 1) 1;
}
[data-slot='voice-button'][data-state='listening'] [data-slot='live-waveform'] {
  opacity: min(1, 0.42 + (var(--voice-level, 0) * 2.9));
  transition: opacity 240ms ease;
}

/* The error arrival: composed urgency, in the orb's vocabulary. The glyph
   gutters — a 240ms damped shiver (lateral tremor that dies out) crossed
   with a single flicker of presence, the visual analog of a light failing
   and catching. It is strictly one-shot: a repeating shiver is noise, a
   single gutter is a sentence. The destructive tint does the persistent
   work; this is only the moment the machine admits the failure. Delayed
   past the crossfade entrance so the two never fight over the same pixels.
   Keyframes ride translate (independent of the crossfade's scale) and
   dip opacity only briefly around the tremor's peak. */
@keyframes tapra-voice-button-error-in {
  0% {
    translate: 0 0;
    opacity: 1;
  }
  12% {
    translate: -1.3px 0;
    opacity: 0.5;
  }
  26% {
    translate: 1.1px 0;
    opacity: 0.85;
  }
  42% {
    translate: -0.7px 0;
    opacity: 0.65;
  }
  62% {
    translate: 0.4px 0;
    opacity: 1;
  }
  100% {
    translate: 0 0;
    opacity: 1;
  }
}
[data-slot='voice-button-icon'][data-icon='error'][data-active] {
  animation: tapra-voice-button-error-in 260ms linear 340ms 1;
}

/* The trailing hint's mirror choreography. The hint shares the row with
   the media slot, so its departure and the slot's opening are THE SAME
   width conversation: while the waveform's slot glides open over 280ms,
   the hint's lane collapses over the same duration on the same canonical
   ease — the button's width settles continuously instead of the hint
   popping out of existence in one frame and the row re-balancing around
   the hole. max-width animates because auto cannot; the 120px ceiling is
   generous headroom over real hint widths (a hint longer than that is
   clipped by the cap, which is correct: the waveform must win). The flex
   gap is the hidden trap: a zero-width item still owns its gap, so the
   collapsed lane drags a negative margin behind it (the exact size gap,
   animated in lockstep) — net width change zero, no dead space, no
   snap-back when the lane finally unmounts. nowrap keeps the content from
   wrapping into two lines mid-collapse.

   The phase trick: max-width animates the ENVELOPE, but the visible lane
   only starts collapsing once the envelope crosses the content width —
   30% of the duration lost to dead travel while the slot's ease-out
   growth is at its fastest, which is exactly where the net-width overshoot
   comes from. The negative delay pre-flies the transition inside the
   envelope: the jump is invisible because both endpoints of the jump are
   wider than the content, and the visible collapse then starts with the
   gesture and runs LINEARLY — constant velocity against the growth's
   decelerating curve keeps the width conversation settled throughout.
   margin and opacity carry no envelope problem and stay canonical. */
[data-slot='voice-button-trailing'] {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  overflow: hidden;
  white-space: nowrap;
  max-width: 120px;
  margin-inline-start: 0;
  opacity: 1;
  transition-property: max-width, margin-inline-start, opacity;
  transition-duration: 280ms, 280ms, 170ms;
  transition-delay: -160ms, 0ms, 0ms;
  transition-timing-function: linear, cubic-bezier(0.22, 1, 0.36, 1), cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-button'][data-size='default'] [data-slot='voice-button-trailing'][data-hidden] {
  margin-inline-start: -8px;
}
[data-slot='voice-button'][data-size='lg'] [data-slot='voice-button-trailing'][data-hidden] {
  margin-inline-start: -8px;
}
[data-slot='voice-button'][data-size='sm'] [data-slot='voice-button-trailing'][data-hidden] {
  margin-inline-start: -6px;
}
[data-slot='voice-button-trailing'][data-hidden] {
  max-width: 0;
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-button'] {
    transition-duration: 100ms;
  }
  [data-slot='voice-button']:hover,
  [data-slot='voice-button']:active,
  [data-slot='voice-button'][data-state='error']:not(:active) {
    transition-duration: 100ms;
  }
  /* The static ring is a composed state, not a frozen animation: full
     presence, no keyframes, instant in both directions. */
  [data-slot='voice-button']::after {
    transition: none;
  }
  [data-slot='voice-button'][data-state='listening']::after {
    animation: none;
    outline-width: 2px;
    outline-color: var(--voice-ring, var(--primary));
  }
  [data-slot='voice-button-media'] {
    transition: none;
  }
  [data-slot='voice-button-resting-mic'] {
    transition: none;
    animation: none;
    scale: 1;
  }
  [data-slot='voice-button'][data-state='listening'] [data-slot='live-waveform'] {
    opacity: 0.55;
    transition: none;
  }
  [data-slot='voice-button-icon'][data-icon='error'][data-active] {
    animation: none;
  }
  [data-slot='voice-button-trailing'] {
    transition: none;
  }
}

/* Compressed-slot rule, top-level so it applies inside reduced motion too
   — this is legibility, not choreography — and declared after the
   resting-mic calc so it wins source order at equal specificity: when a
   squeezing parent row pushes the slot below 40px (the conversation-bar
   at phone widths), the mic glyph and the baseline bars paint the same
   few pixels into noise. The glyph fades and the bars carry the truth
   alone — at that width the mic was never legible anyway, only loud. The
   240ms calc transition on the mic smooths the crossing the way it
   smooths speech-pause resurfacing. */
@container (max-width: 40px) {
  [data-slot='voice-button-resting-mic'] {
    opacity: 0;
  }
}
`;

export interface VoiceButtonProps extends Omit<
  ComponentProps<typeof Button>,
  'size' | 'children' | 'onClick'
> {
  /** The agent state, controlled by the parent. Default 'idle'. */
  state?: VoiceButtonState;
  /** Fires on press in EVERY state — the parent decides what a press means (start/stop/interrupt). */
  onPress?: () => void;
  /** Injected audio input driving the ring level and the waveform. */
  binding?: AudioAnalyserBinding | null;
  /** Optional visible label next to the icon/waveform. */
  label?: ReactNode;
  /** Shortcut hint or accessory content after the label. Hides while the waveform is live. */
  trailing?: ReactNode;
  /** Preset sizes. 'default' is a bar with a waveform slot; 'icon' is square, icon + ring only. Default 'default'. */
  size?: VoiceButtonSize;
  /** aria-label overrides per state. */
  labels?: VoiceButtonLabels;
  /** Announce state changes through a visually-hidden live region. Default true — set false on secondary duplicates of one shared state. */
  announceState?: boolean;
  /** Class for the embedded waveform. */
  waveformClassName?: string;
}

const SIZE_CLASSES: Record<VoiceButtonSize, string> = {
  default: 'h-9 gap-2 px-3',
  sm: 'h-7 gap-1.5 px-2.5 text-xs',
  lg: 'h-10 gap-2 px-4 text-base',
  // h/w/p explicitly, never size-*: tailwind-merge keeps size-* and h-* in
  // separate groups, so size-9 would NOT override the Button primitive's
  // own h-8/px-2.5 — both would survive and the square would collapse.
  icon: 'h-9 w-9 p-0'
};

/** Width of the media slot while the waveform is live. */
const SLOT_OPEN_WIDTH: Record<VoiceButtonSize, number> = {
  default: 96,
  sm: 64,
  lg: 112,
  icon: 16
};

/** Width of the media slot at rest: exactly the icon's own width. */
const SLOT_REST_WIDTH: Record<VoiceButtonSize, number> = {
  default: 16,
  sm: 14,
  lg: 20,
  icon: 16
};

/** Fixed slot height: the waveform's geometry never reflows mid-stream. */
const SLOT_HEIGHT: Record<VoiceButtonSize, string> = {
  default: 'h-5',
  sm: 'h-4',
  lg: 'h-6',
  icon: 'h-5'
};

const ICON_SIZE_CLASS: Record<VoiceButtonSize, string> = {
  default: 'size-4',
  sm: 'size-3.5',
  lg: 'size-5',
  icon: 'size-4'
};

/** Waveform canvas height in px — matches the fixed slot heights exactly. */
const WAVEFORM_HEIGHT: Record<VoiceButtonSize, number> = {
  default: 20,
  sm: 16,
  lg: 24,
  icon: 20
};

/**
 * The icon layers, all resident in the DOM. idle and listening deliberately
 * share the mic: the state change is carried by the ring and the waveform,
 * not by swapping the glyph the user just pressed. thinking/speaking layers
 * only surface at icon size — in bar sizes the waveform owns those states.
 */
const ICON_KEYS = ['mic', 'connecting', 'thinking', 'speaking', 'error'] as const;
type IconKey = (typeof ICON_KEYS)[number];

function stateIconKey(state: VoiceButtonState): IconKey {
  switch (state) {
    case 'connecting':
      return 'connecting';
    case 'thinking':
      return 'thinking';
    case 'speaking':
      return 'speaking';
    case 'error':
      return 'error';
    case 'idle':
    case 'listening':
    default:
      return 'mic';
  }
}

function IconGlyph({ iconKey, sizeClass }: { iconKey: IconKey; sizeClass: string }) {
  switch (iconKey) {
    case 'connecting':
      return (
        <Loader2
          aria-hidden='true'
          className={cn(sizeClass, 'animate-spin motion-reduce:animate-none')}
        />
      );
    case 'thinking':
      return (
        <Ellipsis
          aria-hidden='true'
          className={cn(sizeClass, 'animate-pulse motion-reduce:animate-none')}
        />
      );
    case 'speaking':
      return <AudioLines aria-hidden='true' className={sizeClass} />;
    case 'error':
      return <MicOff aria-hidden='true' className={sizeClass} />;
    case 'mic':
    default:
      return <Mic aria-hidden='true' className={sizeClass} />;
  }
}

/** Gain applied to the binding level before display: speech RMS is small. */
const LEVEL_GAIN = 2.5;

export function VoiceButton({
  state = 'idle',
  onPress,
  binding = null,
  label,
  trailing,
  size = 'default',
  labels,
  announceState = true,
  waveformClassName,
  className,
  style,
  ref: userRef,
  ...props
}: VoiceButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const bindingRef = useRef(binding);
  bindingRef.current = binding;

  // The user's ref composes with the internal one the level loop needs —
  // spreading props after ref={} would silently overwrite one with the other.
  const composedRef = useCallback(
    (node: HTMLButtonElement | null) => {
      buttonRef.current = node;
      if (!userRef) return;
      if (typeof userRef === 'function') {
        userRef(node);
      } else {
        (userRef as { current: HTMLButtonElement | null }).current = node;
      }
    },
    [userRef]
  );

  const mergedLabels = { ...DEFAULT_LABELS, ...labels };
  const ariaLabel = mergedLabels[state] ?? mergedLabels.idle;

  // The level loop: rAF writes --voice-level imperatively, zero React renders.
  // Runs only while listening (the ring's state), pauses when the tab hides
  // or the button leaves the viewport, and dies with the state change.
  useEffect(() => {
    if (state !== 'listening') return;
    const element = buttonRef.current;
    if (!element) return;
    // Reduced motion: the ring rests at its static CSS baseline — no loop at all.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    let raf = 0;
    let running = false;
    let inView = true;
    let display = 0;
    let lastTime = 0;
    // Reusable scratch frame — the ring reads the analyser itself because in
    // icon size there is no waveform consuming the stream, and level() only
    // updates when SOMETHING reads. No allocation per frame.
    const scratch = new Float32Array(2048) as Float32Array<ArrayBuffer>;

    const tick = (time: number) => {
      if (!running) return;
      // Frame-rate compensation: the reference decay of 0.06 is tuned for
      // 60fps; at 120Hz an unscaled decay releases twice as fast. Attack is
      // already instant (peak-tracing), only release needs the dt scaling.
      const dt = lastTime ? Math.min(100, time - lastTime) : 1000 / 60;
      lastTime = time;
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
      const target = clamp01(level * LEVEL_GAIN);
      // Peak-tracing decay: speech onset swells instantly, release falls gently.
      // dt is the exact frame interval, so the 60fps reference decay reads
      // identically at 30Hz and 144Hz.
      display = peakDecay(display, target, 0.06, dt);
      element.style.setProperty('--voice-level', display.toFixed(3));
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
    observer.observe(element);
    document.addEventListener('visibilitychange', evaluate);
    evaluate();

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', evaluate);
      element.style.removeProperty('--voice-level');
    };
  }, [state]);

  const waveformActive =
    size !== 'icon' && (state === 'listening' || state === 'thinking' || state === 'speaking');

  // The outro mount-hold: when the wave states end, the waveform stays
  // mounted for exactly the width transition's duration, so the closing slot
  // visibly wipes it away instead of the bars vanishing the same frame the
  // state flips. Re-entering a wave state mid-wipe cancels the unmount, so
  // the reversal is continuous. Under reduced motion there is no wipe to
  // show (the width snaps), so the wave unmounts immediately.
  const [waveMounted, setWaveMounted] = useState(waveformActive);
  useEffect(() => {
    if (waveformActive) {
      setWaveMounted(true);
      return;
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setWaveMounted(false);
      return;
    }
    // 320ms: the width transition's 280ms plus a frame of margin — the wave
    // must outlive the wipe exactly, no longer.
    const timeout = window.setTimeout(() => setWaveMounted(false), 320);
    return () => window.clearTimeout(timeout);
  }, [waveformActive]);

  const activeIcon = stateIconKey(state);
  // Icon layers yield to the waveform in bar sizes: same slot, one surface.
  const iconsActive = !waveformActive;

  return (
    <>
      {/* React 19 hoists and dedupes <style> only when BOTH href and
          precedence are present — without them every mounted VoiceButton
          inlines a duplicate copy of the stylesheet. */}
      <style href='tapra-voice-button' precedence='tapra-registry'>
        {VOICE_BUTTON_CSS}
      </style>
      <Button
        data-slot='voice-button'
        data-state={state}
        data-size={size}
        ref={composedRef}
        aria-label={ariaLabel}
        onClick={onPress}
        className={cn(
          SIZE_CLASSES[size],
          // Press feedback rides the independent CSS `scale` property, so it
          // composes with the primitive's active translate instead of fighting it.
          // Timing is NOT a utility: the asymmetric inverse pair (fast arrival,
          // slow release) lives in the colocated CSS, which owns every
          // transition duration on this element.
          'active:scale-[0.96]',
          // Error tint rides data-state so it wins over any variant's surface
          // colors (class merge order is the mechanism, not specificity wars).
          'data-[state=error]:border-destructive/40 data-[state=error]:bg-destructive/10 data-[state=error]:text-destructive data-[state=error]:hover:bg-destructive/20',
          className
        )}
        style={style}
        {...props}
      >
        <span
          data-slot='voice-button-media'
          aria-hidden='true'
          className={cn('relative grid place-items-center overflow-hidden', SLOT_HEIGHT[size])}
          style={{
            width: `${size === 'icon' ? SLOT_REST_WIDTH[size] : waveformActive ? SLOT_OPEN_WIDTH[size] : SLOT_REST_WIDTH[size]}px`,
            // Compression floor: when a parent flex row squeezes the button
            // (the conversation-bar at phone widths), this slot yields BEFORE
            // the sibling text input does — but never below the icon's own
            // rest width, so a compressed button always still reads as a
            // working mic control. The width animation interpolates within
            // [rest, open] anyway, so the floor never disturbs the glide.
            minWidth: `${SLOT_REST_WIDTH[size]}px`
          }}
        >
          {ICON_KEYS.map((iconKey) => {
            const active = iconsActive && activeIcon === iconKey;
            return (
              <span
                key={iconKey}
                data-slot='voice-button-icon'
                data-icon={iconKey}
                data-active={active ? true : undefined}
                className={cn(
                  // The crossfade is an asymmetric pair: the departing glyph
                  // clears fast (160ms) so it never ghosts underneath, the
                  // arriving one settles slowly (340ms) so the state reads as
                  // an arrival, not a swap. Both on the canonical ease.
                  'col-start-1 row-start-1 flex items-center justify-center transition-[opacity,scale,filter] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:scale-100 motion-reduce:blur-none motion-reduce:duration-100',
                  active
                    ? 'scale-100 opacity-100 blur-none duration-[340ms]'
                    : 'scale-[0.45] opacity-0 blur-[2.5px] duration-[160ms]'
                )}
              >
                <IconGlyph iconKey={iconKey} sizeClass={ICON_SIZE_CLASS[size]} />
              </span>
            );
          })}
          {waveMounted ? (
            <LiveWaveform
              binding={binding}
              processing={state === 'thinking'}
              mode='static'
              barWidth={2}
              barGap={1}
              minBarHeight={2}
              fadeEdges={false}
              height={WAVEFORM_HEIGHT[size]}
              sensitivity={LEVEL_GAIN}
              label={mergedLabels[state] ?? ariaLabel}
              className={cn('absolute inset-0 text-current', waveformClassName)}
            />
          ) : null}
          {/* The resting-listening mic: while the waveform is live but the
              input is silent, the flat baseline alone reads as dead space in
              the slot. This overlay keeps the mic glyph present, painted
              over the canvas and crossfaded out by the rAF --voice-level
              the moment real speech arrives — the visual answer to "did it
              hear me?" before the first word. listening only: thinking and
              speaking have their own busy semantics and want no mic. Must be
              positioned (absolute) to paint over the absolutely-positioned
              waveform canvas. */}
          {state === 'listening' && size !== 'icon' ? (
            <span
              data-slot='voice-button-resting-mic'
              className='absolute inset-0 flex items-center justify-center'
            >
              <Mic aria-hidden='true' className={ICON_SIZE_CLASS[size]} />
            </span>
          ) : null}
        </span>
        {label ? (
          <span data-slot='voice-button-label' className='min-w-0 truncate'>
            {label}
          </span>
        ) : null}
        {trailing ? (
          // Always mounted: the lane collapse is a CSS width conversation
          // (see the colocated trailing rules) — mounting and unmounting
          // would pop the row in one frame. data-hidden is the collapse
          // trigger; icon size never carries a trailing lane at all.
          <span
            data-slot='voice-button-trailing'
            data-hidden={waveformActive || size === 'icon' ? true : undefined}
          >
            {typeof trailing === 'string' ? (
              // Opacity, never a surface token: the hint must read on EVERY
              // variant — muted-foreground assumes a neutral surface and is
              // illegible on a primary fill.
              <kbd className='font-mono text-[10px] font-medium opacity-70 select-none'>
                {trailing}
              </kbd>
            ) : (
              trailing
            )}
          </span>
        ) : null}
      </Button>
      {announceState ? (
        <span role='status' aria-live='polite' className='sr-only'>
          {ariaLabel}
        </span>
      ) : null}
    </>
  );
}
