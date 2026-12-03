'use client';

import { useEffect, useMemo, useState } from 'react';

import { BarVisualizer, type VisualizerAgentState } from '@/components/ui/bar-visualizer';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';
import { clamp01, seededRandom } from '@/lib/voice-core';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/* ------------------------------------------------------------------------ */
/*  The synthetic speaker — deterministic, permissionless, spectrum-honest.   */
/*                                                                            */
/*  A speech-shaped signal synthesized in code and injected through the       */
/*  EXACT binding contract a microphone uses. Every pixel it produces         */
/*  travels the component's real audio path — voice-window collapse, log      */
/*  bands, follower physics, peak registration — so what the demo proves is   */
/*  what a microphone would prove, without asking for one. It is a spectrum   */
/*  voice, tuned for the frequency domain: a pitch comb under drifting        */
/*  formants for the voiced body AND a sibilance band — unvoiced fricative    */
/*  noise concentrated in the 3.5-8kHz region, because real speech carries    */
/*  energy there and a spectrum demo whose treble never lights is lying.      */
/* ------------------------------------------------------------------------ */

/** Envelope state for one instant of synthetic speech. */
function speechShape(time: number, phase: number): {
  level: number;
  pitch: number;
  sibilance: number;
} {
  const t = time + phase;
  // Phrase gating: two incommensurate sines multiplied — loud phrases at the
  // interference extremes, breath pauses at its zeros.
  const product = Math.sin(t * 1.06) * Math.sin(t * 1.67 + 2.1);
  const voiced = clamp01((Math.abs(product) - 0.12) / 0.7);
  // Syllables: fast amplitude contour inside the phrase, slightly chaotic.
  const syllables =
    0.62 + 0.28 * Math.sin(t * 12.2 + Math.sin(t * 3.7) * 1.7) + 0.1 * Math.sin(t * 21.7 + 1.2);
  const level = Math.min(1, Math.pow(voiced, 0.55) * Math.max(0, syllables) * 0.72 + 0.045);
  // Pitch: slow meander inside the speaking range — continuous, the way
  // voices actually move.
  const pitch = 100 + 8 * Math.sin(t * 0.9 + 1.4) + 3 * Math.sin(t * 2.3);
  // Sibilance: fricatives ride their own shorter rhythm — bursts of /s/ and
  // /sh/ inside the phrases, never sustained. Unvoiced: strongest exactly
  // where voicing dips inside a phrase.
  const fricative = Math.max(0, Math.sin(t * 2.9 + 1.1) * Math.sin(t * 7.7 + 0.4));
  const sibilance = clamp01(Math.pow(fricative, 1.6) * (0.35 + 0.65 * (1 - voiced)) * 1.4);
  return { level, pitch, sibilance };
}

/**
 * A deterministic synthetic voice as an AudioAnalyserBinding — the spectrum
 * variant of the waveform family's demo voice, with the treble a real voice
 * carries. Not exported for production: a demo instrument.
 */
