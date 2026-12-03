'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import {
  Matrix,
  matrixColon,
  matrixDigits,
  matrixLoader,
  matrixPulse,
  matrixSnake,
  matrixWave,
  type MatrixFrame
} from '@/components/ui/matrix';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';
import { clamp01, frequencyBands } from '@/lib/voice-core';
import { makeSpeechBinding } from '@/registry/examples/live-waveform';

export const demoMeta = [
  { id: 'meter', title: 'Live metering', component: 'MatrixMeter' },
  { id: 'peak-hold', title: 'Peak-hold physics', component: 'MatrixPeakHold' },
  { id: 'mic', title: 'Real microphone', component: 'MatrixMic' },
  { id: 'timer', title: 'A timer, in every locale', component: 'MatrixTimer' },
  { id: 'animations', title: 'Animation presets', component: 'MatrixAnimations' },
  { id: 'playback', title: 'Playback control', component: 'MatrixPlayback' },
  { id: 'theming', title: 'Theming and brightness', component: 'MatrixTheming' }
];

const PRIMARY_BUTTON =
  'bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold transition-transform duration-150 active:scale-[0.97]';
const TOGGLE_BUTTON =
  'rounded-md px-2.5 py-1 font-mono text-[11px] font-medium tracking-[0.04em] uppercase transition-colors duration-150 aria-pressed:bg-secondary aria-pressed:text-foreground aria-pressed:shadow-[inset_0_0_0_1px_var(--primary)] bg-muted text-muted-foreground hover:text-foreground';
const INSTRUMENT_LABEL = 'text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase';
const PROSE = 'text-muted-foreground max-w-md text-xs leading-5 text-pretty';

/**
 * Demo prose with bidi discipline: `dir='auto'` anchors the paragraph to its
 * first strong character, so an English caption inside the RTL composition
 * keeps its terminal punctuation at the end of the sentence instead of the
 * bidi algorithm scattering it to the line start — and a translated caption
 * would flow RTL for free.
 */
function Note({ children }: { children: ReactNode }) {
  return (
    <p dir='auto' className={PROSE}>
      {children}
    </p>
  );
}

/**
 * The LED housing every demo instance sits in: hairline border, inset depth,
 * token-derived bezel. The matrix itself is unopinionated — the surface is
 * the app's.
 */
function Bezel({ children, color }: { children: ReactNode; color?: string }) {
  return (
    <div
      className='border-border bg-card text-foreground inline-flex rounded-xl border p-4 shadow-[inset_0_1px_2px_oklch(0_0_0/0.08)]'
      style={color ? { color } : undefined}
    >
      {children}
    </div>
  );
}

/**
 * Sample a spectrum binding into column levels: twelve log-spaced bands,
 * gained into the meter's operating range. Shared by the synthetic and the
 * microphone demos so both measure through exactly the same path.
 */
function useSpectrumLevels(
  readFrequency: ((target: Uint8Array<ArrayBuffer>) => number) | null,
  columns: number,
  running: boolean
): number[] {
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    if (!readFrequency || !running) return;
    const scratch = new Uint8Array(256) as Uint8Array<ArrayBuffer>;
    const interval = setInterval(() => {
      const bins = readFrequency(scratch);
      if (!bins) return;
      // The matrix is data-driven: levels arrive through React at data rate
      // — never per display frame. The visual smoothness is the component's
      // own envelope physics, not this interval.
      const bands = frequencyBands(scratch.subarray(0, bins), columns);
      setLevels(Array.from(bands).map((value) => clamp01(value * 2.2)));
    }, 66);
    return () => clearInterval(interval);
  }, [readFrequency, columns, running]);

  // Silence is honest input too: when the source stops, the columns drain
  // and the loop parks — a settled matrix costs zero paints.
  useEffect(() => {
    if (!running) {
      setLevels((current) => (current.some((v) => v > 0) ? current.map(() => 0) : current));
    }
  }, [running]);
  return levels;
}

/**
 * The canonical thing, perfectly framed: live speech driving the meter.
 * Deterministic synthetic input — a voice-shaped signal injected through
 * the exact binding contract a microphone uses — so the demo needs no
 * permission, performs identically for every viewer, and still exercises
 * every real code path: log-spaced band collapse, fractional fill, peak-hold
 * segments, meter release. Press stop: the columns drain into silence and
 * the display parks.
 */
export function MatrixMeter() {
  const [running, setRunning] = useState(true);
  const binding = useMemo(() => makeSpeechBinding(0), []);
  const levels = useSpectrumLevels(running ? binding.readFrequency : null, 12, running);

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <Bezel>
        <Matrix rows={7} cols={12} mode='vu' levels={levels} size={11} gap={3} />
      </Bezel>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => setRunning((value) => !value)}
          className={PRIMARY_BUTTON}
        >
          {running ? 'Stop' : 'Start'}
        </button>
        <span className={INSTRUMENT_LABEL}>synthetic voice · deterministic</span>
      </div>
      <Note>
        Speech-shaped spectrum through the real binding contract — same frame for every viewer, no
        microphone asked. Columns fill fractionally, peaks hang half a second behind, silence
        decays like a meter. Stopping drains the columns and parks the loop entirely.
      </Note>
    </div>
  );
}

