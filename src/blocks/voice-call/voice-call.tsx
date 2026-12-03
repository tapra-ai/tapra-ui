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
import {
  TranscriptViewer,
  type TranscriptSpeaker,
  type TranscriptViewerProps
} from '@/components/ui/transcript-viewer';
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
 *
 * The composition is ONE continuous scene, not states swapping:
 *
 * - Geometry never pops. The header is a constant-height instrument strip;
 *   the composer never moves in a bounded surface; the middle region is a
 *   continuous flex conversation between the orb's stage and the transcript.
 *   The transcript consumes exactly its content height and the stage owns
 *   everything left over — so the first word never fires a layout event,
 *   the conversation simply accretes line by line while the stage yields
 *   around it, and the only choreography is physics.
 * - The orb is the protagonist of the negative space. Before the session
 *   starts it holds the whole stage, sized to the surface's width; the
 *   moment the machine leaves idle it settles one size down in a single
 *   500ms glide — presence yielding to substance during the connection
 *   preamble, so the first transcript word arrives in space that is
 *   already allocated and changes zero geometry. Width-driven sizing means
 *   a narrow embed and a fullscreen panel each get the orb that fits them,
 *   and the size itself never jumps mid-conversation.
 * - The timer and the state word are instruments. They freeze when the
 *   machine admits fault or the session ends — a clock that keeps counting
 *   through a dead connection is a lie.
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
  /**
   * The state words of the header readout, per canonical state. Defaults
   * are the lowercase English state names. Locale-ready: pass translated
   * nouns in the session's language — they render in a bidi-isolated run.
   */
  states?: Partial<Record<OrbAgentState, string>>;
}