function makeVoiceBinding(phase = 0): AudioAnalyserBinding {
  const fftSize = 256;
  const readTimeDomain = (target: Float32Array<ArrayBuffer>): number => {
    const time = performance.now() / 1000;
    const { level, pitch } = speechShape(time, phase);
    const length = Math.min(target.length, fftSize);
    const cycles = (pitch / 1000) * 5.3;
    const amplitude = level * 0.28 + 0.004;
    for (let index = 0; index < length; index += 1) {
      const u = index / fftSize;
      const angle = u * cycles * Math.PI * 2;
      const sample =
        Math.sin(angle) * 0.62 +
        Math.sin(angle * 2 + 0.7) * 0.24 +
        Math.sin(angle * 3 + 1.9) * 0.12 +
        Math.sin(angle * 5 + 0.4) * 0.05 +
        Math.sin(angle * 13.7 + u * 41) * 0.012;
      target[index] = sample * amplitude;
    }
    return length;
  };
  const readFrequency = (target: Uint8Array<ArrayBuffer>): number => {
    const time = performance.now() / 1000;
    const { level, pitch, sibilance } = speechShape(time, phase);
    const bins = Math.min(target.length, fftSize / 2);
    const binHz = 93.75; // 24000/256 — the real graph's bin width at fftSize 256
    for (let bin = 0; bin < bins; bin += 1) {
      const hz = bin * binHz;
      // The voiced body: pitch comb under two drifting formant resonances.
      const harmonic = hz / pitch;
      const nearest = Math.abs(harmonic - Math.round(harmonic)) * pitch;
      const comb = Math.max(0, 1 - nearest / 70);
      const formant =
        Math.exp(-Math.pow((hz - 640 - 140 * Math.sin(time * 0.7)) / 420, 2)) * 0.9 +
        Math.exp(-Math.pow((hz - 1850 - 300 * Math.sin(time * 0.53 + 2)) / 700, 2)) * 0.55 +
        Math.exp(-Math.pow((hz - 2900 - 250 * Math.sin(time * 0.61 + 4)) / 800, 2)) * 0.4 +
        0.03;
      const tilt = hz < pitch * 2.2 ? 1 : Math.pow((pitch * 2.2) / hz, 0.75);
      // Speech harmonic energy rolls off and dies: voiced content past 4kHz
      // is breath, not voice — sibilance owns the treble, and the display
      // should say so.
      const lowpass = Math.exp(-Math.pow(hz / 4200, 4));
      const voiced = comb * formant * level * tilt * lowpass;
      // The unvoiced band: broadband fricative noise, concentrated where
      // sibilants live, shaped so it rises and falls with the fricative
      // rhythm. Texture inside the band comes from deterministic bin-index
      // interference — noise-like, never random.
      const band = Math.exp(-Math.pow((hz - 6600 - 600 * Math.sin(time * 0.9 + 1)) / 2200, 2));
      const texture =
        0.5 +
        0.3 * Math.sin(bin * 2.39 + time * 31) +
        0.2 * Math.sin(bin * 5.71 - time * 17.3);
      const fricative = band * texture * sibilance * 0.9;
      const floor = hz > 300 && hz < 5000 ? 3 : 0;
      target[bin] = Math.round(
        Math.min(255, (voiced * 2.1 + fricative) * 255 + floor * (level > 0.05 ? 1 : 0.4))
      );
    }
    return bins;
  };
  return {
    readFrequency,
    readTimeDomain,
    level: () => {
      const { level } = speechShape(performance.now() / 1000, phase);
      return level * 0.14 + 0.002;
    },
    fftSize,
    context: null,
    // The binding contract uses the node purely as a liveness sentinel.
    node: {} as AnalyserNode
  };
}

export const demoMeta = [
  { id: 'spectrum', title: 'The spectrum, measured', component: 'BarVisualizerSpectrum' },
  { id: 'states', title: 'Agent states', component: 'BarVisualizerStates' },
  { id: 'mic', title: 'Live microphone input', component: 'BarVisualizerMic' },
  { id: 'bands', title: 'Explicit bands, honestly resampled', component: 'BarVisualizerBands' },
  { id: 'sizes', title: 'One instrument, every scale', component: 'BarVisualizerSizes' },
  { id: 'geometry', title: 'Geometry and color as parameters', component: 'BarVisualizerGeometry' }
];

const STATES: VisualizerAgentState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

/**
 * The state-cycle choreography: one conversation per loop, told at
 * conversational rhythm. Dwell times are the state's dramatic weight —
 * connecting flashes past (it is a threshold, not a place), listening and
 * speaking carry the middle (they ARE the conversation), error arrives as
 * one short unresolved beat before the loop closes back to rest.
 */
const CHOREOGRAPHY: ReadonlyArray<{ state: VisualizerAgentState; dwell: number }> = [
  { state: 'idle', dwell: 2600 },
  { state: 'connecting', dwell: 1600 },
  { state: 'listening', dwell: 3200 },
  { state: 'thinking', dwell: 2800 },
  { state: 'speaking', dwell: 3600 },
  { state: 'error', dwell: 1500 }
];

const STATE_BUTTON =
  'rounded-md px-2.5 py-1 font-mono text-[11px] font-medium tracking-[0.04em] uppercase transition-colors duration-150 aria-pressed:bg-primary aria-pressed:text-primary-foreground bg-muted text-muted-foreground hover:text-foreground';
const PRIMARY_BUTTON =
  'bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold transition-transform duration-150 active:scale-[0.97]';
const FIELD_LABEL =
  'text-muted-foreground font-mono text-[10px] font-medium tracking-[0.08em] uppercase';

