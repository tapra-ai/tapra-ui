'use client';

import { useEffect, useRef, useState } from 'react';

import { Response } from '@/components/ui/response';

export const demoMeta = [
  { id: 'streaming', title: 'Streaming mixed-script markdown', component: 'ResponseStreaming' },
  { id: 'static', title: 'Static markdown', component: 'ResponseStatic' }
];

const STREAM_SOURCE = `Voici un résumé de la disponibilité :

## Tables libres ce soir

- **Table A4** — 4 places, terrasse, disponible à 20h00
- **Table B2** — 4 places, intérieur, disponible à 19h30

الطاولة A4 مزيانة برشا — the terrace is quiet tonight. تحب نأكدلك الحجز?

> Note: إذا تحب تبدل الوقت, tell me and I will re-check.

1. اختار الطاولة
2. Confirm the time
3. نبعثلك confirmation message
`;

/**
 * Markdown arriving in chunks, exactly like an LLM stream: incomplete
 * tokens, half-finished list items, and a direction change mid-response.
 * Every block resolves its own direction — the Arabic paragraph right-aligns
 * itself inside an otherwise French answer, and the punctuation never jumps.
 */
export function ResponseStreaming() {
  const [length, setLength] = useState(0);
  const [playing, setPlaying] = useState(true);
  const lengthRef = useRef(0);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      lengthRef.current = Math.min(STREAM_SOURCE.length, lengthRef.current + 3);
      setLength(lengthRef.current);
      if (lengthRef.current >= STREAM_SOURCE.length) {
        setPlaying(false);
        window.clearInterval(timer);
      }
    }, 40);
    return () => window.clearInterval(timer);
  }, [playing]);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='border-border bg-card min-h-64 rounded-xl border p-4'>
        <Response className='text-sm leading-6 [&>*:first-child]:mt-0'>
          {STREAM_SOURCE.slice(0, length)}
        </Response>
      </div>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => {
            lengthRef.current = 0;
            setLength(0);
            setPlaying(true);
          }}
          className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
        >
          Replay stream
        </button>
        <span className='text-muted-foreground text-xs'>
          French, Arabic and list markdown in one stream — directions resolve per block.
        </span>
      </div>
    </div>
  );
}

/** A finished answer: static rendering of the same bidi correctness. */
export function ResponseStatic() {
  return (
    <div className='border-border bg-card w-full max-w-xl rounded-xl border p-4'>
      <Response className='text-sm leading-6'>
        {`الحجز متاعك مؤكد ✅

| Detail | Value |
| --- | --- |
| Table | A4 — terrasse |
| الوقت | 20h00 |
| People | 4 |

See you tonight — **إلقاء خير!**`}
      </Response>
    </div>
  );
}
