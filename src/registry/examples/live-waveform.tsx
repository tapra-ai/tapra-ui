'use client';

import { useMemo, useState } from 'react';

import { LiveWaveform } from '@/components/ui/live-waveform';
import { VoiceButton, type VoiceButtonState } from '@/components/ui/voice-button';
import {
  useMicrophoneStream,
  useStreamAnalyser,
  type AudioAnalyserBinding
} from '@/hooks/use-audio-analyser';
import { clamp01 } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'tape', title: 'The tape', component: 'LiveWaveformTape' },
  { id: 'mic', title: 'Live microphone input', component: 'LiveWaveformMic' },
  { id: 'processing', title: 'Processing state', component: 'LiveWaveformProcessing' },
  { id: 'modes', title: 'Scrolling and static, one input', component: 'LiveWaveformModes' },
  { id: 'sizes', title: 'Size scaling', component: 'LiveWaveformSizes' },
  { id: 'integration', title: 'Inside the voice button', component: 'LiveWaveformVoiceButton' }
];

type Mode = 'scrolling' | 'static';

const TOGGLE_BUTTON =
  'rounded-md px-2.5 py-1 font-mono text-[11px] font-medium tracking-[0.04em] uppercase transition-colors duration-150 aria-pressed:bg-secondary aria-pressed:text-foreground aria-pressed:shadow-[inset_0_0_0_1px_var(--primary)] bg-muted text-muted-foreground hover:text-foreground';
const PRIMARY_BUTTON =
  'bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold transition-transform duration-150 active:scale-[0.97]';

