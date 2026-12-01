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
@keyframes tapra-voice-button-ring-in {
  from {
    outline-width: 0px;
    outline-color: transparent;
  }
}
[data-slot='voice-button'][data-state='listening'] {
  outline-style: solid;
  outline-offset: 2px;
  outline-width: calc(1.5px + (var(--voice-level, 0) * 3px));
  outline-color: color-mix(in oklab, var(--voice-ring, var(--primary)) calc(30% + (var(--voice-level, 0) * 60%)), transparent);
  animation: tapra-voice-button-ring-in 420ms cubic-bezier(0.23, 1, 0.32, 1) 1;
}
[data-slot='voice-button-media'] {
  transition-property: width;
  transition-duration: 300ms;
  transition-timing-function: cubic-bezier(0.2, 0, 0, 1);
}
[data-slot='voice-button'][data-state='speaking'] [data-slot='live-waveform'] {
  /* Ink-level presence chains --voice-ring, never --voice-agent: the agent
     token is a SURFACE color (lane backgrounds) that merges into the very
     fills it would paint on — meter bars are ink and must stay legible on
     every variant, saturated fills included. */
  --waveform-color: var(--voice-ring, var(--primary));
}
/* The resting-listening affordance. While the state is listening but the
   input is silent, the slot's flat baseline bars alone read as dead space —
   worst in a ghost-variant composer strip, where nothing else signals a live
   voice control. The mic glyph (the button's own resting icon) rides the
   slot until real speech arrives: --voice-level is written imperatively by
   the ring loop at rAF rate (zero React renders), so the glyph crossfades
   out the instant the user's voice lands and resurfaces gently in longer
   pauses — the honest "still listening" read, never dead space. The 5x
   multiplier puts the fade-out well inside speech levels, and the 240ms
   transition smooths the calc so speech-pause resurfacing breathes instead
   of flickering. Under reduced motion there is no level loop, the glyph
   simply stays — matching the waveform's own frozen frame. */
[data-slot='voice-button-resting-mic'] {
  opacity: calc(1 - (var(--voice-level, 0) * 5));
  transition: opacity 240ms ease;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-button-resting-mic'] {
    transition: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-button'][data-state='listening'] {
    animation: none;
    outline-width: 2px;
    outline-color: var(--voice-ring, var(--primary));
  }
  [data-slot='voice-button-media'] {
    transition: none;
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
    const timeout = window.setTimeout(() => setWaveMounted(false), 340);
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
          'transition-[color,background-color,border-color,box-shadow,opacity,translate,scale] active:scale-[0.96]',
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
          {ICON_KEYS.map((iconKey) => (
            <span
              key={iconKey}
              data-slot='voice-button-icon'
              data-active={iconsActive && activeIcon === iconKey ? true : undefined}
              className={cn(
                'col-start-1 row-start-1 flex items-center justify-center transition-[opacity,scale,filter] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:scale-100 motion-reduce:blur-none',
                iconsActive && activeIcon === iconKey
                  ? 'scale-100 opacity-100 blur-none'
                  : 'scale-[0.25] opacity-0 blur-[4px]'
              )}
            >
              <IconGlyph iconKey={iconKey} sizeClass={ICON_SIZE_CLASS[size]} />
            </span>
          ))}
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
        {trailing && !waveformActive ? (
          <span data-slot='voice-button-trailing' className='min-w-0 shrink-0'>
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
