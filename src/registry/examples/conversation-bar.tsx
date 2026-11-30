'use client';

import { useState } from 'react';

import { ConversationBar } from '@/components/ui/conversation-bar';
import type { VoiceButtonState } from '@/components/ui/voice-button';

export const demoMeta = [
  { id: 'states', title: 'Fake agent state machine', component: 'ConversationBarStates' },
  { id: 'ime', title: 'Typing + IME-safe send', component: 'ConversationBarTyping' }
];

/**
 * A composer wired to a fake agent: pressing the mic walks the state machine
 * forward, interrupting jumps back to idle, and everything the user sees
 * (waveform, spinner, interrupt button) is driven by the same state prop.
 * Zero backend — the parent owns the machine, exactly as a real app would.
 */
export function ConversationBarStates() {
  const [state, setState] = useState<VoiceButtonState>('idle');
  const [log, setLog] = useState<string[]>([]);

  const append = (line: string) => setLog((lines) => [...lines.slice(-4), line]);

  const cycleVoice = () => {
    setState((current) => {
      switch (current) {
        case 'idle':
          return 'connecting';
        case 'connecting':
          return 'listening';
        case 'listening':
          return 'thinking';
        case 'thinking':
          return 'speaking';
        case 'speaking':
          return 'error';
        case 'error':
        default:
          return 'idle';
      }
    });
  };

  return (
    <div className='w-full max-w-xl space-y-3'>
      <ConversationBar
        state={state}
        onVoicePress={cycleVoice}
        onInterrupt={() => {
          setState('idle');
          append('Interrupted — agent stopped speaking.');
        }}
        onSend={(text) => append(`Sent: “${text}”`)}
      />
      <p className='text-muted-foreground text-xs'>
        Press the mic to walk: idle → connecting → listening → thinking → speaking → error → idle.
        While speaking, the send button becomes interrupt. Enter sends — but never mid-composition
        (IME-safe).
      </p>
      {log.length > 0 && (
        <div className='border-border bg-card text-muted-foreground rounded-lg border p-2 text-xs'>
          {log.map((line, index) => (
            <p key={index} dir='auto' className='m-0 text-start'>
              {line}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Controlled text with the draft echoed, proving controlled/uncontrolled both work. */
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
          setSent((items) => [...items, text]);
          setValue('');
        }}
      />
      <p className='text-muted-foreground text-xs'>
        Controlled input — mixed Arabic/French drafts keep their own direction while typing.
      </p>
      {sent.length > 0 && (
        <div className='border-border bg-card space-y-1 rounded-lg border p-2'>
          {sent.map((item, index) => (
            <p key={index} dir='auto' className='m-0 text-start text-sm'>
              {item}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
