'use client';

import { useEffect, useMemo, useState } from 'react';

import { BarVisualizer, type VisualizerAgentState } from '@/components/ui/bar-visualizer';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';
import { seededRandom } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'states', title: 'Agent states', component: 'BarVisualizerStates' },
  { id: 'live', title: 'Live spectrum', component: 'BarVisualizerLive' },
  {
    id: 'data-shapes',
    title: 'Explicit bands, honestly resampled',
    component: 'BarVisualizerDataShapes'
  },
  { id: 'geometry', title: 'Geometry and theming', component: 'BarVisualizerGeometry' }
];

const STATES: VisualizerAgentState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

const STATE_BUTTON =
  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors aria-pressed:bg-primary aria-pressed:text-primary-foreground bg-muted text-muted-foreground hover:text-foreground';

/**
 * The state vocabulary with zero audio input: each state paints its own
 * deterministic, seeded motion — a converging ping-pong sweep for connecting,
 * a center-weighted breath for listening, slow interference for thinking,
 * bass-tilted syllabic bursts for speaking. The auto-cycling large bar row
 * shows the transitions: they smear through the exponential follower instead
 * of jumping, which IS the demo. The frozen grid compares shapes side by side.
 */
export function BarVisualizerStates() {
  const [state, setState] = useState<VisualizerAgentState>('idle');
  const [cycling, setCycling] = useState(true);

  useEffect(() => {
    if (!cycling) return;
    const interval = setInterval(() => {
      setState((current) => STATES[(STATES.indexOf(current) + 1) % STATES.length]);
    }, 2200);
    return () => clearInterval(interval);
  }, [cycling]);

  const pick = (value: VisualizerAgentState) => {
    setCycling(false);
    setState(value);
  };

  return (
    <div className='flex w-full max-w-2xl flex-col items-center gap-6'>
      <div className='flex w-full flex-col items-center gap-3'>
        <BarVisualizer state={state} seed={3} barRadius={0} className='text-foreground h-24' />
        <div className='flex flex-wrap justify-center gap-1.5'>
          {STATES.map((value) => (
            <button
              key={value}
              type='button'
              aria-pressed={!cycling && state === value}
              onClick={() => pick(value)}
              className={STATE_BUTTON}
            >
              {value}
            </button>
          ))}
          <button
            type='button'
            aria-pressed={cycling}
            onClick={() => setCycling((value) => !value)}
            className={STATE_BUTTON}
          >
            auto-cycle
          </button>
        </div>
      </div>

      <div className='grid w-full grid-cols-1 gap-x-4 gap-y-5 sm:grid-cols-2'>
        {STATES.map((value) => (
          <div key={value} className='flex flex-col gap-1.5'>
            <BarVisualizer state={value} seed={3} barRadius={0} className='text-foreground h-12' />
            <span className='text-muted-foreground text-center text-xs'>{value}</span>
          </div>
        ))}
      </div>
      <p className='text-muted-foreground max-w-md text-center text-xs leading-5'>
        No audio input at all — the per-state motion carries the UI until real audio arrives.
      </p>
    </div>
  );
}

/**
 * Real microphone input: the spectrum is the speech band of the FFT collapsed
 * through log-spaced contiguous bands, so lows sit left, highs right, and no
 * energy is silently dropped. Bars attack in ~45ms and release in ~280ms —
 * speech feels heard, silence decays like a meter. The sensitivity slider
 * drives the gain prop; a narrow row shows the width-adaptive bar count.
 * Permission is requested only on press: demos never auto-prompt.
 */
export function BarVisualizerLive() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream, { fftSize: 1024 });
  const [sensitivity, setSensitivity] = useState(1.6);

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <div className='border-border bg-card text-primary w-full rounded-lg border p-4'>
        <BarVisualizer
          binding={binding}
          state={active ? 'listening' : 'idle'}
          sensitivity={sensitivity}
          barRadius={0}
          className='h-24'
        />
      </div>
      <div className='border-border bg-card text-primary w-40 rounded-lg border p-3'>
        <BarVisualizer
          binding={binding}
          state={active ? 'listening' : 'idle'}
          sensitivity={sensitivity}
          barRadius={0}
          className='h-10'
        />
      </div>
      <button
        type='button'
        onClick={() => setActive((value) => !value)}
        className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
      >
        {active ? 'Stop microphone' : 'Start microphone'}
      </button>
      <label className='text-muted-foreground flex items-center gap-3 text-xs'>
        Sensitivity
        <input
          aria-label='Sensitivity'
          type='range'
          min={0.2}
          max={4}
          step={0.1}
          value={sensitivity}
          onChange={(event) => setSensitivity(Number(event.target.value))}
          className='accent-primary w-36'
        />
        <span className='tabular-nums' dir='ltr'>
          {sensitivity.toFixed(1)}×
        </span>
      </label>
      <p className='text-muted-foreground max-w-md text-center text-xs leading-5'>
        {permission === 'denied'
          ? 'Microphone denied — the visualizer falls back to state motion.'
          : active
            ? 'Talk: low frequencies load the left bars, sibilants light the right. The narrow row above adapts its bar count to width.'
            : 'Input is injected, never acquired by the visualizer itself.'}
      </p>
    </div>
  );
}

