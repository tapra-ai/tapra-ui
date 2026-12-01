'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  Matrix,
  matrixDigits,
  matrixLoader,
  matrixPulse,
  matrixSnake,
  matrixWave,
  type MatrixFrame
} from '@/components/ui/matrix';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';
import { clamp01, frequencyBands } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'vu', title: 'VU meter from live audio', component: 'MatrixVu' },
  { id: 'meters', title: 'Peak-hold metering', component: 'MatrixMeters' },
  { id: 'animations', title: 'Animation presets', component: 'MatrixAnimations' },
  { id: 'playback', title: 'Playback control', component: 'MatrixPlayback' },
  { id: 'digits', title: 'Digit counter', component: 'MatrixDigits' },
  { id: 'theming', title: 'Theming and brightness', component: 'MatrixTheming' }
];

const PRIMARY_BUTTON =
  'bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold';
const TOGGLE_BUTTON = 'rounded-md px-2.5 py-1 text-xs font-medium transition-colors';

/**
 * The LED housing every demo instance sits in: hairline border, inset depth,
 * rounded bezel. The matrix itself is unopinionated — the surface is the app's.
 */
function Bezel({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <div
      className='border-border bg-card text-foreground inline-flex rounded-xl border p-4 shadow-[inset_0_1px_3px_oklch(0_0_0/0.12)]'
      style={color ? { color } : undefined}
    >
      {children}
    </div>
  );
}

/**
 * Live microphone: spectrum collapsed into twelve log-spaced bands drives a
 * VU matrix. The component's own physics does the rest — fractional fill,
 * peak-hold segments hanging half a second, meter release — so what you see
 * is exactly what a hardware meter would show, with no demo-side smoothing.
 */
export function MatrixVu() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding, ready } = useStreamAnalyser(stream, { fftSize: 512 });
  const [levels, setLevels] = useState<number[]>([]);

  // Collapse the spectrum into 12 columns at a modest rate: the matrix is
  // data-driven, so levels arrive through React at data rate — never per
  // display frame. The visual smoothness below is the component's own
  // envelope physics, not this interval.
  useEffect(() => {
    if (!ready) return;
    const scratch = new Uint8Array(256) as Uint8Array<ArrayBuffer>;
    const interval = setInterval(() => {
      const bins = binding.readFrequency(scratch);
      if (!bins) return;
      const bands = frequencyBands(scratch.subarray(0, bins), 12);
      setLevels(Array.from(bands).map((value) => clamp01(value * 2.2)));
    }, 66);
    return () => clearInterval(interval);
  }, [ready, binding]);

  // Silence is honest input too: stopping the mic drains the columns and
  // parks the loop — a settled matrix costs zero paints.
  useEffect(() => {
    if (!active)
      setLevels((current) => (current.some((v) => v > 0) ? current.map(() => 0) : current));
  }, [active]);

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <Bezel>
        <Matrix rows={7} cols={12} mode='vu' levels={levels} size={11} gap={3} />
      </Bezel>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => setActive((value) => !value)}
          className={PRIMARY_BUTTON}
        >
          {active ? 'Stop' : 'Start microphone'}
        </button>
        <p className='text-muted-foreground max-w-xs text-xs leading-5'>
          {permission === 'denied'
            ? 'Permission denied — the matrix parks on a silent idle frame.'
            : 'Clap or speak: the edge cell fills fractionally, and the peak-hold segment hangs behind like a real meter.'}
        </p>
      </div>
    </div>
  );
}

/**
 * The metering model in isolation, no microphone needed: three columns at
 * fixed levels, one driven by a slow slider. The peak segment is visible as
 * a detached brighter cell floating above each column after the level drops.
 */
