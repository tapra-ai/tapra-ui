'use client';

import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

import { SubtitlesPreview, type SubtitleCue } from '@/components/ui/subtitles-preview';

export const demoMeta = [
  { id: 'video', title: 'Over video with karaoke', component: 'SubtitlesVideo' },
  { id: 'static', title: 'Static inspection', component: 'SubtitlesStatic' }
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

/** Synthetic gradient "video" with playback clock driving the captions. */
export function SubtitlesVideo() {
  const cues = demoCues();
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const durationMs = 16000;

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = now - last;
      last = now;
      positionRef.current = Math.min(durationMs, positionRef.current + delta);
      if (positionRef.current >= durationMs) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='relative aspect-video overflow-hidden rounded-xl bg-[linear-gradient(135deg,#1a1a2e,#16213e,#0f3460)]'>
        <div className='absolute inset-0 flex items-center justify-center text-sm text-white/20'>
          your video element lives here
        </div>
        <SubtitlesPreview cues={cues} positionRef={positionRef} />
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => {
            if (playing) {
              setPlaying(false);
            } else {
              if (positionRef.current >= durationMs) positionRef.current = 0;
              setPlaying(true);
            }
          }}
          className='bg-primary text-primary-foreground inline-flex size-8 items-center justify-center rounded-full'
          aria-label={playing ? 'Pause' : 'Play'}
        >
          {playing ? <Pause className='size-4' /> : <Play className='size-4' />}
        </button>
        <span className='text-muted-foreground text-xs'>
          Word-level karaoke, bidi-correct cues, zero React renders per frame.
        </span>
      </div>
    </div>
  );
}

/** Pinned mid-cue for styling inspection: no clock, one frame frozen. */
export function SubtitlesStatic() {
  const cues = demoCues();
  return (
    <div className='w-full max-w-2xl space-y-4'>
      <div className='relative aspect-video overflow-hidden rounded-xl bg-[linear-gradient(135deg,#2d1b2e,#1a1a2e)]'>
        <SubtitlesPreview cues={cues} currentTimeMs={2500} karaoke={false} />
      </div>
      <p className='text-muted-foreground text-xs'>
        Karaoke off, frozen mid-cue — the base caption style.
      </p>
    </div>
  );
}
