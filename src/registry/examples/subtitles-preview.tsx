'use client';

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MutableRefObject,
  type ReactNode
} from 'react';
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';

import { SubtitlesPreview, type SubtitleCue } from '@/components/ui/subtitles-preview';
import {
  ScrubBar,
  ScrubBarProgress,
  ScrubBarRail,
  ScrubBarThumb,
  ScrubBarTimeLabel,
  ScrubBarTrack
} from '@/components/ui/scrub-bar';
import { cn } from '@/lib/utils';

export const demoMeta = [
  { id: 'video', title: 'Playback over the test scene', component: 'SubtitlesVideo' },
  { id: 'cues', title: 'Cue navigation', component: 'SubtitlesCueSheet' },
  { id: 'styles', title: 'Caption style variants', component: 'SubtitlesStyles' },
  { id: 'bidi', title: 'Mixed-script cues, shaped correctly', component: 'SubtitlesBidi' }
];

/* ------------------------------------------------------------------------ */
/* Demo material                                                             */
/* ------------------------------------------------------------------------ */

/**
 * Demo cues: code-switched dialogue with word timing, the exact material
 * Tapra itself subtitles. Timings hand-authored, deterministic.
 */
function demoCues(): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  const lines: Array<[string, number, number]> = [
    ['نحب نحجز table لاربعة people لليلة', 800, 4200],
    ['الـ reservation تكون باسم Karim Gharbi', 4600, 7600],
    ['Open the app ودخل الـ confirmation code', 8000, 11400],
    ['صحيح! ونجم نخلص بالـ carte bancaire كذلك', 11800, 15200]
  ];
  for (const [text, start, end] of lines) {
    const tokens = text.split(/\s+/).filter(Boolean);
    const span = (end - start) / tokens.length;
    cues.push({
      t0Ms: start,
      t1Ms: end,
      text,
      words: tokens.map((token, index) => ({
        text: token,
        t0Ms: start + index * span,
        t1Ms: start + (index + 0.85) * span
      }))
    });
  }
  return cues;
}

const DURATION_MS = 16000;
const DURATION_S = DURATION_MS / 1000;

/*
  Hoisted: an inline object literal here would be a new prop identity every
  clock tick and defeat the caption surface's memoization.
*/
const ACTIVE_WORD_STYLE = {
  '--subtitle-active-word': 'color-mix(in oklab, var(--primary) 70%, white)'
} as CSSProperties;

/* ------------------------------------------------------------------------ */
/* The demo clock: ref-driven playback, 10fps React-visible mirror           */
/* ------------------------------------------------------------------------ */

/**
 * One looping media clock shared by the playback demos. The ref is the truth
 * (the captions and the timecode burn-in read it imperatively at rAF rate);
 * a 10fps React mirror exists only because the scrub bar's value prop and
 * the cue sheet's active row are React-controlled — one small subtree render
 * per tick, and the interval writes nothing while paused.
 */
function useDemoClock(durationMs: number) {
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [clockMs, setClockMs] = useState(0);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = now - last;
      last = now;
      positionRef.current += delta;
      // Loop: broadcast material replays, so the demo does too.
      if (positionRef.current >= durationMs) positionRef.current -= durationMs;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationMs]);

  useEffect(() => {
    const interval = setInterval(() => {
      const ms = positionRef.current;
      setClockMs((previous) => (Math.abs(previous - ms) < 1 ? previous : ms));
    }, 100);
    return () => clearInterval(interval);
  }, []);

  const seekTo = (ms: number) => {
    positionRef.current = Math.max(0, Math.min(durationMs - 1, ms));
    setClockMs(positionRef.current);
  };

  return { positionRef, playing, setPlaying, clockMs, seekTo };
}

/* ------------------------------------------------------------------------ */
/* The test scene — what honest caption demos play over                      */
/* ------------------------------------------------------------------------ */

const pad2 = (value: number) => value.toString().padStart(2, '0');

/** Broadcast-style burn-in timecode: MM:SS:FF at 25fps. Physical — always LTR. */
function burnIn(ms: number): string {
  const total = Math.max(0, ms);
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor(total / 1000) % 60;
  const frames = Math.floor((total % 1000) / 40);
  return `${pad2(minutes)}:${pad2(seconds)}:${pad2(frames)}`;
}

