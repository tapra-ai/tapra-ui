'use client';

import { useEffect, useRef, useState } from 'react';

import { VoiceButton, type VoiceButtonState } from '@/components/ui/voice-button';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'mic', title: 'Real microphone, full agent cycle', component: 'VoiceButtonMic' },
  { id: 'states', title: 'State machine, no mic needed', component: 'VoiceButtonStates' },
  { id: 'sizes', title: 'Sizes', component: 'VoiceButtonSizes' },
  { id: 'surfaces', title: 'Labels, hints and error surfaces', component: 'VoiceButtonSurfaces' }
];

type CycleStep = 'off' | 'listening' | 'thinking' | 'speaking';

/**
 * The real thing, driven end to end: mic permission on first press, then
 * each press walks the canonical cycle — listening (YOUR voice drives the
 * ring and the waveform, rAF → CSS custom property, zero React renders) →
 * thinking (the deterministic synthetic pattern) → speaking (the waveform
 * switches to the agent token) → end. Watch the media slot's width glide and
 * the ring enter instead of either snapping. Denied permission degrades to
 * the error state — the button still works, the ring just stays quiet.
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

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card flex flex-wrap items-center gap-3 rounded-xl border p-4'>
        <VoiceButton
          state={state}
          binding={binding}
          label={step === 'off' ? 'Talk' : state}
          onPress={press}
        />
        <div className='text-muted-foreground min-w-40 flex-1 text-xs'>
          {permission === 'denied'
            ? 'Microphone denied — pressing resets to idle. Re-permissioning lives in browser settings.'
            : step === 'off'
              ? 'Press to start the microphone.'
              : step === 'listening'
                ? 'Speak: the outline ring swells with your voice level.'
                : step === 'thinking'
                  ? 'The synthetic thinking pattern — deterministic, seeded.'
                  : 'Speaking — the waveform tints to the agent token.'}
        </div>
      </div>
      <p className='text-muted-foreground text-xs'>
        The ring and the waveform read the same injected binding — capture lifecycle belongs to the
        app, never to the component.
      </p>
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

/**
 * The controlled state machine, walked manually. Two buttons share one state
 * — the bar and the icon square — so every transition reads twice: width
 * glide + ring entrance in the bar, icon cross-fades in the square. Press
 * either to step forward; the chips jump anywhere. Everything you see is
 * data-state driven; the button never decides anything. The icon square is
 * announceState=false: one shared state, one screen-reader announcement.
 */
export function VoiceButtonStates() {
  const [index, setIndex] = useState(0);
  const state = CYCLE[index % CYCLE.length]!;

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card flex flex-wrap items-center gap-3 rounded-xl border p-4'>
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
        <span dir='ltr' className='text-muted-foreground text-xs'>
          data-state=&quot;{state}&quot;
        </span>
      </div>
      <div className='flex flex-wrap gap-2'>
        {CYCLE.map((entry) => (
          <button
            key={entry}
            type='button'
            aria-pressed={entry === state}
            onClick={() => setIndex(CYCLE.indexOf(entry))}
            className={`h-7 rounded-md border px-2 text-xs ${
              entry === state
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground'
            }`}
          >
            {entry}
          </button>
        ))}
      </div>
      <p className='text-muted-foreground text-xs'>
        The shortcut hint steps aside while the waveform is live — its slot glides open instead of
        the layout jumping.
      </p>
    </div>
  );
}

/**
 * Every size in lockstep: pick a state and all four render it together.
 * sm/default/lg carry the waveform slot; icon is ring + cross-fading glyphs
 * only. No binding here — the waveform paints its idle baseline and the ring
 * rests, because audio is injected, never required.
 */
export function VoiceButtonSizes() {
  const [state, setState] = useState<VoiceButtonState>('listening');
  const advance = () => setState((value) => CYCLE[(CYCLE.indexOf(value) + 1) % CYCLE.length]!);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card flex flex-wrap items-center gap-3 rounded-xl border p-4'>
        <VoiceButton size='sm' state={state} announceState={false} onPress={advance} />
        <VoiceButton size='default' state={state} onPress={advance} />
        <VoiceButton size='lg' state={state} announceState={false} onPress={advance} />
        <VoiceButton size='icon' state={state} announceState={false} onPress={advance} />
      </div>
      <div className='flex flex-wrap gap-2'>
        {CYCLE.map((entry) => (
          <button
            key={entry}
            type='button'
            aria-pressed={entry === state}
            onClick={() => setState(entry)}
            className={`h-7 rounded-md border px-2 text-xs ${
              entry === state
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground'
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
 * The surfaces around the state machine: the trailing shortcut hint, custom
 * per-state aria labels, the persistent error surface with a label override,
 * and the plain disabled case. All chrome is logical-direction — flip the
 * frame to RTL and the trailing hint moves to the correct end.
 */
export function VoiceButtonSurfaces() {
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
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card flex flex-wrap items-center gap-3 rounded-xl border p-4'>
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
      <p className='text-muted-foreground text-xs'>
        Press the first button: the hint yields, the slot glides open, and releasing wipes the
        waveform closed. The error button retries on press — and carries a custom retry label for
        screen readers.
      </p>
    </div>
  );
}
