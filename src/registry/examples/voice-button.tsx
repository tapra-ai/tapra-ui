'use client';

import { useState } from 'react';

import { VoiceButton, type VoiceButtonState } from '@/components/ui/voice-button';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'mic', title: 'Real microphone levels', component: 'VoiceButtonMic' },
  { id: 'states', title: 'State machine, no mic needed', component: 'VoiceButtonStates' },
  { id: 'sizes', title: 'Sizes', component: 'VoiceButtonSizes' }
];

/**
 * The real thing: mic permission on first press, the ring following YOUR
 * voice (rAF → CSS custom property, zero React renders), graceful degradation
 * when permission is denied — the button simply idles, the page explains why.
 */
export function VoiceButtonMic() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card flex items-center gap-3 rounded-xl border p-4'>
        <VoiceButton
          state={
            !active
              ? 'idle'
              : permission === 'granted'
                ? 'listening'
                : permission === 'denied'
                  ? 'error'
                  : 'connecting'
          }
          binding={binding}
          onPress={() => setActive((value) => !value)}
        />
        <div className='text-muted-foreground text-xs'>
          {permission === 'denied'
            ? 'Microphone denied — the button still works, the ring just stays quiet.'
            : active
              ? 'Speak: the outline ring follows your voice level.'
              : 'Press to start the microphone.'}
        </div>
      </div>
      <p className='text-muted-foreground text-xs'>
        The waveform inside the button reads the same injected binding — capture lifecycle belongs
        to the app, never to the component.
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
 * The controlled state machine, walked manually: one press advances one
 * state. Everything you see — spinner, waveform, stop tint, destructive
 * error — is data-state driven; the button never decides anything.
 */
export function VoiceButtonStates() {
  const [index, setIndex] = useState(0);
  const state = CYCLE[index % CYCLE.length]!;

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card flex items-center gap-3 rounded-xl border p-4'>
        <VoiceButton state={state} label={state} onPress={() => setIndex((value) => value + 1)} />
        <span className='text-muted-foreground text-xs'>
          data-state=&quot;{state}&quot; — press to walk the machine.
        </span>
      </div>
      <div className='flex flex-wrap gap-2'>
        {CYCLE.map((entry) => (
          <button
            key={entry}
            type='button'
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
    </div>
  );
}

/** Every size, listening: icon is square — ring and icon only, no waveform. */
export function VoiceButtonSizes() {
  const [state, setState] = useState<VoiceButtonState>('listening');

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card flex flex-wrap items-center gap-3 rounded-xl border p-4'>
        <VoiceButton size='sm' state={state} onPress={() => setState('idle')} />
        <VoiceButton size='default' state={state} onPress={() => setState('idle')} />
        <VoiceButton size='lg' state={state} onPress={() => setState('idle')} />
        <VoiceButton size='icon' state={state} onPress={() => setState('idle')} />
      </div>
      <p className='text-muted-foreground text-xs'>
        No binding in this demo: the waveform paints its idle baseline and the ring rests — audio is
        injected, never required.
      </p>
    </div>
  );
}
