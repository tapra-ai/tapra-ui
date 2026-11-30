'use client';

import { useEffect, useState } from 'react';

import { Matrix, matrixDigits, matrixPulse } from '@/components/ui/matrix';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';
import { frequencyBands } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'vu', title: 'VU meter from live audio', component: 'MatrixVu' },
  { id: 'patterns', title: 'Static patterns and digits', component: 'MatrixPatterns' },
  { id: 'animation', title: 'Animated frames', component: 'MatrixAnimation' }
];

/** Live audio driving column levels bottom-up. */
export function MatrixVu() {
  const [active, setActive] = useState(false);
  const { stream } = useMicrophoneStream({ active });
  const { binding, ready } = useStreamAnalyser(stream, { fftSize: 512 });
  const [levels, setLevels] = useState<number[]>([]);

  // Collapse the spectrum into 12 columns at a modest rate: the matrix
  // re-renders when levels change, which is the component's contract for
  // data-driven input (canvas components take refs; the matrix is data-driven).
  useEffect(() => {
    if (!ready) return;
    const scratch = new Uint8Array(256) as Uint8Array<ArrayBuffer>;
    const interval = setInterval(() => {
      const bins = binding.readFrequency(scratch);
      if (!bins) return;
      const bands = frequencyBands(scratch.subarray(0, bins), 12);
      setLevels(Array.from(bands).map((value) => Math.min(1, value * 2.2)));
    }, 66);
    return () => clearInterval(interval);
  }, [ready, binding]);

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <div className='border-border bg-card text-primary rounded-lg border p-5'>
        <Matrix rows={7} cols={12} mode='vu' levels={levels} size={10} gap={3} />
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

/** Static frames: digits for counters and timers. */
export function MatrixPatterns() {
  return (
    <div className='flex w-full max-w-xl flex-wrap items-end justify-center gap-6'>
      {[4, 2].map((digit) => (
        <div key={digit} className='flex flex-col items-center gap-2'>
          <div className='border-border bg-card text-primary rounded-lg border p-4'>
            <Matrix rows={7} cols={5} pattern={matrixDigits[digit]} size={8} gap={2} />
          </div>
          <span className='text-muted-foreground text-xs tabular-nums' dir='ltr'>
            digit {digit}
          </span>
        </div>
      ))}
      <div className='flex flex-col items-center gap-2'>
        <div
          className='border-border bg-card rounded-lg border p-4'
          style={{ color: 'var(--destructive)' }}
        >
          <Matrix rows={7} cols={5} pattern={matrixDigits[7]} size={8} gap={2} />
        </div>
        <span className='text-muted-foreground text-xs'>themed via currentColor</span>
      </div>
    </div>
  );
}

/** Frame animation: the built-in pulse sequence. */
export function MatrixAnimation() {
  return (
    <div className='flex flex-col items-center gap-3'>
      <div className='border-border bg-card text-primary rounded-lg border p-5'>
        <Matrix rows={7} cols={7} frames={matrixPulse} fps={10} size={10} gap={3} />
      </div>
      <span className='text-muted-foreground text-xs'>
        matrixPulse — 8 frames at 10 fps, looping
      </span>
    </div>
  );
}
