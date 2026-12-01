'use client';

import { useEffect, useState, type HTMLAttributes, type MutableRefObject } from 'react';
import { PhoneOff } from 'lucide-react';

import { cn } from '@/lib/utils';
import { formatClock, type TranscriptWord } from '@/lib/voice-core';
import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { TranscriptViewer } from '@/components/ui/transcript-viewer';
import { ConversationBar, type ConversationBarProps } from '@/components/ui/conversation-bar';
import { Button } from '@/components/ui/button';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * The complete voice-agent surface, composed from the library: orb presence,
 * live transcript, composer bar, elapsed timer, end-call control.
 *
 * Why this ships as a BLOCK and not a component: a voice session is wiring,
 * not visuals. Every piece inside — the state machine, the audio routing,
 * the agent backend — is the user's own. What the block owns is the LAYOUT
 * contract: which piece sits where, how the orb and transcript share the
 * vertical rhythm, how the timer ticks without re-rendering the transcript.
 *
 * The integration contract is deliberately narrow:
 *
 * - `state` — the canonical agent state, controlled by the parent. The block
 *   renders it; it never infers or advances it.
 * - `words` + `positionRef` — the transcript data and its playback clock.
 *   Write `positionRef.current` from your audio clock; the paint loop reads
 *   it at rAF rate and React never re-renders for playback. That is the
 *   zero-render guarantee the whole library is built on.
 * - `binding` — injected audio input. The orb breathes with it, the
 *   composer bar's voice button rings with it. The block acquires nothing.
 *
 * Everything interactive delegates upward: onSend, onVoicePress, onEndCall.
 * A parent wiring a realtime backend replaces nothing visual — it replaces
 * only what these callbacks do.
 */

export interface VoiceCallLabels {
  /** aria for the end-call button. Default "End call". */
  endCall?: string;
  /** aria label for the elapsed timer. Default "Call duration". */
  timer?: string;
  /** Placeholder passed to the composer bar. */
  composerPlaceholder?: string;
}

export interface VoiceCallProps extends HTMLAttributes<HTMLDivElement> {
  /** The agent state machine, controlled. Default 'idle'. */
  state?: OrbAgentState;
  /** Transcript words (final and tentative interleaved by time). */
  words?: TranscriptWord[];
  /**
   * Mutable playback clock in milliseconds — the zero-render path. Write
   * from your audio element's timeupdate or your session clock; the
   * transcript paints at rAF rate without a single React render.
   */
  positionRef?: MutableRefObject<number>;
  /** Injected audio input (mic levels) shared by orb + composer. */
  binding?: AudioAnalyserBinding | null;
  /** Session start epoch ms. When set, an elapsed timer ticks in the header. */
  startedAt?: number;
  /** Text the user sends through the composer. */
  onSend?: (text: string) => void;
  /** Voice button press inside the composer (start/stop/interrupt — your call). */
  onVoicePress?: () => void;
  /** Interrupt control — shown while the agent speaks. */
  onInterrupt?: () => void;
  /** End-call button. Hidden when omitted. */
  onEndCall?: () => void;
  /** Composer behavior passthrough (value/onValueChange/disabled/labels). */
  composerProps?: Partial<ConversationBarProps>;
  /** Hide the transcript entirely (orb-only compact layout). Default false. */
  hideTranscript?: boolean;
  /** aria overrides. */
  labels?: VoiceCallLabels;
}

/** Timer pump rate: seconds granularity needs nothing faster. */
const TIMER_INTERVAL_MS = 500;

export function VoiceCall({
  state = 'idle',
  words = [],
  positionRef,
  binding = null,
  startedAt,
  onSend,
  onVoicePress,
  onInterrupt,
  onEndCall,
  composerProps,
  hideTranscript = false,
  labels,
  className,
  ...props
}: VoiceCallProps) {
  const [elapsedMs, setElapsedMs] = useState(0);

  // The timer is the ONLY render-cadence state in the block — a half-second
  // tick that re-renders one small text node. The transcript's playback paint
  // rides positionRef imperatively and never enters React.
  useEffect(() => {
    if (!startedAt) return;
    const tick = () => setElapsedMs(Math.max(0, Date.now() - startedAt));
    tick();
    const interval = setInterval(tick, TIMER_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [startedAt]);

  const active = state !== 'idle' && state !== 'error';
  const hasTranscript = !hideTranscript && words.length > 0;

  return (
    <div
      data-slot='voice-call'
      data-state={state}
      className={cn(
        'flex min-h-0 w-full flex-col overflow-hidden rounded-none border border-border bg-card',
        className
      )}
      {...props}
    >
      {/* Header: session chrome. Numbers stay physical LTR in every locale. */}
      <div className='border-border flex items-center justify-between border-b px-4 py-2.5'>
        <div className='flex items-center gap-2'>
          <span
            data-slot='voice-call-status-dot'
            className={cn(
              'size-2 rounded-full bg-muted-foreground/50 transition-colors',
              active && 'bg-[var(--voice-agent,var(--primary))]',
              state === 'error' && 'bg-destructive'
            )}
            aria-hidden='true'
          />
          {startedAt ? (
            <span
              data-slot='voice-call-timer'
              aria-label={labels?.timer ?? 'Call duration'}
              dir='ltr'
              className='text-muted-foreground font-mono text-xs tabular-nums'
            >
              {formatClock(elapsedMs / 1000)}
            </span>
          ) : null}
        </div>
        {onEndCall ? (
          <Button
            variant='destructive'
            size='icon-sm'
            aria-label={labels?.endCall ?? 'End call'}
            onClick={onEndCall}
          >
            <PhoneOff aria-hidden='true' />
          </Button>
        ) : null}
      </div>

      {/* Presence: the orb owns the visual center. It never unmounts across
          states — the machine transition is visual, not structural. The
          vertical rhythm is a contract: the call opens orb-centric, and as
          the transcript accrues the orb settles smaller and yields the space
          — one layout transition per session, never per frame. */}
      <div
        className={cn(
          'flex items-center justify-center px-4 transition-[padding] duration-500 motion-reduce:transition-none',
          hasTranscript ? 'py-3' : 'py-6'
        )}
      >
        <Orb
          agentState={state}
          binding={binding}
          className={cn(
            'transition-[width,height] duration-500 motion-reduce:transition-none',
            hasTranscript ? 'size-16' : 'size-24'
          )}
        />
      </div>

      {/* Transcript: the conversation so far, bidi-correct, zero-render playback. */}
      {hasTranscript ? (
        <div
          data-slot='voice-call-transcript'
          className='border-border min-h-0 flex-1 overflow-y-auto border-t px-4 py-3'
        >
          <TranscriptViewer words={words} positionRef={positionRef} windowed={false} />
        </div>
      ) : null}

      {/* Composer: text in, voice in/out, interrupt — one bar, logical layout. */}
      <div className='border-border border-t p-3'>
        <ConversationBar
          state={state}
          binding={binding}
          onSend={onSend}
          onVoicePress={onVoicePress}
          onInterrupt={onInterrupt}
          placeholder={labels?.composerPlaceholder}
          {...composerProps}
        />
      </div>
    </div>
  );
}
