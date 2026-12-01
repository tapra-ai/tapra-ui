'use client';

import { useEffect, useRef, useState } from 'react';

import { ConversationBar } from '@/components/ui/conversation-bar';
import type { VoiceButtonState } from '@/components/ui/voice-button';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'live', title: 'Real mic, scripted agent', component: 'ConversationBarLive' },
  { id: 'typing', title: 'Multiline + IME-safe send', component: 'ConversationBarTyping' },
  { id: 'states', title: 'Every state, rapid switching', component: 'ConversationBarStates' }
];

/**
 * The full loop, driven honestly: the mic button opens a REAL microphone
 * session (listening paints your own voice through the width-glide waveform
 * and the level ring), sending a text makes the scripted agent think then
 * speak, and interrupting while it speaks throws you back to listening —
 * watch the action button morph from destructive-interrupt back to primary-
 * send without a single layout jump. Timers stand in for a backend; the
 * state machine they drive is exactly the one a realtime SDK would own.
 */
export function ConversationBarLive() {
  const [active, setActive] = useState(false);
  const [state, setState] = useState<VoiceButtonState>('idle');
  const [log, setLog] = useState<string[]>([]);
  const { stream, permission } = useMicrophoneStream({ active });
  const { binding } = useStreamAnalyser(stream);
  const timersRef = useRef<number[]>([]);

  const append = (line: string) => setLog((lines) => [...lines.slice(-3), line]);

  // Every timer is tracked and dies together: a state jump (end call,
  // interrupt) must never leave a stale timeout pushing the machine forward
  // behind the user's back.
  const clearTimers = () => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current = [];
  };
  const after = (ms: number, fn: () => void) => {
    timersRef.current.push(window.setTimeout(fn, ms));
  };
  useEffect(() => clearTimers, []);

  // Permission drives the machine honestly: granted walks through the
  // connecting beat into listening (the user SEES connecting, it is not a
  // fake delay), denied lands on error. Cancelling mid-connect (pressing the
  // mic while connecting) flips active off, so the grant arrives to a dead
  // session and the effect leaves the machine alone.
  useEffect(() => {
    if (!active) return;
    if (permission === 'granted') {
      after(800, () => setState('listening'));
    } else if (permission === 'denied') {
      setState('error');
      append('Microphone denied — the error surface is still fully interactive.');
    }
  }, [active, permission]);

  const pressVoice = () => {
    clearTimers();
    if (state === 'idle' || state === 'error') {
      setActive(true);
      setState('connecting');
    } else {
      setState('idle');
      setActive(false);
      append('Session ended.');
    }
  };

  const sendText = (text: string) => {
    append(`You: ${text}`);
    // The scripted agent only answers while the session is live — the same
    // contract a real backend has. Idle sends just land in the log.
    if (state === 'listening' || state === 'thinking' || state === 'speaking') {
      clearTimers();
      setState('thinking');
      after(1100, () => setState('speaking'));
      after(1100 + 2400, () => {
        setState('listening');
        append('Agent finished — listening again.');
      });
    }
  };

  const interrupt = () => {
    clearTimers();
    setState('listening');
    append('Interrupted — agent stopped mid-sentence.');
  };

  return (
    <div className='w-full max-w-xl space-y-3'>
      <ConversationBar
        state={state}
        binding={binding}
        onVoicePress={pressVoice}
        onInterrupt={interrupt}
        onSend={sendText}
      />
      <p className='text-muted-foreground text-xs'>
        Press the mic and speak — your voice drives the waveform and the ring live. Send a text
        while listening and the agent thinks, then speaks: the send button morphs into interrupt.
        Press it mid-speech to barge in. Press the mic again to end the session.
      </p>
      {log.length > 0 && (
        <div className='border-border bg-card text-muted-foreground rounded-none border p-2 text-xs'>
          {log.map((line, index) => (
            <p key={index} dir='auto' className='m-0 text-start whitespace-pre-wrap'>
              {line}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Controlled text, the way a real app owns it. The interesting part is what
 * you cannot see in a screenshot: Enter sends but Shift+Enter inserts a
 * newline (paste a long draft — the input grows five lines then scrolls
 * inside itself), an IME-composition Enter never sends, and a Derja draft
 * right-aligns while a French one left-aligns in the same input. The echo
 * keeps the newlines, proving they survived.
 */
export function ConversationBarTyping() {
  const [value, setValue] = useState('');
  const [sent, setSent] = useState<string[]>([]);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <ConversationBar
        value={value}
        onValueChange={setValue}
        placeholder='اكتب mesaj… type a message…'
        onVoicePress={() => undefined}
        onSend={(text) => {
          setSent((items) => [text, ...items].slice(0, 3));
          setValue('');
        }}
      />
      <p className='text-muted-foreground text-xs'>
        Controlled input. Enter sends, Shift+Enter newline — try a multi-line Arabic/French paste
        and watch each line pick its own direction. The input grows up to five lines, then scrolls.
      </p>
      {sent.length > 0 && (
        <div className='border-border bg-card space-y-2 rounded-none border p-2'>
          {sent.map((item, index) => (
            <p
              key={index}
              dir='auto'
              className='border-border m-0 border-b pb-2 text-start text-sm whitespace-pre-wrap last:border-0 last:pb-0'
            >
              {item}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

const CYCLE: VoiceButtonState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

/**
 * No mic needed: jump the controlled state anywhere, as fast as you can
 * click. The point of this demo is abuse — rapid toggling is exactly what
 * breaks mount/unmount animations (they restart from zero), while every
 * transition here is interruptible: the width glide retargets, the icon
 * crossfades reverse mid-flight, and the send/interrupt morph never snaps.
 * No binding is attached — the waveform idles and the ring rests, because
 * audio is injected, never required.
 */
export function ConversationBarStates() {
  const [state, setState] = useState<VoiceButtonState>('listening');
  const [disabled, setDisabled] = useState(false);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <ConversationBar
        state={state}
        disabled={disabled}
        onVoicePress={() => {
          const index = CYCLE.indexOf(state);
          setState(CYCLE[(index + 1) % CYCLE.length]!);
        }}
        onInterrupt={() => setState('listening')}
        onSend={() => undefined}
      />
      <div className='flex flex-wrap items-center gap-2'>
        {CYCLE.map((entry) => (
          <button
            key={entry}
            type='button'
            aria-pressed={entry === state}
            onClick={() => setState(entry)}
            className={`h-7 rounded-none border px-2 text-xs ${
              entry === state
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground'
            }`}
          >
            {entry}
          </button>
        ))}
        <button
          type='button'
          aria-pressed={disabled}
          onClick={() => setDisabled((value) => !value)}
          className={`h-7 rounded-none border px-2 text-xs ${
            disabled
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border text-muted-foreground'
          }`}
        >
          disabled
        </button>
      </div>
      <p className='text-muted-foreground text-xs'>
        Click the chips fast, or press the mic to cycle. While speaking, the action button turns
        into destructive interrupt — click between speaking and listening to watch it morph. The mic
        press cycles the machine forward as a shortcut.
      </p>
    </div>
  );
}
