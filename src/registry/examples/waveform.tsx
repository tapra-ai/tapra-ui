'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';

import { Waveform } from '@/components/ui/waveform';
import { clamp01, clampValue, formatClock, formatClockPrecise, seededRandom } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'basic', title: 'Basic usage', component: 'WaveformBasic' },
  { id: 'interactive', title: 'Seek instrument', component: 'WaveformInteractive' },
  { id: 'playback', title: 'Playback wipe', component: 'WaveformPlayback' },
  { id: 'sizes', title: 'Sizes', component: 'WaveformSizes' },
  { id: 'theming', title: 'Themed instances', component: 'WaveformTheming' },
  { id: 'geometry', title: 'Geometry', component: 'WaveformGeometry' },
  { id: 'data-shapes', title: 'Data shapes', component: 'WaveformDataShapes' },
  { id: 'rtl', title: 'RTL composition', component: 'WaveformRtl' }
];

/* ------------------------------------------------------------------------ */
/*  Demo data: the speech model                                               */
/*                                                                            */
/*  Speech is not noise. It is phrased: breath groups with quiet gaps         */
/*  between them, syllable bursts inside each phrase, a noise floor that      */
/*  never quite reaches zero. A flat-uniform random envelope reads as a       */
/*  machine; this model composes the hierarchy a recording actually has —     */
/*  phrases first (random lengths, random loudness, tapered ends), then       */
/*  syllables inside them (stochastic onsets, exponential decay), then a      */
/*  fine per-sample texture. Deterministic per seed: same seed, same take.    */
/* ------------------------------------------------------------------------ */

function speechPeaks(seed: number, count: number): number[] {
  const random = seededRandom(seed);
  // Phrase layout, planned before the samples: the unit is relative, so the
  // speech reads at the same density whether the array is 90 or 640 long.
  const unit = count / 220;
  const phrases: Array<{ start: number; end: number; loud: number }> = [];
  let cursor = Math.floor((3 + random() * 8) * unit);
  while (cursor < count - 4 * unit) {
    const length = Math.floor((30 + random() * 50) * unit);
    const start = cursor;
    const end = Math.min(count, start + length);
    phrases.push({ start, end, loud: 0.55 + random() * 0.45 });
    // Two tiers of pause: most gaps are breaths inside one utterance
    // (short), a few are sentence ends (long) — a single uniform pause
    // distribution reads as evenly-fenced phrases, and nothing in speech
    // is evenly anything.
    const gap = random() < 0.72 ? 3 + random() * 6 : 9 + random() * 12;
    cursor = end + Math.floor(gap * unit);
  }
  const out: number[] = Array.from({ length: count }, () => 0);
  // Syllable bursts inside phrases: energy jumps at stochastic onsets and
  // decays exponentially between them — consonants over vowels. Onset rate
  // and decay are scale-corrected through the unit: a syllable is a span of
  // time, not a count of samples, so dense arrays get proportionally slower
  // decay instead of faster syllables.
  let energy = 0;
  let emphasis = 1;
  const scale = 1 / Math.max(0.5, unit);
  const onsetRate = 1 - Math.pow(0.9, scale);
  const decay = Math.pow(0.955, scale);
  for (let index = 0; index < count; index += 1) {
    const phrase = phrases.find((p) => index >= p.start && index < p.end);
    // The noise floor is tape hiss, not tick noise: mostly true zero with
    // scattered specks and the rare click — a uniform row of minimum-height
    // bars reads as a machine fence, and real silence is not metronomic.
    const roll = random();
    const floor = roll < 0.62 ? 0 : roll < 0.93 ? random() * 0.22 : 0.2 + random() * 0.25;
    if (!phrase) {
      energy = 0;
      out[index] = floor;
      continue;
    }
    if (random() < onsetRate) {
      energy = 0.3 + random() * 0.48;
      // Every few syllables one carries stress — the accent of the phrase.
      emphasis = random() < 0.3 ? 1.15 + random() * 0.25 : 1;
    }
    energy *= decay;
    // Phrase contour: onset over the first few samples, a long sustain,
    // breath trailing off across the last quarter — phrases swell and
    // dissolve instead of switching on and off.
    const progress = (index - phrase.start) / Math.max(1, phrase.end - phrase.start);
    const contour =
      Math.min(1, progress * 7) *
      (1 - progress * 0.35) *
      (1 - Math.max(0, progress - 0.72) * 2.1);
    // Fine texture: samples within a syllable are never one level — but the
    // bed of the phrase is continuous, so decayed syllables never chop
    // into isolated spikes.
    const texture = 0.86 + random() * 0.28;
    const bed = 0.13 * contour * phrase.loud;
    out[index] = clamp01(floor + bed + energy * contour * phrase.loud * emphasis * texture);
  }
  return out;
}

