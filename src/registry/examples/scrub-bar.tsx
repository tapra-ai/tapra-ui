'use client';

import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

import {
  ScrubBar,
  ScrubBarBuffered,
  ScrubBarProgress,
  ScrubBarRail,
  ScrubBarThumb,
  ScrubBarTimeLabel,
  ScrubBarTrack
} from '@/components/ui/scrub-bar';
import { formatClockPrecise } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'basic', title: 'Basic scrubber', component: 'ScrubBarBasic' },
  { id: 'playback', title: 'Simulated playback', component: 'ScrubBarPlayback' },
  { id: 'theming', title: 'Themed', component: 'ScrubBarThemed' },
  { id: 'disabled', title: 'Disabled', component: 'ScrubBarDisabled' }
];

/**
 * A self-contained transport: drag moves the position live with zero React
 * renders, release commits. The readout intentionally updates only on commit
 * — the playhead and the position-bound time label never wait for React.
 */
export function ScrubBarBasic() {
  const [position, setPosition] = useState(30);
  const duration = 237;

  return (
    <div className='w-full max-w-xl space-y-3'>
      <ScrubBar duration={duration} value={position} onScrubEnd={(time) => setPosition(time)}>
        <ScrubBarTimeLabel className='me-3' />
        <ScrubBarTrack className='flex-1'>
          <ScrubBarRail />
          <ScrubBarBuffered time={118} />
          <ScrubBarProgress />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={duration} className='ms-3' />
      </ScrubBar>
      <p dir='auto' className='text-muted-foreground text-xs leading-5'>
        Drag, use arrow keys (±1s, shift ±5s), Home/End. The left timestamp and the playhead follow
        your finger live; the committed readout only moves on release:{' '}
        <span className='inline-block tabular-nums' dir='ltr'>
          {position.toFixed(1)}s
        </span>
        .
      </p>
    </div>
  );
}

/**
 * Simulated playback with progressive buffering. Three channels, three costs:
 * the bar itself renders never (positions are written imperatively), the
 * live-channel readout listens to onScrub and writes straight into the DOM,
 * and React state moves only on release and on the 4 Hz playback tick.
 * Scrubbing pauses the transport — the finger owns the playhead.
 */
export function ScrubBarPlayback() {
  const duration = 214;
  const [position, setPosition] = useState(12);
  const [playing, setPlaying] = useState(true);
  const [scrubbing, setScrubbing] = useState(false);
  const liveRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!playing) return;
    const interval = setInterval(() => {
      if (scrubbing) return;
      setPosition((previous) => (previous + 0.25 >= duration ? 0 : previous + 0.25));
    }, 250);
    return () => clearInterval(interval);
  }, [playing, scrubbing, duration]);

  // Buffer runs ahead of the playhead and grows as listening continues,
  // exactly like a media element warming its cache.
  const buffered = Math.min(duration, position * 1.15 + 26);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          aria-label={playing ? 'Pause' : 'Play'}
          aria-pressed={playing}
          onClick={() => setPlaying((previous) => !previous)}
          data-slot='demo-transport-play'
          className='bg-primary text-primary-foreground focus-visible:ring-ring/50 flex size-8 shrink-0 items-center justify-center rounded-full transition-colors focus-visible:ring-3 focus-visible:outline-none'
        >
          {playing ? (
            <Pause className='size-3.5' fill='currentColor' aria-hidden='true' />
          ) : (
            <Play className='ms-0.5 size-3.5' fill='currentColor' aria-hidden='true' />
          )}
        </button>
        <ScrubBar
          duration={duration}
          value={position}
          className='flex-1'
          onScrub={(time) => {
            // The live channel: per-move positions with zero React renders —
            // write them wherever they are needed, never through setState.
            if (liveRef.current) liveRef.current.textContent = formatClockPrecise(time);
          }}
          onScrubStart={() => setScrubbing(true)}
          onScrubEnd={(time) => {
            setScrubbing(false);
            setPosition(time);
            if (liveRef.current) liveRef.current.textContent = formatClockPrecise(time);
          }}
        >
          <ScrubBarTimeLabel className='me-3 w-10 text-end' />
          <ScrubBarTrack className='flex-1'>
            <ScrubBarRail />
            <ScrubBarBuffered time={buffered} />
            <ScrubBarProgress />
            <ScrubBarThumb />
          </ScrubBarTrack>
          <ScrubBarTimeLabel time={duration} className='ms-3 w-10' />
        </ScrubBar>
      </div>
      <p dir='auto' className='text-muted-foreground text-xs leading-5'>
        Live channel (<code className='text-[11px]'>onScrub</code> → DOM, no renders):{' '}
        <span ref={liveRef} className='inline-block tabular-nums' dir='ltr'>
          {formatClockPrecise(position)}
        </span>
        . The buffered wash sits between the rail and the fill; hover the rail or drag to watch the
        transport bloom.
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
        <ScrubBarTrack className='h-8 flex-1'>
          <ScrubBarRail className='bg-muted h-2' />
          <ScrubBarBuffered time={140} className='h-2 bg-[var(--info)]/20' />
          <ScrubBarProgress className='h-2 bg-[var(--info)]' />
          <ScrubBarThumb className='border-card size-4 bg-[var(--info)]' />
        </ScrubBarTrack>
      </ScrubBar>
    </div>
  );
}

/** Inert transport: no focus, no hit area, half opacity, one boolean. */
export function ScrubBarDisabled() {
  const duration = 96;
  return (
    <div className='w-full max-w-xl'>
      <ScrubBar duration={duration} value={41} disabled>
        <ScrubBarTimeLabel className='me-3 w-10 text-end' time={41} />
        <ScrubBarTrack className='flex-1'>
          <ScrubBarRail />
          <ScrubBarProgress />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={duration} className='ms-3 w-10' />
      </ScrubBar>
    </div>
  );
}
