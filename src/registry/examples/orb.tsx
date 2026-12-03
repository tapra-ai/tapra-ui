'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'states', title: 'Agent states', component: 'OrbStates' },
  { id: 'live', title: 'Microphone-reactive', component: 'OrbLive' },
  { id: 'volume', title: 'Input vs output channels', component: 'OrbVolume' },
  { id: 'colors', title: 'Color theming', component: 'OrbColors' },
  { id: 'sizes', title: 'Size scaling', component: 'OrbSizes' }
];

const STATES: OrbAgentState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

/**
 * The auto-cycle choreography: one complete conversation per loop, told at
 * conversational rhythm. Dwell times are the state's dramatic weight —
 * connecting flashes past (it is a threshold, not a place), listening and
 * speaking carry the long middle (they ARE the conversation), and error
 * arrives as one short unresolved beat inside the return — a recovery arc,
 * not a mood: presence withdraws, composes itself, and the loop closes back
 * to rest. The order is the arc of a call, so a visitor watching the loop
 * watches a product story, never a shuffled sampler.
 */
const CHOREOGRAPHY: ReadonlyArray<{ state: OrbAgentState; dwell: number }> = [
  { state: 'idle', dwell: 2600 },
  { state: 'connecting', dwell: 1600 },
  { state: 'listening', dwell: 3400 },
  { state: 'thinking', dwell: 2800 },
  { state: 'speaking', dwell: 3800 },
  { state: 'error', dwell: 1500 }
];

/**
 * The synthetic voice: a speech-shaped envelope, deterministic per seed.
 * Speech is not noise — it is phrased: bursts of syllables inside breath
 * groups, pauses between them. This generator composes exactly that: slow
 * phrase gating (incommensurate sines, quantized into voiced/unvoiced by a
 * smooth threshold), syllabic amplitude inside each phrase, and a small
 * fast jitter for texture. Driven through the orb's own input refs it makes
 * the auto-cycling demo a HONEST rehearsal of the audio response — the same
 * code path a real voice takes — never a fake animation.
 */
function makeSpeechEnvelope(seedPhase: number): () => number {
  return () => {
    const t = performance.now() / 1000 + seedPhase;
    // Phrase gating: two incommensurate sines multiplied, then shaped into
    // voiced/unvoiced regions — silence between breath groups.
    const gate = Math.sin(t * 0.83) * Math.sin(t * 1.31 + 2.1);
    const voiced = Math.max(0, gate - 0.08) / 0.92;
    // Syllables: fast amplitude contour inside the phrase.
    const syllables =
      0.62 +
      0.28 * Math.sin(t * 9.7 + Math.sin(t * 3.1) * 1.7) +
      0.1 * Math.sin(t * 17.3 + 1.2);
    const level = Math.pow(voiced, 0.8) * Math.max(0, syllables);
    return Math.min(1, level * 0.85);
  };
}

const STATE_BUTTON =
  'rounded-md px-2.5 py-1 font-mono text-[11px] font-medium tracking-[0.04em] uppercase transition-colors duration-150 aria-pressed:bg-primary aria-pressed:text-primary-foreground bg-muted text-muted-foreground hover:text-foreground';

/**
 * The state vocabulary, two ways: one large orb performing the full
 * conversation cycle live — driven by synthetic speech envelopes, so
 * listening rings its ripples and speaking churns its core exactly as a
 * wired orb would — and the full set frozen side by side for shape
 * comparison. Auto-cycling stops on first manual pick; the button row
 * always owns the truth.
 */
