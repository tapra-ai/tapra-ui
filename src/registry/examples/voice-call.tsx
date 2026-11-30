'use client';

import { useEffect, useRef, useState } from 'react';

import type { TranscriptWord } from '@/lib/voice-core';
import type { OrbAgentState } from '@/components/ui/orb';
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
 * The scripted session: state transitions plus transcript lines, on a wall
 * clock. The transcript clock is the SAME clock — words appear exactly when
 * the playback position reaches them, which is what makes the demo honest:
 * it exercises the paint pipeline at playback rate, not a canned end state.
 */
const SCRIPT: ScriptStep[] = [
  { state: 'connecting', after: 0 },
  { state: 'listening', after: 900 },
  { state: 'thinking', after: 3400 },
  { state: 'speaking', after: 4300, line: 'مرحبا! كيفاش نجمت نعاونك اليوم؟', speaker: 'agent' },
  { state: 'listening', after: 9500 },
  { state: 'listening', after: 11200, line: 'نحب نعرف ال pricing تاع ال API', speaker: 'user' },
  { state: 'thinking', after: 13800 },
  {
    state: 'speaking',
    after: 15600,
    line: 'The pricing يبدأ من 0.150 دينار في الدقيقة، وتحصل على 25 minutes مجانية كل شهر.',
    speaker: 'agent'
  },
  { state: 'listening', after: 22500 }
];

/** Word pacing inside a spoken line: fast enough to follow, slow enough to read. */
const WORD_MS = 420;

export function VoiceCallSession() {
  const [running, setRunning] = useState(false);
  const [state, setState] = useState<OrbAgentState>('idle');
  const [words, setWords] = useState<TranscriptWord[]>([]);
  const [startedAt, setStartedAt] = useState<number | undefined>(undefined);
  const positionRef = useRef(0);
  const [sent, setSent] = useState<string[]>([]);

  useEffect(() => {
    if (!running) return;

    const start = performance.now();
    const timers: ReturnType<typeof setTimeout>[] = [];

    // Transcript words land on the SESSION clock: line N's words begin when
    // its state step fires and tick at WORD_MS — playback position sweeps
    // through them live, exactly like a realtime agent session.
    let wordClock = 0;
    for (const step of SCRIPT) {
      timers.push(
        setTimeout(() => {
          setState(step.state);
          if (!step.line) return;
          const tokens = step.line.split(/\s+/).filter(Boolean);
          const base = wordClock;
          setWords((current) => [
            ...current,
            ...tokens.map((text, index) => ({
              text,
              t0Ms: base + index * WORD_MS,
              t1Ms: base + index * WORD_MS + WORD_MS - 40,
              speakerId: step.speaker
            }))
          ]);
          wordClock += tokens.length * WORD_MS + 600;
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
    last = performance.now();
    void start;

    return () => {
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

  return (
    <div className='w-full max-w-md space-y-3'>
      <VoiceCall
        state={state}
        words={words}
        positionRef={positionRef}
        startedAt={startedAt}
        onSend={(text) => setSent((current) => [...current, text])}
        onVoicePress={() => {
          if (!running) begin();
          else setState((current) => (current === 'listening' ? 'thinking' : 'listening'));
        }}
        onInterrupt={() => setState('listening')}
        onEndCall={running ? end : undefined}
      />
      <div className='flex items-center gap-2'>
        {!running ? (
          <Button size='sm' onClick={begin}>
            Start simulated session
          </Button>
        ) : (
          <Button size='sm' variant='outline' onClick={end}>
            Reset
          </Button>
        )}
        <span className='text-muted-foreground text-xs'>
          synthetic session — no mic, no backend; the state machine + transcript clock are real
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
