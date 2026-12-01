'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { Response } from '@/components/ui/response';

export const demoMeta = [
  { id: 'streaming', title: 'A mixed-script answer, streaming', component: 'ResponseStreaming' },
  { id: 'static', title: 'A finished answer', component: 'ResponseStatic' },
  { id: 'edge', title: 'Nesting, overflow and stress cases', component: 'ResponseEdgeCases' }
];

const STREAM_SOURCE = `Voici ce que j'ai trouvé pour ce soir :

## Tables disponibles

- **A4** — terrasse, 4 places, libre à 20h00
- **B2** — intérieur, 2 places, libre à 19h30

الطاولة A4 مزيانة برشا الليلة — the terrace is quiet after 19h. تحب نأكدلك الحجز?

> Astuce : إذا تحب تبدل الوقت، قولّي ونعاود نتفقد \`availability\` مرة أخرى.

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
 * Markdown arriving in chunks, exactly like an LLM stream: incomplete
 * tokens, a half-finished fence, a table growing row by row — and three
 * scripts in one answer. Two props are passed (isAnimating, caret), because
 * they mirror state only the caller owns — "tokens are still arriving".
 * Everything else is unprop'd Response behavior:
 *
 * - Each block resolves its own direction: the Arabic paragraph right-aligns
 *   inside an otherwise French answer; the الوقت cell goes RTL inside an
 *   LTR table; punctuation never jumps to the wrong edge.
 * - `isAnimating` lights the caret at the stream head and freezes the copy
 *   controls until the answer completes — copy never captures a half table.
 * - The code block stays physically LTR even inside the RTL preview toggle:
 *   code is physical content, prose is logical. Flip the frame's RTL switch
 *   and watch what moves (prose) versus what doesn't (the fence).
 */
/**
 * The stream simulation and the render engine are deliberately decoupled:
 * characters are produced on the original ~3-per-28ms cadence into a REF
 * (the network simulation), while rendering is driven by one rAF loop that
 * commits state at most once per animation frame — and only when characters
 * actually arrived since the last frame.
 *
 * Why this shape, measured on this page: React-commit-per-setInterval-tick
 * scheduled at most one rAF callback per commit (through streamdown's own
 * scroll-follow effect), so the compositor never beat faster than the
 * commit cadence — 12-13fps sustained on the unthrottled baseline with the
 * main thread 94% IDLE. The stream was never CPU-starved; it was frame-
 * starved by its own scheduling. rAF-paced reveal fixes both ends at once:
 * every animation frame carries a real content change (the text genuinely
 * grows — this is content growth, not animation chrome, so the registry's
 * no-render-per-frame contract does not apply), smoothness is exactly
 * display-vsync, and React never renders faster than frames can paint. When
 * the stream completes the loop stops entirely — a finished demo is a
 * parked demo.
 *
 * The caret, the half-finished fence, the provisional links: unchanged —
 * markdown still re-parses per commit, but streamdown memoizes completed
 * blocks, so per-frame cost is bounded by the trailing open block only.
 */
// Chunked on code points, never raw UTF-16 indices: slicing through a
// surrogate pair would corrupt emoji and Arabic presentation forms mid-stream.
const STREAM_POINTS = Array.from(STREAM_SOURCE);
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
    <div className='w-full max-w-xl space-y-3'>
      <div
        ref={scrollRef}
        className='border-border bg-card h-72 overflow-y-auto rounded-xl border p-4'
      >
        <Response isAnimating={streaming} caret='block' className='text-sm'>
          {content}
        </Response>
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={start}
          className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
        >
          Replay stream
        </button>
        <span className='text-muted-foreground text-xs'>
          {streaming
            ? 'Streaming — watch the caret, the half-built fence, the dashed provisional links.'
            : 'Done — copy controls just woke up. Hover the code block or the table; the TypeScript is really highlighted (shiki, line numbers on).'}
        </span>
      </div>
    </div>
  );
}

/** A finished answer: the same bidi correctness at rest, no streaming props. */
export function ResponseStatic() {
  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card rounded-xl border p-4'>
        <Response className='text-sm'>
          {`الحجز متاعك مؤكد ✅

1. اختار الطاولة
2. Confirm the time — نبعثلك message
3. تلقى confirmation على الهاتف

| Détail | Valeur |
| --- | --- |
| Table | A4 — terrasse |
| الوقت | 20h00 |
| Personnes | 4 |

See you tonight — **نلقاوكم الليلة!**`}
        </Response>
      </div>
      <p className='text-muted-foreground text-xs'>
        The ordered list markers flip to the correct side per item, and numbers inside Arabic
        sentences keep their own order — no props involved.
      </p>
    </div>
  );
}

/**
 * The stress panel, static so every edge is inspectable at once:
 *
 * - Three levels of nesting with a direction change per level — watch the
 *   markers and indents follow each item's own direction.
 * - A URL with no break opportunities: it wraps anywhere rather than
 *   widening the surface.
 * - A wide table: horizontal scroll inside its own shell, sticky header.
 * - Inline code inside Arabic prose, a task list, an hr, a heading that
 *   starts Arabic — each resolving without a single prop.
 */
export function ResponseEdgeCases() {
  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card max-h-96 overflow-y-auto rounded-xl border p-4'>
        <Response className='text-sm'>
          {`### خطة الترحيل — migration plan

1. Prepare the export
   - Verify \`user_count\` in the legacy system
   - حضّر قائمة المستخدمين
     - الصف الأول: admins
     - Second row: everyone else
2. نفذ الترحيل
   - شغل السكريبت
   - Run the post-checks

- [x] Backup completed — النسخة محفوظة
- [ ] DNS cutover

---

Unbreakable URL: https://analytics.example.com/reports/super-long-path/segment-without-any-break-opportunity-0123456789abcdef?query=unbroken

> ملاحظة مهمة: الترحيل ياخو حوالي **20 دقيقة**. The window closes at midnight — don't start after 23h30.

| Service | Rows | Size | Status | Owner | Window |
| --- | --- | --- | --- | --- | --- |
| users | 12,400 | 1.2 GB | ready | Amine | 22h–23h |
| الرسائل | 98,210 | 4.8 GB | ready | Amine | 22h–23h |
| voice_notes | 3,150 | 310 MB | waiting | Sana | 23h–00h |
| sessions | 44,002 | 900 MB | ready | Yassine | 22h–23h |`}
        </Response>
      </div>
      <p className='text-muted-foreground text-xs'>
        Try the frame's RTL toggle: prose flips, the table scrolls, and nothing overflows.
      </p>
    </div>
  );
}
