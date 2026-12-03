'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Response } from '@/components/ui/response';

export const demoMeta = [
  { id: 'canonical', title: 'One complete answer', component: 'ResponseCanonical' },
  { id: 'streaming', title: 'The same answer, arriving', component: 'ResponseStreaming' },
  { id: 'vocabulary', title: 'The full markdown vocabulary', component: 'ResponseVocabulary' },
  { id: 'rtl-document', title: 'An RTL document, nested', component: 'ResponseRtlDocument' }
];

/* Instrument-grade micro label: the docs' caption voice — mono, uppercase,
   tracked — for the state readouts a demo needs. dir auto because Arabic
   copy must still shape correctly in the same slot. */
function MicroLabel({ children }: { children: ReactNode }) {
  return (
    <span
      dir='auto'
      className='text-muted-foreground shrink-0 font-mono text-[10px] font-medium tracking-[0.14em] whitespace-nowrap uppercase select-none'
    >
      {children}
    </span>
  );
}

/* ————————————————————————————————————————————————————————————————
 * The canonical answer. One real response to one real question — the
 * restaurant thread this library's demos share — exercising the everyday
 * markdown vocabulary in one composition: a heading, strong runs, a
 * mixed-script paragraph, a list, a quote with inline code, a link,
 * a fence and a table. At rest: nothing streams, nothing blinks, this
 * is what typography does when it has nothing to prove.
 * ———————————————————————————————————————————————————————————————— */
const ANSWER = `Voici ce que j'ai trouvé pour ce soir :

## Tables disponibles

- **A4** — terrasse, 4 places, libre à 20h00
- **B2** — intérieur, 2 places, libre à 19h30

الطاولة A4 مزيانة برشا الليلة — the terrace is quiet after 19h. تحب نأكدلك الحجز?

> Astuce : si vous voulez changer l'heure, je revérifie \`availability\` — الحجز يتبدل بسهولة.

Le menu du soir est en ligne : [carte du restaurant](https://example.com/menu).

Pour vérifier vous-même :

\`\`\`ts
const table = await tapra.tables.find({ seats: 4, time: '20:00' })
console.log(table.terrace) // true
\`\`\`

| Détail | Valeur |
| --- | --- |
| Table | A4 — terrasse |
| الوقت | 20h00 |
| Personnes | 4 |
`;

/**
 * The canonical thing, perfectly framed: a finished answer, no streaming
 * props, no stress. Everything you see is unprop'd behavior —
 *
 * - prose blocks cap at the 68ch reading measure; the table and the fence
 *   use the surface's full width, because they scroll rather than wrap;
 * - the Arabic paragraph right-aligns inside a French answer, and its
 *   trailing punctuation never teleports;
 * - hover the fence or the table: the copy controls surface. Click copy and
 *   watch the confirmation arrive rather than swap.
 */