export function MatrixMeters() {
  const [level, setLevel] = useState(0.65);
  const levels = useMemo(() => [0.9, 0.45, 0.2, level], [level]);

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <div className='flex items-end gap-6'>
        <div className='flex flex-col items-center gap-2'>
          <Bezel>
            <Matrix rows={7} cols={4} mode='vu' levels={levels} size={12} gap={3} />
          </Bezel>
          <span className='text-muted-foreground text-xs'>levels [0.9, 0.45, 0.2, slider]</span>
        </div>
        <div className='flex flex-col items-center gap-2'>
          <Bezel>
            <Matrix rows={7} cols={4} mode='vu' levels={[0, 0, 0, 0]} size={12} gap={3} />
          </Bezel>
          <span className='text-muted-foreground text-xs'>silent — rings, not dim dots</span>
        </div>
      </div>
      <label className='text-muted-foreground flex items-center gap-3 text-xs'>
        fourth column
        <input
          aria-label='Fourth column level'
          type='range'
          min={0}
          max={1}
          step={0.01}
          value={level}
          onChange={(event) => setLevel(Number(event.target.value))}
          className='accent-primary w-44'
        />
        <span className='w-10 tabular-nums' dir='ltr'>
          {level.toFixed(2)}
        </span>
      </label>
      <p className='text-muted-foreground max-w-md text-center text-xs leading-5'>
        Drag down fast: the column releases like a meter while the peak segment hangs half a second,
        then decays. Drop it to zero and everything parks — unlit cells are hollow rings.
      </p>
    </div>
  );
}

/**
 * The preset library at full size. Every preset is fractional and continuous
 * by construction: positions never snap to integer cells, so the component's
 * envelope followers render true motion — the wave flows, the comet trails,
 * the pulse travels outward through the grid.
 */
export function MatrixAnimations() {
  const presets = [
    { name: 'matrixWave', frames: matrixWave, fps: 20, note: 'seamless, anti-aliased rows' },
    { name: 'matrixLoader', frames: matrixLoader, fps: 14, note: 'comet head + fading tail' },
    { name: 'matrixPulse', frames: matrixPulse, fps: 14, note: 'cardiac double-beat' },
    { name: 'matrixSnake', frames: matrixSnake, fps: 14, note: 'spiral home, then restarts' }
  ];
  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-5'>
      <div className='grid grid-cols-2 gap-x-6 gap-y-5'>
        {presets.map((preset) => (
          <div key={preset.name} className='flex flex-col items-center gap-2'>
            <Bezel>
              <Matrix rows={7} cols={7} frames={preset.frames} fps={preset.fps} size={9} gap={2} />
            </Bezel>
            <span className='text-muted-foreground text-xs'>
              {preset.name} · {preset.note}
            </span>
          </div>
        ))}
      </div>
      <p className='text-muted-foreground max-w-md text-center text-xs leading-5'>
        Frame sequences are hard data — the continuous motion you see is the per-cell phosphor
        envelope: fast attack, slow release, stamped through exact alpha scaling.
      </p>
    </div>
  );
}

/**
 * Playback semantics: autoplay=false freezes the pose mid-animation — a
 * pause, not a reset. Swapping the frame sequence is the only thing that
 * restarts playback, matching every matrix implementation since the original.
 */