/**
 * Smooth synthetic envelope for the sparse-upsample row: a few overlapping
 * bumps, the shape index-mapping demos use to prove interpolation has no
 * steps. Not speech — speech at 12 samples is silence plus two spikes.
 */
function smoothPeaks(seed: number, count: number): number[] {
  const random = seededRandom(seed);
  const bumps = Array.from({ length: 3 }, () => ({
    center: 0.15 + random() * 0.7,
    width: 0.1 + random() * 0.14,
    height: 0.3 + random() * 0.65
  }));
  return Array.from({ length: count }, (_, index) => {
    const x = index / Math.max(1, count - 1);
    let value = 0.05;
    for (const bump of bumps) {
      const distance = (x - bump.center) / bump.width;
      value += bump.height * Math.exp(-distance * distance * 1.6);
    }
    return clamp01(value);
  });
}

/* Instrument-grade caption: mono, uppercase, tracked — the component's vitals,
   never prose. Numbers are physical: dir=ltr, tabular figures. */
function Caption({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span
      dir='ltr'
      className={`text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase tabular-nums ${className}`}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/*  Canonical                                                                 */
/* ------------------------------------------------------------------------ */

/**
 * The canonical thing, perfectly framed: one waveform at the size it ships
 * at, speech-shaped peaks, the power-on sweep. Nothing to press — the
 * instrument simply reads.
 */
export function WaveformBasic() {
  const peaks = useMemo(() => speechPeaks(7, 200), []);
  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <div className='text-foreground'>
        <Waveform data={peaks} height={88} barRadius={0} animateEntrance />
      </div>
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>voice note · {formatClock(44)}</Caption>
        <Caption>{peaks.length} peaks</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Seek instrument                                                           */
/* ------------------------------------------------------------------------ */

/**
 * The interactive surface in isolation: no playback machinery, just the
 * seek instrument. Press a bar — the commit lands on pointerdown, the
 * lane flashes once and settles — or focus the waveform and walk peaks
 * with the arrow keys (PageUp/PageDown stride, Home/End the edges). The
 * committed position persists as a lane; the readout is the one React
 * state in the scene, updated only on discrete commits. All of the
 * interaction light is paint: no React renders move per pointer move.
 */
export function WaveformInteractive() {
  const peaks = useMemo(() => speechPeaks(19, 200), []);
  const duration = 48;
  const [position, setPosition] = useState<number | null>(null);
  return (
    <div className='w-full max-w-xl space-y-2.5'>
      <div className='text-foreground'>
        <Waveform
          data={peaks}
          height={72}
          fadeEdges={false}
          barRadius={0}
          animateEntrance
          onBarClick={(index) => setPosition(index)}
          duration={duration}
          label='Seek in demo audio'
        />
      </div>
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>
          {position === null ? '--:--.-' : formatClockPrecise((position / peaks.length) * duration)}
          {' / '}
          {formatClockPrecise(duration)}
        </Caption>
        <Caption>press or key-walk</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Playback                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * The playback wipe — the waveform's core visual sentence. Two identical
 * layers: the base dimmed to a third of its light, the overlay at full
 * strength, clipped imperatively to the played fraction. The wipe edge is
 * not a hard cut: a hairline of full-bright ink rides the boundary, so the
 * position carries presence — the playhead the clip itself cannot paint
 * (the clipped bar at the boundary is sliced mid-stride, which is honest:
 * playback does not quantize to bars).
 *
 * Everything positional is paint-only: one rAF loop writes the clip-path,
 * the edge line and the time readout straight into the DOM while playing —
 * zero React renders per frame. React learns the discrete events: play,
 * pause, seek, end. The seek interaction is the waveform's own: click or
 * focus-and-arrows, and the wipe converges on the lane because both are the
 * same truth — the position.
 */
export function WaveformPlayback() {
  const peaks = useMemo(() => speechPeaks(41, 200), []);
  const duration = 48;
  const [playing, setPlaying] = useState(false);
  const positionRef = useRef(14);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const edgeRef = useRef<HTMLDivElement | null>(null);
  const clockRef = useRef<HTMLSpanElement | null>(null);

  /* The imperative paint: clip, edge, clock. The ONLY writer of all three —
     React never re-renders for position. */
  const paint = () => {
    const ratio = clamp01(positionRef.current / duration);
    if (overlayRef.current) {
      overlayRef.current.style.clipPath = `inset(0 ${((1 - ratio) * 100).toFixed(3)}% 0 0)`;
    }
    if (edgeRef.current) {
      edgeRef.current.style.left = `${(ratio * 100).toFixed(3)}%`;
      // At the extremes the line would overhang the surface: it fades rather
      // than sticking out past the first or last bar.
      edgeRef.current.style.opacity = ratio <= 0.002 || ratio >= 0.998 ? '0' : '1';
    }
    if (clockRef.current) {
      clockRef.current.textContent = formatClockPrecise(positionRef.current);
    }
  };

  /* The playback pump: time advances in wall time, so pausing and resuming
     continues exactly where the note stopped — and a hidden tab never
     fast-forwards. Parks entirely while paused. */
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      if (!document.hidden) {
        positionRef.current = Math.min(duration, positionRef.current + dt);
        if (positionRef.current >= duration) {
          // The note ends: the transport resets to rest, exactly like a
          // voice message in a chat — ready to play again, not frozen
          // at the end of the tape.
          positionRef.current = 0;
          setPlaying(false);
          paint();
          return;
        }
        paint();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [playing, duration]);

  /* First paint: positions before the first frame. */
  useEffect(() => {
    paint();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, []);

  const seekToPeak = (index: number) => {
    positionRef.current = clampValue((index / peaks.length) * duration, 0, duration);
    paint();
  };

  return (
    <div className='w-full max-w-xl space-y-3'>
      <div className='flex items-center gap-3.5'>
        <button
          type='button'
          aria-label={playing ? 'Pause demo playback' : 'Play demo playback'}
          aria-pressed={playing}
          data-slot='demo-transport-play'
          onClick={() => setPlaying((value) => !value)}
          className='group relative grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-[scale,filter] duration-150 ease-out hover:brightness-110 active:scale-[0.94] motion-reduce:transition-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none before:absolute before:-inset-1 before:rounded-full before:content-[""]'
        >
          {playing ? (
            <Pause aria-hidden='true' className='size-3.5 fill-current' />
          ) : (
            // Optical centering: a centered triangle reads as leaning back;
            // the nudge is physical, never logical — media time flows
            // rightward in every locale.
            <Play aria-hidden='true' className='size-3.5 fill-current pl-px' />
          )}
        </button>
        {/* The wipe stack. Both layers are the SAME waveform with identical
            geometry, so bars align exactly; only the light differs. Media
            time is physical — the stack forces dir=ltr, and the wipe always
            travels left to right. */}
        <div dir='ltr' className='relative min-w-0 flex-1'>
          <div className='opacity-40'>
            <Waveform
              data={peaks}
              height={72}
              fadeEdges={false}
              barRadius={0}
              animateEntrance
              className='text-foreground'
              duration={duration}
              onBarClick={seekToPeak}
              label='Seek in demo audio'
            />
          </div>
          <div
            ref={overlayRef}
            aria-hidden='true'
            className='pointer-events-none absolute inset-0'
            style={{ clipPath: `inset(0 ${(1 - 14 / duration) * 100}% 0 0)` }}
          >
            <Waveform
              data={peaks}
              height={72}
              fadeEdges={false}
              barRadius={0}
              animateEntrance
              className='text-foreground'
            />
          </div>
          {/* The edge line: one device-pixel hairline of full-strength ink
              riding the wipe boundary. Height matches the waveform box; the
              soft alpha ring around it is one stop of box-shadow, not a
              second element. */}
          <div
            ref={edgeRef}
            aria-hidden='true'
            className='bg-foreground absolute top-0 bottom-0 w-px -translate-x-1/2'
            style={{ left: `${(14 / duration) * 100}%` }}
          />
        </div>
      </div>
      <div className='flex items-baseline justify-between gap-3 ps-[50px]'>
        <Caption>
          <span ref={clockRef} className='text-foreground'>
            {formatClockPrecise(14)}
          </span>
          {' / '}
          {formatClockPrecise(duration)}
        </Caption>
        <Caption>click or key-walk</Caption>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Variants                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * Heights, honest scale: the same take rendered at the sizes a consumer
 * actually ships — chat bubble, player transport, studio deck. Small is not
 * a degraded mode: peaks compress, the reading stays.
 */
export function WaveformSizes() {
  const peaks = useMemo(() => speechPeaks(11, 200), []);
  const rows: Array<{ height: number; note: string }> = [
    { height: 96, note: 'studio deck' },
    { height: 56, note: 'player' },
    { height: 28, note: 'chat bubble' }
  ];
  return (
    <div className='w-full max-w-xl space-y-5'>
      {rows.map(({ height, note }) => (
        <div key={height} className='space-y-1.5'>
          <Caption>
            {height}px · {note}
          </Caption>
          <div className='text-foreground'>
            <Waveform data={peaks} height={height} barRadius={0} animateEntrance />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Color is a parameter, never behavior: the same take four ways — inherited
 * ink, a utility class, a per-instance CSS variable, the explicit prop.
 * Painting reads each at paint time, so a theme flip re-resolves every one
 * of them in the same frame.
 */
export function WaveformTheming() {
  const peaks = useMemo(() => speechPeaks(13, 200), []);
  return (
    <div className='w-full max-w-xl space-y-5'>
      <div className='space-y-1.5'>
        <Caption>currentColor</Caption>
        <Waveform data={peaks} height={52} barRadius={0} className='text-foreground' />
      </div>
      <div className='space-y-1.5'>
        <Caption>utility class</Caption>
        <Waveform data={peaks} height={52} barRadius={0} className='text-primary' />
      </div>
      <div className='space-y-1.5'>
        <Caption>per-instance css var</Caption>
        <Waveform
          data={peaks}
          height={52}
          barRadius={0}
          style={{ ['--waveform-color' as string]: 'var(--info)' }}
        />
      </div>
      <div className='space-y-1.5'>
        <Caption>barColor prop · wins over all</Caption>
        <Waveform data={peaks} height={52} barColor='var(--destructive)' barRadius={0} />
      </div>
    </div>
  );
}

/**
 * The geometry knobs, in hand: width, gap, radius as steppers — press and
 * watch the tiling re-cover edge-to-edge at every setting. Bars stretch
 * their stride to keep coverage uniform, so no setting ever leaves a ragged
 * margin; radius couples nowhere, because sharp and round are both honest
 * readings of the same peaks.
 */
export function WaveformGeometry() {
  const peaks = useMemo(() => speechPeaks(3, 400), []);
  const [width, setWidth] = useState(3);
  const [gap, setGap] = useState(2);
  const [radius, setRadius] = useState(0);

  const controls: Array<{
    label: string;
    value: number;
    set: (value: number) => void;
    min: number;
    max: number;
    unit: string;
  }> = [
    { label: 'bar width', value: width, set: setWidth, min: 1, max: 12, unit: 'px' },
    { label: 'bar gap', value: gap, set: setGap, min: 0, max: 8, unit: 'px' },
    { label: 'radius', value: radius, set: setRadius, min: 0, max: 6, unit: 'px' }
  ];

  return (
    <div className='w-full max-w-xl space-y-4'>
      <div className='text-foreground'>
        <Waveform
          data={peaks}
          barWidth={width}
          barGap={gap}
          barRadius={radius}
          height={72}
          animateEntrance
        />
      </div>
      <div className='flex flex-wrap gap-x-6 gap-y-2.5'>
        {controls.map(({ label, value, set, min, max, unit }) => (
          <div key={label} className='flex items-center gap-2'>
            <Caption className='min-w-[70px]'>{label}</Caption>
            <div className='bg-muted/80 flex items-center'>
              <button
                type='button'
                aria-label={`Decrease ${label}`}
                disabled={value <= min}
                onClick={() => set(Math.max(min, value - 1))}
                className='text-muted-foreground hover:text-foreground grid size-6 place-items-center font-mono text-xs transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-30 disabled:hover:text-muted-foreground'
              >
                −
              </button>
              <span
                dir='ltr'
                className='w-11 text-center font-mono text-[11px] tabular-nums text-foreground'
              >
                {value}
                {unit}
              </span>
              <button
                type='button'
                aria-label={`Increase ${label}`}
                disabled={value >= max}
                onClick={() => set(Math.min(max, value + 1))}
                className='text-muted-foreground hover:text-foreground grid size-6 place-items-center font-mono text-xs transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-30 disabled:hover:text-muted-foreground'
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Sampling honesty: the same dense array renders losslessly, a sparse array
 * interpolates into a smooth envelope instead of blocky steps, silence reads
 * as a baseline, and empty data crashes nothing. The sparse row uses the
 * smooth synthetic envelope rather than speech — speech at 12 samples is
 * silence plus two spikes, which would demo nothing but the baseline.
 */
export function WaveformDataShapes() {
  const dense = useMemo(() => speechPeaks(23, 640), []);
  const sparse = useMemo(() => smoothPeaks(31, 12), []);
  const silent = useMemo(() => Array.from({ length: 90 }, () => 0), []);
  return (
    <div className='w-full max-w-xl space-y-5'>
      <div className='space-y-1.5'>
        <Caption>640 peaks · downsampled, loud moments survive</Caption>
        <Waveform
          data={dense}
          height={48}
          barWidth={2}
          barGap={1}
          barRadius={0}
          className='text-foreground'
        />
      </div>
      <div className='space-y-1.5'>
        <Caption>12 peaks · upsampled smooth, no steps</Caption>
        <Waveform
          data={sparse}
          height={48}
          barWidth={6}
          barGap={4}
          fadeEdges={false}
          barRadius={0}
          className='text-foreground'
        />
      </div>
      <div className='space-y-1.5'>
        <Caption>silence · the baseline still reads</Caption>
        <Waveform data={silent} height={48} barRadius={0} className='text-foreground' />
      </div>
      <div className='space-y-1.5'>
        <Caption>empty · same baseline, no crash</Caption>
        <Waveform data={[]} height={48} barRadius={0} className='text-foreground' />
      </div>
    </div>
  );
}

/**
 * Direction honesty: media time is physical — the waveform reads left to
 * right in every locale because sound happens in that order — while the
 * composition AROUND it is logical: captions, alignment and text mirror
 * into RTL exactly as a product surface should. Flip the frame's direction
 * toggle: everything outside the waveform moves, the waveform correctly
 * does not.
 */
export function WaveformRtl() {
  const peaks = useMemo(() => speechPeaks(17, 200), []);
  return (
    <div dir='rtl' className='w-full max-w-xl space-y-2.5'>
      <div className='flex items-baseline justify-between gap-3'>
        {/* The Arabic caption is Arabic typography, not Latin instrument
            chrome: no letter tracking (spacing breaks the joining), no
            uppercase transform. It mirrors with the row because the row
            is logical. */}
        <span className='text-muted-foreground text-[11px]'>رسالة صوتية</span>
        <Caption>{formatClock(32)}</Caption>
      </div>
      <div className='text-foreground'>
        <Waveform data={peaks} height={64} barRadius={0} animateEntrance />
      </div>
      <p className='text-muted-foreground text-xs leading-5'>
        الموجة تقرا من اليسار لليمين في كل اللغات — الوقت ما يتعكسش.
      </p>
      <Caption>time never mirrors</Caption>
    </div>
  );
}