/**
 * The metering model in isolation, no input needed: three columns at fixed
 * levels, one driven by a slow slider. The peak segment is visible as a
 * detached brighter cell floating above the column after the level drops —
 * the behavior every hardware meter since the 1970s ships.
 */
export function MatrixPeakHold() {
  const [level, setLevel] = useState(0.65);
  const levels = useMemo(() => [0.9, 0.45, 0.2, level], [level]);

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <div className='flex items-end gap-6'>
        <div className='flex flex-col items-center gap-2'>
          <Bezel>
            <Matrix rows={7} cols={4} mode='vu' levels={levels} size={12} gap={3} />
          </Bezel>
          <span className={INSTRUMENT_LABEL}>levels · fixed + slider</span>
        </div>
        <div className='flex flex-col items-center gap-2'>
          <Bezel>
            <Matrix rows={7} cols={4} mode='vu' levels={[0, 0, 0, 0]} size={12} gap={3} />
          </Bezel>
          <span className={INSTRUMENT_LABEL}>silent · rings not dim dots</span>
        </div>
      </div>
      <div className='flex items-center gap-3'>
        <span className={INSTRUMENT_LABEL}>fourth column</span>
        <input
          aria-label='Fourth column level'
          type='range'
          min={0}
          max={1}
          step={0.01}
          value={level}
          onChange={(event) => setLevel(Number(event.target.value))}
          className='accent-primary w-40'
        />
        <span className='text-muted-foreground w-10 font-mono text-xs tabular-nums' dir='ltr'>
          {level.toFixed(2)}
        </span>
      </div>
      <Note>
        Drag down fast: the column releases like a meter while the peak segment hangs half a
        second, then decays. Drop it to zero and everything parks — unlit cells are hollow rings,
        so silence never reads as dim speech.
      </Note>
    </div>
  );
}

/**
 * Real microphone input through the same measurement path as the synthetic
 * demo. Capture starts on press — a demo must never auto-prompt — and the
 * copy says exactly what each permission outcome means.
 */
export function MatrixMic() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding, ready } = useStreamAnalyser(stream, { fftSize: 512 });
  const levels = useSpectrumLevels(ready ? binding.readFrequency : null, 12, active);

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
          {active ? 'Stop microphone' : 'Start microphone'}
        </button>
      </div>
      <Note>
        {permission === 'denied'
          ? 'Permission denied — the matrix parks on a silent idle frame. Nothing is simulated: with no input there is nothing to show.'
          : active
            ? 'Your microphone, analyzed locally — nothing leaves the browser. Clap or speak and watch the peak-hold segments hang.'
            : 'The browser asks for microphone permission when you press start. Audio is analyzed locally, never recorded.'}
      </Note>
    </div>
  );
}

/**
 * The character set is the aesthetic — and its discipline is directional.
 * A recording timer built from the digit font and the colon, ticking
 * upward, composed inside an RTL panel with Arabic chrome: the language of
 * the panel flows right-to-left, the timer does not. Digits are physical
 * data — 04:37 stays 04:37 in every locale, because a mirrored number is
 * not an adaptation, it is a wrong answer. The specimen row below is the
 * complete digit set at rest.
 */
