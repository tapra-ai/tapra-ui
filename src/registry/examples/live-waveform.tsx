'use client';

import { useState } from 'react';

import { LiveWaveform } from '@/components/ui/live-waveform';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'mic', title: 'Live microphone input', component: 'LiveWaveformMic' },
  { id: 'processing', title: 'Processing state', component: 'LiveWaveformProcessing' },
  { id: 'modes', title: 'Scrolling vs static', component: 'LiveWaveformModes' }
];

/** Real mic input through the injected-analyser contract. */
export function LiveWaveformMic() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card text-primary rounded-lg border p-4'>
        <LiveWaveform binding={binding} height={72} />
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => setActive((value) => !value)}
          className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
        >
          {active ? 'Stop' : 'Start microphone'}
        </button>
        <span className='text-muted-foreground text-xs'>
          {permission === 'denied'
            ? 'Permission denied — the waveform keeps its idle baseline.'
            : 'Newest audio is always on the right edge, in every locale.'}
        </span>
      </div>
    </div>
  );
}

/** The deterministic synthetic motion for agent-thinking states. */
export function LiveWaveformProcessing() {
  const [processing, setProcessing] = useState(true);
  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card text-primary rounded-lg border p-4'>
        <LiveWaveform processing={processing} height={72} seed={2} />
      </div>
      <label className='text-muted-foreground flex items-center gap-2 text-xs'>
        <input
          aria-label='Demo toggle'
          type='checkbox'
          checked={processing}
          onChange={(event) => setProcessing(event.target.checked)}
          className='accent-primary'
        />
        Processing (no audio input needed — identical for every viewer)
      </label>
    </div>
  );
}

/** Both layout modes fed by the same live input. */
export function LiveWaveformModes() {
  const [active, setActive] = useState(true);
  const { stream } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  return (
    <div className='w-full max-w-xl space-y-4'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>scrolling — amplitude history</p>
        <div className='border-border bg-card text-primary rounded-lg border p-3'>
          <LiveWaveform binding={binding} mode='scrolling' height={64} />
        </div>
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>static — mirrored spectrum</p>
        <div className='border-border bg-card text-primary rounded-lg border p-3'>
          <LiveWaveform binding={binding} mode='static' height={64} />
        </div>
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
