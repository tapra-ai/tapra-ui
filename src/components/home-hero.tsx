'use client';

import { useEffect, useRef, useState } from 'react';

import type { OrbAgentState } from '@/components/ui/orb';
import { Orb } from '@/components/ui/orb';
import { VoiceButton } from '@/components/ui/voice-button';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

const STATE_SEQUENCE: Array<{ state: OrbAgentState; duration: number }> = [
  { state: 'idle', duration: 2600 },
  { state: 'connecting', duration: 1100 },
  { state: 'listening', duration: 3200 },
  { state: 'thinking', duration: 2100 },
  { state: 'speaking', duration: 3400 }
];

/**
 * The landing hero: the orb cycling the canonical state machine, the voice
 * button mirroring it live, and the shimmer — one glance tells the whole
 * product story. Deliberately not interactive: the demos one click deeper
 * carry every interaction; a hero that demands input is a distraction.
 */
export function HomeHero() {
  const [state, setState] = useState<OrbAgentState>('idle');

  useEffect(() => {
    let index = 0;
    let timer: ReturnType<typeof setTimeout>;
    const advance = () => {
      index = (index + 1) % STATE_SEQUENCE.length;
      const step = STATE_SEQUENCE[index];
      setState(step.state);
      timer = setTimeout(advance, step.duration);
    };
    timer = setTimeout(advance, STATE_SEQUENCE[0].duration);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div className='flex flex-col items-center gap-5'>
      <Orb agentState={state} className='size-36 sm:size-44' />
      <div className='flex items-center gap-3'>
        <VoiceButton state={state} size='default' onPress={() => undefined} />
        {state === 'thinking' ? <ShimmeringText text='Thinking…' /> : null}
      </div>
      <p className='text-muted-foreground text-center text-xs'>
        the canonical state machine — idle, connecting, listening, thinking, speaking
      </p>
    </div>
  );
}

/**
 * The interactive proof, deferred below the fold: grant the mic and the orb
 * breathes with your voice through the injected-binding contract. This is the
 * one place on the landing where hardware is honest — the button asks, the
 * orb never does.
 */
export function HomeMicDemo() {
  const [active, setActive] = useState(false);
  const { stream, error } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);
  const orbRef = useRef<HTMLDivElement | null>(null);

  return (
    <div ref={orbRef} className='flex flex-col items-center gap-4'>
      <Orb agentState={active ? 'listening' : 'idle'} binding={binding} className='size-40' />
      <button
        type='button'
        onClick={() => setActive((current) => !current)}
        className='border-border hover:bg-muted rounded-lg border px-3 py-1.5 text-sm transition-colors'
      >
        {active ? 'Stop microphone' : 'Start microphone'}
      </button>
      {error ? (
        <p className='text-muted-foreground text-xs'>
          microphone unavailable here — every demo works without it; input is injected, never
          acquired
        </p>
      ) : (
        <p className='text-muted-foreground text-xs'>
          speak — the orb rides your level through the same binding every component consumes
        </p>
      )}
    </div>
  );
}
