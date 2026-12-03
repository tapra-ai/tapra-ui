'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

import { TranscriptViewer } from '@/components/ui/transcript-viewer';
import { formatClockPrecise, type TranscriptWord } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'playback', title: 'Word-timed playback follow', component: 'TranscriptPlayback' },
  { id: 'speakers', title: 'Multi-speaker turns', component: 'TranscriptSpeakers' },
  {
    id: 'confidence',
    title: 'Confidence tiers and corrections',
    component: 'TranscriptConfidence'
  },
  {
    id: 'streaming',
    title: 'Live streaming with tentative words',
    component: 'TranscriptStreaming'
  },
  { id: 'rtl', title: 'RTL transcript', component: 'TranscriptRtl' },
  { id: 'long', title: 'Long transcript windowing', component: 'TranscriptLong' },
  { id: 'bidi-stress', title: 'Code-switched bidi stress test', component: 'TranscriptBidiStress' }
];

/** The honesty extras this demo suite exercises, layered on voice-core's word. */
type DemoWord = TranscriptWord & { confidence?: number; correctedFrom?: string };

/**
 * Build a synthetic word timeline: words distributed evenly over a span.
 * Deterministic — demos must not flicker between renders.
 */
function timedWords(
  text: string,
  startMs: number,
  msPerWord: number,
  speakerId?: string
): DemoWord[] {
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

/* ------------------------------------------------------------------------ */
/* The shared transport — an instrument row, not a button bar                */
/* ------------------------------------------------------------------------ */

/**
 * Playback chrome as one instrument: the transport circle (the family demo
 * slot, flattened by the rectangular preset), a quiet restart glyph, and the
 * position readout as a mono tabular instrument — position OF duration, the
 * pairing a bare clock never carries. The readout re-renders at 10fps while
 * the transcript itself never re-renders: it reads the same ref imperatively
 * at rAF rate, and this row is the proof that the two clocks agree.
 */
function Transport({
  playing,
  onToggle,
  onReset,
  positionRef,
  durationMs,
  children
}: {
  playing: boolean;
  onToggle: () => void;
  onReset?: () => void;
  positionRef: React.RefObject<number>;
  durationMs?: number;
  children?: React.ReactNode;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const interval = setInterval(() => setTick((tick) => tick + 1), 100);
    return () => clearInterval(interval);
  }, [playing]);
  const position = formatClockPrecise((positionRef.current ?? 0) / 1000);
  const duration = durationMs !== undefined ? formatClockPrecise(durationMs / 1000) : null;
  return (
    <div className='flex flex-wrap items-center gap-2.5'>
      <button
        type='button'
        onClick={onToggle}
        aria-label={playing ? 'Pause' : 'Play'}
        data-slot='demo-transport-play'
        className='bg-primary text-primary-foreground focus-visible:ring-ring/50 inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-[scale,background-color] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-2 focus-visible:outline-none active:scale-95'
      >
        {playing ? (
          <Pause className='size-3.5' aria-hidden='true' />
        ) : (
          <Play className='size-3.5' aria-hidden='true' />
        )}
      </button>
      {onReset && (
        <button
          type='button'
          onClick={onReset}
          aria-label='Restart'
          data-slot='demo-transport-restart'
          className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors duration-150 hover:duration-100 focus-visible:ring-2 focus-visible:outline-none'
        >
          <RotateCcw className='size-3.5' aria-hidden='true' />
        </button>
      )}
      <span
        className='text-muted-foreground font-mono text-xs tabular-nums'
        dir='ltr'
        aria-label={duration ? `${position} of ${duration}` : position}
      >
        {position}
        {duration ? <span className='text-muted-foreground/50'> / {duration}</span> : null}
      </span>
      {children}
    </div>
  );
}

/** A looping synthetic media clock on a ref — zero React involvement per frame. */
function useLoopingClock(
  positionRef: React.RefObject<number>,
  durationMs: number,
  playing: boolean
) {
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = now - last;
      last = now;
      positionRef.current += delta;
      if (positionRef.current >= durationMs) positionRef.current -= durationMs;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, positionRef, durationMs]);
}

/* ------------------------------------------------------------------------ */
/* 1. Playback follow — the canonical thing, perfectly framed                */
/* ------------------------------------------------------------------------ */