/* ------------------------------------------------------------------------ */
/*  The synthetic speaker drives the canonical demo: a deterministic,         */
/*  permissionless voice injected through the EXACT binding contract a        */
/*  microphone uses (this file's own spectrum-tuned voice).                        */
/*  Every pixel it produces travels the real audio path — voice-window        */
/*  collapse, log-spaced bands, follower physics, peak registration — so      */
/*  what the demo proves is what a microphone would prove, without asking     */
/*  for one.                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * The canonical thing, perfectly framed: one instrument measuring speech.
 * The deterministic synthetic voice performs identically for every viewer —
 * watch the formant structure load the bass bars, sibilance flicker in the
 * treble, and the peak caps pin, hold and fall: the meter remembering every
 * transient it measured. Press stop: the bars release into the floor and
 * the caps land on them, the measurement over.
 */
export function BarVisualizerSpectrum() {
  const [running, setRunning] = useState(true);
  const binding = useMemo(() => makeVoiceBinding(0), []);

  return (
    <div className='flex w-full max-w-xl flex-col gap-5'>
      <BarVisualizer
        binding={running ? binding : null}
        sensitivity={1.8}
        barRadius={0}
        className='text-primary h-24'
      />
      <div className='flex flex-wrap items-center gap-x-4 gap-y-3'>
        <button
          type='button'
          onClick={() => setRunning((value) => !value)}
          className={PRIMARY_BUTTON}
        >
          {running ? 'Stop' : 'Start'}
        </button>
        <span className={FIELD_LABEL}>
          {running ? 'measuring synthetic speech' : 'floor — input off'}
        </span>
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        A deterministic synthetic voice through the real binding contract — no microphone asked,
        the same performance for every viewer. Bands are log-spaced like pitch perception: lows
        left, highs right. The thin caps pin on every peak, hold a beat, then fall at a fixed rate
        — the meter's memory of what it measured.
      </p>
    </div>
  );
}

/**
 * The state vocabulary with zero audio input: each state paints its own
 * deterministic, seeded motion — a ping-pong sweep for connecting, a
 * center-weighted breath for listening, slow interference for thinking,
 * bass-tilted syllabic bursts for speaking. The large bar auto-cycles the
 * full conversation: transitions smear through the exponential follower
 * instead of jumping, which IS the demo. No peak caps here — this motion is
 * a signifier, not a measurement, and the instrument does not lie about it.
 */
export function BarVisualizerStates() {
  const [stepIndex, setStepIndex] = useState(0);
  const [cycling, setCycling] = useState(true);
  const step = CHOREOGRAPHY[stepIndex % CHOREOGRAPHY.length];
  const state = step.state;

  useEffect(() => {
    if (!cycling) return;
    const timeout = setTimeout(() => {
      setStepIndex((index) => (index + 1) % CHOREOGRAPHY.length);
    }, step.dwell);
    return () => clearTimeout(timeout);
  }, [cycling, stepIndex, step.dwell]);

  const pick = (value: VisualizerAgentState) => {
    setCycling(false);
    setStepIndex(STATES.indexOf(value));
  };

  const advance = () => {
    setCycling(false);
    setStepIndex((index) => (index + 1) % CHOREOGRAPHY.length);
  };

  return (
    <div className='flex w-full max-w-2xl flex-col items-center gap-7'>
      <div className='flex w-full flex-col items-center gap-3'>
        {/* The instrument itself is the control: click advances the
            conversation — the wall of states is live, not a poster. */}
        <button
          type='button'
          aria-label={`Cycle visualizer state — currently ${state}`}
          onClick={advance}
          className='focus-visible:ring-ring/50 w-full cursor-pointer rounded-md transition-transform duration-150 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.99]'
        >
          <BarVisualizer state={state} seed={3} barRadius={0} className='text-primary h-24' />
        </button>
        {/* The live readout, instrument-grade: mono uppercase, fixed-width
            so the row never reflows mid-cycle. */}
        <p className='flex h-5 items-baseline gap-2'>
          <span
            className='inline-block w-24 text-end font-mono text-xs font-medium tracking-[0.08em] uppercase'
            dir='ltr'
          >
            {state}
          </span>
          <span className='text-muted-foreground text-xs'>
            {cycling ? '· auto-cycling' : '· pinned'}
          </span>
        </p>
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

      {/* Container query, not viewport: the comparison grid answers its own
          width wherever the demo is embedded, and the labels never collide. */}
      <div className='@container w-full'>
        <div className='grid w-full grid-cols-2 gap-x-4 gap-y-5 @min-[540px]:grid-cols-3'>
          {STATES.map((value) => (
            <div key={value} className='flex min-w-0 flex-col gap-1.5'>
              <BarVisualizer state={value} seed={3} barRadius={0} className='text-primary h-12' />
              <span className='text-muted-foreground truncate text-center font-mono text-[10px] tracking-[0.06em] uppercase'>
                {value}
              </span>
            </div>
          ))}
        </div>
      </div>
      <p className='text-muted-foreground max-w-md text-center text-xs leading-5 text-pretty'>
        No audio input at all — the per-state motion carries the UI until real audio arrives, and
        live input simply replaces it.
      </p>
    </div>
  );
}

