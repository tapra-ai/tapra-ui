'use client';

import { useMemo, useState } from 'react';

import { Waveform } from '@/components/ui/waveform';
import { formatClockPrecise, seededRandom } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'basic', title: 'Basic usage', component: 'WaveformBasic' },
  { id: 'interactive', title: 'Click to seek', component: 'WaveformInteractive' },
  { id: 'theming', title: 'Themed instances', component: 'WaveformTheming' },
  { id: 'data-shapes', title: 'Data shapes', component: 'WaveformDataShapes' },
  { id: 'custom-geometry', title: 'Custom geometry', component: 'WaveformGeometry' }
];

/** Dense, smooth speech-like envelope: onset, body, decay. */
function demoPeaks(seed: number, count: number): number[] {
  const random = seededRandom(seed);
  return Array.from({ length: count }, (_, index) => {
    const envelope = Math.sin((index / count) * Math.PI) ** 0.7;
    return 0.08 + envelope * random() * 0.9;
  });
}

/** Voice-like data: bursty syllables over quiet gaps — the realistic case. */
function voicePeaks(seed: number, count: number): number[] {
  const random = seededRandom(seed);
  const peaks: number[] = [];
  let energy = 0;
  for (let index = 0; index < count; index += 1) {
    // Syllable bursts: energy jumps at random onsets, decays between them.
    if (random() < 0.06) energy = 0.45 + random() * 0.55;
    energy *= 0.93;
    const breath = 0.06 + Math.sin((index / count) * Math.PI) * 0.05;
    peaks.push(Math.min(1, breath + energy * (0.65 + random() * 0.35)));
  }
  return peaks;
}

export function WaveformBasic() {
  const peaks = useMemo(() => demoPeaks(7, 180), []);
  return (
    <div className='text-foreground w-full max-w-xl'>
      <Waveform data={peaks} barRadius={0} />
    </div>
  );
}

/**
 * The interactive surface: click any bar — or focus the waveform and walk it
 * with the arrow keys — to seek. Hover shows the lane under the pointer; the
 * committed position persists as a lane. All of it is paint-only: no React
 * state moves through the component per pointer move.
 */
export function WaveformInteractive() {
  const peaks = useMemo(() => voicePeaks(19, 220), []);
  const duration = 48;
  const [position, setPosition] = useState<number | null>(null);
  return (
    <div className='w-full max-w-xl space-y-2'>
      <Waveform
        data={peaks}
        height={72}
        fadeEdges={false}
        barRadius={0}
        className='text-foreground'
        onBarClick={(index) => setPosition(index)}
        label='Seek in demo audio'
      />
      <div className='text-muted-foreground flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs'>
        <span dir='ltr' className='shrink-0 tabular-nums'>
          {position === null ? '--:--.-' : formatClockPrecise((position / peaks.length) * duration)}
          {' / '}
          {formatClockPrecise(duration)}
        </span>
        <span>Click a bar, or focus and use arrow keys</span>
      </div>
    </div>
  );
}

export function WaveformTheming() {
  const peaks = useMemo(() => demoPeaks(11, 180), []);
  return (
    <div className='w-full max-w-xl space-y-5'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Default (currentColor)</p>
        <Waveform data={peaks} height={56} barRadius={0} className='text-foreground' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Utility class</p>
        <Waveform data={peaks} height={56} barRadius={0} className='text-primary' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Per-instance CSS variable</p>
        <Waveform
          data={peaks}
          height={56}
          barRadius={0}
          style={{ ['--waveform-color' as string]: 'var(--info)' }}
        />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Explicit barColor prop (wins over all)</p>
        <Waveform data={peaks} height={56} barColor='var(--destructive)' barRadius={0} />
      </div>
    </div>
  );
}

/**
 * Sampling honesty: the same dense array renders losslessly, a sparse array
 * interpolates into a smooth envelope instead of blocky steps, and silence
 * still reads as a waveform. The sparse row uses the smooth speech envelope
 * rather than the bursty one — bursty speech decays to near-silence within
 * 12 samples, which would demo nothing but the baseline.
 */
export function WaveformDataShapes() {
  const dense = useMemo(() => voicePeaks(23, 640), []);
  const sparse = useMemo(() => demoPeaks(31, 12), []);
  const silent = useMemo(() => Array.from({ length: 90 }, () => 0), []);
  return (
    <div className='w-full max-w-xl space-y-5'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs text-pretty'>
          640 peaks — downsampled, loud moments survive
        </p>
        <Waveform
          data={dense}
          height={48}
          barWidth={2}
          barGap={1}
          barRadius={0}
          className='text-foreground'
        />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs text-pretty'>
          12 peaks — upsampled into a smooth envelope, no steps
        </p>
        <Waveform
          data={sparse}
          height={48}
          fadeEdges={false}
          barRadius={0}
          className='text-foreground'
        />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Silence — a visible flat baseline</p>
        <Waveform data={silent} height={48} barRadius={0} className='text-foreground' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Empty data — same baseline, no crash</p>
        <Waveform data={[]} height={48} barRadius={0} className='text-foreground' />
      </div>
    </div>
  );
}

export function WaveformGeometry() {
  const peaks = useMemo(() => demoPeaks(3, 400), []);
  const [width, setWidth] = useState(3);
  const [gap, setGap] = useState(2);
  return (
    <div className='w-full max-w-xl space-y-4'>
      <Waveform
        data={peaks}
        barWidth={width}
        barGap={gap}
        // barRadius couples to width here to demo the roundness knob alongside
        // the other geometry — at the default width this lands on the default 2.
        barRadius={Math.min(2, width / 2)}
        height={72}
        className='text-foreground'
      />
      <label className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
        <span className='min-w-14'>Bar width</span>
        <input
          aria-label='Bar width'
          type='range'
          min={1}
          max={12}
          value={width}
          onChange={(event) => setWidth(Number(event.target.value))}
          dir='ltr'
          className='accent-primary w-36 max-w-full'
        />
        <span className='tabular-nums' dir='ltr'>
          {width}px
        </span>
      </label>
      <label className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-xs'>
        <span className='min-w-14'>Bar gap</span>
        <input
          aria-label='Bar gap'
          type='range'
          min={0}
          max={8}
          value={gap}
          onChange={(event) => setGap(Number(event.target.value))}
          dir='ltr'
          className='accent-primary w-36 max-w-full'
        />
        <span className='tabular-nums' dir='ltr'>
          {gap}px
        </span>
      </label>
      <p className='text-muted-foreground text-xs text-pretty'>
        Bars stretch their stride to cover the full width edge-to-edge — the rhythm stays uniform at
        any container size.
      </p>
    </div>
  );
}