/**
 * Real code-switched material: the kind of conversation Derja speech actually
 * produces. Arabic base with French and English inserts, numbers, and edge
 * punctuation — every bidi failure mode in one exchange.
 */
function buildPodcastTranscript(): DemoWord[] {
  const lines: Array<[string, string, number, number]> = [
    [
      'host',
      'مرحبا بيكم في حلقة جديدة! اليوم نحكيو على الـ voice agents وكيفاش تبدل الـ customer service في تونس.',
      400,
      560
    ],
    [
      'guest',
      'شكرا على الاستضافة! والله الموضوع مهم برشا، especially مع الـ code-switching متاعنا.',
      8800,
      580
    ],
    [
      'host',
      'بالضبط. الناس تحكي derja، تدخل فيها français، وتكمل بالـ English — كيفاش الـ AI يتبع؟',
      13800,
      560
    ],
    [
      'guest',
      'الـ transcription models لازمها تتدرب على الـ real speech، موش على الـ textbooks. نشوفو internationalisation تاع الـ models هذي.',
      19800,
      560
    ],
    // The guest's reply overlaps the host's last word — diarized audio
    // overlaps constantly, and the paint loop must not care.
    [
      'host',
      'وضوح! خلينا ناخذو example concrete: restaurant يستعمل voice agent للـ reservations.',
      26800,
      560
    ],
    [
      'guest',
      'نحب نحجز table لاربعة people لليلة، the reservation يكون باسم Karim ونخلص بالـ carte bancaire — هذا هو التحدي في جملة وحدة.',
      31800,
      580
    ],
    [
      'host',
      'Exactement. وهو يفهم الكل، حتى لما تبدل اللغة ثلاث مرات في نفس الـ sentence.',
      38200,
      540
    ],
    [
      'guest',
      'والـ confidence scoring يساعد: الكلمات اللي موش sure منها تتعلم، والإنسان يصحح — correction واحدة تكفي.',
      43200,
      560
    ]
  ];
  const words: DemoWord[] = lines.flatMap(([speaker, text, start, perWord]) =>
    timedWords(text, start, perWord, speaker)
  );

  // Honesty specimens inside real content: the ASR was unsure about brand
  // terms, and a human corrected one word. Index-based, deterministic.
  const byText = (needle: string, occurrence = 1) => {
    let seen = 0;
    for (const word of words) {
      if (word.text === needle) {
        seen += 1;
        if (seen === occurrence) return word;
      }
    }
    return null;
  };
  const unsure = ['customer', 'internationalisation', 'reservations'];
  for (const needle of unsure) {
    const word = byText(needle);
    if (word) word.confidence = 0.42;
  }
  const medium = ['code-switching', 'transcription', 'concrete:'];
  for (const needle of medium) {
    const word = byText(needle);
    if (word) word.confidence = 0.66;
  }
  const corrected = byText('Karim');
  if (corrected) corrected.correctedFrom = 'karim';

  return words;
}

/** An untimed interlude — diarized pipelines emit overlap markers, music
    tags and punctuation with no timing. They must render as plain text. */
function withUntimedInterlude(words: DemoWord[]): DemoWord[] {
  const cut = words.findIndex((word) => (word.t0Ms ?? 0) >= 26000);
  if (cut < 0) return words;
  const interlude: DemoWord[] = [
    { text: '[music]', speakerId: undefined },
    { text: '[applause]', speakerId: undefined }
  ];
  return [...words.slice(0, cut), ...interlude, ...words.slice(cut)];
}

