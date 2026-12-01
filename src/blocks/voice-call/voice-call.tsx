'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  type HTMLAttributes,
  type MutableRefObject
} from 'react';
import { PhoneOff } from 'lucide-react';

import { cn } from '@/lib/utils';
import { formatClock, type TranscriptWord } from '@/lib/voice-core';
import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { TranscriptViewer, type TranscriptSpeaker } from '@/components/ui/transcript-viewer';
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
  /** aria-label of the call surface landmark. Default "Voice call". */
  surface?: string;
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
  /** Speaker table for transcript lanes and turn headers (agent/user names). */
  speakers?: TranscriptSpeaker[];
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

/** SSR-safe layout effect: a mid-session mount must paint the correct elapsed
    time on the very first frame, never a flash of 0:00. */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function VoiceCall({
  state = 'idle',
  words = [],
  speakers,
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
  const timerRef = useRef<HTMLSpanElement | null>(null);

  // The timer is imperative, never React state: a half-second tick writes one
  // text node directly. A state-driven clock would re-render the WHOLE block —
  // orb, transcript tree, composer — twice per second for one digit's sake,
  // which is exactly the render-discipline contract the library is built on.
  // The transcript's playback paint rides positionRef imperatively the same way.
  useIsomorphicLayoutEffect(() => {
    if (!startedAt) return;
    const element = timerRef.current;
    if (!element) return;
    const tick = () => {
      element.textContent = formatClock(Math.max(0, Date.now() - startedAt) / 1000);
    };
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
      role='region'
      aria-label={labels?.surface ?? 'Voice call'}
      className={cn(
        'flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-border bg-card',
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
              // Ink-level presence, never the lane surface: --voice-agent is a
              // SURFACE token (bubble lanes) that merges into the card and
              // renders the live dot invisible — the token semantics contract
              // reserves glyph-level presence for --voice-ring.
              active && 'bg-[var(--voice-ring,var(--primary))]',
              state === 'error' && 'bg-destructive'
            )}
            aria-hidden='true'
          />
          {startedAt ? (
            <span
              ref={timerRef}
              data-slot='voice-call-timer'
              role='timer'
              aria-label={labels?.timer ?? 'Call duration'}
              dir='ltr'
              className='text-muted-foreground font-mono text-xs tabular-nums'
            >
              {/* Static '0:00' at render: the tick corrects it imperatively
                  before the first interval — keeping render pure and
                  hydration deterministic. */}
              {formatClock(0)}
            </span>
          ) : null}
        </div>
        {onEndCall ? (
          <Button
            variant='destructive'
            size='icon-sm'
            aria-label={labels?.endCall ?? 'End call'}
            onClick={onEndCall}
            className='relative before:absolute before:-inset-1.5 before:content-[""]'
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
            // The merge is load-bearing: the orb's own error-state fade rides
            // transition-[opacity,filter], and tailwind-merge keeps exactly ONE
            // transition-property class. Omitting opacity/filter here would
            // silently strip the error fade the moment this class lands.
            'transition-[width,height,opacity,filter] duration-500 motion-reduce:transition-none',
            hasTranscript ? 'size-16' : 'size-24'
          )}
        />
      </div>

      {/* Transcript: the conversation so far, bidi-correct, zero-render playback.
          Scrolling belongs to the viewer's own region — a second overflow-auto
          wrapper here would nest two scroll containers (the double-scrollbar
          trap) and strand the wrapper scrolling pixels of padding instead of
          content. The viewer fills the region; the region's padding is a fixed
          frame outside the scroll surface. */}
      {hasTranscript ? (
        <div
          data-slot='voice-call-transcript'
          className='border-border min-h-0 flex-1 border-t px-4 py-3'
        >
          <TranscriptViewer
            words={words}
            speakers={speakers}
            positionRef={positionRef}
            windowed={false}
          />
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
