'use client';

import { useState } from 'react';

import { BarVisualizer, type VisualizerAgentState } from '@/components/ui/bar-visualizer';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'states', title: 'Synthetic state fallback', component: 'BarVisualizerStates' },
  { id: 'live', title: 'Live spectrum', component: 'BarVisualizerLive' }
];

const STATES: VisualizerAgentState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

/** No audio input at all: the per-state synthetic motion carries the UI. */
export function BarVisualizerStates() {
  const [state, setState] = useState<VisualizerAgentState>('listening');
  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card text-primary rounded-lg border p-4'>
        <BarVisualizer state={state} className='h-20' seed={1} />
      </div>
      <div className='flex flex-wrap gap-1.5'>
        {STATES.map((value) => (
          <button
            key={value}
            type='button'
            aria-pressed={state === value}
            onClick={() => setState(value)}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              state === value
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground hover:text-foreground'
            }`}
          >
            {value}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Live spectrum from the microphone, with width-adaptive bar count. */
export function BarVisualizerLive() {
  const [active, setActive] = useState(false);
  const { stream } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card text-primary rounded-lg border p-4'>
        <BarVisualizer binding={binding} state={active ? 'listening' : 'idle'} className='h-24' />
      </div>
      <button
        type='button'
        onClick={() => setActive((value) => !value)}
        className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
      >
        {active ? 'Stop' : 'Start microphone'}
      </button>
    </div>
  );
}
