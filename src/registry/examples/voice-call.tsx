'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { TranscriptWord } from '@/lib/voice-core';
import type { OrbAgentState } from '@/components/ui/orb';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';
import { VoiceCall } from '@/blocks/voice-call/voice-call';
import { Button } from '@/components/ui/button';

export const demoMeta = [
  { id: 'session', title: 'Simulated voice session', component: 'VoiceCallSession' }
];

interface ScriptStep {
  state: OrbAgentState;
  after: number;
  line?: string;
  speaker?: string;
}

/**
 * The scripted session: state transitions plus spoken lines, on one session
 * clock. Lines STREAM word by word — each word lands in the transcript at
 * the moment its timing says it was spoken, which is what makes the demo
 * honest: it exercises the same data path a realtime agent session drives
 * (incremental ASR commits over a live playback clock), never a canned end
 * state. The gaps between steps are deliberate turn-taking rhythm: the user
 * line starts 1.8s into the listening window, the agent answers 1.8s after
 * the user finishes.
 *
 * Pacing at WORD_MS per word:
 * - agent line 1: 5 words, speaking 4300 → 6400
 * - user line:    7 words, speaking 8600 → 11540 (inside the listening window)
 * - agent line 2: 15 words, speaking 13800 → 20100
 */
const SCRIPT: ScriptStep[] = [
  { state: 'connecting', after: 0 },
  { state: 'listening', after: 900 },
  { state: 'thinking', after: 3400 },
  { state: 'speaking', after: 4300, line: 'مرحبا! كيفاش نجمت نعاونك اليوم؟', speaker: 'agent' },
  { state: 'listening', after: 6800 },
  { state: 'listening', after: 8600, line: 'نحب نعرف ال pricing تاع ال API', speaker: 'user' },
  { state: 'thinking', after: 12000 },
  {
    state: 'speaking',
    after: 13800,
    line: 'The pricing يبدأ من 0.150 دينار في الدقيقة، وتحصل على 25 minutes مجانية كل شهر.',
    speaker: 'agent'
  },
  { state: 'listening', after: 20500 }
];

/** Word pacing inside a spoken line: fast enough to follow, slow enough to read. */
const WORD_MS = 420;

/** The simulated user speaks from 8.6s to ~11.5s on the session clock. */
const USER_SPEECH_START_S = 8.6;
const USER_SPEECH_END_S = 11.5;

/**
 * The demo's "microphone": a real WebAudio graph, not a level lie. Filtered
 * noise shaped by a slow syllabic amplitude LFO, gated to the script's user
 * speaking window — the same signal chain a real mic produces, so the
 * waveform, the voice-button ring and the orb's input ripples all exercise
 * their TRUE integration path. Nothing here is audible: the chain ends at
 * the analyser, never reaches the destination.
 */
function useSyntheticVoice(running: boolean): AudioAnalyserBinding | null {
  const graphRef = useRef<{ context: AudioContext; analyser: AnalyserNode } | null>(null);

  const binding = useMemo<AudioAnalyserBinding>(() => {
    let levelScratch: Float32Array<ArrayBuffer> | null = null;
    const readIntoTarget = (analyser: AnalyserNode, target: Float32Array<ArrayBuffer>): number => {
      analyser.getFloatTimeDomainData(target);
      return Math.min(target.length, analyser.fftSize);
    };
    return {
      readFrequency: (target) => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        analyser.getByteFrequencyData(target);
        return Math.min(target.length, analyser.frequencyBinCount);
      },
      readTimeDomain: (target) => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        return readIntoTarget(analyser, target);
      },
      level: () => {
        const analyser = graphRef.current?.analyser;
        if (!analyser) return 0;
        const length = analyser.fftSize;
        if (!levelScratch || levelScratch.length !== length) {
          levelScratch = new Float32Array(length) as Float32Array<ArrayBuffer>;
        }
        readIntoTarget(analyser, levelScratch);
        let power = 0;
        for (let index = 0; index < length; index += 1) {
          const sample = levelScratch[index] ?? 0;
          power += sample * sample;
        }
        return Math.sqrt(power / length);
      },
      fftSize: 256,
      get context() {
        return graphRef.current?.context ?? null;
      },
      get node() {
        return graphRef.current?.analyser ?? null;
      }
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.8;

    // White noise, band-passed into the speech band, amplitude-modulated at
    // a syllabic wobble — reads as voice activity on every visual surface.
    const seconds = 12;
    const noiseBuffer = context.createBuffer(1, context.sampleRate * seconds, context.sampleRate);
    const channel = noiseBuffer.getChannelData(0);
    for (let index = 0; index < channel.length; index += 1) {
      channel[index] = Math.random() * 2 - 1;
    }
    const noise = context.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const bandpass = context.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.value = 900;
    bandpass.Q.value = 0.7;
    const syllabic = context.createGain();
    syllabic.gain.value = 0.45;
    const lfo = context.createOscillator();
    lfo.frequency.value = 4.6;
    const lfoDepth = context.createGain();
    lfoDepth.gain.value = 0.35;
    lfo.connect(lfoDepth);
    lfoDepth.connect(syllabic.gain);

    // The gate: quiet room tone at rest, open while the scripted user speaks
    // (8.6s–11.5s on the session clock), then closed again. Timed against
    // the context clock so a suspended context never ungated early.
    const gate = context.createGain();
    const t0 = context.currentTime + 0.05;
    gate.gain.setValueAtTime(0.015, t0);
    gate.gain.linearRampToValueAtTime(0.85, t0 + USER_SPEECH_START_S);
    gate.gain.setValueAtTime(0.85, t0 + USER_SPEECH_END_S);
    gate.gain.linearRampToValueAtTime(0.015, t0 + USER_SPEECH_END_S + 0.4);

    noise.connect(bandpass);
    bandpass.connect(syllabic);
    syllabic.connect(gate);
    gate.connect(analyser);
    noise.start();
    lfo.start();
    graphRef.current = { context, analyser };

    // Autoplay policy: a context created outside a gesture starts suspended.
    // Resume on the first gesture if it isn't running yet.
    const unlock = () => {
      if (context.state === 'suspended') void context.resume().catch(() => undefined);
    };
    unlock();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      try {
        noise.stop();
        lfo.stop();
      } catch {
        // already stopped
      }
      graphRef.current = null;
      void context.close().catch(() => undefined);
    };
  }, [running]);

  return binding;
}