/** Speech-like spectrum data: formant peaks over a bass-tilted noise floor. */
function voiceBands(seed: number, count: number): number[] {
  const random = seededRandom(seed);
  const formants = [0.15 + random() * 0.2, 0.5 + random() * 0.2, 0.8 + random() * 0.12];
  const strengths = [0.9, 0.55, 0.3];
  return Array.from({ length: count }, (_, index) => {
    const phase = index / Math.max(1, count - 1);
    let value = 0.06 + (1 - phase) * 0.18 + random() * 0.06;
    for (let formant = 0; formant < formants.length; formant += 1) {
      const distance = (phase - (formants[formant] ?? 0)) / 0.055;
      value += (strengths[formant] ?? 0) * Math.exp(-distance * distance);
    }
    return Math.min(1, value);
  });
}

/**
 * Explicit band data wins over any binding and is resampled honestly:
 * a dense array downsamples keeping the LOUDEST band of each bucket (formant
 * spikes survive), a sparse array interpolates into a smooth envelope instead
 * of blocky steps, and silence renders as an honest flat floor. Explicit
 * bands are pre-normalized — the sensitivity prop never touches them.
 */
export function BarVisualizerDataShapes() {
  const dense = useMemo(() => voiceBands(11, 96), []);
  const sparse = useMemo(() => voiceBands(11, 7), []);
  const silent = useMemo(() => Array.from({ length: 24 }, () => 0), []);

  return (
    <div className='w-full max-w-xl space-y-5'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          96 bands into ~60 bars — downsampled, formant spikes survive
        </p>
        <BarVisualizer bands={dense} barRadius={0} className='text-foreground h-16' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          7 bands — upsampled into a smooth envelope, no steps
        </p>
        <BarVisualizer bands={sparse} barRadius={0} className='text-foreground h-16' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Silence — a visible flat floor</p>
        <BarVisualizer bands={silent} barRadius={0} className='text-foreground h-16' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          Explicit count + bottom alignment — the classic meter look
        </p>
        <BarVisualizer
          bands={dense}
          barCount={32}
          barRadius={0}
          centerAlign={false}
          className='text-foreground h-16'
        />
      </div>
    </div>
  );
}

/**
 * Geometry and color are pure parameters, never behavior: bar width, gap and
 * radius reshape the same motion; color resolves --visualizer-color →
 * currentColor → foreground at paint time, so utility classes and per-instance
 * variables retheme it without touching the component.
 */
export function BarVisualizerGeometry() {
  const bands = useMemo(() => voiceBands(17, 64), []);
  const [width, setWidth] = useState(4);
  const [gap, setGap] = useState(3);

  return (
    <div className='w-full max-w-xl space-y-4'>
      <BarVisualizer
        bands={bands}
        barWidth={width}
        barGap={gap}
        barRadius={0}
        className='text-foreground h-20'
      />
      <label className='text-muted-foreground flex items-center gap-3 text-xs'>
        Bar width
        <input
          aria-label='Bar width'
          type='range'
          min={1}
          max={12}
          value={width}
          onChange={(event) => setWidth(Number(event.target.value))}
          className='accent-primary w-36'
        />
        <span className='tabular-nums' dir='ltr'>
          {width}px
        </span>
      </label>
      <label className='text-muted-foreground flex items-center gap-3 text-xs'>
        Bar gap
        <input
          aria-label='Bar gap'
          type='range'
          min={0}
          max={8}
          value={gap}
          onChange={(event) => setGap(Number(event.target.value))}
          className='accent-primary w-36'
        />
        <span className='tabular-nums' dir='ltr'>
          {gap}px
        </span>
      </label>

      <div className='grid grid-cols-1 gap-x-4 gap-y-4 pt-1 sm:grid-cols-3'>
        <div className='flex flex-col gap-1.5'>
          <BarVisualizer bands={bands} barRadius={0} className='text-primary h-12' />
          <span className='text-muted-foreground text-center text-xs'>utility class</span>
        </div>
        <div className='flex flex-col gap-1.5'>
          <BarVisualizer
            bands={bands}
            barRadius={0}
            className='h-12'
            style={{ ['--visualizer-color' as string]: 'var(--info)' }}
          />
          <span className='text-muted-foreground text-center text-xs'>CSS variable</span>
        </div>
        <div className='flex flex-col gap-1.5'>
          <BarVisualizer
            bands={bands}
            className='text-destructive h-12'
            barRadius={0}
            centerAlign={false}
          />
          <span className='text-muted-foreground text-center text-xs'>square bottom bars</span>
        </div>
      </div>
      <p className='text-muted-foreground text-xs'>
        Bars stretch their stride to cover the full width edge-to-edge — the rhythm stays uniform at
        any container size, and resizing mid-stream never restarts the motion.
      </p>
    </div>
  );
}
