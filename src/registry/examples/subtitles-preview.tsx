'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

import { SubtitlesPreview, type SubtitleCue } from '@/components/ui/subtitles-preview';
import {
  ScrubBar,
  ScrubBarProgress,
  ScrubBarRail,
  ScrubBarThumb,
  ScrubBarTrack
} from '@/components/ui/scrub-bar';

export const demoMeta = [
  { id: 'video', title: 'Over video with karaoke', component: 'SubtitlesVideo' },
  { id: 'states', title: 'Karaoke states frozen', component: 'SubtitlesStates' },
  { id: 'static', title: 'Base caption style', component: 'SubtitlesStatic' }
];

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
  '--subtitle-active-word': 'color-mix(in_oklab, var(--primary) 70%, white)'
} as CSSProperties;

/** Synthetic gradient "video" with a real scrub transport driving the captions. */
export function SubtitlesVideo() {
  // Memoized: the clock tick re-renders this demo 10 times a second. Without a
  // stable array identity the captions receive a new `cues` prop every tick,
  // their memoization never engages and the zero-render claim becomes a lie.
  const cues = useMemo(demoCues, []);
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  // The scrub bar is controlled, so its value needs a React-visible clock.
  // 10fps is plenty for a transport position and costs one small subtree
  // render — the captions themselves still never re-render.
  const [clock, setClock] = useState(0);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = now - last;
      last = now;
      positionRef.current += delta;
      // Loop: broadcast material replays, so the demo does too.
      if (positionRef.current >= DURATION_MS) positionRef.current -= DURATION_MS;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  useEffect(() => {
    // A frozen transport does not need a ticker: writes are skipped while
    // paused, so the interval costs zero renders when nothing is playing.
    const interval = setInterval(() => {
      const seconds = positionRef.current / 1000;
      setClock((previous) => (previous === seconds ? previous : seconds));
    }, 100);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='relative aspect-video overflow-hidden rounded-xl bg-[linear-gradient(135deg,#1a1a2e,#16213e,#0f3460)]'>
        <div className='absolute inset-0 flex items-center justify-center text-sm text-white/20'>
          your video element lives here
        </div>
        {/*
          The active karaoke word carries the theme accent — lifted toward
          white so it stays legible over the dark backing in both themes.
          Without the token the emphasis falls back to bold full-strength
          caption color: never a theme foreground, which is dark-on-dark in
          dark themes.
        */}
        <SubtitlesPreview cues={cues} positionRef={positionRef} style={ACTIVE_WORD_STYLE} />
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => {
            if (!playing && positionRef.current >= DURATION_MS) positionRef.current = 0;
            setPlaying((current) => !current);
          }}
          data-slot='demo-transport-play'
          className='bg-primary text-primary-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95'
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause className='size-4' /> : <Play className='size-4' />}
        </button>
        <button
          type='button'
          onClick={() => {
            positionRef.current = 0;
            setClock(0);
          }}
          data-slot='demo-transport-restart'
          className='text-muted-foreground hover:text-foreground inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors'
          aria-label='Restart'
        >
          <RotateCcw className='size-3.5' />
        </button>
        <ScrubBar
          value={clock}
          duration={DURATION_S}
          onScrub={(seconds: number) => {
            positionRef.current = seconds * 1000;
            setClock(seconds);
          }}
          onScrubEnd={(seconds: number) => {
            positionRef.current = seconds * 1000;
            setClock(seconds);
          }}
          className='flex-1'
        >
          <ScrubBarTrack label='Caption timeline'>
            <ScrubBarRail />
            <ScrubBarProgress />
            <ScrubBarThumb />
          </ScrubBarTrack>
        </ScrubBar>
      </div>
      <p className='text-muted-foreground text-xs'>
        Word-level karaoke with a three-state frontier, bidi-correct cues, zero React renders per
        frame. Scrub backward — spoken words un-light honestly.
      </p>
    </div>
  );
}

/** The three karaoke states frozen side by side: ahead, current, spoken. */
export function SubtitlesStates() {
  const cues = demoCues();
  // 2298ms into cue 1: mid-word positions differ per freeze — spoken frontier,
  // one word current, the rest ahead.
  const freezes = [
    { ms: 1650, caption: 'early — first words spoken' },
    { ms: 2650, caption: 'mid — frontier halfway through' },
    { ms: 4100, caption: 'end — nearly all lit' }
  ];
  return (
    <div className='w-full max-w-2xl space-y-4'>
      {freezes.map(({ ms, caption }) => (
        <div key={ms}>
          <div className='relative aspect-video overflow-hidden rounded-xl bg-[linear-gradient(135deg,#2d1b2e,#1a1a2e)]'>
            <SubtitlesPreview cues={cues} currentTimeMs={ms} style={ACTIVE_WORD_STYLE} />
          </div>
          <p className='text-muted-foreground mt-1.5 text-xs'>{caption}</p>
        </div>
      ))}
      <p className='text-muted-foreground text-xs'>
        Unspoken at 85%, spoken at full strength, the word being spoken carries the accent — karaoke
        emphasis belongs to the present.
      </p>
    </div>
  );
}

/** Pinned mid-cue for styling inspection: no karaoke, one frame frozen. */
export function SubtitlesStatic() {
  const cues = demoCues();
  return (
    <div className='w-full max-w-2xl space-y-4'>
      <div className='relative aspect-video overflow-hidden rounded-xl bg-[linear-gradient(135deg,#2d1b2e,#1a1a2e)]'>
        <SubtitlesPreview cues={cues} currentTimeMs={2500} karaoke={false} />
      </div>
      <p className='text-muted-foreground text-xs'>
        Karaoke off, frozen mid-cue — the base caption style: tokens all the way down, size in
        container-query units, hard cuts between cues.
      </p>
    </div>
  );
}
