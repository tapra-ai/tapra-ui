'use client';

import { useState } from 'react';

import {
  ScrubBar,
  ScrubBarProgress,
  ScrubBarRail,
  ScrubBarThumb,
  ScrubBarTimeLabel,
  ScrubBarTrack
} from '@/components/ui/scrub-bar';

export const demoMeta = [
  { id: 'basic', title: 'Basic scrubber', component: 'ScrubBarBasic' },
  { id: 'theming', title: 'Themed', component: 'ScrubBarThemed' }
];

/**
 * A self-contained transport: drag moves the position live with zero React
 * renders, release commits. The readout intentionally updates only on commit
 * — the playhead itself never waits for React.
 */
export function ScrubBarBasic() {
  const [position, setPosition] = useState(30);
  const duration = 237;

  return (
    <div className='w-full max-w-xl space-y-3'>
      <ScrubBar
        duration={duration}
        value={position}
        onScrubStart={() => undefined}
        onScrubEnd={(time) => setPosition(time)}
      >
        <ScrubBarTimeLabel className='me-3' />
        <ScrubBarTrack className='flex-1'>
          <ScrubBarRail />
          <ScrubBarProgress />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={duration} className='ms-3' />
      </ScrubBar>
      <p className='text-muted-foreground text-xs leading-5'>
        Drag, use arrow keys (±1s, shift ±5s), Home/End. Committed position:{' '}
        <span className='tabular-nums' dir='ltr'>
          {position.toFixed(1)}s
        </span>{' '}
        — notice it only changes on release.
      </p>
    </div>
  );
}

/** The same physics wearing different tokens. */
export function ScrubBarThemed() {
  const [position, setPosition] = useState(90);
  const duration = 180;
  return (
    <div className='w-full max-w-xl'>
      <ScrubBar duration={duration} value={position} onScrubEnd={setPosition}>
        <ScrubBarTrack className='h-6 flex-1'>
          <ScrubBarRail className='bg-muted h-2' />
          <ScrubBarProgress className='h-2 bg-[var(--info)]' />
          <ScrubBarThumb className='border-card size-4 bg-[var(--info)]' />
        </ScrubBarTrack>
      </ScrubBar>
    </div>
  );
}
