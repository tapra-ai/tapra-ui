'use client';

import { useState } from 'react';

import { ShimmeringText } from '@/components/ui/shimmering-text';

export const demoMeta = [
  { id: 'basic', title: 'Thinking indicator, both directions', component: 'ShimmeringTextBasic' },
  { id: 'controls', title: 'Speed and color', component: 'ShimmeringTextControls' }
];

/**
 * The two reading directions side by side: the sweep travels left-to-right in
 * the Latin line and right-to-left in the Arabic one — always WITH the text,
 * never against it. Toggle reduced motion in your OS to see the solid-text
 * fallback.
 */
export function ShimmeringTextBasic() {
  return (
    <div className='border-border bg-card w-full max-w-xl space-y-4 rounded-xl border p-4'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          LTR — sweep follows the reading direction
        </p>
        <ShimmeringText text='Thinking — checking tonight’s availability…' className='text-sm' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>RTL — the sweep flips</p>
        <ShimmeringText text='نفكر — نتفقد الأماكن الخاوية الليلة…' className='text-sm' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Single pass (repeat=false)</p>
        <ShimmeringText text='One sweep, then solid text' repeat={false} className='text-sm' />
      </div>
    </div>
  );
}

/** Visual parameters are props: duration and both colors, live. */
export function ShimmeringTextControls() {
  const [duration, setDuration] = useState(2);
  const [fast, setFast] = useState(false);

  return (
    <div className='border-border bg-card w-full max-w-xl space-y-4 rounded-xl border p-4'>
      <ShimmeringText
        text='Génération de la réponse en cours…'
        duration={fast ? 0.8 : duration}
        shimmerColor='var(--primary)'
        className='text-sm'
      />
      <div className='text-muted-foreground flex flex-wrap items-center gap-4 text-xs'>
        <label className='flex items-center gap-2'>
          Duration
          <input
            aria-label='Demo control'
            type='range'
            min={0.5}
            max={6}
            step={0.5}
            value={duration}
            onChange={(event) => setDuration(Number(event.target.value))}
            className='accent-primary'
          />
          <span dir='ltr' className='tabular-nums'>
            {duration.toFixed(1)}s
          </span>
        </label>
        <label className='flex items-center gap-2'>
          <input
            aria-label='Demo toggle'
            type='checkbox'
            checked={fast}
            onChange={(event) => setFast(event.target.checked)}
            className='accent-primary'
          />
          Urgent mode (0.8s)
        </label>
      </div>
    </div>
  );
}
