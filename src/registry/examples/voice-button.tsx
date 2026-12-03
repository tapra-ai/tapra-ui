'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { VoiceButton, type VoiceButtonState } from '@/components/ui/voice-button';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'mic', title: 'The instrument, live', component: 'VoiceButtonMic' },
  { id: 'states', title: 'Six states, one object', component: 'VoiceButtonStates' },
  { id: 'sizes', title: 'Four sizes, one register', component: 'VoiceButtonSizes' },
  { id: 'variants', title: 'Variants and surfaces', component: 'VoiceButtonVariants' },
  { id: 'contexts', title: 'Where it ships', component: 'VoiceButtonContexts' }
];

/* Instrument-grade micro label: the docs' own caption voice — mono,
   uppercase, tracked — riding above a control cluster instead of the
   prose paragraph that used to sit there. dir auto because a consumer's
   Arabic copy must still shape correctly in the same slot. */
function MicroLabel({ children }: { children: ReactNode }) {
  return (
    <span
      dir='auto'
      className='text-muted-foreground font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'
    >
      {children}
    </span>
  );
}

type CycleStep = 'off' | 'listening' | 'thinking' | 'speaking';

/**
 * The canonical demo, first in the story order: the real thing driven end
 * to end at the size it ships. Mic permission on first press, then each
 * press walks the canonical cycle — listening (YOUR voice drives the ring,
   the width-glide waveform and the resting mic's retreat) → thinking (the
 * deterministic synthetic pattern) → speaking → end. The readout under the
   button is the instrument's own telemetry: the state machine's position
   and the exact --voice-level the rAF loop is writing — proof that the
   motion is measurement, not decoration. Denied permission degrades to the
   error state; pressing there resets honestly.
 */
export function VoiceButtonMic() {
  const [active, setActive] = useState(false);
  const [step, setStep] = useState<CycleStep>('off');
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  const state: VoiceButtonState =
    step === 'off'
      ? 'idle'
      : permission === 'denied'
        ? 'error'
        : permission === 'granted'
          ? step
          : 'connecting';

  const press = () => {
    if (state === 'error') {
      // Denied mic: a press is a reset, not a silent step forward — the
      // browser will not re-prompt in-session, so the honest recovery is
      // back to idle (re-permissioning happens in browser settings).
      setStep('off');
      setActive(false);
      return;
    }
    if (step === 'off') {
      setActive(true);
      setStep('listening');
    } else if (step === 'listening') {
      setStep('thinking');
    } else if (step === 'thinking') {
      setStep('speaking');
    } else {
      setStep('off');
      setActive(false);
    }
  };

  // The telemetry readout: the imperative custom property, sampled at a
  // lazy 8Hz — the demo reads the same number the paint does, never a
  // React mirror of it.
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [levelReadout, setLevelReadout] = useState('0.000');
  useEffect(() => {
    const timer = window.setInterval(() => {
      const element = buttonRef.current;
      const raw = element?.style.getPropertyValue('--voice-level');
      setLevelReadout((previous) => {
        const next = raw ? Number.parseFloat(raw).toFixed(3) : '0.000';
        return next === previous ? previous : next;
      });
    }, 125);
    return () => window.clearInterval(timer);
  }, []);

  const statusText =
    permission === 'denied'
      ? 'mic denied — press to reset'
      : step === 'off'
        ? 'press to open the microphone'
        : step === 'listening'
          ? 'speak — the ring and the resting mic ride your level'
          : step === 'thinking'
            ? 'the synthetic pattern, deterministic and seeded'
            : 'agent voice — the same slot, output-handed';

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-5 py-2'>
      <VoiceButton
        ref={buttonRef}
        state={state}
        binding={binding}
        label={step === 'off' ? 'Talk' : state}
        trailing='⌥Space'
        onPress={press}
      />
      <div className='flex flex-col items-center gap-1.5'>
        <div dir='ltr' className='flex items-center gap-2 font-mono text-[10px] tracking-[0.1em]'>
          <span className='text-muted-foreground uppercase'>state</span>
          <span className='text-foreground w-20 tabular-nums'>{state}</span>
          <span className='text-muted-foreground uppercase'>level</span>
          <span className='text-foreground w-10 tabular-nums'>{levelReadout}</span>
        </div>
        <MicroLabel>{statusText}</MicroLabel>
      </div>
    </div>
  );
}

const CYCLE: VoiceButtonState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

const STATE_NAMES: VoiceButtonState[] = [...CYCLE];

