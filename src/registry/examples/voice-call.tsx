'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import type { TranscriptWord } from '@/lib/voice-core';
import type { OrbAgentState } from '@/components/ui/orb';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';
import { VoiceCall } from '@/blocks/voice-call/voice-call';
import { Button } from '@/components/ui/button';

export const demoMeta = [
  { id: 'session', title: 'A live session', component: 'VoiceCallSession' },
  { id: 'embedded', title: 'Embedded in an app surface', component: 'VoiceCallEmbedded' },
  { id: 'states', title: 'States at phone width', component: 'VoiceCallStates' },
  { id: 'rtl', title: 'RTL — Arabic session chrome', component: 'VoiceCallRtl' }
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
 * The session driver, shared by the canonical and RTL demos: the script,
 * the playback clock, the barge-in and dropout verbs. Two invalidation
 * generations, because two different events kill timers: the SESSION
 * generation dies on end/dropout (everything pending is void), the AGENT
 * generation dies on barge-in (only the agent's unspoken words are void —
 * the user's own streamed line and the rest of the script survive, exactly
 * like a real truncated agent turn).
 */
function useSimulatedSession() {
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<OrbAgentState>('idle');
  const [words, setWords] = useState<TranscriptWord[]>([]);
  const [startedAt, setStartedAt] = useState<number | undefined>(undefined);
  const positionRef = useRef(0);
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
    positionRef.current = 0;
    setStartedAt(Date.now());
    setState('connecting');
    setRunning(true);
  };

  // Ending a live session does NOT clear startedAt: the surface settles into
  // its post-call composition — transcript as the record, timer frozen at
  // the call's true duration — instead of erasing what just happened.
  // Resetting the demo is a separate act.
  const end = () => {
    setRunning(false);
    setState('idle');
  };

  const reset = () => {
    setRunning(false);
    setState('idle');
    setWords([]);
    setStartedAt(undefined);
    positionRef.current = 0;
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

  const onVoicePress = () => {
    if (!running) {
      // Idle, post-call and recovery from a dropout alike: the press that
      // starts a session is the press that starts one again.
      begin();
      return;
    }
    if (state === 'speaking') {
      interrupt();
      return;
    }
    if (state === 'listening') setState('thinking');
    else if (state === 'thinking') setState('listening');
  };

  return {
    running,
    state,
    words,
    startedAt,
    positionRef,
    binding,
    begin,
    end,
    reset,
    interrupt,
    dropout,
    onVoicePress
  };
}

/**
 * The canonical demo is bounded on purpose: a fixed-height shell is the
 * block's primary contract — orb, scrolling transcript and pinned composer
 * sharing one rigid surface. Unbounded embedding works too (the block grows
 * with its content — the next demo), but the layout choreography only means
 * something when the height is finite.
 */
export function VoiceCallSession() {
  const session = useSimulatedSession();
  const [sent, setSent] = useState<string[]>([]);

  return (
    <div className='w-full max-w-md space-y-3'>
      <VoiceCall
        state={session.state}
        words={session.words}
        speakers={[
          // Explicit lane colors: the speaker ids here hash into the same
          // auto slot, and a voice call whose two participants share one
          // lane color reads as one person talking to themselves. chart-2
          // is the orb's own accent in the default theme — the agent's
          // presence color — and chart-3 reads distinctly against it.
          { id: 'agent', label: 'Agent', color: 'var(--chart-2)' },
          { id: 'user', label: 'You', color: 'var(--chart-3)' }
        ]}
        positionRef={session.positionRef}
        binding={session.binding}
        startedAt={session.startedAt}
        className='h-[460px]'
        onSend={(text) => setSent((current) => [...current, text])}
        onVoicePress={session.onVoicePress}
        onInterrupt={session.interrupt}
        onEndCall={session.running ? session.end : undefined}
      />
      <div className='flex flex-wrap items-center gap-2'>
        {!session.running && session.state !== 'error' ? (
          <Button size='sm' onClick={session.begin}>
            {session.startedAt ? 'Start a new session' : 'Start simulated session'}
          </Button>
        ) : (
          <Button size='sm' variant='outline' onClick={session.reset}>
            Reset
          </Button>
        )}
        {session.running ? (
          <Button size='sm' variant='outline' onClick={session.dropout}>
            Simulate dropout
          </Button>
        ) : null}
        <span className='text-muted-foreground text-xs leading-5'>
          Synthetic session — no backend. Words stream on a real clock through the same path a
          realtime agent drives; the mic is a WebAudio voice graph. Interrupt the agent mid-line,
          or drop the connection and press the voice button to recover.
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

/* ------------------------------------------------------------------------ */
/* Embedded: the unbounded contract                                          */
/* ------------------------------------------------------------------------ */

/** A few committed turns, static — the embedded surface shows the block as
    furniture inside an app page, not as a performance. Untimed words render
    as plain committed text: no playback clock exists in this scene. */
function spokenLine(line: string, speakerId: string): TranscriptWord[] {
  return line.split(' ').map((text) => ({ text, speakerId }));
}
const EMBEDDED_WORDS: TranscriptWord[] = [
  ...spokenLine('مرحبا! كيفاش نجمت نعاونك اليوم؟', 'agent'),
  ...spokenLine('نحب نعرف ال pricing تاع ال API', 'user'),
  ...spokenLine('The pricing يبدأ من 0.150 دينار في الدقيقة.', 'agent')
];

/**
 * The unbounded contract: no fixed height anywhere — the surface sizes to
 * its conversation, the way a support panel inside a settings page does.
 * Everything around the block is deliberately quiet app furniture: the
 * point of the scene is that the block composes itself inside a real
 * layout, at the width real side panels hand it, without a pixel of help.
 */
export function VoiceCallEmbedded() {
  const [state, setState] = useState<OrbAgentState>('listening');
  return (
    <div className='w-full max-w-sm space-y-4'>
      {/* Quiet app chrome: the panel the block lives inside. */}
      <div className='space-y-1 px-1'>
        <p className='text-sm font-semibold'>Support assistant</p>
        <p className='text-muted-foreground text-xs leading-5'>
          Answers in Derja, French and English. Voice or text, same conversation.
        </p>
      </div>
      <VoiceCall
        state={state}
        words={EMBEDDED_WORDS}
        speakers={[
          { id: 'agent', label: 'Agent', color: 'var(--chart-2)' },
          { id: 'user', label: 'You', color: 'var(--chart-3)' }
        ]}
        onVoicePress={() =>
          setState((current) => (current === 'listening' ? 'thinking' : 'listening'))
        }
        onSend={() => undefined}
      />
      <p className='text-muted-foreground px-1 text-xs leading-5'>
        No fixed height: the surface is exactly as tall as its conversation. Press the voice
        button to feel the state change land without a single layout jump.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* States at phone width                                                     */
/* ------------------------------------------------------------------------ */

const STATE_WORDS: TranscriptWord[] = [
  ...spokenLine('مرحبا! كيفاش نجمت نعاونك؟', 'agent'),
  ...spokenLine('نحب نعرف ال pricing', 'user')
];

/**
 * The state machine as composition: three sessions at exactly 320px — the
 * narrowest width the block promises — frozen at the three beats that
 * matter. Listening is the resting live scene; speaking is the agent
 * mid-turn; error is the failure with its receipt intact: frozen timer,
 * deadened orb, transcript preserved. Nothing here is a screenshot of the
 * same session twice — each card is the block honestly rendering what it
 * was handed.
 */
export function VoiceCallStates() {
  const beats: Array<{ state: OrbAgentState; note: string; startedAt?: number }> = [
    { state: 'listening', note: 'live turn', startedAt: Date.now() - 12000 },
    { state: 'speaking', note: 'agent mid-turn', startedAt: Date.now() - 34000 },
    { state: 'error', note: 'connection dropped', startedAt: Date.now() - 47000 }
  ];
  return (
    <div className='flex w-full flex-wrap items-start justify-center gap-4'>
      {beats.map((beat) => (
        <div key={beat.state} className='w-[320px] max-w-full space-y-2'>
          <VoiceCall
            state={beat.state}
            words={STATE_WORDS}
            speakers={[
              { id: 'agent', label: 'Agent', color: 'var(--chart-2)' },
              { id: 'user', label: 'You', color: 'var(--chart-3)' }
            ]}
            startedAt={beat.startedAt}
            className='h-[360px]'
            onVoicePress={() => undefined}
            onSend={() => undefined}
          />
          <p className='flex items-baseline justify-between px-1'>
            <span className='font-mono text-[10px] font-medium tracking-[0.08em] uppercase'>
              {beat.state}
            </span>
            <span className='text-muted-foreground text-xs'>{beat.note}</span>
          </p>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* RTL — Arabic session chrome                                               */
/* ------------------------------------------------------------------------ */

const RTL_STATE_WORDS: Record<OrbAgentState, string> = {
  idle: 'جاهز',
  connecting: 'جارٍ الاتصال',
  listening: 'يسمع',
  thinking: 'يفكر',
  speaking: 'يحكي',
  error: 'انقطع الاتصال'
};

/**
 * The same live session with Arabic session chrome, in an RTL composition:
 * translated state words, composer placeholder and end-call label, inside
 * the preview frame's own RTL direction. What must mirror mirrors (the
 * header cluster, the transcript lanes, the composer's leading edge); what
 * must stay physical stays physical (the timer's digits, the orb's light).
 * The session itself is already Arabic-first — this demo proves the chrome
 * keeps up with it.
 */
export function VoiceCallRtl() {
  const session = useSimulatedSession();
  return (
    <div dir='rtl' className='w-full max-w-md space-y-3'>
      <VoiceCall
        state={session.state}
        words={session.words}
        speakers={[
          { id: 'agent', label: 'المساعد', color: 'var(--chart-2)' },
          { id: 'user', label: 'أنت', color: 'var(--chart-3)' }
        ]}
        positionRef={session.positionRef}
        binding={session.binding}
        startedAt={session.startedAt}
        className='h-[460px]'
        labels={{
          surface: 'مكالمة صوتية',
          endCall: 'إنهاء المكالمة',
          timer: 'مدة المكالمة',
          composerPlaceholder: 'اكتب رسالة…',
          states: RTL_STATE_WORDS
        }}
        onSend={() => undefined}
        onVoicePress={session.onVoicePress}
        onInterrupt={session.interrupt}
        onEndCall={session.running ? session.end : undefined}
      />
      <div className='flex flex-wrap items-center gap-2'>
        {!session.running && session.state !== 'error' ? (
          <Button size='sm' onClick={session.begin}>
            ابدأ الجلسة
          </Button>
        ) : (
          <Button size='sm' variant='outline' onClick={session.reset}>
            صفّر
          </Button>
        )}
        {session.running ? (
          <Button size='sm' variant='outline' onClick={session.dropout}>
            قطع الاتصال
          </Button>
        ) : null}
        <span className='text-muted-foreground text-xs' dir='auto'>
          نفس الجلسة الاصطناعية — الكروم بالعربية، والاتجاه RTL. الأرقام تبقى لاتينية والضوء يبقى
          فيزيائي.
        </span>
      </div>
    </div>
  );
}