export function ResponseCanonical() {
  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='border-border bg-card rounded-xl border px-6 py-5'>
        <Response className='text-sm'>{ANSWER}</Response>
      </div>
      <div className='flex items-center gap-3'>
        <MicroLabel>At rest</MicroLabel>
        <span className='text-muted-foreground text-xs'>
          Hover the code block or the table — controls surface on intent, never before.
        </span>
      </div>
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * The streaming simulation. Deliberately decoupled engine: characters are
 * produced on a wall-clock cadence into a REF (the network simulation),
 * while rendering is driven by one rAF loop that commits state at most once
 * per animation frame — and only when characters actually arrived since the
 * last frame.
 *
 * Why this shape, measured on this page: React-commit-per-setInterval-tick
 * scheduled at most one rAF callback per commit, so the compositor never
 * beat faster than the commit cadence — 12-13fps sustained on the
 * unthrottled baseline with the main thread 94% IDLE. The stream was never
 * CPU-starved; it was frame-starved by its own scheduling. rAF-paced reveal
 * fixes both ends at once: every animation frame carries a real content
 * change (the text genuinely grows — this is content growth, not animation
 * chrome, so the registry's no-render-per-frame contract does not apply),
 * smoothness is exactly display-vsync, and React never renders faster than
 * frames can paint. When the stream completes the loop stops entirely — a
 * finished demo is a parked demo.
 *
 * No word cascade: streamdown's `animated` prop is deliberately NOT passed.
 * Arrival information is already carried by the text growing and the caret
 * holding the write head — a per-word fade layered over that is noise, and
 * reduced-motion users would lose nothing either way, which is the proof it
 * carried nothing.
 * ———————————————————————————————————————————————————————————————— */

// Chunked on code points, never raw UTF-16 indices: slicing through a
// surrogate pair would corrupt emoji and Arabic presentation forms mid-stream.
const STREAM_POINTS = Array.from(ANSWER);
const STREAM_TOTAL = STREAM_POINTS.length;
const STREAM_MS_PER_CHAR = 28 / 3;

export function ResponseStreaming() {
  const [length, setLength] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  /** Characters produced by the simulated network — state trails behind. */
  const producedRef = useRef(0);
  const lastTickRef = useRef(0);
  const rafRef = useRef(0);

  const stopLoop = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }, []);

  const start = useCallback(() => {
    stopLoop();
    producedRef.current = 0;
    lastTickRef.current = 0;
    setLength(0);

    const pump = (now: number) => {
      // Produce characters at the original pace against wall-clock time, so
      // a dropped frame or a backgrounded tab never slows the stream — the
      // elapsed budget is owed, not per-frame fixed.
      if (lastTickRef.current === 0) lastTickRef.current = now;
      const owed = Math.floor((now - lastTickRef.current) / STREAM_MS_PER_CHAR);
      if (owed > 0) {
        lastTickRef.current += owed * STREAM_MS_PER_CHAR;
        producedRef.current = Math.min(STREAM_TOTAL, producedRef.current + owed);
      }
      // Commit at most once per frame, only on growth. The one-place state
      // write: every render of the demo comes through here.
      setLength((current) => (current === producedRef.current ? current : producedRef.current));
      if (producedRef.current >= STREAM_TOTAL) {
        rafRef.current = 0;
        return;
      }
      rafRef.current = requestAnimationFrame(pump);
    };
    rafRef.current = requestAnimationFrame(pump);
  }, [stopLoop]);

  useEffect(() => {
    start();
    return stopLoop;
  }, [start, stopLoop]);

  // Follow the stream — the frame is fixed-height so the demo doesn't shove
  // the page down as the answer grows.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [length]);

  const content = STREAM_POINTS.slice(0, length).join('');
  const streaming = length < STREAM_TOTAL;

  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div
        ref={scrollRef}
        className='border-border bg-card h-80 overflow-y-auto rounded-xl border px-5 py-4'
      >
        <Response isAnimating={streaming} caret='block' className='text-sm'>
          {content}
        </Response>
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={start}
          className='border-border bg-card text-foreground hover:bg-muted focus-visible:ring-ring/60 inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-100 ease-out focus-visible:ring-2 focus-visible:outline-none active:scale-[0.97]'
        >
          Replay stream
        </button>
        <MicroLabel>{streaming ? 'Streaming' : 'Complete'}</MicroLabel>
        <span className='text-muted-foreground min-w-0 text-xs'>
          {streaming
            ? 'The caret holds the write head — the fence and the link stay provisional until they close.'
            : 'Copy controls woke up. The caret is gone: a finished stream leaves no residue.'}
        </span>
      </div>
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * The vocabulary proof: every markdown element the surface composes, in
 * one document, static so each piece is inspectable at once.
 * ———————————————————————————————————————————————————————————————— */
const VOCABULARY = `# Migration runbook

Lead paragraph with *emphasis*, **strong text**, and a [deep link](https://example.com/runbooks/migration) — enough words to wrap across the measure cap and prove the line length holds inside a wide surface, because a paragraph that runs to the edge of a dashboard is a paragraph nobody reads.

## Heading level two

### Heading level three

#### Heading level four

1. First step of the plan
2. Second step with \`inline code\`
   - A nested note one level down
   - Another note, with **weight**
3. Third step

- Unordered item
- Task state follows:
- [x] Export verified — النسخة محفوظة
- [ ] DNS cutover pending

> A blockquote reads as a quote through rail, tone and indent — never italic, because synthesized oblique Arabic is a legibility regression, and this surface carries Arabic half the time.

---

\`\`\`bash
# apply the migration, then verify row counts
tapra migrate --source legacy --target v2 \\
  --window 22:00-23:00 --verify
\`\`\`

| Service | Rows | Size | Status | Window |
| --- | --- | --- | --- | --- |
| users | 12,400 | 1.2 GB | ready | 22h–23h |
| messages | 98,210 | 4.8 GB | ready | 22h–23h |
| voice_notes | 3,150 | 310 MB | waiting | 23h–00h |

An unbreakable URL wraps anywhere rather than widening the surface: https://analytics.example.com/reports/segment-without-any-break-opportunity-0123456789abcdef?query=unbroken
`;

/** The full vocabulary, one document. The heading scale is compact by
    design — an answer is not an article — and the horizontal rule is a
    single hairline: structure, not decoration. */
export function ResponseVocabulary() {
  return (
    <div className='w-full max-w-2xl space-y-3'>
      <div className='border-border bg-card max-h-96 overflow-y-auto rounded-xl border px-6 py-5'>
        <Response className='text-sm'>{VOCABULARY}</Response>
      </div>
      <div className='flex items-center gap-3'>
        <MicroLabel>Vocabulary</MicroLabel>
        <span className='text-muted-foreground text-xs'>
          Headings, lists, tasks, quote, rule, fence, table, links — one composition, one rhythm.
        </span>
      </div>
    </div>
  );
}

/* ————————————————————————————————————————————————————————————————
 * The RTL document. Markdown in RTL is the hard case this component exists
 * for: the document direction is RTL from the shell down, lists nest across
 * scripts, and depth must read as hierarchy — not as items zigzagging
 * between margins. A nested sub-list inherits the direction of the item it
 * hangs from, so حضّر's children form one coherent RTL subtree even when
 * one of them is pure Latin.
 * ———————————————————————————————————————————————————————————————— */
const RTL_DOCUMENT = `### خطة الترحيل

1. حضّر التصدير
   - Verify \`user_count\` in the legacy system
   - راجع قائمة المستخدمين
     - الصف الأول: الإدارة
     - البقية في الصف الثاني
2. نفّذ الترحيل
   - شغّل السكريبت
   - أعد الفحص

- [x] النسخة الاحتياطية محفوظة
- [ ] تحويل الـ DNS

\`\`\`bash
tapra migrate --verify --window 22:00-23:00
\`\`\`

> ملاحظة: الترحيل يأخذ حوالي **20 دقيقة** — لا تبدأ بعد 23h30.

| الخدمة | الصفوف | الحجم |
| --- | --- | --- |
| المستخدمون | 12,400 | 1.2 GB |
| الرسائل | 98,210 | 4.8 GB |

الخطوة الأخيرة: تأكد أن \`rollback\` جاهز قبل ما تكمل.
`;

/** An RTL document rendered natively: the shell is dir=rtl (what a Tunisian
    product actually ships), every block resolves itself inside it, ordered
    markers keep their universal "1." shape on the right side, and the fence
    stays physically LTR — code is physical content in every document. */
export function ResponseRtlDocument() {
  return (
    /* The RTL shell wraps the CARD only: dir flips the document the response
       lives in, never the demo's own caption row, which is docs chrome and
       keeps the page direction. */
    <div className='w-full max-w-2xl space-y-3'>
      <div
        dir='rtl'
        className='border-border bg-card max-h-96 overflow-y-auto rounded-xl border px-6 py-5'
      >
        <Response className='text-sm'>{RTL_DOCUMENT}</Response>
      </div>
      <div className='flex items-center gap-3'>
        <MicroLabel>RTL native</MicroLabel>
        <span className='text-muted-foreground text-xs'>
          The shell is dir=rtl. Nested items inherit their parent's direction — depth is hierarchy,
          never zigzag. The fence stays LTR: code is physical content.
        </span>
      </div>
    </div>
  );
}