export function OrbStates() {
  const [stepIndex, setStepIndex] = useState(0);
  const [cycling, setCycling] = useState(true);
  const step = CHOREOGRAPHY[stepIndex % CHOREOGRAPHY.length];
  const state = step.state;

  // The synthetic voices: input murmurs while listening, output speaks
  // while speaking — fed through refs, the exact contract a real pipeline
  // uses. Both envelopes fall silent in every other state.
  const inputRef = useRef(0);
  const outputRef = useRef(0);
  const inputEnvelope = useMemo(() => makeSpeechEnvelope(0), []);
  const outputEnvelope = useMemo(() => makeSpeechEnvelope(41.7), []);
  useEffect(() => {
    if (!cycling) return;
    let raf = 0;
    const tick = () => {
      inputRef.current = state === 'listening' ? inputEnvelope() * 0.7 : 0;
      outputRef.current = state === 'speaking' ? outputEnvelope() : 0;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cycling, state, inputEnvelope, outputEnvelope]);

  // Manual pinning drives silence: the button row shows the pure state
  // signatures. The envelopes only perform while the cycle runs.
  useEffect(() => {
    if (!cycling) return;
    const timeout = setTimeout(() => {
      setStepIndex((index) => (index + 1) % CHOREOGRAPHY.length);
    }, step.dwell);
    return () => clearTimeout(timeout);
  }, [cycling, stepIndex, step.dwell]);

  const pick = (value: OrbAgentState) => {
    setCycling(false);
    inputRef.current = 0;
    outputRef.current = 0;
    setStepIndex(STATES.indexOf(value));
  };

  const advance = () => {
    setCycling(false);
    inputRef.current = 0;
    outputRef.current = 0;
    setStepIndex((index) => (index + 1) % CHOREOGRAPHY.length);
  };

  return (
    <div className='flex w-full max-w-2xl flex-col items-center gap-7'>
      <div className='flex flex-col items-center gap-3'>
        {/* The orb itself is a control: click advances the conversation —
            the wall of states is live, not a poster. Keyboard-reachable as
            a button, labelled with where the click goes. */}
        <button
          type='button'
          aria-label={`Cycle orb state — currently ${state}`}
          onClick={advance}
          className='focus-visible:ring-ring/50 size-48 cursor-pointer rounded-full transition-transform duration-150 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.97]'
        >
          <Orb
            agentState={state}
            inputVolumeRef={inputRef}
            outputVolumeRef={outputRef}
            seed={3}
          />
        </button>
        {/* The live readout, instrument-grade: mono uppercase, tabular,
            fixed-width so the row never reflows mid-cycle. */}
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
              <span className='text-muted-foreground max-w-full truncate font-mono text-[10px] tracking-[0.06em] uppercase'>
                {value}
              </span>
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
        className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold transition-transform duration-150 active:scale-[0.97]'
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
      <div className='grid w-full grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-2.5 text-xs'>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'>
          input
        </span>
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
        <span className='text-muted-foreground w-10 text-end font-mono tabular-nums' dir='ltr'>
          {input.toFixed(2)}
        </span>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'>
          output
        </span>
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
        <span className='text-muted-foreground w-10 text-end font-mono tabular-nums' dir='ltr'>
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
          <Orb agentState='speaking' outputVolume={0.35} seed={5} />
        </div>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase'>
          theme defaults
        </span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div className='size-24 sm:size-28'>
          <Orb agentState='speaking' outputVolume={0.35} seed={5} colors={['#7c3aed', '#0ea5e9']} />
        </div>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase'>
          colors prop
        </span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div
          className='size-24 sm:size-28'
          style={{ ['--orb-color-a' as string]: '#e11d48', ['--orb-color-b' as string]: '#f59e0b' }}
        >
          <Orb agentState='speaking' outputVolume={0.35} seed={5} />
        </div>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase'>
          CSS variables
        </span>
      </div>
      <div className='flex flex-col items-center gap-2'>
        <div
          className='size-24 sm:size-28'
          style={{
            ['--orb-color-a' as string]: 'var(--primary)',
            ['--orb-color-b' as string]: 'var(--ring)'
          }}
        >
          <Orb agentState='speaking' outputVolume={0.35} seed={5} />
        </div>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase'>
          semantic tokens
        </span>
      </div>
    </div>
  );
}

/**
 * One organism at every scale: the same speaking state rendered from hero
 * size down to pip size. Small sizes are the audit, not an apology — the
 * halo pulls in, the glint steps back, and the silhouette carries the state
 * because identity lives in shape and rhythm, never in surface detail.
 */
export function OrbSizes() {
  const sizes: Array<{ px: number; note: string }> = [
    { px: 128, note: 'hero' },
    { px: 64, note: 'card' },
    { px: 32, note: 'pip' },
    { px: 20, note: 'inline' }
  ];
  return (
    <div className='flex w-full max-w-2xl flex-wrap items-end justify-center gap-x-8 gap-y-5'>
      {sizes.map(({ px, note }) => (
        <div key={px} className='flex flex-col items-center gap-2'>
          <div style={{ width: px, height: px }}>
            <Orb agentState='speaking' outputVolume={0.4} seed={5} />
          </div>
          <span className='text-muted-foreground font-mono text-[10px] tracking-[0.06em] uppercase'>
            {px}px · {note}
          </span>
        </div>
      ))}
    </div>
  );
}
