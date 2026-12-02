'use client';

import { useEffect, useRef, useState } from 'react';

import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'states', title: 'Agent states', component: 'OrbStates' },
  { id: 'live', title: 'Microphone-reactive', component: 'OrbLive' },
  { id: 'volume', title: 'Input vs output channels', component: 'OrbVolume' },
  { id: 'colors', title: 'Color theming', component: 'OrbColors' }
];

const STATES: OrbAgentState[] = [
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
 * The state vocabulary, two ways: one large orb walking the states live —
 * transitions crossfade instead of jumping, which IS the demo — and the
 * full set frozen side by side for shape comparison. Auto-cycling stops on
 * first manual pick; the button row always owns the truth.
 */
export function OrbStates() {
  const [state, setState] = useState<OrbAgentState>('idle');
  const [cycling, setCycling] = useState(true);

  useEffect(() => {
    if (!cycling) return;
    const interval = setInterval(() => {
      setState((current) => STATES[(STATES.indexOf(current) + 1) % STATES.length]);
    }, 2200);
    return () => clearInterval(interval);
  }, [cycling]);

  const pick = (value: OrbAgentState) => {
    setCycling(false);
    setState(value);
  };

  return (
    <div className='flex w-full max-w-2xl flex-col items-center gap-6'>
      <div className='flex flex-col items-center gap-3'>
        {/* The orb itself is a control: click cycles the state — the wall
            of states is live, not a poster. Keyboard-reachable as a button,
            labelled with where the click goes. */}
        <button
          type='button'
          aria-label={`Cycle orb state — currently ${state}`}
          onClick={() => {
            setCycling(false);
            setState((current) => STATES[(STATES.indexOf(current) + 1) % STATES.length]);
          }}
          className='focus-visible:ring-ring/50 size-44 cursor-pointer rounded-full transition-transform focus-visible:ring-2 focus-visible:outline-none active:scale-[0.97]'
        >
          <Orb agentState={state} seed={3} />
        </button>
        {/* The live readout: auto-cycling never shows aria-pressed, so without
            this line the current state is invisible — motion is not a label.
            Fixed-width tabular text keeps the row below from shifting. */}
        <p className='flex h-5 items-baseline gap-1.5 text-sm'>
          <span className='inline-block w-20 text-end font-medium tabular-nums' dir='ltr'>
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

      {/* Container query, not viewport: this comparison also renders inside
          narrow hosts (the studio wall), where six columns squeeze the state
          labels into each other. The grid answers its own width, so the
          labels never collide wherever the demo is embedded. */}
      <div className='@container w-full'>
        <div className='grid w-full grid-cols-3 gap-x-4 gap-y-5 @min-[540px]:grid-cols-6'>
          {STATES.map((value) => (
            <div key={value} className='flex min-w-0 flex-col items-center gap-2'>
              <div className='size-16 @min-[540px]:size-20'>
                <Orb agentState={value} seed={3} />
              </div>
              <span className='text-muted-foreground max-w-full truncate text-xs'>{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Real microphone input: ripples bloom outward when you talk, then the orb
 * "answers" — input and output channels shown without any backend.
 * Permission is requested only on press: demos never auto-prompt, the
 * browser would (correctly) refuse.
 */
export function OrbLive() {
  const [active, setActive] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding, ready } = useStreamAnalyser(stream);
  const [outputLevel, setOutputLevel] = useState(0);
  const outputRef = useRef(0);

  // Synthetic "agent reply": when input goes quiet for a moment the orb
  // answers with a decaying burst — showing input vs output channels without
  // any backend.
  useEffect(() => {
    if (!active || !ready) return;
    let raf = 0;
    let quietFrames = 0;
    const tick = () => {
      const level = binding.level();
      if (level > 0.05) {
        quietFrames = 0;
      } else {
        quietFrames += 1;
        if (quietFrames === 45) outputRef.current = 0.8;
      }
      outputRef.current = Math.max(0, outputRef.current - 0.008);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, ready, binding]);

  // Mirror for the caption only — the orb itself reads refs imperatively.
  useEffect(() => {
    const interval = setInterval(() => setOutputLevel(outputRef.current), 500);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className='flex w-full max-w-sm flex-col items-center gap-4'>
      <div className='size-48'>
        <Orb
          agentState={active ? (outputLevel > 0.1 ? 'speaking' : 'listening') : 'idle'}
          binding={binding}
          outputVolumeRef={outputRef}
          seed={3}
        />
      </div>
      <button
        type='button'
        onClick={() => setActive((value) => !value)}
        className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
      >
        {active ? 'Stop microphone' : 'Start microphone'}
      </button>
      <p className='text-muted-foreground text-center text-xs leading-5'>
        {permission === 'denied'
          ? 'Microphone denied — the orb falls back to state motion.'
          : active
            ? 'Talk: your voice ripples the rim. Pause: the agent answers, churning the core.'
            : 'Input is injected, never acquired by the orb itself.'}
      </p>
    </div>
  );
}

/**
 * The two channels in isolation, no microphone needed: input volume blooms
 * accent-colored ripples off the rim (the user reaching the orb), output
 * volume swells the body, brightens the specular and churns the surface
 * faster (the agent speaking). Drag both — the orb never confuses them.
 */
export function OrbVolume() {
  const [input, setInput] = useState(0.65);
  const [output, setOutput] = useState(0.2);

  return (
    <div className='flex w-full max-w-sm flex-col items-center gap-4'>
      <div className='size-44'>
        <Orb agentState='listening' inputVolume={input} outputVolume={output} seed={3} />
      </div>
      <div className='grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2 text-xs'>
        <span className='text-muted-foreground'>input</span>
        <input
          type='range'
          min={0}
          max={1}
          step={0.01}
          value={input}
          aria-label='Input volume'
          onChange={(event) => setInput(Number(event.target.value))}
          className='accent-primary h-1.5 w-full'
        />
        <span className='text-muted-foreground w-10 text-end tabular-nums' dir='ltr'>
          {input.toFixed(2)}
        </span>
        <span className='text-muted-foreground'>output</span>
        <input
          type='range'
          min={0}
          max={1}
          step={0.01}
          value={output}
          aria-label='Output volume'
          onChange={(event) => setOutput(Number(event.target.value))}
          className='accent-primary h-1.5 w-full'
        />
        <span className='text-muted-foreground w-10 text-end tabular-nums' dir='ltr'>
          {output.toFixed(2)}
        </span>
      </div>
      <p className='text-muted-foreground text-center text-xs leading-5'>
        Input rings the rim in the accent color. Output swells and churns the body.
      </p>
    </div>
  );
}

/**
 * Colors as pure parameters: prop pairs, CSS variables, semantic tokens.
 * Same seed everywhere — the shape is identical, only the palette moves,
 * which is exactly the point: color is never behavior. Values interpolate,
 * so a theme flip never snaps.
 */
export function OrbColors() {
  return (
    <div className='flex w-full max-w-2xl flex-wrap items-end justify-center gap-x-6 gap-y-5'>
      <div className='flex flex-col items-center gap-2'>
        <div className='size-24 sm:size-28'>
          <Orb agentState='speaking' seed={5} />
        </div>
        <span className='text-muted-foreground text-xs'>theme defaults</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div className='size-24 sm:size-28'>
          <Orb agentState='speaking' seed={5} colors={['#7c3aed', '#0ea5e9']} />
        </div>
        <span className='text-muted-foreground text-xs'>colors prop</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div
          className='size-24 sm:size-28'
          style={{ ['--orb-color-a' as string]: '#e11d48', ['--orb-color-b' as string]: '#f59e0b' }}
        >
          <Orb agentState='speaking' seed={5} />
        </div>
        <span className='text-muted-foreground text-xs'>CSS variables</span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div
          className='size-24 sm:size-28'
          style={{
            ['--orb-color-a' as string]: 'var(--primary)',
            ['--orb-color-b' as string]: 'var(--ring)'
          }}
        >
          <Orb agentState='speaking' seed={5} />
        </div>
        <span className='text-muted-foreground text-xs'>semantic tokens</span>
      </div>
    </div>
  );
}