/**
 * Real microphone input through the injected-analyser contract. Capture
 * starts on press — a demo must never auto-prompt — and the copy says
 * exactly what each permission outcome means. The pair below measures the
 * same input at panel width and compact width: the bar count adapts, the
 * voice does not change.
 */
export function BarVisualizerMic() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream, { fftSize: 1024 });
  const [sensitivity, setSensitivity] = useState(1.6);

  return (
    <div className='flex w-full max-w-xl flex-col gap-5'>
      <div className='flex flex-col gap-1.5'>
        <span className={FIELD_LABEL}>panel · full width</span>
        <BarVisualizer
          binding={binding}
          state={active ? 'listening' : 'idle'}
          sensitivity={sensitivity}
          barRadius={0}
          className='text-primary h-24'
        />
      </div>
      <div className='flex w-44 flex-col gap-1.5'>
        <span className={FIELD_LABEL}>compact · adaptive count</span>
        <BarVisualizer
          binding={binding}
          state={active ? 'listening' : 'idle'}
          sensitivity={sensitivity}
          barRadius={0}
          className='text-primary h-10'
        />
      </div>
      <div className='flex flex-wrap items-center gap-x-4 gap-y-3'>
        <button
          type='button'
          onClick={() => setActive((value) => !value)}
          className={PRIMARY_BUTTON}
        >
          {active ? 'Stop microphone' : 'Start microphone'}
        </button>
        <div className='flex items-center gap-2'>
          <span className={FIELD_LABEL}>sensitivity</span>
          <input
            aria-label='Sensitivity'
            type='range'
            min={0.2}
            max={4}
            step={0.1}
            value={sensitivity}
            onChange={(event) => setSensitivity(Number(event.target.value))}
            className='accent-primary w-24'
          />
          <span
            className='text-muted-foreground w-9 font-mono text-xs tabular-nums'
            dir='ltr'
          >
            {sensitivity.toFixed(1)}×
          </span>
        </div>
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        {permission === 'denied'
          ? 'Permission denied — the visualizer keeps its state motion. Nothing is simulated: with no input there is nothing to measure.'
          : active
            ? 'Your microphone, analyzed locally — nothing leaves the browser. Talk: low frequencies load the left bars, sibilants light the right, and the caps remember every consonant.'
            : 'The browser asks for microphone permission when you press start. Input is injected into the visualizer, never acquired by it.'}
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
 * of blocky steps, and silence renders as an honest flat floor. These are
 * settled snapshots — the loop parks on them entirely, costing zero CPU, and
 * they wear no peak caps because a snapshot has no transient to remember.
 */
export function BarVisualizerBands() {
  const dense = useMemo(() => voiceBands(11, 96), []);
  const sparse = useMemo(() => voiceBands(11, 7), []);
  const silent = useMemo(() => Array.from({ length: 24 }, () => 0), []);

  return (
    <div className='flex w-full max-w-xl flex-col gap-5'>
      <div className='flex flex-col gap-1.5'>
        <span className={FIELD_LABEL}>
          <span dir='ltr' className='tabular-nums'>
            96
          </span>{' '}
          bands — downsampled, formants survive
        </span>
        <BarVisualizer bands={dense} barRadius={0} className='text-primary h-16' />
      </div>
      <div className='flex flex-col gap-1.5'>
        <span className={FIELD_LABEL}>
          <span dir='ltr' className='tabular-nums'>
            7
          </span>{' '}
          bands — upsampled into a smooth envelope
        </span>
        <BarVisualizer bands={sparse} barRadius={0} className='text-primary h-16' />
      </div>
      <div className='flex flex-col gap-1.5'>
        <span className={FIELD_LABEL}>silence — an honest flat floor</span>
        <BarVisualizer bands={silent} barRadius={0} className='text-primary h-16' />
      </div>
      <div className='flex flex-col gap-1.5'>
        <span className={FIELD_LABEL}>explicit count, bottom-aligned — the classic meter</span>
        <BarVisualizer
          bands={dense}
          barCount={32}
          barRadius={0}
          centerAlign={false}
          className='text-primary h-16'
        />
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        Pre-normalized data — sensitivity never touches it. A snapshot settles once and parks the
        loop completely: a static spectrum costs zero CPU until something actually changes.
      </p>
    </div>
  );
}

/**
 * One instrument at every scale it ships at: the hero panel, the card row,
 * the composer strip, the inline meter. Small sizes are the audit, not the
 * apology — device-pixel crispness, the lit floor and the cap grammar must
 * survive every height. Four instances share one input, moving in rhythmic
 * agreement because they measure the same voice.
 */
export function BarVisualizerSizes() {
  const binding = useMemo(() => makeVoiceBinding(23.7), []);
  const rows: Array<{ height: number; note: string }> = [
    { height: 96, note: 'hero' },
    { height: 48, note: 'panel' },
    { height: 24, note: 'card' },
    { height: 12, note: 'inline' }
  ];
  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      {rows.map(({ height, note }) => (
        <div key={height} className='flex flex-col gap-1.5'>
          <span className={FIELD_LABEL}>
            <span dir='ltr' className='tabular-nums'>
              {height}px
            </span>{' '}
            · {note}
          </span>
          <BarVisualizer binding={binding} barRadius={0} className='text-primary' style={{ height }} />
        </div>
      ))}
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        One shared input across every size — the instruments agree because they measure the same
        voice. At inline scale the caps still read: one crisp device pixel, never a smear.
      </p>
    </div>
  );
}

