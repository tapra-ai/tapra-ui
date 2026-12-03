'use client';

import { useEffect, useState, type ReactNode } from 'react';

import { ShimmeringText } from '@/components/ui/shimmering-text';

export const demoMeta = [
  { id: 'canonical', title: 'The thinking line, three scripts', component: 'ShimmeringTextCanonical' },
  { id: 'type-scale', title: 'The type scale', component: 'ShimmeringTextTypeScale' },
  { id: 'multiline', title: 'One light front across wrapped lines', component: 'ShimmeringTextMultiLine' },
  { id: 'rtl', title: 'Direction follows the text, not the page', component: 'ShimmeringTextRtl' },
  { id: 'integration', title: 'Inside a live thinking state', component: 'ShimmeringTextIntegration' },
  { id: 'playground', title: 'Duration, spread and color', component: 'ShimmeringTextPlayground' }
];

/* Instrument-grade caption: mono, uppercase, tracked — vitals, never prose.
   Numbers are physical (dir=ltr, tabular figures). dir=auto because the one
   caption carrying Arabic must still shape correctly. */
function Caption({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      dir='auto'
      className={`text-muted-foreground block font-mono text-[10px] font-medium tracking-[0.08em] uppercase tabular-nums select-none ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * The canonical thing, perfectly framed: one thinking line per script, at
 * the size it ships at, nothing else on stage. Three facts to read in it:
 *
 * - The wave follows contrast, and contrast inverts with the theme. In
 *   light mode full ink travels through the muted text — the letters being
 *   set, committed, in reading order. Flip the frame to dark and the same
 *   token pairing inverts: the paper-white foreground becomes light passing
 *   over the text. Matte ink has no specular surface — a white lift in
 *   light mode reads as erasure — so the wave always takes the direction
 *   with contrast in it.
 * - The rhythm breathes. The lobe spends 30% of every pass fully outside
 *   the text, so the line alternates wave — rest — wave instead of scanning
 *   continuously. Speed is constant because light is constant; the softness
 *   lives in the intensity curve, not in the velocity.
 * - Direction follows the text: the Arabic line sweeps right-to-left, the
 *   Latin lines left-to-right, in the same frame, because dir='auto' reads
 *   each line's own first strong character.
 *
 * Toggle reduced motion in your OS: the lines fall to flat muted ink — the
 * same color the sweep rests in — because uncommitted ink is what carries
 * "in progress" without motion, and every frozen-light alternative reads
 * as a rendering artifact.
 */
export function ShimmeringTextCanonical() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-10 px-2 py-10'>
      <div className='space-y-2'>
        <Caption>en · 2.4s period · ltr sweep</Caption>
        <ShimmeringText text='Thinking — checking tonight’s availability…' className='text-sm' />
      </div>
      <div className='space-y-2' dir='rtl'>
        <Caption>ar · same physics · rtl sweep</Caption>
        <ShimmeringText text='نفكّر — نشوف الأماكن الخاوية الليلة…' className='text-sm' />
      </div>
      <div className='space-y-2'>
        <Caption>fr · same physics</Caption>
        <ShimmeringText text='Génération de la réponse…' className='text-sm' />
      </div>
    </div>
  );
}

/**
 * Geometry is proportional: the band scales with the text's rendered width,
 * never its character count or its font size — so the same sheen that reads
 * as a passing light at caption size reads as a wash over a display heading.
 * Tracking, weight and size are inherited type: the shimmer never touches
 * the letterforms, only the light falling on them.
 */
export function ShimmeringTextTypeScale() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-10 px-2 py-10'>
      <div className='space-y-2'>
        <Caption>xs · 12px</Caption>
        <ShimmeringText text='Assembling the transcript…' className='text-xs' />
      </div>
      <div className='space-y-2'>
        <Caption>base · 16px · medium</Caption>
        <ShimmeringText text='Assembling the transcript…' className='text-base font-medium' />
      </div>
      <div className='space-y-2'>
        <Caption>2xl · display · semibold</Caption>
        <ShimmeringText text='Thinking…' duration={2.8} className='text-2xl font-semibold tracking-tight' />
      </div>
      <div className='space-y-2' dir='rtl'>
        <Caption>arabic display · joining intact</Caption>
        <ShimmeringText text='نفكّر…' duration={2.8} className='text-2xl font-semibold' />
      </div>
    </div>
  );
}

/**
 * One element, one surface, one light. The span is a single inline-block
 * box, so wrapped text is crossed by the SAME wavefront on every line in
 * the same instant — light passing over a surface the agent is reading,
 * not a stack of independent per-line scans. A diagonal or staggered
 * cascade would lie about what the light is. Arabic wraps identically —
 * and because the gradient never fragments the text into per-character
 * spans, the joining and diacritics stay typographically perfect at every
 * frame of the sweep.
 */
export function ShimmeringTextMultiLine() {
  return (
    <div className='grid w-full max-w-xl gap-x-12 gap-y-10 px-2 py-10 sm:grid-cols-2'>
      {/* Parallel columns: both wraps visible in the same glance, each at
          its own natural alignment — French to the left, Arabic to the
          right inside its column. */}
      <div className='space-y-2'>
        <Caption>en · constrained · 3 lines</Caption>
        <div className='max-w-52'>
          <ShimmeringText
            text='Je vérifie les disponibilités de ce soir, je compare les créneaux et je prépare une réponse complète…'
            duration={3}
            className='text-sm'
          />
        </div>
      </div>
      <div className='space-y-2' dir='rtl'>
        <Caption>ar · same geometry · joining intact</Caption>
        <div className='max-w-52'>
          {/* delay staggers the second column off the first one's phase —
              two independent texts should not sweep in lockstep like one
              machine. */}
          <ShimmeringText
            text='نشوف الحجوزات المتوفرة الليلة، نقارن الأوقات ونحضّر جواب كامل يوصلك في ثواني…'
            duration={3}
            delay={0.4}
            className='text-sm'
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Direction is resolved per text, per element — never inherited from page
 * chrome. Flip this frame's RTL toggle: every line here keeps sweeping its
 * own way, because dir='auto' reads the first strong character of the text
 * itself. The mixed line is the proof that matters: Arabic-dominant Derja
 * with an embedded Latin address sweeps right-to-left as one text, the
 * email glued correctly inside it. Neutral-only text (pure punctuation)
 * has no strong character — that is the one case where passing dir
 * explicitly is the honest escape hatch.
 */
export function ShimmeringTextRtl() {
  return (
    <div className='flex w-full max-w-xl flex-col gap-10 px-2 py-10'>
      <div className='space-y-2'>
        <Caption>mixed derja + latin · arabic-dominant · rtl sweep</Caption>
        <ShimmeringText text='نبعث النتيجة لـ support@tapra.tn في ثواني…' className='text-sm' />
      </div>
      <div className='space-y-2'>
        <Caption>latin inside an rtl page · still sweeps ltr</Caption>
        <div dir='rtl'>
          <ShimmeringText text='Confirming your booking now…' className='text-sm' />
        </div>
      </div>
      <div className='space-y-2'>
        <Caption>neutral punctuation · dir forced as escape hatch</Caption>
        <ShimmeringText text='… … …' dir='ltr' className='text-sm' />
      </div>
    </div>
  );
}

/**
 * The indicator at work. A minimal conversation scene: the user asks, the
 * agent thinks (the shimmer — already lit on its first painted frame
 * because the dead air is skipped), the answer lands as committed ink.
 * Watch the phase change: the thinking line does not fade or slide away,
 * it is REPLACED — a thinking indicator that lingers after the answer is a
 * lie, so the swap is instant. The instrument readout is the phase clock.
 */
export function ShimmeringTextIntegration() {
  const [phase, setPhase] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  /* Phases: 0 = user just asked (thinking), 1 = answer landed, 2 = idle
     beat before the loop restarts. The thinking phase is deliberately the
     longest — it is the subject. */
  useEffect(() => {
    const lengths = [3600, 2400, 1200];
    let alive = true;
    let timeout: ReturnType<typeof setTimeout>;
    const start = Date.now();
    const tick = setInterval(() => {
      if (alive) setElapsed(Date.now() - start);
    }, 100);
    timeout = setTimeout(function advance() {
      if (!alive) return;
      setPhase((current) => {
        const next = (current + 1) % lengths.length;
        return next;
      });
    }, lengths[phase]);
    return () => {
      alive = false;
      clearTimeout(timeout);
      clearInterval(tick);
    };
  }, [phase]);

  const thinking = phase === 0;

  return (
    <div className='flex w-full max-w-xl flex-col px-2 py-10'>
      {/* The user's ask — committed ink, static, quiet. dir=rtl on the row
          because Arabic copy composes right-aligned in a native scene. */}
      <div className='space-y-2' dir='rtl'>
        <Caption>user · committed</Caption>
        <p className='text-foreground text-sm'>شنوة الأوقات الخاوية الليلة؟</p>
      </div>

      {/* The agent region. Fixed height: the thinking line and the answer
          occupy the same slot, so the swap never moves the layout — only
          the ink changes state. */}
      <div className='mt-8 space-y-2' dir='rtl'>
        <Caption>{thinking ? 'agent · in progress' : 'agent · committed'}</Caption>
        <div className='min-h-10'>
          {thinking ? (
            <ShimmeringText
              text='نقارن الحجوزات ونحضّر الجواب…'
              className='text-sm'
            />
          ) : (
            <p className='text-foreground text-sm'>
              الليلة خاوي 20:00 و21:30 — نحجزلك واحدة منهم؟
            </p>
          )}
        </div>
        <div className='flex items-center gap-3 pt-1' dir='ltr'>
          <Caption>
            phase {phase} · <span dir='ltr'>{(elapsed / 1000).toFixed(1)}s</span>
          </Caption>
          <span className='text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase select-none'>
            {thinking ? 'shimmering' : 'solid'}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * The compact mosaic-tile variant (not a page demo): one line cycling
 * through English, Arabic and French thinking phrases. Each remount
 * restarts the sweep lit — the dead-air skip means the first painted frame
 * already carries the wave — and the direction flips live with the script.
 */
const MOSAIC_PHRASES = [
  'Agent is thinking…',
  'نفكّر في طلبك…',
  'Génération de la réponse…'
] as const;

export function ShimmeringTextPhrases() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setIndex((current) => (current + 1) % MOSAIC_PHRASES.length);
    }, 3000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className='flex w-full items-center justify-center px-4 py-6'>
      <ShimmeringText key={index} text={MOSAIC_PHRASES[index]} className='text-sm font-medium' />
    </div>
  );
}

/**
 * Every visual parameter is a prop, live. Duration sets the period of the
 * full cycle — sweep plus rest — so slower values stretch the breathing
 * pause as well as the crossing. Spread scales the lobe: narrow reads as a
 * scanline (sharp, mechanical), wide as a wash. An explicit shimmer color
 * overrides the foreground default — the accent variant keeps the cosine
 * falloff, so partial stops blend toward the base and the band still
 * swells instead of switching. Extremes are for inspection, not shipping:
 * sub-second periods read as alarm, x3 spread reads as fog.
 */
export function ShimmeringTextPlayground() {
  const [duration, setDuration] = useState(2.4);
  const [spread, setSpread] = useState(1);
  const [repeat, setRepeat] = useState(true);

  return (
    <div className='flex w-full max-w-xl flex-col gap-10 px-2 py-10'>
      <div className='space-y-2' dir='rtl'>
        <Caption>default wave · live settings</Caption>
        <ShimmeringText
          key={`${duration}-${spread}-${repeat}`}
          text='نستنّى في ردّ المساعد الصوتي…'
          duration={duration}
          spread={spread}
          repeat={repeat}
          className='text-sm'
        />
      </div>
      <div className='space-y-2'>
        <Caption>accent override · same settings</Caption>
        <ShimmeringText
          key={`accent-${duration}-${spread}-${repeat}`}
          text='Traitement de la requête vocale en cours…'
          duration={duration}
          spread={spread}
          repeat={repeat}
          shimmerColor='var(--primary)'
          className='text-sm'
        />
      </div>
      <div className='grid gap-4 pt-2 text-xs sm:grid-cols-2'>
        <label className='flex items-center gap-3'>
          <Caption className='w-16 flex-none'>period</Caption>
          <input
            aria-label='Sweep duration'
            type='range'
            min={0.8}
            max={5}
            step={0.2}
            value={duration}
            onChange={(event) => setDuration(Number(event.target.value))}
            className='accent-primary min-w-0 flex-1'
          />
          <span dir='ltr' className='text-muted-foreground w-11 text-end font-mono tabular-nums'>
            {duration.toFixed(1)}s
          </span>
        </label>
        <label className='flex items-center gap-3'>
          <Caption className='w-16 flex-none'>spread</Caption>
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
          <span dir='ltr' className='text-muted-foreground w-11 text-end font-mono tabular-nums'>
            ×{spread.toFixed(2)}
          </span>
        </label>
        <label className='flex items-center gap-3'>
          <Caption className='w-16 flex-none'>repeat</Caption>
          <button
            type='button'
            role='switch'
            aria-checked={repeat}
            aria-label='Repeat the sweep'
            onClick={() => setRepeat((current) => !current)}
            className='border-border bg-muted relative h-5 w-9 rounded-full border transition-colors duration-150 aria-checked:bg-primary'
          >
            <span
              aria-hidden='true'
              className={`bg-background absolute top-0.5 start-0.5 size-3.5 rounded-full shadow-sm transition-transform duration-150 ${repeat ? 'translate-x-4 rtl:-translate-x-4' : ''}`}
            />
          </button>
          <span className='text-muted-foreground font-mono tabular-nums'>{repeat ? 'loop' : 'once'}</span>
        </label>
      </div>
    </div>
  );
}
