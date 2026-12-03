'use client';

import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

import {
  ScrubBar,
  ScrubBarBuffered,
  ScrubBarHoverMark,
  ScrubBarProgress,
  ScrubBarRail,
  ScrubBarThumb,
  ScrubBarTimeLabel,
  ScrubBarTrack
} from '@/components/ui/scrub-bar';
import { formatClock, formatClockPrecise } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'basic', title: 'The transport', component: 'ScrubBarBasic' },
  { id: 'playback', title: 'Simulated playback', component: 'ScrubBarPlayback' },
  { id: 'buffered', title: 'Buffered states', component: 'ScrubBarBufferedStates' },
  { id: 'sizes', title: 'Heights', component: 'ScrubBarSizes' },
  { id: 'theming', title: 'Themed', component: 'ScrubBarThemed' },
  { id: 'rtl', title: 'RTL composition', component: 'ScrubBarRtl' },
  { id: 'disabled', title: 'Disabled', component: 'ScrubBarDisabled' }
];

/* Instrument-grade caption: mono, uppercase, tracked — the component's vitals,
   never prose. Numbers are physical: dir=ltr, tabular figures. */
function Caption({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      dir='ltr'
      className={`text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase tabular-nums ${className}`}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/*  Canonical                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * The canonical thing, perfectly framed: one transport at the size it ships
 * at — position and duration flanking the rail, the buffer warm ahead of the
 * playhead, the hover preview honest under the pointer. Drag moves the
 * playhead live with zero React renders; release commits. The readout
 * intentionally updates only on commit — the playhead and the position-bound
 * label never wait for React.
 */
export function ScrubBarBasic() {
  const [position, setPosition] = useState(30);
  const duration = 237;
  const buffered = 118;

  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <ScrubBar duration={duration} value={position} onScrubEnd={(time) => setPosition(time)}>
        <ScrubBarTimeLabel className='me-3' />
        <ScrubBarTrack className='flex-1'>
          <ScrubBarRail />
          <ScrubBarBuffered time={buffered} />
          <ScrubBarProgress />
          <ScrubBarHoverMark />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={duration} className='ms-3' />
      </ScrubBar>
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>drag · arrows ±1s · shift ×5</Caption>
        <Caption>
          committed{' '}
          <span className='inline-block tabular-nums' dir='ltr'>
            {position.toFixed(1)}s
          </span>
        </Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Playback                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * Simulated playback with progressive buffering. Three channels, three costs:
 * the bar itself renders never (positions are written imperatively), the
 * live-channel readout listens to onScrub and writes straight into the DOM,
 * and React state moves only on release and on the 4 Hz playback tick.
 * Scrubbing pauses the transport — the finger owns the playhead.
 */
export function ScrubBarPlayback() {
  const duration = 214;
  const [position, setPosition] = useState(12);
  const [playing, setPlaying] = useState(true);
  const [scrubbing, setScrubbing] = useState(false);
  const liveRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!playing) return;
    const interval = setInterval(() => {
      if (scrubbing) return;
      setPosition((previous) => (previous + 0.25 >= duration ? 0 : previous + 0.25));
    }, 250);
    return () => clearInterval(interval);
  }, [playing, scrubbing, duration]);

  // Buffer runs ahead of the playhead and grows as listening continues,
  // exactly like a media element warming its cache.
  const buffered = Math.min(duration, position * 1.15 + 26);

  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          aria-label={playing ? 'Pause' : 'Play'}
          aria-pressed={playing}
          onClick={() => setPlaying((previous) => !previous)}
          data-slot='demo-transport-play'
          className='group relative grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-[scale,filter] duration-150 ease-out hover:brightness-110 active:scale-[0.94] motion-reduce:transition-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none before:absolute before:-inset-1 before:rounded-full before:content-[""]'
        >
          {playing ? (
            <Pause className='size-3.5' fill='currentColor' aria-hidden='true' />
          ) : (
            // Optical centering: a centered triangle reads as leaning back;
            // the nudge is physical, never logical — media time flows
            // rightward in every locale.
            <Play className='size-3.5 ps-px' fill='currentColor' aria-hidden='true' />
          )}
        </button>
        <ScrubBar
          duration={duration}
          value={position}
          className='flex-1'
          onScrub={(time) => {
            // The live channel: per-move positions with zero React renders —
            // write them wherever they are needed, never through setState.
            if (liveRef.current) liveRef.current.textContent = formatClockPrecise(time);
          }}
          onScrubStart={() => setScrubbing(true)}
          onScrubEnd={(time) => {
            setScrubbing(false);
            setPosition(time);
            if (liveRef.current) liveRef.current.textContent = formatClockPrecise(time);
          }}
        >
          <ScrubBarTimeLabel className='me-3' />
          <ScrubBarTrack className='flex-1'>
            <ScrubBarRail />
            <ScrubBarBuffered time={buffered} />
            <ScrubBarProgress />
            <ScrubBarHoverMark />
            <ScrubBarThumb />
          </ScrubBarTrack>
          <ScrubBarTimeLabel time={duration} className='ms-3' />
        </ScrubBar>
      </div>
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>buffer warms as you listen</Caption>
        <Caption>
          live{' '}
          <span ref={liveRef} className='text-foreground inline-block tabular-nums' dir='ltr'>
            {formatClockPrecise(position)}
          </span>
        </Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Buffered states                                                           */
/* ------------------------------------------------------------------------ */

/**
 * The ink ramp, honest at every fill level: the empty rail sits at a tenth
 * of the ink, buffered material at a third, the played strip at full
 * strength. Three rows, three cache states — cold, warming, complete — so
 * the separation reads side by side. Every row is a live transport.
 */
export function ScrubBarBufferedStates() {
  const duration = 152;
  const rows: Array<{ note: string; start: number; buffered: number }> = [
    { note: 'cold · nothing local yet', start: 0, buffered: 0 },
    { note: 'warming · buffer ahead of the playhead', start: 24, buffered: 96 },
    { note: 'complete · the whole take is local', start: 61, buffered: duration }
  ];
  return (
    <div className='w-full max-w-xl space-y-5'>
      {rows.map(({ note, start, buffered }) => (
        <BufferedRow key={note} note={note} start={start} buffered={buffered} duration={duration} />
      ))}
    </div>
  );
}

function BufferedRow({
  note,
  start,
  buffered,
  duration
}: {
  note: string;
  start: number;
  buffered: number;
  duration: number;
}) {
  const [position, setPosition] = useState(start);
  return (
    <div className='space-y-1.5'>
      <Caption>{note}</Caption>
      <ScrubBar duration={duration} value={position} onScrubEnd={setPosition}>
        <ScrubBarTrack className='flex-1'>
          <ScrubBarRail />
          <ScrubBarBuffered time={buffered} />
          <ScrubBarProgress />
          <ScrubBarThumb />
        </ScrubBarTrack>
      </ScrubBar>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Heights                                                                   */
/* ------------------------------------------------------------------------ */

/**
 * Track heights, honest scale: the same transport at the sizes a consumer
 * actually ships — compact rows in a chat history, the default player
 * transport, the studio deck with air around it. The bloom always thickens
 * to the same engaged bar; what changes is the headroom around it.
 */
export function ScrubBarSizes() {
  const duration = 96;
  const rows: Array<{ height: string; note: string; start: number }> = [
    { height: 'h-4', note: 'compact · chat rows', start: 30 },
    { height: 'h-6', note: 'default · the shipping size', start: 48 },
    { height: 'h-8', note: 'roomy · studio decks', start: 66 }
  ];
  return (
    <div className='w-full max-w-xl space-y-5'>
      {rows.map(({ height, note, start }) => (
        <SizeRow key={height} height={height} note={note} start={start} duration={duration} />
      ))}
    </div>
  );
}

function SizeRow({
  height,
  note,
  start,
  duration
}: {
  height: string;
  note: string;
  start: number;
  duration: number;
}) {
  const [position, setPosition] = useState(start);
  return (
    <div className='space-y-1.5'>
      <Caption>
        {parseInt(height.slice(2), 10) * 4}px track · {note}
      </Caption>
      <ScrubBar duration={duration} value={position} onScrubEnd={setPosition}>
        <ScrubBarTimeLabel className='me-3' />
        <ScrubBarTrack className={`flex-1 ${height}`}>
          <ScrubBarRail />
          <ScrubBarBuffered time={duration * 0.72} />
          <ScrubBarProgress />
          <ScrubBarHoverMark />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={duration} className='ms-3' />
      </ScrubBar>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Theming                                                                   */
/* ------------------------------------------------------------------------ */

/**
 * The same physics wearing different tokens: every layer is a class merge,
 * never a rewrite — the ink ramp and the triad survive any palette because
 * they are structure, not color decisions.
 */
export function ScrubBarThemed() {
  const [position, setPosition] = useState(90);
  const duration = 180;
  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <ScrubBar duration={duration} value={position} onScrubEnd={setPosition}>
        <ScrubBarTrack className='h-7 flex-1'>
          <ScrubBarRail className='h-1' />
          <ScrubBarBuffered time={140} className='h-1 bg-[var(--info)]/20' />
          <ScrubBarProgress className='h-1 bg-[var(--info)]' />
          <ScrubBarHoverMark />
          <ScrubBarThumb className='size-4 border-card bg-[var(--info)]' />
        </ScrubBarTrack>
      </ScrubBar>
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>heavier geometry · info palette</Caption>
        <Caption>{formatClock(duration)}</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  RTL                                                                       */
/* ------------------------------------------------------------------------ */

/**
 * Direction honesty: media time is physical — the rail fills left to right
 * in every locale because sound happens in that order — while the
 * composition AROUND the transport is logical: captions and text mirror
 * exactly as a product surface should. Flip the frame's direction toggle:
 * everything outside the rail moves, the playhead correctly does not.
 */
export function ScrubBarRtl() {
  const [position, setPosition] = useState(44);
  const duration = 148;
  return (
    <div dir='rtl' className='w-full max-w-xl space-y-2.5'>
      <div className='flex items-baseline justify-between gap-3'>
        {/* The Arabic caption is Arabic typography, not Latin instrument
            chrome: no letter tracking (spacing breaks the joining), no
            uppercase transform. */}
        <span className='text-muted-foreground text-[11px]'>رسالة صوتية</span>
        <Caption>{formatClock(duration)}</Caption>
      </div>
      <ScrubBar duration={duration} value={position} onScrubEnd={setPosition}>
        <ScrubBarTimeLabel className='me-3' />
        <ScrubBarTrack className='flex-1'>
          <ScrubBarRail />
          <ScrubBarBuffered time={112} />
          <ScrubBarProgress />
          <ScrubBarHoverMark />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={duration} className='ms-3' />
      </ScrubBar>
      <p className='text-muted-foreground text-xs leading-5'>
        الشريط يتعبى من اليسار لليمين في كل اللغات — الوقت ما يتعكسش.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Disabled                                                                  */
/* ------------------------------------------------------------------------ */

/** Inert transport: no focus, no hit area, half opacity, one boolean. */
export function ScrubBarDisabled() {
  const duration = 96;
  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <ScrubBar duration={duration} value={41} disabled>
        <ScrubBarTimeLabel className='me-3' time={41} />
        <ScrubBarTrack className='flex-1'>
          <ScrubBarRail />
          <ScrubBarProgress />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={duration} className='ms-3' />
      </ScrubBar>
      <Caption>inert · stream with no seekable range</Caption>
    </div>
  );
}