/**
 * The video-less composition, honest about it: not a fake movie still and
 * not a bare gradient — a caption test scene, the thing broadcast engineers
 * actually subtitle over. Lit geometry: a warm key pool, a cool fill, a
 * horizon line and floor sheen, a vignette — enough luminance variance that
 * the caption backing visibly earns its keep where the plate crosses the
 * light, and enough quiet that the captions stay the subject. The burn-ins
 * (slate top-start, running timecode top-end) are the scene admitting what
 * it is: mono, tabular, mirrored with the frame's direction toggle. All
 * motion belongs to the captions; the scene itself never moves.
 */
function DemoStage({
  children,
  positionRef,
  playing = false,
  slate,
  cinema = false,
  className
}: {
  children: ReactNode;
  /** When present, the burn-in timecode runs live, imperatively. */
  positionRef?: MutableRefObject<number>;
  playing?: boolean;
  /** Slate strip text. Omit entirely on cells where top-hung captions need the top corners clear. */
  slate?: string;
  cinema?: boolean;
  className?: string;
}) {
  const timecodeRef = useRef<HTMLElement | null>(null);

  // The burn-in pump: textContent writes only while playing, and only when
  // the frame digits actually change (25fps granularity on a fixed-width
  // mono string — zero layout, a paint at most). Paused, the pump is dead
  // and the transport's seek path writes through the same element.
  useEffect(() => {
    if (!playing || !positionRef) return;
    let raf = 0;
    const loop = () => {
      const node = timecodeRef.current;
      if (node) {
        const next = burnIn(positionRef.current);
        if (node.textContent !== next) node.textContent = next;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, positionRef]);

  return (
    <div
      data-slot='demo-stage'
      className={cn(
        'relative overflow-hidden rounded-xl',
        cinema ? 'aspect-[2.39/1]' : 'aspect-video',
        // The scene: layered light over a deep falloff. Warm key from the
        // upper start side, cool fill opposite, a floor pool where the
        // captions live — enough luminance under the plate that its backing
        // reads as WORK, not habit.
        'bg-[radial-gradient(42%_34%_at_50%_86%,rgb(190_158_112/0.16),transparent_72%),radial-gradient(54%_64%_at_30%_28%,rgb(255_214_164/0.21),transparent_70%),radial-gradient(66%_76%_at_77%_18%,rgb(99_134_198/0.17),transparent_72%),linear-gradient(180deg,#0e1118_0%,#090b10_62%,#06070a_100%)]',
        className
      )}
    >
      {/* Horizon + floor sheen: the geometry of a stage, not a wallpaper. */}
      <div
        aria-hidden='true'
        className='absolute inset-x-0 top-[62%] h-px bg-[linear-gradient(90deg,transparent,rgb(255_255_255/0.055)_28%,rgb(255_255_255/0.09)_50%,rgb(255_255_255/0.055)_72%,transparent)]'
      />
      <div
        aria-hidden='true'
        className='absolute inset-0 bg-[radial-gradient(128%_102%_at_50%_44%,transparent_52%,rgb(0_0_0/0.44)_100%)]'
      />
      {/* The burn-ins: the scene admitting it is a test scene. Positions stay
          logical (start/end) so the pair mirrors with the frame's direction
          toggle, the way real chrome would — which is exactly why dir='ltr'
          must NOT sit on the positioned box itself: logical insets resolve
          against the element's own direction and a pinned-ltr box would land
          on the same corner the slate mirrored to. The digits are isolated
          in a nested bdi instead — physical digits, logical placement. */}
      {slate && (
        <span
          aria-hidden='true'
          className='absolute start-[4%] top-[5%] font-mono text-[9px] tracking-[0.18em] text-white/35 uppercase select-none'
        >
          {slate}
        </span>
      )}
      {positionRef && (
        <span
          aria-hidden='true'
          className='absolute end-[4%] top-[4.5%] font-mono text-[11px] text-white/50 tabular-nums select-none'
        >
          <bdi dir='ltr' ref={timecodeRef}>
            {burnIn(positionRef.current)}
          </bdi>
        </span>
      )}
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Transport — one instrument row, inverse-pair physics                      */
/* ------------------------------------------------------------------------ */

/*
 * Demo buttons ride the canonical sentence: hover arrives fast (100ms) and
 * leaves slower (150ms), press commits at 110ms to scale 0.96 and settles on
 * the canonical ease. Reduced motion snaps all of it.
 */
const TRANSPORT_ICON_BUTTON =
  'text-muted-foreground hover:text-foreground hover:bg-muted/70 focus-visible:ring-ring/50 inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-[color,background-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.96] active:duration-[110ms] motion-reduce:transition-none motion-reduce:active:scale-100';

function CaptionTransport({
  playing,
  onToggle,
  onRestart,
  clockMs,
  onSeekMs,
  cueNav,
  className
}: {
  playing: boolean;
  onToggle: () => void;
  onRestart: () => void;
  clockMs: number;
  onSeekMs: (ms: number) => void;
  cueNav?: { onPrevious: () => void; onNext: () => void };
  className?: string;
}) {
  return (
    // Media time is physical: the transport does not mirror in RTL (DESIGN.md
    // is law — scrubbers force ltr internally, and a transport whose elapsed
    // label sits at the wrong end of physical time is a lie). The stage and
    // copy around it mirror; the instrument row does not.
    <div dir='ltr' className={cn('flex flex-wrap items-center gap-x-2.5 gap-y-2', className)}>
      <button
        type='button'
        onClick={onToggle}
        data-slot='demo-transport-play'
        className={cn(
          TRANSPORT_ICON_BUTTON,
          'bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground'
        )}
        aria-label={playing ? 'Pause' : 'Play'}
      >
        {playing ? <Pause className='size-4' /> : <Play className='size-4' />}
      </button>
      <button
        type='button'
        onClick={onRestart}
        data-slot='demo-transport-restart'
        className={TRANSPORT_ICON_BUTTON}
        aria-label='Restart'
      >
        <RotateCcw className='size-3.5' />
      </button>
      {cueNav && (
        <>
          <button
            type='button'
            onClick={cueNav.onPrevious}
            className={TRANSPORT_ICON_BUTTON}
            aria-label='Previous cue'
          >
            <SkipBack className='size-4' />
          </button>
          <button
            type='button'
            onClick={cueNav.onNext}
            className={TRANSPORT_ICON_BUTTON}
            aria-label='Next cue'
          >
            <SkipForward className='size-4' />
          </button>
        </>
      )}
      {/* min-w: the rail compresses under pressure instead of crushing the
          readouts — the row wraps as a unit, never mid-instrument. */}
      <ScrubBar
        value={clockMs / 1000}
        duration={DURATION_S}
        onScrub={(seconds: number) => onSeekMs(seconds * 1000)}
        onScrubEnd={(seconds: number) => onSeekMs(seconds * 1000)}
        className='min-w-36 flex-1 gap-2'
      >
        <ScrubBarTimeLabel className='shrink-0' />
        <ScrubBarTrack label='Caption timeline' className='flex-1'>
          <ScrubBarRail />
          <ScrubBarProgress />
          <ScrubBarThumb />
        </ScrubBarTrack>
        <ScrubBarTimeLabel time={DURATION_S} className='shrink-0' />
      </ScrubBar>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 1. Canonical playback — the test scene, karaoke, full transport           */
/* ------------------------------------------------------------------------ */

export function SubtitlesVideo() {
  // Memoized: the clock tick re-renders this demo 10 times a second. Without a
  // stable array identity the captions receive a new `cues` prop every tick,
  // their memoization never engages and the zero-render claim becomes a lie.
  const cues = useMemo(demoCues, []);
  const { positionRef, playing, setPlaying, clockMs, seekTo } = useDemoClock(DURATION_MS);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <DemoStage positionRef={positionRef} playing={playing} slate='caption test · reel 04'>
        {/*
          The active karaoke word carries the theme accent — lifted toward
          white so it stays legible over the dark backing in both themes.
          Without the token the bloom alone carries the emphasis: never a
          theme foreground, which is dark-on-dark in dark themes.
        */}
        <SubtitlesPreview cues={cues} positionRef={positionRef} style={ACTIVE_WORD_STYLE} />
      </DemoStage>
      <CaptionTransport
        playing={playing}
        onToggle={() => {
          if (!playing && positionRef.current >= DURATION_MS) positionRef.current = 0;
          setPlaying((current) => !current);
        }}
        onRestart={() => seekTo(0)}
        clockMs={clockMs}
        onSeekMs={seekTo}
      />
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        Press play. The word being spoken carries a bloom — a fill, never a weight change, so the
        caption line never shifts a pixel as the frontier sweeps. Spoken words return to full
        strength, unspoken wait at 75%. Scrub backward: the sweep un-lights honestly. The timecode
        burn-in and the captions read the same clock imperatively — zero React renders per frame.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 2. Cue navigation — the cue sheet as an instrument                        */
/* ------------------------------------------------------------------------ */

export function SubtitlesCueSheet() {
  const cues = useMemo(demoCues, []);
  const { positionRef, playing, setPlaying, clockMs, seekTo } = useDemoClock(DURATION_MS);

  const activeIndex = cues.findIndex((cue) => clockMs >= cue.t0Ms && clockMs < cue.t1Ms);

  const jumpCue = (direction: 1 | -1) => {
    const sorted = cues.toSorted((a, b) => a.t0Ms - b.t0Ms);
    if (direction === 1) {
      const next = sorted.find((cue) => cue.t0Ms > clockMs + 40);
      if (next) seekTo(next.t0Ms + 20);
    } else {
      // Standard transport behavior: well inside a cue, "back" means ITS
      // start; at the head of a cue it means the one before.
      const current = sorted.findIndex((cue) => clockMs >= cue.t0Ms && clockMs < cue.t1Ms);
      if (current >= 0 && clockMs - (sorted[current]?.t0Ms ?? 0) > 900) {
        seekTo((sorted[current]?.t0Ms ?? 0) + 20);
        return;
      }
      const before = sorted.toReversed().find((cue) => cue.t0Ms < clockMs - 40);
      seekTo((before?.t0Ms ?? 0) + 20);
    }
  };

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <DemoStage positionRef={positionRef} playing={playing} slate='caption test · reel 04'>
        <SubtitlesPreview cues={cues} positionRef={positionRef} style={ACTIVE_WORD_STYLE} />
      </DemoStage>
      <CaptionTransport
        playing={playing}
        onToggle={() => setPlaying((current) => !current)}
        onRestart={() => seekTo(0)}
        clockMs={clockMs}
        onSeekMs={seekTo}
        cueNav={{ onPrevious: () => jumpCue(-1), onNext: () => jumpCue(1) }}
      />
      {/* The cue sheet: broadcast's own navigation instrument — index, in-time,
          text. Rows are the seek targets; the live row carries the clock's
          truth in data, styled as state. Numbers mono tabular, text dir=auto. */}
      <div
        data-slot='demo-cue-sheet'
        className='border-border bg-card divide-border/60 divide-y overflow-hidden rounded-lg border'
      >
        {cues.map((cue, index) => {
          const active = index === activeIndex;
          return (
            <button
              key={`${cue.t0Ms}-${index}`}
              type='button'
              data-active={active || undefined}
              aria-current={active ? 'time' : undefined}
              onClick={() => seekTo(cue.t0Ms + 20)}
              className={cn(
                'group focus-visible:ring-ring/50 flex w-full items-baseline gap-3 px-3 py-2 text-start transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-[color-mix(in_oklab,var(--muted)_55%,transparent)] hover:duration-100 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset motion-reduce:transition-none',
                active && 'bg-[color-mix(in_oklab,var(--primary)_9%,transparent)]'
              )}
            >
              <span
                className={cn(
                  'text-muted-foreground/70 w-5 shrink-0 font-mono text-[10px] tabular-nums',
                  active && 'text-[color-mix(in_oklab,var(--primary)_80%,var(--foreground))]'
                )}
                dir='ltr'
              >
                {String(index + 1).padStart(2, '0')}
              </span>
              <span
                className='text-muted-foreground/70 shrink-0 font-mono text-[11px] tabular-nums'
                dir='ltr'
              >
                {(cue.t0Ms / 1000).toFixed(1)}–{(cue.t1Ms / 1000).toFixed(1)}
              </span>
              <span
                dir='auto'
                className={cn(
                  'text-muted-foreground min-w-0 flex-1 truncate text-[13px]',
                  active && 'text-foreground font-medium'
                )}
              >
                {cue.text}
              </span>
            </button>
          );
        })}
      </div>
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        Click a row to seek; the skip buttons walk cue to cue — inside a cue, back means its own
        start first. The live row follows playback because it reads the same clock: cue time is
        data, not decoration.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 3. Style variants — the matrix, frozen at one comparable instant          */
/* ------------------------------------------------------------------------ */

const RE_THEMED_STYLE = {
  '--subtitle-color': '#ffe9a8',
  '--subtitle-bg': 'rgb(26_21_9/0.78)',
  '--subtitle-active-word': '#ffd166'
} as CSSProperties;

/**
 * Every variant frozen at the same instant of the same cue: the comparison
 * is the point, and a comparison needs one clock. Position, karaoke, and a
 * full token re-theme — the caption style is parameters, not components.
 */
export function SubtitlesStyles() {
  const cues = useMemo(demoCues, []);
  const FROZEN_MS = 2650; // mid-cue one: spoken frontier, one word current
  const variants: Array<{
    key: string;
    label: string;
    note: string;
    position?: 'top' | 'bottom';
    karaoke?: boolean;
    style?: CSSProperties;
    slate?: string;
  }> = [
    {
      key: 'karaoke',
      label: 'karaoke · bottom',
      note: 'the default composition',
      style: ACTIVE_WORD_STYLE,
      slate: 'variant · karaoke'
    },
    {
      key: 'plain',
      label: 'karaoke off',
      note: 'plain committed text',
      karaoke: false,
      slate: 'variant · plain'
    },
    {
      key: 'top',
      label: 'top-hung',
      note: 'for lower-third material',
      position: 'top',
      style: ACTIVE_WORD_STYLE,
      // A top-hung caption owns the top corners: the slate strip would
      // collide with the plate, so this cell leaves the corner bare.
      slate: undefined
    },
    {
      key: 'rethemed',
      label: 're-themed tokens',
      note: 'archival warm, three variables',
      style: RE_THEMED_STYLE,
      slate: 'variant · re-themed'
    }
  ];
  return (
    <div className='w-full max-w-3xl space-y-3'>
      {/* Container query, not viewport: the matrix answers its own width, so
          at 390 the cells stack and captions never fight for crumbs. */}
      <div className='@container w-full'>
        <div className='grid w-full gap-x-4 gap-y-5 @min-[720px]:grid-cols-2'>
        {variants.map((variant) => (
          <figure key={variant.key} className='m-0 space-y-1.5'>
            <DemoStage cinema slate={variant.slate} className='rounded-lg'>
              <SubtitlesPreview
                cues={cues}
                currentTimeMs={FROZEN_MS}
                karaoke={variant.karaoke ?? true}
                position={variant.position ?? 'bottom'}
                style={variant.style}
              />
            </DemoStage>
            <figcaption className='flex items-baseline gap-2 px-0.5'>
              <span className='text-muted-foreground font-mono text-[10px] tracking-[0.14em] uppercase'>
                {variant.label}
              </span>
              <span className='text-muted-foreground/70 text-xs'>{variant.note}</span>
            </figcaption>
          </figure>
        ))}
        </div>
      </div>
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        One instant, four compositions. The re-themed cell rewrites three custom properties —
        caption color, backing, active word — and nothing else changes: the style is tokens all the
        way down, so a brand is a paste, not a fork.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 4. Mixed-script cues — the bidi specimen                                  */
/* ------------------------------------------------------------------------ */

/** Each case: the cue line, and what naive rendering gets wrong with it. */
const BIDI_CASES: Array<{ text: string; failure: string }> = [
  {
    text: 'نحب نحجز table لاربعة people لليلة.',
    failure: 'short Latin inserts detach from their neighbors, edge punctuation jumps'
  },
  {
    text: 'السعر 150 دينار في الشهر.',
    failure: 'digits inside RTL flow — neutral absorption decides where they land'
  },
  {
    text: 'عندي meeting اليوم الساعة 14:30 مع الـ team.',
    failure: 'clock times are digit+neutral islands inside RTL text'
  },
  {
    text: 'قال لي: "hello, how are you?" وجاوبني بسرعة.',
    failure: 'quotes spanning a script switch teleport to the wrong edge'
  }
];

export function SubtitlesBidi() {
  // Untimed plain-text cues frozen mid-cue: this demo is about shaping, not
  // playback — the words carry no timing, so nothing dims and nothing claims
  // a frontier. Honest static text, shaped correctly.
  const cases = useMemo(
    () =>
      BIDI_CASES.map(({ text, failure }) => ({
        failure,
        cues: [{ t0Ms: 0, t1Ms: 4000, text }]
      })),
    []
  );
  return (
    <div className='w-full max-w-3xl space-y-3'>
      <div className='@container w-full'>
        <div className='grid w-full gap-x-4 gap-y-5 @min-[720px]:grid-cols-2'>
        {cases.map((item, index) => (
          <figure key={index} className='m-0 space-y-1.5'>
            <DemoStage cinema slate={`bidi · case 0${index + 1}`} className='rounded-lg'>
              <SubtitlesPreview cues={item.cues} currentTimeMs={2000} karaoke={false} />
            </DemoStage>
            <figcaption className='text-muted-foreground/80 px-0.5 text-[11px] leading-4'>
              {item.failure}
            </figcaption>
          </figure>
        ))}
        </div>
      </div>
      <p dir='auto' className='text-muted-foreground px-1 text-xs leading-5'>
        Every cue resolves its own base direction by script weight — Arabic-led lines shape RTL,
        Latin-led lines LTR — while every word renders inside its own directional isolate and the
        spaces stay owned by the line. Captions center horizontally (the broadcast convention) in
        both directions; nothing about the layout flips, because a centered caption is already
        directionally honest. Paste any line into a renderer that treats cues as plain strings and
        the reordering is immediate.
      </p>
    </div>
  );
}
