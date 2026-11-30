'use client';

import { useMemo, useState } from 'react';

import { Waveform } from '@/components/ui/waveform';
import { seededRandom } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'basic', title: 'Basic usage', component: 'WaveformBasic' },
  { id: 'theming', title: 'Themed instances', component: 'WaveformTheming' },
  { id: 'custom-geometry', title: 'Custom geometry', component: 'WaveformGeometry' }
];

function demoPeaks(seed: number, count: number): number[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    const envelope = Math.sin((index / count) * Math.PI) ** 0.7;
    return 0.08 + envelope * random() * 0.9;
  });
}

export function WaveformBasic() {
  const peaks = useMemo(() => demoPeaks(7, 180), []);
  return (
    <div className='text-foreground w-full max-w-xl'>
      <Waveform data={peaks} />
    </div>
  );
}

export function WaveformTheming() {
  const peaks = useMemo(() => demoPeaks(11, 180), []);
  return (
    <div className='w-full max-w-xl space-y-5'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Default (currentColor)</p>
        <Waveform data={peaks} height={56} className='text-foreground' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Utility class</p>
        <Waveform data={peaks} height={56} className='text-primary' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Per-instance CSS variable</p>
        <Waveform
          data={peaks}
          height={56}
          style={{ ['--waveform-color' as string]: 'var(--info)' }}
        />
      </div>
    </div>
  );
}

export function WaveformGeometry() {
  const peaks = useMemo(() => demoPeaks(3, 400), []);
  const [width, setWidth] = useState(3);
  return (
    <div className='w-full max-w-xl space-y-4'>
      <Waveform
        data={peaks}
        barWidth={width}
        barGap={1}
        barRadius={1}
        height={72}
        className='text-foreground'
      />
      <label className='text-muted-foreground flex items-center gap-3 text-xs'>
        Bar width
        <input
          aria-label='Demo control'
          type='range'
          min={1}
          max={12}
          value={width}
          onChange={(event) => setWidth(Number(event.target.value))}
          className='accent-primary w-40'
        />
        <span className='tabular-nums' dir='ltr'>
          {width}px
        </span>
      </label>
    </div>
  );
}
