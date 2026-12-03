'use client';

import type { CSSProperties, ReactNode } from 'react';
import Link from 'next/link';
import { useMemo } from 'react';

import { BarVisualizer } from '@/components/ui/bar-visualizer';
import { LiveWaveform } from '@/components/ui/live-waveform';
import { Matrix, matrixWave } from '@/components/ui/matrix';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { Waveform } from '@/components/ui/waveform';
import { seededRandom } from '@/lib/voice-core';

// Canonical chrome ease (cubic-bezier(0.22, 1, 0.36, 1)) — literal until the
// token lands in globals.css; shared by every transition in the home surfaces.
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * The hero scatter: four library modules running their own deterministic
 * loops, each framed as a specimen tile. These are the product — a waveform
 * breathing in its processing state, a matrix waving, bars answering a
 * synthetic speaker, shimmer sweeping through Derja — not decoration
 * pointing at the product.
 *
 * Composition notes (the reference's own mechanics, translated):
 *
 * - Positions live in min() of px caps against viewport units, so the
 *   scatter contracts smoothly toward the copy instead of stepping through
 *   breakpoint tiers. The caps are the offsets the composition was drawn at
 *   (1280px wide); at 2560 the tiles hold their px positions, at 1024 they
 *   have already tucked in. The copy column is max-w-3xl and the tightest
 *   vw reaches still leave a tile's width of air either side of it.
 * - Tiles are links to the mosaic section: what runs here is what you can
 *   touch at full size below. The pill label opens from the tile's edge on
 *   hover and focus — the dropdown recipe of the chrome, rectangular.
 * - Reduced motion: the components park on their own static frames (their
 *   contract), the tiles hold position, the entrances never fire.
 */

function Tile({
  href,
  label,
  children,
  className,
  index
}: {
  href: string;
  label: string;
  children: ReactNode;
  className?: string;
  index: number;
}) {
  const style = { ['--tile-index' as string]: index } as CSSProperties;
  return (
    <Link
      href={href}
      aria-label={`${label} — open it in the mosaic`}
      className={`hero-tile pointer-events-auto absolute block ${className ?? ''}`}
      style={style}
    >
      <span className='border-border bg-card relative block overflow-hidden border shadow-[0_0.7px_2px_color-mix(in_oklab,#4a3018_10%,transparent),0_5px_16px_color-mix(in_oklab,#4a3018_9%,transparent)] dark:shadow-[0_0.7px_2px_oklch(0_0_0/0.5),0_5px_16px_oklch(0_0_0/0.4)]'>
        {/* The recessed stage: one fixed specimen height across every tile,
            content centered — the demos read as running inside a shared
            instrument, not pasted onto cards of whatever size they brought. */}
        <span className='bg-background/70 flex h-[4.75rem] w-[10.5rem] items-center justify-center overflow-hidden px-3 shadow-[inset_0_1px_2px_color-mix(in_oklab,#4a3018_8%,transparent)]'>
          {children}
        </span>
        {/* Hover elevation, pre-composited: a constant-alpha shadow layer
            that only ever transitions opacity, so the lift never repaints
            geometry mid-gesture. */}
        <span aria-hidden='true' className='hero-tile-elevation pointer-events-none absolute inset-0' />
      </span>
      {/* The pill: opens from the tile's edge on hover/focus — scale-from-
          origin with the canonical ease, the chrome dropdown recipe. Labels
          are Latin names, so the pill forces dir=ltr: in an RTL page the
          label stays correctly sequenced and the arrow keeps pointing. */}
      <span
        dir='ltr'
        className='hero-tile-pill border-line-strong bg-card text-foreground pointer-events-none absolute start-1/2 top-[calc(100%+8px)] z-10 flex -translate-x-1/2 items-center border px-2 py-1 font-mono text-[10px] font-medium tracking-[0.1em] whitespace-nowrap uppercase shadow-[0_2px_8px_color-mix(in_oklab,#4a3018_12%,transparent)]'
      >
        {label}
        <span aria-hidden='true' className='text-muted-foreground ms-1'>
          →
        </span>
      </span>
    </Link>
  );
}

function MatrixTile() {
  return (
    <div className='text-brand flex justify-center'>
      <Matrix rows={7} cols={7} frames={matrixWave} fps={18} size={8} gap={2} />
    </div>
  );
}

function LiveWaveformTile() {
  return (
    <div className='text-primary w-[9.5rem]'>
      <LiveWaveform processing mode='static' barRadius={0} height={52} seed={2} />
    </div>
  );
}

function BarTile() {
  // listening, not speaking: the syllabic speaking pattern strobes at tile
  // scale — ambient breath is the right register for a peripheral specimen.
  return (
    <div className='text-foreground/80 w-[9.5rem]'>
      <BarVisualizer state='listening' seed={3} barRadius={0} className='h-12' />
    </div>
  );
}

function WaveformTile() {
  // Deterministic peaks: the same silhouette for every visitor, forever.
  // 36 bars at tile width — denser peaks smear into a solid block.
  const peaks = useMemo(() => {
    const random = seededRandom(19);
    return Array.from({ length: 36 }, () => {
      const a = random();
      const b = random();
      return 0.08 + Math.min(1, (a + b) * 0.62);
    });
  }, []);
  return (
    <div className='text-foreground/85 w-[9.5rem]'>
      <Waveform data={peaks} height={52} barWidth={3} barGap={3} fadeEdges={false} barRadius={0} />
    </div>
  );
}

function ShimmerTile() {
  /* Sized for the specimen frame: at text-base the Derja read as annotation,
     not product. 1.45rem fills the tile's measure the way the other tiles
     fill theirs — the shimmer sweeping through it IS the demo. */
  return (
    <div className='px-1 text-center'>
      <ShimmeringText text='نسمعك…' className='text-[1.45rem] leading-none font-medium' />
    </div>
  );
}

export function HeroTiles() {
  return (
    <>
      {/*
        Viewport-proportional scatter, anchored to a plane of max(1152px, 78vw):
        margins grow with the screen instead of stepping through tiers, while
        the copy separation is width-independent by construction — the
        tightest tile always keeps the same air against the copy column at
        1280 and at 2560 alike. Insets of 24/104px skew the field slightly
        outward, the reference's own asymmetric breathing. Below xl the tiles
        sit out entirely: the hero is one calm column and the mosaic below
        carries the live proof.
      */}
      {/* Crowning the composition, right of center: the matrix mid-wave.
          Vertically above the headline's first line and horizontally clear
          of the announcement pill's span — the placement is geometry, not
          taste: at xl the pill spans ~x441–839 while this tile never begins
          left of x870. */}
      <Tile
        href='#mosaic'
        label='matrix'
        index={0}
        className='top-12 right-[max(1.25rem,calc(50%-max(36rem,39vw)+8rem))]'
      >
        <MatrixTile />
      </Tile>

      {/* Left of the wordmark: the live waveform mid-breath. */}
      <Tile
        href='#mosaic'
        label='live waveform'
        index={1}
        className='top-[12.5rem] left-[max(1.25rem,calc(50%-max(36rem,39vw)+1.5rem))]'
      >
        <LiveWaveformTile />
      </Tile>

      {/* Right of the CTAs: the spectrum bars mid-sentence. */}
      <Tile
        href='#mosaic'
        label='bar visualizer'
        index={2}
        className='top-[16.5rem] right-[max(1.25rem,calc(50%-max(36rem,39vw)+1.5rem))]'
      >
        <BarTile />
      </Tile>

      {/* Flanking the performing orb on the left: the static waveform on
          its peaks. */}
      <Tile
        href='#mosaic'
        label='waveform'
        index={3}
        className='top-[39.5rem] left-[max(1.25rem,calc(50%-max(36rem,39vw)+1.5rem))]'
      >
        <WaveformTile />
      </Tile>

      {/* Flanking the orb on the right: the shimmer sweeping through Derja. */}
      <Tile
        href='#mosaic'
        label='shimmering text'
        index={4}
        className='top-[39.5rem] right-[max(1.25rem,calc(50%-max(36rem,39vw)+1.5rem))]'
      >
        <ShimmerTile />
      </Tile>

      <style>{`
        /* Entrance: the tiles arrive as the copy finishes — the statement
           reads, then the product is already there. The 430ms base delay is
           the facts row's own moment; 55ms per index walks the field as one
           sweep rather than five separate pops. Once, never again. */
        @keyframes home-tile-in {
          from { opacity: 0; filter: blur(2px); transform: translateY(10px); }
          to { opacity: 1; filter: blur(0); transform: translateY(0); }
        }
        .hero-tile {
          animation: home-tile-in 440ms ${EASE} backwards;
          animation-delay: calc(430ms + var(--tile-index, 0) * 55ms);
          -webkit-tap-highlight-color: transparent;
        }
        /* Lift on hover/focus: 4px up at the micro-arrival speed. The shadow
           deepens through the pre-composited elevation layer's opacity —
           a constant-alpha shadow fading in, so nothing repaints mid-gesture.
           The departure settles slower than the arrival, the inverse pair. */
        .hero-tile > span:first-child {
          transition-property: transform;
          transition-duration: 200ms;
          transition-timing-function: ${EASE};
        }
        .hero-tile:hover > span:first-child,
        .hero-tile:focus-visible > span:first-child {
          transform: translateY(-4px);
          transition-duration: 100ms;
        }
        .hero-tile-elevation {
          opacity: 0;
          box-shadow:
            0 1px 2px color-mix(in oklab, #4a3018 14%, transparent),
            0 10px 26px -8px color-mix(in oklab, #4a3018 18%, transparent);
          transition: opacity 200ms ${EASE};
        }
        :is(.dark) .hero-tile-elevation {
          box-shadow:
            0 1px 2px oklch(0 0 0 / 0.55),
            0 10px 26px -8px oklch(0 0 0 / 0.5);
        }
        .hero-tile:hover .hero-tile-elevation,
        .hero-tile:focus-visible .hero-tile-elevation {
          opacity: 1;
          transition-duration: 100ms;
        }
        .hero-tile:focus-visible {
          outline: 2px solid var(--ring);
          outline-offset: 3px;
        }
        /* The pill opens like a dropdown: scale 0.97 → 1 from its origin.
           Honest inverse pair — open 200ms, close 120ms. */
        .hero-tile-pill {
          opacity: 0;
          transform: translate(-50%, 0) scale(0.97);
          transform-origin: top center;
          transition:
            transform 120ms ${EASE},
            opacity 120ms ${EASE};
        }
        .hero-tile:hover .hero-tile-pill,
        .hero-tile:focus-visible .hero-tile-pill {
          opacity: 1;
          transform: translate(-50%, 0) scale(1);
          transition-duration: 200ms;
        }
        @media (prefers-reduced-motion: reduce) {
          .hero-tile { animation: none !important; }
          .hero-tile > span:first-child,
          .hero-tile-elevation,
          .hero-tile-pill { transition: none !important; }
        }
      `}</style>
    </>
  );
}