export interface VoiceCallProps extends HTMLAttributes<HTMLDivElement> {
  /** The agent state machine, controlled. Default 'idle'. */
  state?: OrbAgentState;
  /** Transcript words (final and tentative interleaved by time). */
  words?: TranscriptWord[];
  /** In-flight recognition words, streamed into the transcript's tail. */
  tentativeWords?: TranscriptWord[];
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
  /** Session start epoch ms. When set, an elapsed timer ticks in the header.
      The timer freezes the moment the state machine leaves the live arc
      (idle or error): a dead or ended call does not keep time. */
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
  /** Transcript viewer passthrough (follow/emptyLabel/windowing…). */
  transcriptProps?: Partial<TranscriptViewerProps>;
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

/**
 * The colocated CSS: everything utilities cannot express. React 19 hoists
 * `<style href>` once per document, so N blocks cost one stylesheet.
 *
 * - THE ORB'S SIZE IS CONTINUOUS GEOMETRY. The stage is an inline-size
 *   container (width containment only: the stage's width comes from the
 *   card, never its content — there is no circularity to guard against),
 *   and the orb sizes in cqw: one fluid size per surface width, clamped
 *   between a working minimum and presence maximum. Pre-conversation the
 *   orb reads larger — it is the whole scene — and the first transcript
 *   word steps it down exactly once, interpolated over 500ms because the
 *   width transition treats the discrete cqw change as a retargetable
 *   flight. Continuous width changes (a panel resize) ride the same
 *   transition, so the orb glides instead of stepping at every viewport
 *   pixel. Reduced motion snaps it honestly.
 * - THE STATE DOT speaks in the family's inverse pair: the failure admits
 *   fast (destructive arrives with the state), recovery settles slower.
 *   Connecting pulses — machine-regular, the one moment a waiting animation
 *   IS the information — and reduced motion trades the pulse for full
 *   static presence: the dot simply IS lit.
 * - THE END-CALL control enters as an answer to the session starting — a
 *   240ms rise, never a pop — and presses on the family triad: fast
 *   arrival, slow settle, canonical ease.
 */
const VOICE_CALL_CSS = `
/* The orb stage: inline-size containment is safe here because the stage's
   width is decided by the card, never by the orb inside it — children
   answer the width, they do not define it. */
[data-slot='voice-call-orb-stage'] {
  container-type: inline-size;
}
[data-slot='voice-call'] [data-slot='orb'] {
  width: clamp(64px, 30cqw, 120px);
  transition-property: width, height, opacity, filter;
  transition-duration: 500ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
/* Pre-conversation the orb is the whole scene. It steps down at SESSION
   START, not at the first word: keying on data-state rather than on the
   transcript means the re-composition happens during the seconds of
   connection preamble where nothing else moves, so when the first word
   finally lands it changes exactly zero geometry — text simply arrives in
   space that is already allocated. The 500ms width transition interpolates
   the settle as a retargetable flight. */
[data-slot='voice-call']:not([data-active-session]) [data-slot='orb'] {
  width: clamp(76px, 42cqw, 148px);
}
/* The wide tier: panels cap out around 500px, but a fullscreen embed is a
   different room and the presence must scale with it. Both tiers are
   continuous AT the boundary — the wide clamp's floor is exactly the
   narrow clamp's cap, so crossing 720px never steps, only changes slope.
   In-call the floor stays 120 until cqw overtakes it (~857px), because
   below that width the transcript owns the composition; pre-conversation
   the slope starts immediately since the orb is the whole scene. */
@container (min-width: 720px) {
  [data-slot='voice-call'] [data-slot='orb'] {
    width: clamp(120px, 14cqw, 170px);
  }
  [data-slot='voice-call']:not([data-active-session]) [data-slot='orb'] {
    width: clamp(148px, 20cqw, 210px);
  }
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-call'] [data-slot='orb'] {
    transition-property: opacity, filter;
    transition-duration: 100ms;
  }
}

/* The state dot. Color travel, never a snap: the failure admits fast
   (150ms — urgency in), recovery settles at the base duration (composure
   out) — the same asymmetry the voice button's error surface speaks. */
[data-slot='voice-call-status-dot'] {
  transition-property: background-color;
  transition-duration: 240ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-call'][data-state='error'] [data-slot='voice-call-status-dot'] {
  transition-duration: 150ms;
}
@keyframes tapra-voice-call-dot-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}
[data-slot='voice-call'][data-state='connecting'] [data-slot='voice-call-status-dot'] {
  animation: tapra-voice-call-dot-pulse 1.15s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-call'][data-state='connecting'] [data-slot='voice-call-status-dot'] {
    animation: none;
  }
  [data-slot='voice-call-status-dot'] {
    transition-duration: 100ms;
  }
}

/* The transcript's entrance: the conversation arriving. The first words
   fade and settle 6px upward over 240ms — an arrival, not a pop — while
   the orb's position is carried separately by the FLIP glide in the
   component (geometry truth, not decoration). Line arrivals after the
   first mount no animation at all: streaming text is information, and
   information does not enter with choreography. */
@keyframes tapra-voice-call-transcript-in {
  from {
    opacity: 0;
    translate: 0 6px;
  }
}
[data-slot='voice-call-transcript'] {
  animation: tapra-voice-call-transcript-in 240ms cubic-bezier(0.22, 1, 0.36, 1) 1;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-call-transcript'] {
    animation: none;
  }
}

/* The frozen clock. A timer that has stopped (error, or the session ended)
   is a final number, not a live one — it dims to the same register as the
   chrome around it instead of holding the live readout's full ink. The
   transition travels so a mid-call dropout reads as the clock winding
   down, never snapping off. */
[data-slot='voice-call-timer'] {
  transition-property: opacity;
  transition-duration: 240ms;
  transition-timing-function: cubic-bezier(0.22, 1, 0.36, 1);
}
[data-slot='voice-call'][data-state='error'] [data-slot='voice-call-timer'],
[data-slot='voice-call'][data-state='idle'] [data-slot='voice-call-timer'] {
  opacity: 0.55;
}

/* The end-call entrance: it is an answer arriving (the session is live, the
   control exists), so it rises rather than appearing. One-shot, compositor
   properties only. */
@keyframes tapra-voice-call-end-in {
  from {
    opacity: 0;
    scale: 0.72;
  }
}
[data-slot='voice-call-end'] {
  animation: tapra-voice-call-end-in 240ms cubic-bezier(0.22, 1, 0.36, 1) 1;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='voice-call-end'] {
    animation: none;
  }
}
`;

export function VoiceCall({
  state = 'idle',
  words = [],
  tentativeWords,
  speakers,
  positionRef,
  binding = null,
  startedAt,
  onSend,
  onVoicePress,
  onInterrupt,
  onEndCall,
  composerProps,
  transcriptProps,
  hideTranscript = false,
  labels,
  className,
  ...props
}: VoiceCallProps) {
  const timerRef = useRef<HTMLSpanElement | null>(null);
  const orbWrapRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const prevTranscriptRef = useRef(false);
  const stageHeightRef = useRef(0);

  // The timer is imperative, never React state: a half-second tick writes one
  // text node directly. A state-driven clock would re-render the WHOLE block —
  // orb, transcript tree, composer — twice per second for one digit's sake,
  // which is exactly the render-discipline contract the library is built on.
  // The transcript's playback paint rides positionRef imperatively the same way.
  //
  // The freeze: a live session ticks; idle and error do not. A clock that
  // keeps counting through a dead connection claims the session is still
  // costing time — it is not — and a clock that resets on end erases the
  // one number the post-call transcript record is organized around. The
  // frozen readout is the duration the call actually had.
  const frozen = state === 'idle' || state === 'error';
  useIsomorphicLayoutEffect(() => {
    if (!startedAt) return;
    const element = timerRef.current;
    if (!element) return;
    const tick = () => {
      element.textContent = formatClock(Math.max(0, Date.now() - startedAt) / 1000);
    };
    tick();
    if (frozen) return;
    const interval = setInterval(tick, TIMER_INTERVAL_MS);
    return () => clearInterval(interval);
  }, [startedAt, frozen]);

  const active = state !== 'idle' && state !== 'error';
  const hasTranscript = !hideTranscript && words.length > 0;
  const stateWord = labels?.states?.[state] ?? state;

  // The transcript-arrival FLIP. The orb centers inside its stage; when the
  // transcript region mounts, the stage compresses by the region's height
  // and the center shifts by half of that in ONE frame — the single
  // discontinuous moment this composition can otherwise produce. The
  // layout effect runs after the DOM mutation but before paint: it
  // measures how far the stage just compressed, inverts exactly that
  // vertical shift on the orb's wrapper, and releases it over 500ms —
  // the same duration the width settle rides, so size and position glide
  // as one re-composition. Imperative, transform-only, zero React renders
  // for the animation itself. Line arrivals after the first never trigger
  // it: their per-line compression IS the continuous yield, information
  // the layout is allowed to echo.
  useIsomorphicLayoutEffect(() => {
    const stage = stageRef.current;
    const orbWrap = orbWrapRef.current;
    if (!stage || !orbWrap) return;
    const heightNow = stage.getBoundingClientRect().height;
    const mounted = hasTranscript && !prevTranscriptRef.current;
    prevTranscriptRef.current = hasTranscript;
    const was = stageHeightRef.current;
    stageHeightRef.current = heightNow;
    if (!mounted || !was) return;
    const drop = was - heightNow;
    if (drop < 4) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // The center moved up by drop/2; the inversion puts the orb back where
    // the user's eye already has it, then the release carries it to its
    // new home.
    orbWrap.animate(
      [{ transform: `translateY(${drop / 2}px)` }, { transform: 'translateY(0px)' }],
      { duration: 500, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
  });

  return (
    <div
      data-slot='voice-call'
      data-state={state}
      data-active-session={active || undefined}
      role='region'
      aria-label={labels?.surface ?? 'Voice call'}
      className={cn(
        'flex min-h-0 w-full flex-col overflow-hidden rounded-xl border border-border bg-card',
        className
      )}
      {...props}
    >
      <style href='tapra-voice-call' precedence='tapra-registry'>
        {VOICE_CALL_CSS}
      </style>

      {/* The header is an instrument strip at a CONSTANT height: the end-call
          control mounts inside it when the session starts and nothing
          reflows — no layout event may ever fire in the chrome of a live
          call. Start cluster is the machine's state (dot + word), end
          cluster is the session's time and its termination. */}
      <div className='border-border flex h-11 flex-none items-center gap-2 border-b ps-3.5 pe-2.5'>
        <span
          data-slot='voice-call-status-dot'
          className={cn(
            'size-1.5 flex-none rounded-full bg-muted-foreground/45',
            // Ink-level presence, never the lane surface: --voice-agent is a
            // SURFACE token (bubble lanes) that merges into the card and
            // renders the live dot invisible — the token semantics contract
            // reserves glyph-level presence for --voice-ring.
            active && 'bg-[var(--voice-ring,var(--primary))]',
            state === 'error' && 'bg-destructive'
          )}
          aria-hidden='true'
        />
        {/* The state word is an instrument label: mono caps in the same
            register as the demo ordinals, bidi-isolated so a translated
            label never disturbs the strip's direction. It sits in the start
            cluster where its width variance is absorbed by free space —
            nothing else in the header may ever move. It is also the one
            place the machine SPEAKS: aria-live polite announces each
            transition exactly once, because a state change in a voice
            session is information the ear usually carries and the eye —
            or the screen reader — must never be denied. */}
        <bdi
          data-slot='voice-call-state'
          aria-live='polite'
          className={cn(
            'font-mono text-[11px] font-medium tracking-[0.04em] uppercase transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]',
            state === 'error' ? 'text-destructive' : 'text-muted-foreground'
          )}
        >
          {stateWord}
        </bdi>
        <div className='flex-1' />
        {startedAt ? (
          <span
            ref={timerRef}
            data-slot='voice-call-timer'
            role='timer'
            aria-label={labels?.timer ?? 'Call duration'}
            dir='ltr'
            className='text-muted-foreground me-1 font-mono text-xs tabular-nums'
          >
            {/* Static '0:00' at render: the tick corrects it imperatively
                before the first interval — keeping render pure and
                hydration deterministic. */}
            {formatClock(0)}
          </span>
        ) : null}
        {onEndCall ? (
          <Button
            data-slot='voice-call-end'
            variant='destructive'
            size='icon'
            aria-label={labels?.endCall ?? 'End call'}
            title={labels?.endCall ?? 'End call'}
            onClick={onEndCall}
            className={cn(
              // Danger discipline, composed rather than alarming: the rest
              // state is a quiet instrument — destructive ink and the
              // palest tint of its surface — that saturates with intent.
              // Hover deepens toward the fill; the press commits to full
              // destructive because commitment is the moment the control
              // may say exactly what it is. The channels interpolate on the
              // family's inverse pair, so the gesture reads anticipation →
              // commitment → settle, never three separate color snaps.
              'bg-destructive/6 text-destructive/85 transition-[color,background-color,border-color,box-shadow,translate,scale] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]',
              'hover:bg-destructive/12 hover:text-destructive hover:duration-100 dark:hover:bg-destructive/25',
              'active:bg-destructive active:text-destructive-foreground active:scale-[0.96] active:duration-90 motion-reduce:active:scale-100',
              'relative before:absolute before:-inset-1 before:content-[""]'
            )}
          >
            <PhoneOff aria-hidden='true' />
          </Button>
        ) : null}
      </div>

      {/* The middle is one continuous flex conversation. The middle itself
          is flex-basis auto so an unbounded embed sizes to its content
          while a bounded one absorbs all free space; inside it, the orb's
          stage grows into everything the transcript does not use and the
          transcript consumes exactly its content height. Neither row ever
          pops: the first word does not fire a layout event, it begins an
          accretion — the stage compresses line by line and the orb
          re-centers inside it, a scene narrowing around the conversation
          rather than a layout swapping states. The stage's height floor
          is the orb itself (min-height:auto on a flex-basis-0 grow item),
          so negative space lands on the transcript's scroll region first,
          never on the presence. When the transcript never comes (voice-only
          sessions, the pre-conversation beat) the stage simply IS the
          middle, and the orb holds it at protagonist scale. */}
      <div className='flex min-h-0 flex-auto flex-col'>
        <div
          ref={stageRef}
          data-slot='voice-call-orb-stage'
          className='flex flex-1 items-center justify-center px-4 py-2.5'
        >
          {/* The wrapper exists so the transcript-arrival FLIP has a box to
              transform: the orb's own root owns its entrance opacity and
              error filters, and compositing another motion channel onto it
              would fight them. The wrapper is geometry-only. */}
          <div ref={orbWrapRef} data-slot='voice-call-orb-wrap'>
            <Orb
              agentState={state}
              binding={binding}
              // width comes from the colocated cqw rules; the aspect is the
              // orb's own, and height follows width through it. The min-h-0
              // is load-bearing: the orb's ResizeObserver writes the canvas an
              // exact pixel height, and the canvas is the container's content —
              // without the floor lifted, min-height:auto locks the container
              // to yesterday's canvas height and aspect-ratio never wins,
              // which reads as a too-tall orb stealing the transcript's room.
              // The orb's error fade rides opacity/filter, which the colocated
              // transition list carries explicitly.
              className='h-auto min-h-0'
            />
          </div>
        </div>

        {/* The transcript: the conversation so far, bidi-correct, zero-render
            playback. No border separates it from the orb — they are one
            scene, not two panels, and a rule drawn between a presence and
            its words slices the scene into strips. Scrolling belongs to the
            viewer's own region; the frame here is measure and breathing
            room only. The measure cap keeps long lines inside the reading
            measure on wide embeds without narrowing phone layouts, centered
            so the column never hugs one edge. */}
        {hasTranscript ? (
          <div
            data-slot='voice-call-transcript'
            // flex 0 1 auto + min-h-0: content height, shrinking into its
            // scroll region only when the bounded surface runs out of
            // room. The measure cap centers the column inside wide embeds
            // (62ch is the reading measure, not a phone constraint).
            className='mx-auto min-h-0 w-full max-w-[62ch] flex-[0_1_auto] px-4 pb-3'
          >
            <TranscriptViewer
              words={words}
              tentativeWords={tentativeWords}
              speakers={speakers}
              positionRef={positionRef}
              windowed={false}
              {...transcriptProps}
            />
          </div>
        ) : null}
      </div>

      {/* Composer: text in, voice in/out, interrupt — one bar, pinned to
          the surface's foot in every layout. */}
      <div className='border-border flex-none border-t px-3 py-2.5'>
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