function ModeToggle({ mode, onChange }: { mode: Mode; onChange: (mode: Mode) => void }) {
  return (
    <div className='flex gap-1.5' role='group' aria-label='Visualization mode'>
      {(['scrolling', 'static'] as const).map((value) => (
        <button
          key={value}
          type='button'
          aria-pressed={mode === value}
          onClick={() => onChange(value)}
          className={TOGGLE_BUTTON}
        >
          {value}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  The synthetic speaker — deterministic, permissionless, honest.            */
/*                                                                            */
/*  A speech-shaped signal synthesized in code and injected through the       */
/*  EXACT binding contract a microphone uses. Every pixel it produces         */
/*  travels the component's real audio path — noise gate, loudness curve,     */
/*  envelope follower, tape commits, spectrum bucketing — so what the demo    */
/*  proves is what a microphone would prove, without asking for one.          */
/*                                                                            */
/*  Speech is not noise: it is phrased. Breath groups (voiced passages with   */
/*  silent gaps), syllabic amplitude inside each phrase, a pitch contour      */
/*  with harmonics for the spectrum, and a faint ever-present noise floor     */
/*  so the gate has something real to reject. Deterministic in wall time:     */
/*  the same instant renders the same signal for every viewer, and two        */
/*  bindings with different phase offsets stay in their composed relation     */
/*  forever.                                                                  */
/* ------------------------------------------------------------------------ */

/** Envelope state for one instant of synthetic speech. */
function speechShape(time: number, phase: number): { level: number; pitch: number; sibilance: number } {
  const t = time + phase;
  // Phrase gating: two incommensurate sines multiplied. The MAGNITUDE of the
  // product drives voicing — loud phrases sit at either extreme of the
  // interference pattern, breath pauses at its zeros — so coverage lands
  // near 80% with strong dynamic range, and the pauses read as beats inside
  // the rhythm rather than dead air: a demo you can't catch speaking is a
  // demo of silence.
  const product = Math.sin(t * 1.06) * Math.sin(t * 1.67 + 2.1);
  const voiced = clamp01((Math.abs(product) - 0.12) / 0.7);
  // Syllables: fast amplitude contour inside the phrase, slightly chaotic.
  const syllables =
    0.62 + 0.28 * Math.sin(t * 12.2 + Math.sin(t * 3.7) * 1.7) + 0.1 * Math.sin(t * 21.7 + 1.2);
  // Room tone never dies: even in a breath pause a real microphone hears
  // the room, and the tape's job is to measure it — a resting strip with
  // an input connected is alive, never dead-flat.
  const level = Math.min(1, Math.pow(voiced, 0.55) * Math.max(0, syllables) * 0.72 + 0.045);
  // Pitch: slow meander inside the speaking range, quantized to nothing —
  // continuous, the way voices actually move.
  const pitch = 96 + 26 * Math.sin(t * 0.9 + 1.4) + 10 * Math.sin(t * 2.3);
  // Sibilance: fricatives ride their own shorter rhythm — bursts of /s/ and
  // /sh/ inside the phrases, strongest exactly where voicing dips within
  // one. A speech model whose treble never lights is lying (the bar-
  // visualizer pass measured the dead-treble defect); the band below owns
  // the 3.5-8kHz region the way sibilants do.
  const fricative = Math.max(0, Math.sin(t * 2.9 + 1.1) * Math.sin(t * 7.7 + 0.4));
  const sibilance = clamp01(Math.pow(fricative, 1.6) * (0.35 + 0.65 * (1 - voiced)) * 1.4);
  return { level, pitch, sibilance };
}

/**
 * A deterministic synthetic voice as an AudioAnalyserBinding. Not exported
 * for production — a demo instrument. `fftSize` mirrors the hook's default
 * 256 (128 frequency bins) so downstream math sees realistic shapes.
 */
export function makeSpeechBinding(phase = 0): AudioAnalyserBinding {
  const fftSize = 256;
  // readTimeDomain: a harmonically shaped waveform at the phrase envelope's
  // level, plus the noise floor. RMS of this signal is what the tape hears.
  const readTimeDomain = (target: Float32Array<ArrayBuffer>): number => {
    const time = performance.now() / 1000;
    const { level, pitch } = speechShape(time, phase);
    const length = Math.min(target.length, fftSize);
    // Render one pitch period-ish of waveform across the frame; amplitude is
    // what matters (RMS), harmonic texture is what the spectrum keys on.
    const cycles = (pitch / 1000) * 5.3; // ~5.3ms of signal — fftSize at 48k is 5.3ms
    const amplitude = level * 0.28 + 0.004;
    for (let index = 0; index < length; index += 1) {
      const u = index / fftSize;
      const angle = u * cycles * Math.PI * 2;
      // Glottal-ish pulse train: harmonic decay 1/n with a phase twist.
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
  // readFrequency: a pitch comb under a moving formant envelope, voiced
  // exactly when the time domain is. Byte-scale (0-255), noise floor low.
  const readFrequency = (target: Uint8Array<ArrayBuffer>): number => {
    const time = performance.now() / 1000;
    const { level, pitch, sibilance } = speechShape(time, phase);
    const bins = Math.min(target.length, fftSize / 2);
    const binHz = 93.75; // 24000/256 — the real graph's bin width at fftSize 256
    for (let bin = 0; bin < bins; bin += 1) {
      const hz = bin * binHz;
      // Comb: distance to the nearest pitch harmonic. The window is wide
      // enough that several bins carry each harmonic — a one-bin comb reads
      // as static noise in the bucketed display.
      const harmonic = hz / pitch;
      const nearest = Math.abs(harmonic - Math.round(harmonic)) * pitch;
      const comb = Math.max(0, 1 - nearest / 55);
      // Formant envelope: three broad resonances, drifting slowly — the
      // vocal tract shape that makes a comb read as a voice instead of a
      // synth.
      const formant =
        Math.exp(-Math.pow((hz - 640 - 140 * Math.sin(time * 0.7)) / 420, 2)) * 0.9 +
        Math.exp(-Math.pow((hz - 1850 - 300 * Math.sin(time * 0.53 + 2)) / 700, 2)) * 0.55 +
        Math.exp(-Math.pow((hz - 2900 - 250 * Math.sin(time * 0.61 + 4)) / 800, 2)) * 0.4 +
        0.03;
      // Speech harmonic energy rolls off past the low harmonics and dies
      // into breath past ~4kHz — sibilance owns the treble, and the display
      // should say so.
      const tilt = hz < pitch * 2.2 ? 1 : Math.pow((pitch * 2.2) / hz, 0.75);
      const lowpass = Math.exp(-Math.pow(hz / 4200, 4));
      const voicedBody = comb * formant * level * tilt * lowpass;
      // The unvoiced band: broadband fricative noise concentrated where
      // sibilants live, texture from deterministic bin-index interference —
      // noise-like, never random.
      const band = Math.exp(-Math.pow((hz - 6600 - 600 * Math.sin(time * 0.9 + 1)) / 2200, 2));
      const texture =
        0.5 + 0.3 * Math.sin(bin * 2.39 + time * 31) + 0.2 * Math.sin(bin * 5.71 - time * 17.3);
      const fricativeNoise = band * texture * sibilance * 0.9;
      const floor = hz > 300 && hz < 5000 ? 3 : 0;
      target[bin] = Math.round(
        Math.min(
          255,
          (voicedBody * 2.1 + fricativeNoise) * 255 + floor * (level > 0.05 ? 1 : 0.4)
        )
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

/**
 * The canonical thing, perfectly framed: live speech driving the tape.
 * Deterministic synthetic input — a voice-shaped signal injected through the
 * exact binding contract a microphone uses — so the demo needs no permission,
 * performs identically for every viewer, and still exercises every real code
 * path: noise gate, loudness curve, envelope physics, tape commits. Press
 * stop: the meter releases into silence and the tape fades out in place.
 */
export function LiveWaveformTape() {
  const [running, setRunning] = useState(true);
  const [mode, setMode] = useState<Mode>('scrolling');
  const [sensitivity, setSensitivity] = useState(1);
  const binding = useMemo(() => makeSpeechBinding(0), []);

  return (
    <div className='flex w-full max-w-xl flex-col gap-5'>
      <LiveWaveform
        binding={running ? binding : null}
        mode={mode}
        sensitivity={sensitivity}
        barRadius={0}
        height={72}
        className='text-primary'
      />
      <div className='flex flex-wrap items-center gap-x-4 gap-y-3'>
        <button type='button' onClick={() => setRunning((value) => !value)} className={PRIMARY_BUTTON}>
          {running ? 'Stop' : 'Start'}
        </button>
        <ModeToggle mode={mode} onChange={setMode} />
        <div className='flex items-center gap-2'>
          <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'>
            sensitivity
          </span>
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
          <span className='text-muted-foreground w-8 font-mono text-xs tabular-nums' dir='ltr'>
            {sensitivity.toFixed(1)}
          </span>
        </div>
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        Synthetic speech through the real binding contract — deterministic for every viewer, no
        microphone asked. Newest audio slides in at the physical right edge in every locale;
        speech attacks fast, silence decays like a meter.
      </p>
    </div>
  );
}

/**
 * Real microphone input through the injected-analyser contract. Capture
 * starts on press — a demo must never auto-prompt on page load — and the
 * copy says exactly what each permission outcome means.
 */
export function LiveWaveformMic() {
  const [active, setActive] = useState(false);
  const [mode, setMode] = useState<Mode>('scrolling');
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);

  return (
    <div className='flex w-full max-w-xl flex-col gap-5'>
      <LiveWaveform
        binding={binding}
        mode={mode}
        barRadius={0}
        height={72}
        className='text-primary'
      />
      <div className='flex flex-wrap items-center gap-x-4 gap-y-3'>
        <button
          type='button'
          onClick={() => setActive((value) => !value)}
          className={PRIMARY_BUTTON}
        >
          {active ? 'Stop microphone' : 'Start microphone'}
        </button>
        <ModeToggle mode={mode} onChange={setMode} />
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        {permission === 'denied'
          ? 'Permission denied — the waveform keeps its calm idle baseline. Nothing is simulated: with no input there is nothing to show.'
          : active
            ? 'Your microphone, analyzed locally — nothing leaves the browser. Speak, pause, whisper: watch attack and release.'
            : 'The browser will ask for microphone permission when you press start. Audio is analyzed locally, never recorded.'}
      </p>
    </div>
  );
}

/**
 * The deterministic synthetic motion for agent-thinking states: a wave
 * packet traveling the strip end to end — visibly deliberate work, center-
 * weighted, breathing — crossfading in and out instead of snapping. No audio
 * input involved; the pattern is seeded, wall-clock driven, identical for
 * every viewer.
 */
export function LiveWaveformProcessing() {
  const [processing, setProcessing] = useState(true);
  const [mode, setMode] = useState<Mode>('static');
  return (
    <div className='flex w-full max-w-xl flex-col gap-5'>
      <LiveWaveform
        processing={processing}
        mode={mode}
        barRadius={0}
        height={72}
        seed={2}
        className='text-primary'
      />
      <div className='flex flex-wrap items-center gap-x-4 gap-y-3'>
        <button
          type='button'
          aria-pressed={processing}
          onClick={() => setProcessing((value) => !value)}
          className={TOGGLE_BUTTON}
        >
          {processing ? 'processing · on' : 'processing · off'}
        </button>
        <ModeToggle mode={mode} onChange={setMode} />
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        The agent-working pattern: a wave packet traveling the strip with a counter-echo moving
        the other way — busy machinery, never noise. Distinct from speech at a glance; no input
        needed, same frame for every viewer.
      </p>
    </div>
  );
}

/**
 * Both layout modes fed by the same input — one synthetic voice, one shared
 * binding, zero extra audio graphs. The tape and the spectrum move in
 * rhythmic agreement because they ARE the same signal: an orchestrated pair,
 * not two independent widgets.
 */
export function LiveWaveformModes() {
  const binding = useMemo(() => makeSpeechBinding(11.4), []);

  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      <div className='flex flex-col gap-1.5'>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'>
          scrolling — amplitude tape
        </span>
        <LiveWaveform binding={binding} mode='scrolling' barRadius={0} height={56} className='text-primary' />
      </div>
      <div className='flex flex-col gap-1.5'>
        <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'>
          static — mirrored spectrum
        </span>
        <LiveWaveform binding={binding} mode='static' barRadius={0} height={56} className='text-primary' />
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        One binding feeding both — the tape reads time, the spectrum reads frequency, same voice.
        Share bindings: never pay two audio graphs for one input.
      </p>
    </div>
  );
}

/**
 * One instrument at every scale it actually ships at: the composer strip,
 * the inline slot, the panel. Small sizes are the audit, not the apology —
 * baseline discipline, floor visibility and the light field must survive
 * every height.
 */
export function LiveWaveformSizes() {
  const binding = useMemo(() => makeSpeechBinding(23.7), []);
  const rows: Array<{ height: number; note: string }> = [
    { height: 72, note: 'panel' },
    { height: 40, note: 'card' },
    { height: 20, note: 'composer' },
    { height: 12, note: 'inline' }
  ];
  return (
    <div className='flex w-full max-w-xl flex-col gap-4'>
      {rows.map(({ height, note }) => (
        <div key={height} className='flex flex-col gap-1.5'>
          <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase'>
            <span dir='ltr' className='tabular-nums'>
              {height}px
            </span>{' '}
            · {note}
          </span>
          <LiveWaveform
            binding={binding}
            mode='scrolling'
            barRadius={0}
            height={height}
            // The floor scales with the strip: at composer and inline sizes
            // a 3px minimum is a quarter of the surface — chunky dashes —
            // where 2px and 1.5px keep the resting line hairline-fine.
            minBarHeight={height >= 40 ? 3 : height >= 20 ? 2 : 1.5}
            className='text-primary'
          />
        </div>
      ))}
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        Four instances, one shared input — moving in rhythmic agreement because they measure the
        same voice. Floor visibility and tip ignition must survive every scale.
      </p>
    </div>
  );
}

/**
 * The waveform inside its most important host: the voice button's media
 * slot, 96×20 at default size. State is controlled by the demo — watch the
 * slot glide open, the tape measure speech while listening, the processing
 * pattern take over while thinking. This is the composition the component's
 * small-size physics is tuned for.
 */
export function LiveWaveformVoiceButton() {
  const [state, setState] = useState<VoiceButtonState>('listening');
  const binding = useMemo(() => makeSpeechBinding(5.2), []);
  const order: VoiceButtonState[] = [
    'idle',
    'connecting',
    'listening',
    'thinking',
    'speaking',
    'error'
  ];

  return (
    <div className='flex w-full max-w-xl flex-col items-start gap-5'>
      <div className='border-border bg-card rounded-lg border px-5 py-4'>
        <VoiceButton state={state} binding={binding} label='Agent' onPress={() => undefined} />
      </div>
      <div className='flex flex-wrap gap-1.5' role='group' aria-label='Voice button state'>
        {order.map((value) => (
          <button
            key={value}
            type='button'
            aria-pressed={state === value}
            onClick={() => setState(value)}
            className={TOGGLE_BUTTON}
          >
            {value}
          </button>
        ))}
      </div>
      <p className='text-muted-foreground max-w-md text-xs leading-5 text-pretty'>
        The slot measures 96×20px in the default size — honest scale. Listening measures the live
        spectrum inside it, thinking runs the processing pattern, and the whole transition is a
        glide, never a jump.
      </p>
    </div>
  );
}