/**
 * The comparison: all six states settled side by side at icon size — the
   composition the bar-sized cycler below animates through. Read the column
   first: idle rests, connecting spins, listening rings (quiet here — no
   binding, so the ring sits at its silence baseline, which is the honest
   read), thinking pulses, speaking pulses brighter, error withdraws into
   its tint. Then press either interactive control and watch the SAME
   object travel instead of swapping skins: the bar glides its width and
   retreats its ring, the square crossfades its glyphs.
 */
export function VoiceButtonStates() {
  const [index, setIndex] = useState(0);
  const state = CYCLE[index % CYCLE.length]!;

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-6 py-2'>
      {/* The settled matrix: six states at once, icon size, labeled in the
          caption voice. No bindings anywhere — the ring rests at baseline
          and the glyphs carry the states, exactly what a consumer with no
          audio wired yet would ship. */}
      <div className='flex flex-wrap items-end justify-center gap-x-5 gap-y-3'>
        {STATE_NAMES.map((entry) => (
          <div key={entry} className='flex flex-col items-center gap-2'>
            <VoiceButton
              state={entry}
              size='icon'
              variant={entry === 'error' ? 'outline' : 'secondary'}
              announceState={false}
              onPress={() => setIndex(CYCLE.indexOf(entry))}
            />
            <MicroLabel>{entry}</MicroLabel>
          </div>
        ))}
      </div>
      {/* The machine in motion: one bar + one square sharing a single
          controlled state. Press either to step forward; the chips jump
          anywhere. The square is announceState=false — one shared state,
          one screen-reader announcement. */}
      <div className='flex flex-col items-center gap-3'>
        <div className='flex items-center gap-3'>
          <VoiceButton
            state={state}
            label={state}
            trailing='⌥Space'
            onPress={() => setIndex((value) => value + 1)}
          />
          <VoiceButton
            state={state}
            size='icon'
            variant='secondary'
            announceState={false}
            onPress={() => setIndex((value) => value + 1)}
          />
        </div>
        <div className='flex flex-wrap justify-center gap-1.5'>
          {CYCLE.map((entry) => (
            <button
              key={entry}
              type='button'
              aria-pressed={entry === state}
              onClick={() => setIndex(CYCLE.indexOf(entry))}
              className={`h-6 rounded-md border px-2 font-mono text-[10px] tracking-[0.08em] uppercase transition-colors duration-150 ${
                entry === state
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {entry}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Every size in one register: pick a state and all four render it together
   — the waveform slot scales with the bar, the ring geometry and the glyph
   proportions hold. The row is baseline-aligned so the size relationship
   reads as a family, not four separate widgets. No binding here: the
   waveform paints its idle baseline and the ring rests, because audio is
   injected, never required — and the resting mic still owns the silence.
 */
export function VoiceButtonSizes() {
  const [state, setState] = useState<VoiceButtonState>('listening');
  const advance = () => setState((value) => CYCLE[(CYCLE.indexOf(value) + 1) % CYCLE.length]!);

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-6 py-2'>
      <div className='flex flex-wrap items-end justify-center gap-x-5 gap-y-3'>
        {(['sm', 'default', 'lg', 'icon'] as const).map((size) => (
          <div key={size} className='flex flex-col items-center gap-2'>
            <VoiceButton
              size={size}
              state={state}
              announceState={size === 'default'}
              onPress={advance}
            />
            <MicroLabel>{size}</MicroLabel>
          </div>
        ))}
      </div>
      <div className='flex flex-wrap justify-center gap-1.5'>
        {CYCLE.map((entry) => (
          <button
            key={entry}
            type='button'
            aria-pressed={entry === state}
            onClick={() => setState(entry)}
            className={`h-6 rounded-md border px-2 font-mono text-[10px] tracking-[0.08em] uppercase transition-colors duration-150 ${
              entry === state
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {entry}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The surfaces around the state machine. Five variants of the same state —
   watch the ring and the ink chain hold on every fill, saturated primary
   included (the ring is --voice-ring ink discipline, never a surface
   token). Below: the error surface with a custom retry label (press it —
   the retry flashes connecting and the failure lands again, with the
   guttering arrival), and the plain disabled case. All chrome is
   logical-direction: flip the frame to RTL and every hint and label
   re-flows to the correct end.
 */
export function VoiceButtonVariants() {
  const [state, setState] = useState<VoiceButtonState>('idle');
  // The error button retries honestly: a press flashes 'connecting' for a
  // beat, then the failure lands again — the retry path users actually take.
  const [errorState, setErrorState] = useState<VoiceButtonState>('error');
  const retryTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (retryTimer.current !== null) window.clearTimeout(retryTimer.current);
    },
    []
  );
  const retry = () => {
    if (errorState !== 'error') return;
    setErrorState('connecting');
    retryTimer.current = window.setTimeout(() => setErrorState('error'), 900);
  };

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-6 py-2'>
      <div className='flex flex-wrap items-end justify-center gap-x-5 gap-y-3'>
        {(['default', 'secondary', 'outline', 'ghost', 'destructive'] as const).map((variant) => (
          <div key={variant} className='flex flex-col items-center gap-2'>
            <VoiceButton
              variant={variant}
              state='listening'
              announceState={false}
              onPress={() => undefined}
            />
            <MicroLabel>{variant}</MicroLabel>
          </div>
        ))}
      </div>
      <div className='flex flex-col items-center gap-3'>
        <div className='flex flex-wrap items-center justify-center gap-3'>
          <VoiceButton
            state={state}
            label='Press to speak'
            trailing='⌥Space'
            onPress={() => setState((value) => (value === 'idle' ? 'listening' : 'idle'))}
          />
          <VoiceButton
            state={errorState}
            variant='outline'
            announceState={false}
            labels={{ error: 'Microphone blocked — check browser permissions' }}
            onPress={retry}
          />
          <VoiceButton state='idle' disabled announceState={false} onPress={() => undefined} />
        </div>
        <MicroLabel>
          hint mirror-collapse · error retry with custom label · disabled
        </MicroLabel>
      </div>
    </div>
  );
}

/**
 * Where the control actually ships. Three honest contexts at real scale:
   a composer strip (the ghost variant beside a text input — the exact
   compression case the media slot's floor was built for, narrowest at the
   frame's 320 width), a meeting toolbar row (icon squares in a control
   cluster), and a settings row (labeled, trailing hint, outline surface).
   Every instance is live: press any of them. This is the demo that proves
   the state machine composes INTO surfaces instead of sitting on top of
   them.
 */
/** The demo cycle: idle → listening → speaking → idle, the three faces a
    user can actually reach by pressing. */
function cycleContextState(value: VoiceButtonState): VoiceButtonState {
  return value === 'idle' ? 'listening' : value === 'listening' ? 'speaking' : 'idle';
}

export function VoiceButtonContexts() {
  const [composerState, setComposerState] = useState<VoiceButtonState>('idle');
  const [meetingState, setMeetingState] = useState<VoiceButtonState>('idle');
  const [settingsState, setSettingsState] = useState<VoiceButtonState>('idle');
  const cycle = cycleContextState;

  return (
    <div className='flex w-full max-w-xl flex-col gap-6 py-2'>
      {/* The composer strip: text input geometry mocked with a real input
          so the width pressure is honest — narrow the frame to 320 and the
          media slot yields before the input does, never below its floor. */}
      <div className='flex flex-col gap-2'>
        <MicroLabel>composer strip</MicroLabel>
        <div className='border-border bg-card flex items-center gap-2 rounded-xl border p-1.5'>
          <input
            type='text'
            placeholder='Message…'
            aria-label='Message'
            className='text-foreground placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent px-2 text-sm outline-none'
          />
          <VoiceButton
            size='sm'
            variant='ghost'
            state={composerState}
            announceState={false}
            onPress={() => setComposerState(cycle)}
          />
        </div>
      </div>
      {/* The meeting toolbar: a cluster of transport chrome where the
          voice control is one instrument among peers — icon size, the ring
          doing all the state work with no slot at all. */}
      <div className='flex flex-col gap-2'>
        <MicroLabel>meeting toolbar</MicroLabel>
        <div className='border-border bg-card flex items-center gap-1 rounded-xl border p-1.5'>
          <VoiceButton
            size='icon'
            state={meetingState}
            onPress={() => setMeetingState(cycle)}
          />
          <span className='bg-border mx-1 h-5 w-px' aria-hidden='true' />
          <span className='text-muted-foreground px-2 font-mono text-[10px] tracking-[0.1em] uppercase'>
            00:42:17
          </span>
          <span className='flex-1' />
          <span className='text-muted-foreground px-2 text-xs'>4 participants</span>
        </div>
      </div>
      {/* The settings row: the labeled form with its shortcut hint, the
          surface a consumer's preferences page would ship. */}
      <div className='flex flex-col gap-2'>
        <MicroLabel>settings row</MicroLabel>
        <div className='border-border bg-card flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5'>
          <div className='flex min-w-0 flex-col'>
            <span className='text-sm font-medium'>Push to talk</span>
            <span className='text-muted-foreground text-xs'>
              Hold the shortcut or press the button
            </span>
          </div>
          <VoiceButton
            variant='outline'
            state={settingsState}
            trailing='⌥Space'
            announceState={false}
            onPress={() => setSettingsState(cycle)}
          />
        </div>
      </div>
    </div>
  );
}
