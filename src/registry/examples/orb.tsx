'use client';

import { useEffect, useRef, useState } from 'react';

import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'states', title: 'Agent states', component: 'OrbStates' },
  { id: 'live', title: 'Microphone-reactive', component: 'OrbLive' },
  { id: 'colors', title: 'Color theming', component: 'OrbColors' }
];

const STATES: OrbAgentState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

/** Every state side by side — the visual vocabulary in one glance. */
export function OrbStates() {
  return (
    <div className='grid w-full max-w-2xl grid-cols-3 gap-4'>
      {STATES.map((state) => (
        <div key={state} className='flex flex-col items-center gap-2'>
          <div className='size-28'>
            <Orb agentState={state} seed={3} />
          </div>
          <span className='text-muted-foreground text-xs'>{state}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Real microphone input: the orb sharpens when you talk. Permission is
 * requested only on press — demos never auto-prompt, the browser would
 * (correctly) refuse.
 */
export function OrbLive() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding, ready } = useStreamAnalyser(stream);
  const [outputLevel, setOutputLevel] = useState(0);
  const outputRef = useRef(0);

  // Synthetic "agent reply": when input goes quiet for a moment the orb
  // answers with a decaying burst — showing input vs output channels without
  // any backend.
  useEffect(() => {
    if (!active || !ready) return;
    let raf = 0;
    let quietFrames = 0;
    const tick = () => {
      const level = binding.level();
      if (level > 0.05) {
        quietFrames = 0;
      } else {
        quietFrames += 1;
        if (quietFrames === 45) outputRef.current = 0.8;
      }
      outputRef.current = Math.max(0, outputRef.current - 0.008);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, ready, binding]);

  // Mirror for the caption only — the orb itself reads refs imperatively.
  useEffect(() => {
    const interval = setInterval(() => setOutputLevel(outputRef.current), 500);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className='flex w-full max-w-sm flex-col items-center gap-4'>
      <div className='size-48'>
        <Orb
          agentState={active ? (outputLevel > 0.1 ? 'speaking' : 'listening') : 'idle'}
          binding={binding}
          outputVolumeRef={outputRef}
          seed={3}
        />
      </div>
      <button
        type='button'
        onClick={() => setActive((value) => !value)}
        className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
      >
        {active ? 'Stop microphone' : 'Start microphone'}
      </button>
      <p className='text-muted-foreground text-center text-xs leading-5'>
        {permission === 'denied'
          ? 'Microphone denied — the orb falls back to state motion.'
          : active
            ? 'Talk: input drives the rim. Pause: a synthetic reply drives the core.'
            : 'Input is injected, never acquired by the orb itself.'}
      </p>
    </div>
  );
}

/** Colors as pure parameters: prop pairs, CSS variables, and per-instance wrappers. */
export function OrbColors() {
  return (
    <div className='flex w-full max-w-2xl flex-wrap items-end justify-center gap-6'>
      <div className='flex flex-col items-center gap-2'>
        <div className='size-28'>
          <Orb agentState='speaking' seed={5} />
        </div>
        <span className='text-muted-foreground text-xs'>default tokens</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div className='size-28'>
          <Orb agentState='speaking' seed={5} colors={['#7c3aed', '#0ea5e9']} />
        </div>
        <span className='text-muted-foreground text-xs'>colors prop</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div
          className='size-28'
          style={{ ['--orb-color-a' as string]: '#e11d48', ['--orb-color-b' as string]: '#f59e0b' }}
        >
          <Orb agentState='speaking' seed={5} />
        </div>
        <span className='text-muted-foreground text-xs'>CSS variables</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div className='size-28'>
          <Orb agentState='speaking' seed={5} speed={0} />
        </div>
        <span className='text-muted-foreground text-xs'>speed 0</span>
      </div>
    </div>
  );
}