export function TranscriptPlayback() {
  const words = useMemo(() => withUntimedInterlude(buildPodcastTranscript()), []);
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const DURATION = 49000;
  useLoopingClock(positionRef, DURATION, playing);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <Transport
        playing={playing}
        onToggle={() => setPlaying((value) => !value)}
        onReset={() => {
          positionRef.current = 0;
        }}
        positionRef={positionRef}
        durationMs={DURATION}
      >
        <span className='text-muted-foreground ms-1 text-xs'>
          click any word to seek · scroll to break follow
        </span>
      </Transport>
      <div className='border-border bg-card h-80 overflow-hidden rounded-lg border p-4'>
        <TranscriptViewer
          words={words}
          speakers={[
            {
              id: 'host',
              label: 'المقدمة سارة',
              color: 'var(--transcript-speaker-1, var(--chart-1))'
            },
            {
              id: 'guest',
              label: 'Amine Gharbi',
              color: 'var(--transcript-speaker-3, var(--chart-3))'
            }
          ]}
          positionRef={positionRef}
          onSeekWord={(index) => {
            const word = words[index];
            if (word?.t0Ms !== undefined) positionRef.current = word.t0Ms;
          }}
        />
      </div>
      <p dir='auto' className='text-muted-foreground text-start text-xs leading-5'>
        Press play and read along: the frontier word lights in its own reading direction — Arabic
        right-to-left, the French inserts left-to-right inside the same line. Ink is what marks the
        spoken past; the wash belongs only to the present. Two speakers, overlapping turns,
        confidence tiers, one correction, untimed interlude words.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 2. Speaker turns — anatomy and auto-colors                                */
/* ------------------------------------------------------------------------ */

export function TranscriptSpeakers() {
  const words = useMemo(() => {
    const exchange: Array<[string, string, number]> = [
      ['host', 'مرحبا بيك في الـ podcast، شنيا رأيك في الـ voice agents؟', 1000],
      ['guest', 'والله الـ technology وصلت بعيد، especially في الـ Arabic dialects.', 6500],
      ['host', 'صحيح! والـ code-switching هو التحدي الأكبر.', 12500],
      ['guest', 'Exactly. الناس ما تحكيش لغة وحدة في جملة وحدة.', 16500],
      ['producer-7x2', 'نقطعو هنا للـ break، نرجعو بعد دقيقتين.', 20500],
      ['host', 'تمام، نرجعو بعد شوية.', 24500]
    ];
    return exchange.flatMap(([speaker, text, start]) => timedWords(text, start, 520, speaker));
  }, []);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='border-border bg-card h-64 overflow-hidden rounded-lg border p-4'>
        <TranscriptViewer
          words={words}
          speakers={[
            { id: 'host', label: 'المقدم', color: 'var(--transcript-speaker-1, var(--chart-1))' },
            { id: 'guest', label: 'Leïla', color: 'var(--transcript-speaker-4, var(--chart-4))' }
          ]}
        />
      </div>
      <p dir='auto' className='text-muted-foreground text-start text-xs leading-5'>
        The lane is a margin rule, the chip a capsule — color, initial, name and a mono clock.
        Host and guest carry explicit colors; the producer appears mid-show with no entry in the
        speaker table at all, so lane, chip and initial are hashed deterministically from the bare
        id. Diarized pipelines that emit only ids still scan correctly.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 3. Confidence and corrections — the honesty specimen                      */
/* ------------------------------------------------------------------------ */

export function TranscriptConfidence() {
  const words = useMemo<DemoWord[]>(() => {
    const base = timedWords(
      'the model heard most of this clearly but hesitated on some words and a human fixed one',
      0,
      500,
      'specimen'
    );
    const confidenceByIndex: Record<number, number> = {
      6: 0.94, // clearly — high, unmarked
      7: 0.61, // but — medium
      8: 0.38, // hesitated — low
      10: 0.72, // words — medium
      11: 0.44, // and — low
      12: 0.91 // human — high, unmarked
    };
    return base.map((word, index) => {
      const confidence = confidenceByIndex[index];
      const next: DemoWord = { ...word };
      if (confidence !== undefined) next.confidence = confidence;
      // 'fixed' (index 15) is the corrected word — the human repaired what
      // the model heard as 'fixed one', so the original is 'fikt'.
      if (index === 15) next.correctedFrom = 'fikt';
      return next;
    });
  }, []);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='border-border bg-card rounded-lg border p-4'>
        <TranscriptViewer words={words} showSpeakerHeaders={false} />
      </div>
      <dl className='text-muted-foreground grid grid-cols-1 gap-1.5 text-xs leading-5 sm:grid-cols-2'>
        <div className='flex items-baseline gap-2'>
          <dt className='text-foreground underline decoration-[color-mix(in_oklab,var(--transcript-confidence-low,var(--warning,var(--destructive)))_80%,transparent)] decoration-dotted decoration-2 underline-offset-[3px]'>
            low (&lt;0.5)
          </dt>
          <dd>the model is guessing — verify before trusting</dd>
        </div>
        <div className='flex items-baseline gap-2'>
          <dt className='text-foreground underline decoration-[color-mix(in_oklab,currentColor_32%,transparent)] decoration-dotted underline-offset-[3px]'>
            medium (&lt;0.8)
          </dt>
          <dd>probably right, worth a glance</dd>
        </div>
        <div className='flex items-baseline gap-2'>
          <dt className='text-foreground'>high (≥0.8)</dt>
          <dd>unmarked — the absence of a mark IS the confident state</dd>
        </div>
        <div className='flex items-baseline gap-2'>
          <dt className='text-foreground underline decoration-[color-mix(in_oklab,var(--transcript-corrected,var(--transcript-active,var(--primary)))_80%,transparent)] decoration-2 underline-offset-[3px]'>
            corrected
          </dt>
          <dd>a human fixed it — hover for the original</dd>
        </div>
      </dl>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 4. Live streaming — tentative vs final                                    */
/* ------------------------------------------------------------------------ */

const STREAM_SCRIPT =
  'السلام عليكم، نحب نسأل على الـ application status متاعي. الـ reference number هو TN-4521، وقدمت الـ demande يوم الثلاثاء الماضي. شنيا الـ prochaines étapes برجك؟';

/**
 * Simulated streaming ASR: committed words accrue in bursts while the tail
 * stays tentative. The tentative tail is realistic — lowercase, unpunctuated,
 * occasionally revising itself — because real partials are exactly that.
 * Note what the tail does NOT do: Arabic words never italicize. The script
 * has no italic tradition, and an obliqued Arabic glyph is a forgery — the
 * tentative register carries itself in tint and dotted underline, italic
 * only where the script italicizes natively.
 */
export function TranscriptStreaming() {
  const finalWords = useMemo(() => timedWords(STREAM_SCRIPT, 0, 520, 'caller'), []);
  const [committed, setCommitted] = useState(0);
  const [cycle, setCycle] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setCycle((value) => value + 1);
      setCommitted((count) => {
        if (count >= finalWords.length) return 0; // loop the demo
        // Bursty commits: recognition lands in chunks, not word-by-word.
        return Math.min(finalWords.length, count + 1 + ((count * 7) % 3));
      });
    }, 650);
    return () => clearInterval(interval);
  }, [finalWords.length]);

  const committedWords = useMemo(
    () =>
      finalWords.slice(0, committed).map((word) => ({ ...word, t0Ms: undefined, t1Ms: undefined })),
    [finalWords, committed]
  );

  const tentative = useMemo(() => {
    const upcoming = finalWords.slice(committed, committed + 5);
    return upcoming.map((word, index) => {
      // Realistic partials: no punctuation, no case — and every fourth cycle
      // the frontier word is still being revised into its final form.
      let text = word.text.toLowerCase().replace(/[.,؟?!،:؛]/g, '');
      if (index === 0 && cycle % 4 === 2 && text.length > 4) {
        text = text.slice(0, Math.max(2, Math.floor(text.length / 2)));
      }
      return { text };
    });
  }, [finalWords, committed, cycle]);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='border-border bg-card h-56 overflow-hidden rounded-lg border p-4'>
        <TranscriptViewer
          words={committedWords}
          tentativeWords={tentative}
          speakers={[
            { id: 'caller', label: 'المتصل', color: 'var(--transcript-speaker-2, var(--chart-2))' }
          ]}
          windowed={false}
        />
      </div>
      <p dir='auto' className='text-muted-foreground text-start text-xs leading-5'>
        Committed words are plain text — untimed, no playback claims. The tinted, dotted tail is the
        in-flight recognition: it revises itself, gains punctuation only when it commits, and the
        frontier word breathes as a state, not a mount — committing never flashes the tail. Latin
        partials italicize; Arabic ones never do.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 5. RTL transcript — the first-class mirrored composition                  */
