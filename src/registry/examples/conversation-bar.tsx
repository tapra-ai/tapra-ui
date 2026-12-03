'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { ConversationBar } from '@/components/ui/conversation-bar';
import type { VoiceButtonState } from '@/components/ui/voice-button';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  { id: 'live', title: 'The instrument, live', component: 'ConversationBarLive' },
  { id: 'typing', title: 'Multiline, IME-safe, bidi', component: 'ConversationBarTyping' },
  { id: 'squeeze', title: 'The squeeze proof', component: 'ConversationBarSqueeze' },
  { id: 'states', title: 'Six states, one object', component: 'ConversationBarStates' },
  { id: 'rtl', title: 'RTL composition', component: 'ConversationBarRtl' }
];

/* Instrument-grade caption: mono, uppercase, tracked — the component's vitals,
   never prose. Numbers are physical: dir=ltr, tabular figures. Arabic captions
   are Arabic typography instead: no letter tracking (spacing breaks the
   joining), no uppercase transform. */
function Caption({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      dir='ltr'
      className={`text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase tabular-nums select-none ${className}`}
    >
      {children}
    </span>
  );
}

function ArabicCaption({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`text-muted-foreground text-[11px] ${className}`}>{children}</span>;
}

/* ------------------------------------------------------------------------ */
/*  Canonical                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * The canonical thing, first in the story order: the composer driven end to
 * end at the size it ships. Mic permission on first press — watch the
 * connecting beat land honestly, then listening: the width-glide waveform
 * paints YOUR voice inside the control you just pressed, the strip's edge
 * answers the same envelope, and the resting mic retreats as speech arrives.
 * Type one character: the quiet send surface wakes into the primary fill —
 * the empty→ready transition as one continuous color travel, never a snap.
 * Send while listening and the agent thinks, then speaks: the send button
 * morphs into destructive interrupt through its resident crossfade layers,
 * no mount, no swap. Press it mid-speech to barge in. The leading prop
 * carries a paperclip here — end-anchored with the other controls, pinned
 * to the strip's bottom edge as the input grows.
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
    <div className='w-full max-w-xl space-y-2.5'>
      <ConversationBar
        state={state}
        binding={binding}
        onVoicePress={pressVoice}
        onInterrupt={interrupt}
        onSend={sendText}
        leading={
          <button
            type='button'
            aria-label='Attach a file'
            title='Attach a file'
            className='text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 focus-visible:outline-none active:scale-[0.96]'
          >
            <svg
              aria-hidden='true'
              viewBox='0 0 24 24'
              fill='none'
              stroke='currentColor'
              strokeWidth='2'
              strokeLinecap='round'
              strokeLinejoin='round'
              className='size-4'
            >
              <path d='m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48' />
            </svg>
          </button>
        }
      />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>type — the send wakes · speak — the field answers</Caption>
        <Caption>interrupt: one press</Caption>
      </div>
      {log.length > 0 && (
        <div className='border-border bg-card text-muted-foreground rounded-lg border p-2 text-xs'>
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

/* ------------------------------------------------------------------------ */
/*  Typing                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Controlled text, the way a real app owns it — and the composer's typing
 * physics in one scene. Paste or type past five lines: the input grows
 * UPWARD (mic, attach and send stay pinned to the strip's bottom edge,
 * exactly where the hand already is), then scrolls inside itself — thin,
   themed, never a layout jump. Enter sends, Shift+Enter newline. The send
   collapse is the acknowledgment: a tall draft travels shut in 200ms
   instead of snapping. An IME-composition Enter never sends — the guard is
   tripled (isComposing, compositionstart/end, a 50ms timestamp race-close
   for Safari's inverted ordering). Mixed Derja/French lines each resolve
   their own direction in the same input.
 */