export function MatrixTimer() {
  const [seconds, setSeconds] = useState(0);
  const [running, setRunning] = useState(true);

  useEffect(() => {
    if (!running) return;
    const interval = setInterval(() => setSeconds((value) => (value + 1) % 6000), 1000);
    return () => clearInterval(interval);
  }, [running]);

  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  const cells = [
    matrixDigits[Math.floor(minutes / 10)],
    matrixDigits[minutes % 10],
    matrixDigits[Math.floor(rest / 10)],
    matrixDigits[rest % 10]
  ];

  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      {/* The RTL composition: Arabic chrome flows right-to-left around a
          timer that never mirrors. The panel declares dir='rtl' itself, so
          the cell's own direction toggle exercises the other direction. */}
      <div dir='rtl' className='w-full max-w-md'>
        <div className='border-border bg-card rounded-xl border p-4'>
          <div className='mb-3 flex items-baseline justify-between gap-3'>
            <span className='text-foreground text-sm font-medium'>وقت التسجيل</span>
            <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'>
              {running ? 'rec' : 'paused'}
            </span>
          </div>
          {/* The timer is a numeric display: cell order is physical, minutes
              always left of seconds — in every locale. The colon sits on its
              own narrow advance, because typography is physical too. But its
              PLACEMENT is logical: justify-start puts the instrument at the
              edge the reader's eye enters from — start-aligned in both
              directions, physical within, logical without. */}
          <div className='flex justify-start'>
            <div className='flex items-center gap-1' dir='ltr'>
              <Matrix rows={7} cols={5} pattern={cells[0]} size={8} gap={2} label='Minutes tens' />
              <Matrix rows={7} cols={5} pattern={cells[1]} size={8} gap={2} label='Minutes ones' />
              <div className='mx-1'>
                <Matrix rows={7} cols={1} pattern={matrixColon} size={8} gap={2} label='Separator' />
              </div>
              <Matrix rows={7} cols={5} pattern={cells[2]} size={8} gap={2} label='Seconds tens' />
              <Matrix rows={7} cols={5} pattern={cells[3]} size={8} gap={2} label='Seconds ones' />
            </div>
          </div>
        </div>
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          aria-pressed={running}
          onClick={() => setRunning((value) => !value)}
          className={TOGGLE_BUTTON}
        >
          {running ? 'pause' : 'resume'}
        </button>
        <button
          type='button'
          onClick={() => setSeconds(0)}
          className={`${TOGGLE_BUTTON} bg-muted text-muted-foreground hover:text-foreground`}
        >
          reset
        </button>
        <span className='text-muted-foreground font-mono text-xs tabular-nums' dir='ltr'>
          {`${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`}
        </span>
      </div>
      {/* The specimen: the complete character set at rest — the aesthetic
          object itself. Weight distribution, oval zero, flat-topped three. */}
      <div className='flex flex-col items-center gap-2'>
        <div className='border-border inline-flex rounded-xl border p-3' dir='ltr'>
          <div className='flex items-center gap-1.5'>
            {matrixDigits.map((frame, index) => (
              <Matrix
                key={index}
                rows={7}
                cols={5}
                pattern={frame}
                size={5}
                gap={1}
                label={`Digit ${index}`}
              />
            ))}
          </div>
        </div>
        <span className={INSTRUMENT_LABEL}>the digit set · 7×5</span>
      </div>
      <Note>
        Five independent matrices sharing one composition — canvas instances never share sprite
        state. Flip this cell to RTL: the Arabic reflows around the panel, the timer does not move.
        Between ticks nothing repaints — static content self-parks.
      </Note>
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
            <span className={INSTRUMENT_LABEL}>
              <span className='normal-case'>{preset.name}</span> · {preset.note}
            </span>
          </div>
        ))}
      </div>
      <Note>
        Frame sequences are hard data — the continuous motion you see is the per-cell phosphor
        envelope: fast attack, slow release, stamped through exact alpha scaling.
      </Note>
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
          label={`${variant} animation, ${playing ? 'playing' : 'paused'}`}
        />
      </Bezel>
      <div className='flex flex-wrap items-center justify-center gap-3'>
        <button
          type='button'
          aria-pressed={playing}
          onClick={() => setPlaying((value) => !value)}
          className={TOGGLE_BUTTON}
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
              className={TOGGLE_BUTTON}
            >
              {value}
            </button>
          ))}
        </div>
      </div>
      <Note>
        Pause mid-wave: the pose freezes exactly, envelope and all. Switch sequences: playback
        restarts from frame zero — sequence identity owns the reset, nothing else.
      </Note>
    </div>
  );
}

/**
 * Color is a parameter, never behavior: currentColor inheritance, a CSS
 * variable, classic phosphor palettes. The brightness multiplier dims the
 * whole display honestly — through the same intensity pipeline, so dimmed
 * cells keep their bloom and glint at scaled intensity. Bloom is emission:
 * phosphor colors glow on dark surfaces, ink colors never do.
 */
export function MatrixTheming() {
  const amber: MatrixFrame = matrixDigits[8];
  return (
    <div className='flex w-full max-w-xl flex-col items-center gap-4'>
      <div className='flex w-full flex-wrap items-end justify-center gap-x-6 gap-y-5'>
        <div className='flex flex-col items-center gap-2'>
          <Bezel>
            <Matrix rows={7} cols={5} pattern={matrixDigits[3]} size={8} gap={2} />
          </Bezel>
          <span className={INSTRUMENT_LABEL}>currentColor</span>
        </div>
        <div className='flex flex-col items-center gap-2'>
          <Bezel color='oklch(0.62 0.19 145)'>
            <Matrix rows={7} cols={7} frames={matrixWave} fps={20} size={7} gap={2} />
          </Bezel>
          <span className={INSTRUMENT_LABEL}>phosphor green</span>
        </div>
        <div className='flex flex-col items-center gap-2'>
          <Bezel color='oklch(0.72 0.15 75)'>
            <Matrix rows={7} cols={5} pattern={amber} size={8} gap={2} />
          </Bezel>
          <span className={INSTRUMENT_LABEL}>amber terminal</span>
        </div>
        <div className='flex flex-col items-center gap-2'>
          <Bezel>
            <Matrix rows={7} cols={5} pattern={matrixDigits[3]} size={8} gap={2} brightness={0.35} />
          </Bezel>
          <span className={INSTRUMENT_LABEL}>brightness 0.35</span>
        </div>
      </div>
      <Note>
        Switch this cell to dark theme: phosphor colors bloom with additive light, ink dots emit
        none — emission is a property of the color itself, never a theme sniff.
      </Note>
    </div>
  );
}
