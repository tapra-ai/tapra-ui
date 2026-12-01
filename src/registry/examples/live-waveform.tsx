'use client';

import { useState } from 'react';

import { LiveWaveform } from '@/components/ui/live-waveform';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'mic', title: 'Live microphone input', component: 'LiveWaveformMic' },
  { id: 'processing', title: 'Processing state', component: 'LiveWaveformProcessing' },
  { id: 'modes', title: 'Scrolling vs static', component: 'LiveWaveformModes' }
];

type Mode = 'scrolling' | 'static';

const TOGGLE_BUTTON = 'rounded-md px-2.5 py-1 text-xs font-medium transition-colors';
const PRIMARY_BUTTON =
  'bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold';

function ModeToggle({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div className='flex gap-1.5' role='group' aria-label='Visualization mode'>
      {(['scrolling', 'static'] as const).map((value) => (
        <button
          key={value}
          type='button'
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={`${TOGGLE_BUTTON} ${
            mode === value
              ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-muted-foreground hover:text-foreground'
          }`}
        >
          {value}
        </button>
      ))}
    </div>
  );
}

/** Real mic input through the injected-analyser contract. */
export function LiveWaveformMic() {
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState<Mode>('scrolling');
  const [sensitivity, setSensitivity] = useState(1);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card text-primary rounded-lg border p-4'>
        <LiveWaveform
          binding={binding}
          mode={mode}
          sensitivity={sensitivity}
          barRadius={0}
          height={72}
        />
      </div>
      <div className='flex flex-wrap items-center gap-3'>
        <button
          type='button'
          onClick={() => setActive((value) => !value)}
          className={PRIMARY_BUTTON}
        >
          {active ? 'Stop' : 'Start microphone'}
        </button>
        <ModeToggle mode={mode} onChange={setMode} />
        <label className='text-muted-foreground flex items-center gap-2 text-xs'>
          Sensitivity
          <input
            aria-label='sensitivity'
            type='range'
            min={0.5}
            max={3}
            step={0.1}
            value={sensitivity}
            onChange={(event) => setSensitivity(Number(event.target.value))}
            className='accent-primary w-20'
          />
        </label>
      </div>
      <p className='text-muted-foreground text-xs'>
        {permission === 'denied'
          ? 'Permission denied — the waveform keeps its idle baseline.'
          : mode === 'scrolling'
            ? 'Newest audio slides in at the physical right edge, in every locale — the tape moves continuously, not one lane per frame.'
            : 'Mirrored spectrum: low frequencies at the center, highs at the edges. Bars rise fast and decay like a meter.'}
      </p>
    </div>
  );
}

/** The deterministic synthetic motion for agent-thinking states. */
export function LiveWaveformProcessing() {
  const [processing, setProcessing] = useState(true);
  const [mode, setMode] = useState<Mode>('static');
  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card text-primary rounded-lg border p-4'>
        <LiveWaveform processing={processing} mode={mode} barRadius={0} height={72} seed={2} />
      </div>
      <div className='flex flex-wrap items-center gap-3'>
        <label className='text-muted-foreground flex items-center gap-2 text-xs'>
          <input
            aria-label='Demo toggle'
            type='checkbox'
            checked={processing}
            onChange={(event) => setProcessing(event.target.checked)}
            className='accent-primary'
          />
          Processing
        </label>
        <ModeToggle mode={mode} onChange={setMode} />
      </div>
      <p className='text-muted-foreground text-xs'>
        No audio input needed — the pattern is seeded and identical for every viewer, crossfading in
        and out instead of snapping. Center-weighted, traveling, breathing.
      </p>
    </div>
  );
}

/** Both layout modes fed by the same live input. Capture starts on press —
 *  a demo must never auto-prompt for microphone permission on page load. */
export function LiveWaveformModes() {
  const [active, setActive] = useState(false);
  const { stream } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  return (
    <div className='w-full max-w-xl space-y-4'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          scrolling — amplitude tape, continuous slide, newest on the right
        </p>
        <div className='border-border bg-card text-primary rounded-lg border p-3'>
          <LiveWaveform binding={binding} mode='scrolling' barRadius={0} height={64} />
        </div>
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          static — mirrored spectrum, spike-preserving buckets
        </p>
        <div className='border-border bg-card text-primary rounded-lg border p-3'>
          <LiveWaveform binding={binding} mode='static' barRadius={0} height={64} />
        </div>
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => setActive((value) => !value)}
          className={PRIMARY_BUTTON}
        >
          {active ? 'Stop' : 'Start microphone'}
        </button>
        <p className='text-muted-foreground text-xs'>
          Same analyser feeding both — one binding, zero extra audio graphs.
        </p>
      </div>
    </div>
  );
}