export function MatrixPlayback() {
  const [playing, setPlaying] = useState(true);
  const [variant, setVariant] = useState<'wave' | 'loader'>('wave');
  const frames = variant === 'wave' ? matrixWave : matrixLoader;

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <Bezel>
        <Matrix
          rows={7}
          cols={7}
          frames={frames}
          fps={16}
          autoplay={playing}
          size={10}
          gap={3}
          label={playing ? 'Wave animation, playing' : 'Wave animation, paused'}
        />
      </Bezel>
      <div className='flex flex-wrap items-center justify-center gap-3'>
        <button
          type='button'
          aria-pressed={playing}
          onClick={() => setPlaying((value) => !value)}
          className={`${TOGGLE_BUTTON} ${
            playing
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground hover:text-foreground'
          }`}
        >
          {playing ? 'pause' : 'resume'}
        </button>
        <div className='flex gap-1.5' role='group' aria-label='Sequence'>
          {(['wave', 'loader'] as const).map((value) => (
            <button
              key={value}
              type='button'
              aria-pressed={variant === value}
              onClick={() => setVariant(value)}
              className={`${TOGGLE_BUTTON} ${
                variant === value
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground'
              }`}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
      <p className='text-muted-foreground max-w-md text-center text-xs leading-5'>
        Pause mid-wave: the pose freezes exactly, envelope and all. Switch sequences: playback
        restarts from frame zero — sequence identity owns the reset, nothing else.
      </p>
    </div>
  );
}

/**
 * Digits as they are actually used: a live counter on a small 7×5 display.
 * Static patterns park the loop entirely — this counter costs zero paints
 * between ticks, one repaint per digit change, and the phosphor crossfade
 * makes even a 1Hz step feel like hardware warming its filaments.
 */
export function MatrixDigits() {
  const [count, setCount] = useState(0);
  const [running, setRunning] = useState(true);

  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => setCount((value) => (value + 1) % 100), 1000);
    return () => clearInterval(interval);
  }, [running]);

  const tens = Math.floor(count / 10);
  const ones = count % 10;

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <Bezel>
        {/* Numbers never mirror: the digit pair is a numeric display, so its
            cell order is physical — tens always left of ones, in every
            locale. Logical-order composition would read 05 as 50 in RTL. */}
        <div className='flex items-center gap-1.5' dir='ltr'>
          <Matrix
            rows={7}
            cols={5}
            pattern={matrixDigits[tens]}
            size={8}
            gap={2}
            label={`Digit ${tens}`}
          />
          <Matrix
            rows={7}
            cols={5}
            pattern={matrixDigits[ones]}
            size={8}
            gap={2}
            label={`Digit ${ones}`}
          />
        </div>
      </Bezel>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          aria-pressed={running}
          onClick={() => setRunning((value) => !value)}
          className={`${TOGGLE_BUTTON} ${
            running
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground hover:text-foreground'
          }`}
        >
          {running ? 'stop counting' : 'count'}
        </button>
        <button
          type='button'
          onClick={() => setCount(0)}
          className={`${TOGGLE_BUTTON} bg-muted text-muted-foreground hover:text-foreground`}
        >
          reset
        </button>
        <span className='text-muted-foreground text-xs tabular-nums' dir='ltr'>
          {String(count).padStart(2, '0')}
        </span>
      </div>
      <p className='text-muted-foreground max-w-md text-center text-xs leading-5'>
        Two independent matrices sharing one bezel — canvas instances never share sprite state.
        Between ticks nothing repaints: static content self-parks.
      </p>
    </div>
  );
}

/**
 * Color is a parameter, never behavior: currentColor inheritance, a CSS
 * variable, classic phosphor palettes. The brightness multiplier dims the
 * whole display honestly — through the same intensity pipeline, so dimmed
 * cells keep their bloom and glint at scaled intensity.
 */
export function MatrixTheming() {
  const amber: MatrixFrame = matrixDigits[8];
  return (
    <div className='flex w-full max-w-xl flex-wrap items-end justify-center gap-x-6 gap-y-5'>
      <div className='flex flex-col items-center gap-2'>
        <Bezel>
          <Matrix rows={7} cols={5} pattern={matrixDigits[3]} size={8} gap={2} />
        </Bezel>
        <span className='text-muted-foreground text-xs'>currentColor</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <Bezel color='oklch(0.62 0.19 145)'>
          <Matrix rows={7} cols={7} frames={matrixWave} fps={20} size={7} gap={2} />
        </Bezel>
        <span className='text-muted-foreground text-xs'>phosphor green</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <Bezel color='oklch(0.72 0.15 75)'>
          <Matrix rows={7} cols={5} pattern={amber} size={8} gap={2} />
        </Bezel>
        <span className='text-muted-foreground text-xs'>amber terminal</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <Bezel>
          <Matrix rows={7} cols={5} pattern={matrixDigits[3]} size={8} gap={2} brightness={0.35} />
        </Bezel>
        <span className='text-muted-foreground text-xs'>brightness 0.35</span>
      </div>
    </div>
  );
}
