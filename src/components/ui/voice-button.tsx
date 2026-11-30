'use client';

import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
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

/**
 * The ring recipe. `outline` — not box-shadow — so focus-visible rings keep
 * working untouched. Width and alpha both ride `--voice-level`: silence is a
 * faint baseline ring (the affordance that listening is live), speech swells
 * it. Invalid/no binding degrades to the baseline, never to absence.
 */
const VOICE_BUTTON_CSS = `
[data-slot='voice-button'] {
  --voice-level: 0;
}
[data-slot='voice-button'][data-state='listening'] {
  outline-style: solid;
  outline-offset: 2px;
  outline-width: calc(1.5px + (var(--voice-level, 0) * 3px));
  outline-color: color-mix(in oklab, var(--voice-ring, var(--primary)) calc(30% + (var(--voice-level, 0) * 60%)), transparent);
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-button'][data-state='listening'] {
    outline-width: 2px;
    outline-color: var(--voice-ring, var(--primary));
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
  /** Preset sizes. 'default' is a bar with a waveform slot; 'icon' is square, icon + ring only. Default 'default'. */
  size?: 'default' | 'sm' | 'lg' | 'icon';
  /** aria-label overrides per state. */
  labels?: VoiceButtonLabels;
  /** Class for the embedded waveform. */
  waveformClassName?: string;
}

const SIZE_CLASSES: Record<NonNullable<VoiceButtonProps['size']>, string> = {
  default: 'h-9 gap-2 px-3',
  sm: 'h-7 gap-1.5 px-2.5 text-xs',
  lg: 'h-10 gap-2 px-4 text-base',
  // h/w/p explicitly, never size-*: tailwind-merge keeps size-* and h-* in
  // separate groups, so size-9 would NOT override the Button primitive's
  // own h-8/px-2.5 — both would survive and the square would collapse.
  icon: 'h-9 w-9 p-0'
};

const WAVEFORM_WIDTH: Record<NonNullable<VoiceButtonProps['size']>, string> = {
  default: 'w-24',
  sm: 'w-16',
  lg: 'w-28',
  icon: 'w-0'
};

const WAVEFORM_HEIGHT: Record<NonNullable<VoiceButtonProps['size']>, number> = {
  default: 20,
  sm: 16,
  lg: 24,
  icon: 16
};

function iconFor(state: VoiceButtonState) {
  switch (state) {
    case 'connecting':
      return <Loader2 aria-hidden='true' className='animate-spin' />;
    case 'listening':
      return <Mic aria-hidden='true' />;
    case 'thinking':
      return <Ellipsis aria-hidden='true' />;
    case 'speaking':
      return <AudioLines aria-hidden='true' />;
    case 'error':
      return <MicOff aria-hidden='true' />;
    case 'idle':
    default:
      return <Mic aria-hidden='true' />;
  }
}

/** Gain applied to the binding level before display: speech RMS is small. */
const LEVEL_GAIN = 2.5;

export function VoiceButton({
  state = 'idle',
  onPress,
  binding = null,
  label,
  size = 'default',
  labels,
  waveformClassName,
  className,
  style,
  ...props
}: VoiceButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const bindingRef = useRef(binding);
  bindingRef.current = binding;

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
    // Reusable scratch frame — the ring reads the analyser itself because in
    // icon size there is no waveform consuming the stream, and level() only
    // updates when SOMETHING reads. No allocation per frame.
    const scratch = new Float32Array(2048) as Float32Array<ArrayBuffer>;

    const tick = () => {
      if (!running) return;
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
      display = peakDecay(display, target, 0.06);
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

  const showWaveform =
    size !== 'icon' && (state === 'listening' || state === 'speaking' || state === 'thinking');

  return (
    <>
      <style>{VOICE_BUTTON_CSS}</style>
      <Button
        data-slot='voice-button'
        data-state={state}
        ref={buttonRef}
        aria-label={ariaLabel}
        onClick={onPress}
        className={cn(
          SIZE_CLASSES[size],
          // Error tint rides data-state so it wins over any variant's surface
          // colors (class merge order is the mechanism, not specificity wars).
          'data-[state=error]:border-destructive/40 data-[state=error]:bg-destructive/10 data-[state=error]:text-destructive data-[state=error]:hover:bg-destructive/20',
          className
        )}
        style={style}
        {...props}
      >
        {showWaveform ? (
          <LiveWaveform
            binding={binding}
            processing={state === 'thinking'}
            height={WAVEFORM_HEIGHT[size]}
            sensitivity={LEVEL_GAIN}
            label={mergedLabels[state] ?? ariaLabel}
            className={cn('min-w-0', WAVEFORM_WIDTH[size], waveformClassName)}
          />
        ) : (
          iconFor(state)
        )}
        {label ? <span className='min-w-0 truncate'>{label}</span> : null}
      </Button>
    </>
  );
}