/**
 * Geometry and color are pure parameters, never behavior: bar width, gap and
 * radius reshape the same motion; color resolves --visualizer-color →
 * currentColor → foreground at paint time, so utility classes and per-instance
 * variables retheme it without touching the component. Bars stretch their
 * stride to cover the full width edge-to-edge at any rhythm — the gap stays
 * uniform, never a ragged margin.
 */
export function BarVisualizerGeometry() {
  const binding = useMemo(() => makeVoiceBinding(41.2), []);
  const [width, setWidth] = useState(4);
  const [gap, setGap] = useState(3);

  return (
    <div className='flex w-full max-w-xl flex-col gap-5'>
      <BarVisualizer
        binding={binding}
        barWidth={width}
        barGap={gap}
        barRadius={0}
        className='text-primary h-20'
      />
      <div className='grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2.5'>
        <span className={FIELD_LABEL}>width</span>
        <input
          aria-label='Bar width'
          type='range'
          min={1}
          max={12}
          value={width}
          onChange={(event) => setWidth(Number(event.target.value))}
          className='accent-primary w-full'
        />
        <span className='text-muted-foreground w-9 text-end font-mono text-xs tabular-nums' dir='ltr'>
          {width}px
        </span>
        <span className={FIELD_LABEL}>gap</span>
        <input
          aria-label='Bar gap'
          type='range'
          min={0}
          max={8}
          value={gap}
          onChange={(event) => setGap(Number(event.target.value))}
          className='accent-primary w-full'
        />
        <span className='text-muted-foreground w-9 text-end font-mono text-xs tabular-nums' dir='ltr'>
          {gap}px
        </span>
      </div>

      <div className='@container w-full'>
        <div className='grid grid-cols-1 gap-x-4 gap-y-4 @min-[480px]:grid-cols-3'>
          <div className='flex min-w-0 flex-col gap-1.5'>
            <BarVisualizer binding={binding} barRadius={0} className='text-primary h-12' />
            <span className='text-muted-foreground truncate text-center font-mono text-[10px] tracking-[0.06em] uppercase'>
              utility class
            </span>
          </div>
          <div className='flex min-w-0 flex-col gap-1.5'>
            <BarVisualizer
              binding={binding}
              barRadius={0}
              className='h-12'
              style={{ ['--visualizer-color' as string]: 'var(--info)' }}
            />
            <span className='text-muted-foreground truncate text-center font-mono text-[10px] tracking-[0.06em] uppercase'>
              CSS variable
            </span>
          </div>
          <div className='flex min-w-0 flex-col gap-1.5'>
            <BarVisualizer
              binding={binding}
              className='text-destructive h-12'
              barRadius={0}
              centerAlign={false}
            />
            <span className='text-muted-foreground truncate text-center font-mono text-[10px] tracking-[0.06em] uppercase'>
              bottom-aligned meter
            </span>
          </div>
        </div>
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        One shared voice across all four — resizing mid-stream never restarts the motion, and a
        theme flip re-resolves the paint color within a frame.
      </p>
    </div>
  );
}