/**
 * The demo is bounded on purpose: a fixed-height shell is the block's primary
 * contract — orb, scrolling transcript and pinned composer sharing one rigid
 * surface. Unbounded embedding works too (the block grows with its content),
 * but the layout choreography only means something when the height is finite.
 */
export function VoiceCallSession() {
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<OrbAgentState>('idle');
  const [words, setWords] = useState<TranscriptWord[]>([]);
  const [startedAt, setStartedAt] = useState<number | undefined>(undefined);
  const positionRef = useRef(0);
  const [sent, setSent] = useState<string[]>([]);
  // Two invalidation generations, because two different events kill timers:
  // the SESSION generation dies on end/dropout (everything pending is void),
  // the AGENT generation dies on barge-in (only the agent's unspoken words are
  // void — the user's own streamed line and the rest of the script survive,
  // exactly like a real truncated agent turn).
  const sessionGenRef = useRef(0);
  const agentGenRef = useRef(0);
  const binding = useSyntheticVoice(running);

  useEffect(() => {
    if (!running) return;

    const timers: ReturnType<typeof setTimeout>[] = [];
    const sessionGen = sessionGenRef.current;

    for (const step of SCRIPT) {
      timers.push(
        setTimeout(() => {
          if (sessionGenRef.current !== sessionGen) return;
          setState(step.state);
          if (!step.line) return;
          const agentGen = agentGenRef.current;
          const isAgent = step.speaker === 'agent';
          const tokens = step.line.split(/\s+/).filter(Boolean);
          tokens.forEach((text, index) => {
            timers.push(
              setTimeout(() => {
                if (sessionGenRef.current !== sessionGen) return;
                if (isAgent && agentGenRef.current !== agentGen) return;
                // The word's timing IS the session-clock instant it commits:
                // appended live, already spoken — the way incremental ASR
                // hypotheses finalize. No word ever sits dimmed waiting for a
                // playback position it already passed.
                const t0 = step.after + index * WORD_MS;
                setWords((current) => [
                  ...current,
                  {
                    text,
                    t0Ms: t0,
                    t1Ms: t0 + WORD_MS - 40,
                    speakerId: step.speaker
                  }
                ]);
              }, index * WORD_MS)
            );
          });
        }, step.after)
      );
    }

    // The playback clock: free-running rAF accumulation, paused with the tab.
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      positionRef.current += now - last;
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      sessionGenRef.current += 1;
      timers.forEach(clearTimeout);
      cancelAnimationFrame(raf);
    };
  }, [running]);

  const begin = () => {
    setWords([]);
    setSent([]);
    positionRef.current = 0;
    setStartedAt(Date.now());
    setState('connecting');
    setRunning(true);
  };

  const end = () => {
    setRunning(false);
    setState('idle');
    setStartedAt(undefined);
  };

  // Barge-in: the agent's voice is CUT — pending words of the current agent
  // line never commit, the turn truncates mid-sentence, and the session is
  // listening again. Anything already on the transcript stays: it was said.
  const interrupt = () => {
    agentGenRef.current += 1;
    setState('listening');
  };

  // A dropout: the session script dies where it stands, the surface goes to
  // the error state, and the transcript so far survives. Recovery is the
  // voice button — starting over is the honest answer to a dead session.
  const dropout = () => {
    setRunning(false);
    setState('error');
  };

  return (
    <div className='w-full max-w-md space-y-3'>
      <VoiceCall
        state={state}
        words={words}
        speakers={[
          { id: 'agent', label: 'Agent' },
          { id: 'user', label: 'You' }
        ]}
        positionRef={positionRef}
        binding={binding}
        startedAt={startedAt}
        className='h-[420px]'
        onSend={(text) => setSent((current) => [...current, text])}
        onVoicePress={() => {
          if (!running) {
            // Idle, and recovery from a dropout alike: the press that starts
            // a session is the press that restarts one.
            begin();
            return;
          }
          if (state === 'speaking') {
            interrupt();
            return;
          }
          if (state === 'listening') setState('thinking');
          else if (state === 'thinking') setState('listening');
        }}
        onInterrupt={interrupt}
        onEndCall={startedAt ? end : undefined}
      />
      <div className='flex flex-wrap items-center gap-2'>
        {!running && state !== 'error' ? (
          <Button size='sm' onClick={begin}>
            Start simulated session
          </Button>
        ) : (
          <Button size='sm' variant='outline' onClick={end}>
            Reset
          </Button>
        )}
        {running ? (
          <Button size='sm' variant='outline' onClick={dropout}>
            Simulate dropout
          </Button>
        ) : null}
        <span className='text-muted-foreground text-xs'>
          synthetic session — no backend; words stream on a real clock and the mic is a synthetic
          voice graph. Interrupt the agent mid-line, or drop the connection and press the voice
          button to recover.
        </span>
      </div>
      {sent.length > 0 ? (
        <p className='text-muted-foreground text-xs'>
          composer sent: {sent.map((text) => `“${text}”`).join(' ')}
        </p>
      ) : null}
    </div>
  );
}
