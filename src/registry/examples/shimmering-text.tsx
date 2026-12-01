'use client';

import { useEffect, useState } from 'react';

import { ShimmeringText } from '@/components/ui/shimmering-text';

export const demoMeta = [
  { id: 'basic', title: 'Thinking indicator, both directions', component: 'ShimmeringTextBasic' },
  {
    id: 'phrases',
    title: 'Live processing states, three scripts',
    component: 'ShimmeringTextPhrases'
  },
  { id: 'controls', title: 'Speed, spread and color', component: 'ShimmeringTextControls' },
  { id: 'edges', title: 'Wrapping and edge cases', component: 'ShimmeringTextEdges' }
];

/**
 * The two reading directions side by side: the sweep travels left-to-right in
 * the Latin line and right-to-left in the Arabic one — always WITH the text,
 * never against it. Direction is resolved from the text itself (dir='auto'),
 * not inherited from the page: flip the frame's RTL toggle and both lines
 * keep sweeping their own way. Toggle reduced motion in your OS to see the
 * solid-text fallback.
 */
export function ShimmeringTextBasic() {
  return (
    <div className='border-border bg-card w-full max-w-xl space-y-4 rounded-xl border p-4'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          LTR — sweep follows the reading direction
        </p>
        <ShimmeringText text='Thinking — checking tonight’s availability…' className='text-sm' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>RTL — the sweep mirrors</p>
        <ShimmeringText text='نفكّر — نشوف الأماكن الخاوية الليلة…' className='text-sm' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          Mixed scripts — the first strong character decides
        </p>
        <ShimmeringText text='نبعث النتيجة لـ support@tapra.tn في ثواني…' className='text-sm' />
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Single pass (repeat=false), then solid</p>
        <ShimmeringText text='One sweep, then solid text' repeat={false} className='text-sm' />
      </div>
    </div>
  );
}

const PHRASES = [
  { text: 'Agent is thinking…', note: 'en — sweeps left to right' },
  { text: 'نفكّر في طلبك…', note: 'ar — sweeps right to left' },
  { text: 'Génération de la réponse…', note: 'fr — left to right again' }
] as const;

/**
 * The thinking indicator at work: status phrases rotating through English,
 * Arabic and French on one line. Each remount restarts the sweep — and
 * because the dead air at the start of a pass is skipped, the shine is
 * already inside the text on the first painted frame instead of leaving a
 * beat of static text. The direction flips live with the script.
 */