export function ConversationBarTyping() {
  const [value, setValue] = useState('');
  const [sent, setSent] = useState<string[]>([]);

  return (
    <div className='w-full max-w-xl space-y-2.5'>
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
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>enter sends · shift+enter newline · ime-enter never sends</Caption>
        <Caption>grows up · scrolls past five · collapse travels</Caption>
      </div>
      {sent.length > 0 && (
        <div className='border-border bg-card space-y-2 rounded-lg border p-2'>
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

/* ------------------------------------------------------------------------ */
/*  The squeeze proof                                                         */
/* ------------------------------------------------------------------------ */

/** Drag mechanics are physical by construction: the shell is dir=ltr
    instrumentation, so the handle's pixel math is direction-free. The BAR
    inside still resolves its own content direction per draft. */
function clampWidth(value: number) {
  return Math.min(640, Math.max(240, value));
}

/**
 * Compression elegance, interactive: drag the rail's handle anywhere
   between 240px and full width and watch the ORDER space is yielded in —
   the squeeze contract made visible. The voice control yields first: its
   waveform slot compresses toward the icon floor (never below it — a
   squeezed control always still reads as a working mic), while the text
   input holds its 100px typing floor as long as physics allows. Open the
   mic mid-drag: the width glide keeps gliding inside whatever space it is
   given, because the slot's width animation is a fixed-width interpolation,
   not a layout snap. The instrument readout tells the truth about what the
   eye sees.
 */
export function ConversationBarSqueeze() {
  const [width, setWidth] = useState(460);
  const [listening, setListening] = useState(false);
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    setWidth(clampWidth(drag.startWidth + (event.clientX - drag.startX)));
  };
  const onPointerEnd = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };

  return (
    <div dir='ltr' className='w-full max-w-xl space-y-2.5'>
      <div className='flex items-stretch gap-2'>
        <div style={{ width }} className='min-w-0'>
          <ConversationBar
            state={listening ? 'listening' : 'idle'}
            onVoicePress={() => setListening((value) => !value)}
            onInterrupt={undefined}
            onSend={() => undefined}
            placeholder='Compress me…'
          />
        </div>
        {/* The drag rail: an instrument control, not chrome — 44px honest hit
            area through the pseudo expansion, physical because the shell is
            direction-fixed above. Keyboard reachable: arrows resize too. */}
        <button
          type='button'
          role='slider'
          aria-label='Composer width'
          aria-orientation='horizontal'
          aria-valuemin={240}
          aria-valuemax={640}
          aria-valuenow={Math.round(width)}
          aria-valuetext={`${Math.round(width)} pixels wide`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') setWidth((value) => clampWidth(value - 10));
            if (event.key === 'ArrowRight') setWidth((value) => clampWidth(value + 10));
          }}
          className='group relative flex w-3 cursor-ew-resize touch-none items-center justify-center rounded-md select-none before:absolute before:-inset-x-2 before:content-[""] focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none'
        >
          <span className='bg-border group-hover:bg-foreground/40 h-8 w-1 rounded-full transition-colors duration-150' />
        </button>
      </div>
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>drag the rail · arrows work too</Caption>
        <Caption>{Math.round(width)}px · input floor 100px</Caption>
      </div>
      <div className='flex items-center gap-2'>
        <button
          type='button'
          aria-pressed={listening}
          onClick={() => setListening((value) => !value)}
          className={`h-6 rounded-md border px-2 font-mono text-[10px] tracking-[0.08em] uppercase transition-colors duration-150 ${
            listening
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-border text-muted-foreground hover:text-foreground'
          }`}
        >
          {listening ? 'close the mic' : 'open the mic while squeezed'}
        </button>
        <Caption>waveform yields first · text floor holds</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  States                                                                    */
/* ------------------------------------------------------------------------ */

const CYCLE: VoiceButtonState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

/**
 * The machine's whole vocabulary, built for abuse: jump the controlled
   state anywhere, as fast as you can click. Rapid toggling is exactly what
   breaks mount/unmount animations — everything here is interruptible
   instead: the width glide retargets mid-travel, the icon crossfades
   reverse mid-flight, and the send/interrupt morph never snaps because the
   button never unmounts. No binding attached — the waveform idles and the
   ring rests at baseline, because audio is injected, never required. The
   disabled twin below shows the strip's single-fade discipline: the whole
   control dims once, controls inside never compound a second 50%.
 */
export function ConversationBarStates() {
  const [state, setState] = useState<VoiceButtonState>('listening');
  const [draft, setDraft] = useState('');

  return (
    <div className='w-full max-w-xl space-y-4'>
      <ConversationBar
        state={state}
        value={draft}
        onValueChange={setDraft}
        onVoicePress={() => {
          const index = CYCLE.indexOf(state);
          setState(CYCLE[(index + 1) % CYCLE.length]!);
        }}
        onInterrupt={() => setState('listening')}
        onSend={() => setDraft('')}
      />
      <div className='flex flex-wrap items-center gap-1.5'>
        {CYCLE.map((entry) => (
          <button
            key={entry}
            type='button'
            aria-pressed={entry === state}
            onClick={() => setState(entry)}
            className={`h-6 rounded-md border px-2 font-mono text-[10px] tracking-[0.08em] uppercase transition-colors duration-150 ${
              entry === state
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {entry}
          </button>
        ))}
        <Caption className='ms-auto'>click fast — nothing restarts, everything retargets</Caption>
      </div>
      <div className='space-y-1.5'>
        <Caption>disabled · one fade for the whole strip, never compounded</Caption>
        <ConversationBar
          state='idle'
          disabled
          defaultValue='A draft waiting for its owner'
          onVoicePress={() => undefined}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  RTL composition                                                           */
/* ------------------------------------------------------------------------ */

/**
 * Direction honesty as a lived composition, inside an RTL surface. The
   strip's chrome is logical end to end: the input's first strong character
   anchors the draft — Arabic right-aligns while embedded French and English
   sit inside it as LTR islands — and the send glyph mirrors so the message
   flies the way the language reads. The mic and interrupt controls stay at
   the reading END, the placeholder truncates at the correct edge, and the
   squeeze contract is direction-free: narrowing the frame yields space in
   the same order whichever way the text runs.
 */
export function ConversationBarRtl() {
  const [value, setValue] = useState('');
  const [sent, setSent] = useState<string[]>([]);
  const [state, setState] = useState<VoiceButtonState>('idle');

  return (
    <div dir='rtl' className='w-full max-w-xl space-y-2.5'>
      <div className='flex items-baseline justify-between gap-3'>
        <ArabicCaption>الشريط كامل منطقي الاتجاه — السهم يطير مع اتجاه القراءة</ArabicCaption>
      </div>
      <ConversationBar
        state={state}
        value={value}
        onValueChange={setValue}
        placeholder='اكتب mesaj… أو احكي…'
        onVoicePress={() =>
          setState((current) => (current === 'listening' ? 'idle' : 'listening'))
        }
        onInterrupt={() => setState('listening')}
        onSend={(text) => {
          setSent((items) => [text, ...items].slice(0, 3));
          setValue('');
        }}
      />
      <p className='text-muted-foreground text-xs leading-5'>
        الجملة العربية تثبت يمين والكلمات الفرنسية تدخل جوّاها جزرًا — والمايك يفتح الموجة في نفس
        الشريط، والاتجاه ما يتبدلش.
      </p>
      {sent.length > 0 && (
        <div className='border-border bg-card space-y-2 rounded-lg border p-2'>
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