/* ------------------------------------------------------------------------ */

/**
 * The RTL-native transcript, embedded in the demo's own dir='rtl' scope (not
 * just the frame toggle): the lanes sit on the right edge, chips mirror,
 * playback follow scrolls an Arabic column, the mono clocks stay physical
 * LTR, and the karaoke sweep inside every Arabic word travels right-to-left
 * — the direction the voice actually moves. Latin inserts inside the same
 * line sweep left-to-right: each word is honest about its own script.
 */
export function TranscriptRtl() {
  const words = useMemo(() => {
    const exchange: Array<[string, string, number]> = [
      ['agent', 'مرحبا! أنا المساعد الصوتي متاعك. شني نجم نعمللك اليوم؟', 400],
      ['user', 'نحب نعرف شنوة صار في الـ transcription متاع الاجتماع اللي بعثته البارح.', 6000],
      [
        'agent',
        'الخدمة كملت الليلة في 03:40. النتيجة فيها 4200 كلمة، والـ confidence العام 94%. تحب نلخصهولك؟',
        13600
      ],
      ['user', 'أي نعم، وقلي شكون تكلم أكثر واحد.', 23000],
      ['agent', 'المدير تكلم 60% من الوقت — تقريبا ضعف أي واحد آخر في الاجتماع.', 27200]
    ];
    return exchange.flatMap(([speaker, text, start]) => timedWords(text, start, 540, speaker));
  }, []);
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const DURATION = 35000;
  useLoopingClock(positionRef, DURATION, playing);

  return (
    <div className='w-full max-w-2xl space-y-3' dir='rtl'>
      <Transport
        playing={playing}
        onToggle={() => setPlaying((value) => !value)}
        onReset={() => {
          positionRef.current = 0;
        }}
        positionRef={positionRef}
        durationMs={DURATION}
      />
      <div className='border-border bg-card h-72 overflow-hidden rounded-lg border p-4'>
        <TranscriptViewer
          words={words}
          speakers={[
            { id: 'agent', label: 'المساعد', color: 'var(--transcript-speaker-5, var(--chart-5))' },
            { id: 'user', label: 'كريم بن عيسى', color: 'var(--transcript-speaker-2, var(--chart-2))' }
          ]}
          positionRef={positionRef}
          onSeekWord={(index) => {
            const word = words[index];
            if (word?.t0Ms !== undefined) positionRef.current = word.t0Ms;
          }}
        />
      </div>
      {/* dir='auto' on an English caption inside an RTL demo scope: the prose
          re-resolves its own direction instead of inheriting the demo's. */}
      <p dir='auto' className='text-muted-foreground text-start text-xs leading-5'>
        The whole composition mirrored: lanes on the right, chips mirrored, the karaoke sweep
        traveling right-to-left inside Arabic words. The mono clock never mirrors — time is
        physical. Press play and watch the wash move with the voice.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 6. Long transcript — windowing, follow, memory                            */
/* ------------------------------------------------------------------------ */

const LONG_POOL = [
  'الـ pricing تاع الـ API يبدأ من 0.150 دينار في الدقيقة وتحصل 25 minutes مجانية كل شهر.',
  'نعمل upload للفيديو ونستنى الـ transcription يكمل بعد نعمل export للـ subtitles بصيغة SRT.',
  'الـ voice agent يجاوب بالـ derja متاع الناس موش بالـ formal Arabic اللي ما يستعملو حتى واحد.',
  'تقدم الـ speech models في السنتين اللي فاتوا كان incroyable، especially للـ dialects.',
  'كل ما الـ latency تقل، كل ما الـ conversation تولي طبيعية أكثر — تحت الـ 800 milliseconds.',
  'الـ corrections اللي يعملهم الـ users يتخزنو ويحسنو الـ recognition في المستقبل.'
];
const LONG_SPEAKERS = ['host', 'guest', 'caller'];

function buildLongTranscript(): DemoWord[] {
  const words: DemoWord[] = [];
  let time = 500;
  let poolIndex = 0;
  // ~1400 words: enough that windowing and content-visibility are load-bearing.
  while (words.length < 1400) {
    const speaker = LONG_SPEAKERS[Math.floor(poolIndex / 2) % LONG_SPEAKERS.length] as string;
    const line = LONG_POOL[poolIndex % LONG_POOL.length] as string;
    const tokens = line.split(/\s+/).filter(Boolean);
    const perWord = 280 + ((poolIndex * 137) % 140);
    for (const token of tokens) {
      words.push({
        text: token,
        t0Ms: time,
        t1Ms: time + perWord * 0.85,
        speakerId: speaker
      });
      time += perWord;
    }
    time += 900 + ((poolIndex * 53) % 600); // breath between turns
    poolIndex += 1;
  }
  return words;
}

export function TranscriptLong() {
  const words = useMemo(buildLongTranscript, []);
  const durationMs = useMemo(() => (words.at(-1)?.t1Ms ?? 600000) + 2000, [words]);
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(false);
  const speedRef = useRef(1);
  const [speed, setSpeed] = useState(1);
  speedRef.current = speed;

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = now - last;
      last = now;
      positionRef.current += delta * speedRef.current;
      if (positionRef.current >= durationMs) positionRef.current -= durationMs;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationMs]);

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <Transport playing={playing} onToggle={() => setPlaying((value) => !value)} positionRef={positionRef}>
        <button
          type='button'
          onClick={() => setSpeed((value) => (value === 1 ? 6 : 1))}
          className='border-border text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 ms-1 inline-flex h-8 items-center rounded-md border px-2.5 font-mono text-xs transition-colors duration-150 hover:duration-100 focus-visible:ring-2 focus-visible:outline-none'
        >
          {speed}×
        </button>
        <span className='text-muted-foreground text-xs tabular-nums' dir='ltr'>
          {words.length.toLocaleString('en-US')} words
        </span>
      </Transport>
      <div className='border-border bg-card h-80 overflow-hidden rounded-lg border p-4'>
        <TranscriptViewer
          words={words}
          speakers={[
            { id: 'host', label: 'المقدم' },
            { id: 'guest', label: 'Leïla' },
            { id: 'caller', label: 'متصل' }
          ]}
          positionRef={positionRef}
          onSeekWord={(index) => {
            const word = words[index];
            if (word?.t0Ms !== undefined) positionRef.current = word.t0Ms;
          }}
        />
      </div>
      <p dir='auto' className='text-muted-foreground text-start text-xs leading-5'>
        1400 words mount progressively — scroll fast and the sentinel extends the window ahead of
        you, never after. Edges fade only while content continues past them. Scroll up mid-playback
        and the Follow pill arrives as glass; click it to jump back to the frontier.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 7. Bidi stress test                                                       */
/* ------------------------------------------------------------------------ */

/** Each case: the line, and what naive rendering gets wrong. */
const BIDI_CASES: Array<{ text: string; failure: string }> = [
  {
    text: 'نحب نحجز table لاربعة people لليلة.',
    failure: 'short LTR inserts detach from their neighbors and edge punctuation jumps'
  },
  {
    text: 'السعر 150 دينار في الشهر.',
    failure: 'numbers next to RTL words — W5/W6 neutral absorption decides placement'
  },
  {
    text: 'عدد الـ files هو 42 ملف.',
    failure: 'numbers inside mixed sequences inherit from the wrong neighbor'
  },
  {
    text: 'Open the ملفات folder and check the results.',
    failure: 'LTR-dominant line with an Arabic insert — the inverse case'
  },
  {
    text: 'قال لي: "hello, how are you?" وجاوبني بسرعة.',
    failure: 'quotes spanning a script switch teleport to the wrong edge'
  },
  {
    text: 'النتيجة (version 2.1) صارت جاهزة.',
    failure: 'parentheses spanning a script switch'
  },
  {
    text: 'عندي meeting اليوم الساعة 14:30 مع الـ team.',
    failure: 'clock times are digit+neutral islands inside RTL text'
  },
  {
    text: 'send لي الـ file على karim@example.com قبل الليل.',
    failure: 'emails are atomic LTR runs — the @ and dots must never scatter'
  }
];

export function TranscriptBidiStress() {
  const cases = useMemo(
    () =>
      BIDI_CASES.map(({ text, failure }, lineIndex) => ({
        failure,
        words: text
          .split(/\s+/)
          .filter(Boolean)
          .map((word) => ({
            text: word,
            speakerId: `line-${lineIndex}`
          }))
      })),
    []
  );

  // One speaker per line forces separate turns — each case renders alone,
  // which is what a stress test needs to be readable.
  return (
    <div className='w-full max-w-2xl space-y-2'>
      {cases.map(({ words, failure }, index) => (
        <div key={index} className='border-border bg-card rounded-lg border p-3.5'>
          <TranscriptViewer words={words} windowed={false} showSpeakerHeaders={false} />
          <p className='text-muted-foreground/80 mt-2 border-t border-dashed pt-1.5 text-[11px] leading-4'>
            {failure}
          </p>
        </div>
      ))}
      <p dir='auto' className='text-muted-foreground text-start text-xs leading-5'>
        Static render, no timing. Compare any line against the same text pasted into a transcript UI
        that renders plain strings — the reordering is immediate.
      </p>
    </div>
  );
}
