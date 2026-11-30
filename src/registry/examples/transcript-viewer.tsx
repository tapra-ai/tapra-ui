'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { TranscriptViewer } from '@/components/ui/transcript-viewer';
import type { TranscriptWord } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'playback', title: 'Word-timed playback follow', component: 'TranscriptPlayback' },
  { id: 'bidi-stress', title: 'Code-switched bidi stress test', component: 'TranscriptBidiStress' },
  { id: 'speakers', title: 'Multi-speaker turns', component: 'TranscriptSpeakers' }
];

/**
 * Build a synthetic word timeline: words distributed evenly over a span.
 * Deterministic — demos must not flicker between renders.
 */
function timedWords(
  text: string,
  startMs: number,
  msPerWord: number,
  speakerId?: string
): TranscriptWord[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((word, index) => ({
      text: word,
      t0Ms: startMs + index * msPerWord,
      t1Ms: startMs + index * msPerWord + msPerWord * 0.85,
      speakerId
    }));
}

/**
 * Real code-switched material: the kind of line Derja speech actually
 * produces. Arabic base with French and English inserts, numbers, and edge
 * punctuation — every bidi failure mode in one paragraph.
 */
const DERJA_LINE_1 =
  'نحب نحجز table لاربعة people لليلة، the reservation يكون باسم Karim ونخلص بالـ carte bancaire.';
const DERJA_LINE_2 =
  'الـ pricing تاع الـ API يبدأ من 0.150 dinar في الدقيقة، وتحصل 25 minutes مجانية كل شهر.';
const DERJA_LINE_3 =
  'نعمل upload للفيديو ونستنى الـ transcription يكمل، بعد نعمل export للـ subtitles بصيغة SRT.';

function buildDemoTranscript() {
  const words: TranscriptWord[] = [
    ...timedWords(DERJA_LINE_1, 500, 620, 'host'),
    ...timedWords(DERJA_LINE_2, 9500, 580, 'guest'),
    ...timedWords(DERJA_LINE_3, 17500, 600, 'host')
  ];
  return words;
}

/**
 * Interactive playback: a fake clock drives the position ref exactly the way
 * a real audio element would — imperatively, at rAF rate, with zero React
 * involvement per tick. Clicking words seeks the fake clock.
 */
export function TranscriptPlayback() {
  const words = useMemo(buildDemoTranscript, []);
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);

  // The fake media clock. Mirrors what an audio element does: advance
  // currentTime per frame while playing. Written imperatively — this effect
  // owns the only rAF loop in the demo.
  useEffect(() => {
    if (!playing) return;
    playingRef.current = true;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = now - last;
      last = now;
      if (playingRef.current) {
        positionRef.current = Math.min(26000, positionRef.current + delta);
        if (positionRef.current >= 26000) {
          playingRef.current = false;
          setPlaying(false);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => {
            if (playing) {
              playingRef.current = false;
              setPlaying(false);
            } else {
              if (positionRef.current >= 26000) positionRef.current = 0;
              setPlaying(true);
            }
          }}
          className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
        >
          {playing ? 'Pause' : 'Play'}
        </button>
        <span className='text-muted-foreground text-xs tabular-nums' dir='ltr'>
          {(positionRef.current / 1000).toFixed(1)}s — synthetic clock; click any word to seek
        </span>
      </div>
      <div className='border-border bg-card h-72 overflow-hidden rounded-lg border p-4'>
        <TranscriptViewer
          words={words}
          speakers={[
            { id: 'host', label: 'المقدم', color: 'var(--primary)' },
            { id: 'guest', label: 'Amine', color: 'var(--info)' }
          ]}
          positionRef={positionRef}
          onSeekWord={(index) => {
            const word = words[index];
            if (word?.t0Ms !== undefined) positionRef.current = word.t0Ms;
          }}
        />
      </div>
    </div>
  );
}

/**
 * The bidi stress test: untimed, static — pure rendering correctness. Every
 * line targets a documented failure of naive rendering.
 */
export function TranscriptBidiStress() {
  const lines = useMemo(
    () => [
      // Short LTR insert inside RTL: naive rendering detaches "table" from
      // its neighbors and the trailing punctuation jumps edges.
      'نحب نحجز table لاربعة people لليلة.',
      // Numbers adjacent to RTL words: W5/W6 neutral absorption decides
      // where the number lands.
      'السعر 150 دينار في الشهر.',
      'عدد الـ files هو 42 ملف.',
      // LTR-dominant line with an Arabic insert: the inverse case.
      'Open the ملفات folder and check the results.',
      // Leading and trailing punctuation across the direction boundary.
      'قال لي: "hello, how are you?" وجاوبني بسرعة.',
      // Parentheses spanning a script switch.
      'النتيجة (version 2.1) صارت جاهزة.'
    ],
    []
  );
  const words = useMemo(
    () =>
      lines.flatMap((line, lineIndex) =>
        line
          .split(/\s+/)
          .filter(Boolean)
          .map((word) => ({
            text: word,
            // Paragraph breaks between lines: sentence-final punctuation ends
            // a visual line in voice-core, so the lines stay separate.
            t0Ms: undefined,
            speakerId: `line-${lineIndex}`
          }))
      ) as TranscriptWord[],
    [lines]
  );

  // One speaker per line forces separate turns — each line renders alone,
  // which is what a stress test needs to be readable.
  return (
    <div className='w-full max-w-2xl'>
      <div className='border-border bg-card rounded-lg border p-4'>
        <TranscriptViewer words={words} windowed={false} showSpeakerHeaders={false} />
      </div>
      <p className='text-muted-foreground mt-2 text-xs leading-5'>
        Static render, no timing. Check: mixed-script order, number placement, edge punctuation.
        Compare against the same lines pasted into any transcript UI that renders plain text.
      </p>
    </div>
  );
}

/** Speaker grouping with a realistic two-voice exchange. */
export function TranscriptSpeakers() {
  const words = useMemo(() => {
    const exchange: Array<[string, string, number]> = [
      ['host', 'مرحبا بيك في الـ podcast، شنيا رأيك في الـ voice agents؟', 1000],
      ['guest', 'والله الـ technology وصلت بعيد، especially في الـ Arabic dialects.', 6500],
      ['host', 'صحيح! والـ code-switching هو التحدي الأكبر.', 12500],
      ['guest', 'Exactly. الناس ما تحكيش لغة وحدة في جملة وحدة.', 16500]
    ];
    return exchange.flatMap(([speaker, text, start]) => timedWords(text, start, 520, speaker));
  }, []);

  return (
    <div className='w-full max-w-2xl'>
      <div className='border-border bg-card h-64 overflow-hidden rounded-lg border p-4'>
        <TranscriptViewer
          words={words}
          speakers={[
            { id: 'host', label: 'المقدم', color: 'var(--primary)' },
            { id: 'guest', label: 'Leïla', color: 'var(--warning)' }
          ]}
        />
      </div>
    </div>
  );
}