export function ShimmeringTextPhrases() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setIndex((current) => (current + 1) % PHRASES.length);
    }, 2600);
    return () => clearInterval(interval);
  }, []);

  const phrase = PHRASES[index];

  return (
    <div className='border-border bg-card w-full max-w-xl space-y-4 rounded-xl border p-4'>
      <div className='bg-muted/40 flex items-center justify-center rounded-lg px-4 py-8'>
        <ShimmeringText key={index} text={phrase.text} className='text-sm font-medium' />
      </div>
      <div className='flex items-center justify-between gap-2'>
        <p className='text-muted-foreground text-xs'>{phrase.note}</p>
        <div className='flex gap-1.5'>
          {PHRASES.map((value, valueIndex) => (
            <button
              key={value.text}
              type='button'
              aria-label={`Show phrase ${valueIndex + 1}`}
              aria-pressed={valueIndex === index}
              onClick={() => setIndex(valueIndex)}
              className='text-muted-foreground/30 aria-pressed:text-primary -m-1.5 flex size-6 items-center justify-center transition-colors'
            >
              <span aria-hidden='true' className='size-1.5 rounded-full bg-current' />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * Every visual parameter is a prop, live: duration sets the tempo, spread
 * the width of the light band. Narrow spreads read as a scanline — sharp,
 * mechanical; wide spreads as a wash. The accent color variant shows the
 * cosine falloff best: partial-intensity stops blend toward the base color,
 * so the band swells instead of switching.
 */
export function ShimmeringTextControls() {
  const [duration, setDuration] = useState(2);
  const [spread, setSpread] = useState(1);

  return (
    <div className='border-border bg-card w-full max-w-xl space-y-4 rounded-xl border p-4'>
      <div className='space-y-3'>
        <div>
          <p className='text-muted-foreground mb-1 text-xs'>Current settings</p>
          <ShimmeringText
            text='نستنّى في ردّ المساعد الصوتي…'
            duration={duration}
            spread={spread}
            className='text-sm'
          />
        </div>
        <div>
          <p className='text-muted-foreground mb-1 text-xs'>Accent highlight, same settings</p>
          <ShimmeringText
            text='Traitement de la requête vocale en cours…'
            duration={duration}
            spread={spread}
            shimmerColor='var(--primary)'
            className='text-sm'
          />
        </div>
      </div>
      <div className='text-muted-foreground grid gap-3 text-xs sm:grid-cols-2'>
        <label className='flex items-center gap-2'>
          Duration
          <input
            aria-label='Sweep duration'
            type='range'
            min={0.5}
            max={6}
            step={0.5}
            value={duration}
            onChange={(event) => setDuration(Number(event.target.value))}
            className='accent-primary min-w-0 flex-1'
          />
          <span dir='ltr' className='w-10 text-end tabular-nums'>
            {duration.toFixed(1)}s
          </span>
        </label>
        <label className='flex items-center gap-2'>
          Spread
          <input
            aria-label='Band width multiplier'
            type='range'
            min={0.25}
            max={3}
            step={0.25}
            value={spread}
            onChange={(event) => setSpread(Number(event.target.value))}
            className='accent-primary min-w-0 flex-1'
          />
          <span dir='ltr' className='w-10 text-end tabular-nums'>
            ×{spread.toFixed(2)}
          </span>
        </label>
      </div>
    </div>
  );
}

/**
 * Geometry edges: one wave, all lines — multi-line text wraps inside the
 * span and the shine crosses every line in the same instant, because the
 * element is a single inline-block box. Punctuation-only text is neutral in
 * both directions (and inherits the page direction — the one case where
 * passing dir explicitly matters). Single short words get a proportionally
 * narrow band, because the geometry scales with rendered width, not
 * character count.
 */
export function ShimmeringTextEdges() {
  return (
    <div className='border-border bg-card w-full max-w-xl space-y-4 rounded-xl border p-4'>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>
          Long text wrapping — one synchronized wave across all lines
        </p>
        <div className='max-w-56'>
          <ShimmeringText
            text='Je vérifie les disponibilités de ce soir, je compare les créneaux et je prépare une réponse complète pour vous…'
            duration={3}
            className='text-sm'
          />
        </div>
      </div>
      <div>
        <p className='text-muted-foreground mb-1 text-xs'>Arabic, same wrap behavior</p>
        <div className='max-w-56'>
          <ShimmeringText
            text='نشوف الحجوزات المتوفرة الليلة، نقارن الأوقات ونحضّر جواب كامل يوصلك في ثواني…'
            duration={3}
            className='text-sm'
          />
        </div>
      </div>
      <div className='flex flex-wrap items-baseline gap-x-6 gap-y-2'>
        <div>
          <p className='text-muted-foreground mb-1 text-xs'>Single word</p>
          <ShimmeringText text='صبرًا' className='text-sm' />
        </div>
        <div>
          <p className='text-muted-foreground mb-1 text-xs'>
            Neutral punctuation — dir forced LTR as escape hatch
          </p>
          <ShimmeringText text='… … …' dir='ltr' className='text-sm' />
        </div>
        <div>
          <p className='text-muted-foreground mb-1 text-xs'>Display size</p>
          <ShimmeringText text='Thinking…' duration={2.5} className='text-2xl font-semibold' />
        </div>
      </div>
    </div>
  );
}
