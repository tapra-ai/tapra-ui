'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';

import { CATALOG, TIERS } from '@/lib/catalog';
import { cn } from '@/lib/utils';

/** Reference pages outside the component catalog, in sidebar order. */
const PAGES = [
  { href: '/studio', name: 'Theme Studio' },
  { href: '/personas', name: 'Personas' }
];

/* ------------------------------------------------------------------------ */
/*  Nav glyphs: the sidebar's specimen annotations.                           */
/*                                                                            */
/*  The evaluation: libraries.dev carries large illustrative thumbnails on   */
/*  its nav entries — impossible for us both in identity (they are soft,     */
/*  rounded, painterly) and in cost (their pages are the thumbnails). What   */
/*  translates is the WAYFINDING, not the illustration: a nav you can scan   */
/*  by shape before you scan it by word. So the glyph is a 13px instrument   */
/*  annotation, monochrome, drawn from the component's own geometry in the   */
/*  registry's one visual grammar — rectangular frames, sharp corners,       */
/*  intrinsically circular elements staying circular (the orb is a circle    */
/*  the way the orb IS a circle; the mic is a capsule the way the mic IS a   */
/*  capsule). Never lucide, never emoji: a generic icon system would make    */
/*  this sidebar look like every other sidebar, which is the failure mode    */
/*  the whole identity exists to avoid.                                      */
/*                                                                            */
/*  Inactive rows carry the glyph in the same muted ink as the text; the     */
/*  active row's fill lifts both together. Color is never the channel —      */
/*  the glyph is a shape, not a highlight.                                   */
/* ------------------------------------------------------------------------ */

const GLYPHS: Record<string, React.ReactNode> = {
  /* Foundation */
  'voice-core': (
    /* Bidirectional travel: the two arrows of the bidi contract, mirrored. */
    <>
      <path d='M2 4h8M7.5 2l2.5 2-2.5 2' />
      <path d='M13 10H5M7.5 8L5 10l2.5 2' />
    </>
  ),
  'use-audio-analyser': (
    /* The analyser: input line into a small spectrum. */
    <>
      <path d='M1.5 8.5h2' />
      <path d='M4.5 10V6M7 11V3M9.5 10V5M12 8.5V6' />
    </>
  ),
  'voice-theme-tokens': (
    /* Tokens: three surface swatches stacked — the theming layer itself. */
    <>
      <rect x='1.5' y='2' width='11' height='3.2' />
      <rect x='1.5' y='6.4' width='11' height='3.2' />
      <rect x='1.5' y='10.8' width='11' height='1.6' />
    </>
  ),

  /* Visualizers — three siblings, deliberately distinct silhouettes:
     the waveform reads as a SYMMETRIC envelope (it is time-domain),
     the live waveform as a smaller asymmetric breath on its baseline
     (it is the moment, not the recording), the bar visualizer as a
     bottom-aligned spectrum with a high center (it is frequency). */
  waveform: (
    /* Symmetric amplitude envelope, five strokes, center-tall. */
    <path d='M2 9.5V4.5M4.75 11V3M7.5 12.5V1.5M10.25 11V3M13 9.5V4.5' />
  ),
  'live-waveform': (
    /* The breath: asymmetric, low-energy, standing on its baseline. */
    <>
      <path d='M3 9V7M5.25 10.5V5.5M7.5 11V4M9.75 9.5V6M12 9V7.5' />
      <path d='M1.5 12.5h11.5' opacity='0.5' />
    </>
  ),
  'bar-visualizer': (
    /* Bottom-aligned spectrum, energy concentrated in the mids. */
    <>
      <path d='M1.5 11.5h12' opacity='0.35' />
      <path d='M3 11.5V9M5.5 11.5V6M8 11.5V3M10.5 11.5V6M13 11.5V9' />
    </>
  ),
  matrix: (
    /* The dot field: 3×3 with the wave passing through it. */
    <>
      <path d='M2.5 2.5h0M7 2.5h0M11.5 2.5h0' strokeWidth='2' strokeLinecap='square' />
      <path d='M2.5 7h0M7 7h0M11.5 7h0' strokeWidth='2' strokeLinecap='square' />
      <path d='M2.5 11.5h0M7 11.5h0M11.5 11.5h0' strokeWidth='2' strokeLinecap='square' />
    </>
  ),
  orb: (
    /* Intrinsically circular — the keep-list applies to the glyph too. */
    <>
      <circle cx='7.5' cy='7' r='4.5' />
      <circle cx='7.5' cy='7' r='1.5' opacity='0.6' />
    </>
  ),

  /* Playback */
  'audio-player': <path d='M5 3l7 4-7 4z' />,
  'scrub-bar': (
    /* Track, progress, and the square thumb — time is physical: LTR always. */
    <>
      <path d='M1.5 7h12' opacity='0.45' />
      <path d='M1.5 7h6' />
      <rect x='6' y='4.5' width='3.4' height='5' fill='currentColor' stroke='none' />
    </>
  ),

  /* Input */
  'voice-button': (
    /* The capsule mic: intrinsically rounded, it is what it is. */
    <>
      <rect x='5.5' y='2' width='4' height='6.5' rx='2' />
      <path d='M3.8 7.5a3.7 3.7 0 0 0 7.4 0M7.5 11.2V13' />
    </>
  ),
  'speech-input': (
    /* The input field with its waveform inside. */
    <>
      <rect x='1.5' y='3.5' width='12' height='7' />
      <path d='M4 8V6M6 9V5M8 8.5V5.5M10 8V6' opacity='0.7' />
    </>
  ),
  'mic-selector': (
    /* The mic with its disclosure chevron — a device behind a menu. */
    <>
      <rect x='2.5' y='2' width='4' height='6' rx='2' />
      <path d='M4.5 10v1.5' />
      <path d='M9.5 5.5l1.8 1.8 1.8-1.8' />
    </>
  ),
  'voice-picker': (
    /* The picker row: audition disc (kept circular) beside the voice line. */
    <>
      <circle cx='3.5' cy='7' r='2' />
      <path d='M7.5 4.5h5M7.5 7h5M7.5 9.5h3.5' />
    </>
  ),

  /* Conversation */
  message: (
    /* One bubble: the rectangular bubble with its corner tail geometry
       abstracted to an offset step. */
    <>
      <rect x='2' y='3' width='9' height='6' />
      <path d='M4 9v2.5h3' />
    </>
  ),
  conversation: (
    /* The exchange: one bubble each side, staggered in time. */
    <>
      <rect x='1.5' y='2.5' width='6.5' height='4' />
      <rect x='7' y='8' width='6.5' height='4' />
    </>
  ),
  'conversation-bar': (
    /* The composer: the bar and its send commit. */
    <>
      <rect x='1.5' y='4' width='12' height='6' />
      <path d='M9.5 7h2.5M11 6l1.5 1-1.5 1' />
    </>
  ),
  response: (
    /* Prose: lines of uneven measure, the paragraph rhythm itself. */
    <>
      <path d='M1.5 3.5h12' />
      <path d='M1.5 7h8.5' />
      <path d='M1.5 10.5h10.5' />
    </>
  ),
  'shimmering-text': (
    /* Text lines with the light band passing over them. */
    <>
      <path d='M2.5 4h9M2.5 7.5h9M2.5 11h6' opacity='0.45' />
      <path d='M4.5 12.5l6-11' strokeWidth='1.6' />
    </>
  ),

  /* Transcription */
  'transcript-viewer': (
    /* The transcript: timestamp gutter beside the text column. */
    <>
      <path d='M1.5 3.5h2M1.5 7h2M1.5 10.5h2' opacity='0.55' />
      <path d='M5.5 3.5h8M5.5 7h6M5.5 10.5h7' />
    </>
  ),
  'subtitles-preview': (
    /* The frame with its caption band at the foot. */
    <>
      <rect x='1.5' y='2.5' width='12' height='9' />
      <rect x='4' y='8.6' width='7' height='1.7' fill='currentColor' stroke='none' />
    </>
  ),
  'arabizi-flip': (
    /* The flip: two script cells exchanging places along one diagonal —
       the conversion itself, abstracted to blocks so it survives 13px. */
    <>
      <rect x='2' y='2.5' width='4' height='4' />
      <rect x='9' y='7.5' width='4' height='4' />
      <path d='M8.5 2.5h3v3' />
      <path d='M6.5 11.5h-3v-3' />
    </>
  ),
  'emotion-tag-editor': (
    /* Tags: two inserted chips, one still open. */
    <>
      <rect x='1.5' y='3.5' width='5.5' height='3' />
      <rect x='8' y='3.5' width='5.5' height='3' opacity='0.5' />
      <path d='M1.5 10h5.5M8 10h5.5' opacity='0.45' />
    </>
  ),

  /* Voice notes */
  'voice-note-bubble': (
    /* The compact player: play commit beside its waveform. */
    <>
      <path d='M2.5 4.5l4 2.5-4 2.5z' />
      <path d='M8 9V5M10.3 10V4M12.6 8.5V5.5' />
    </>
  ),
  'voice-note-recorder': (
    /* Press and hold: the record disc with its ring — intrinsically round. */
    <>
      <circle cx='7.5' cy='7' r='4.5' />
      <circle cx='7.5' cy='7' r='1.8' fill='currentColor' stroke='none' />
    </>
  ),
  'stream-announcer': (
    /* Speech emitted: the word escaping as three expanding lines. */
    <>
      <rect x='1.5' y='4.5' width='4.5' height='5' />
      <path d='M8.5 4.5h4M8.5 7h3M8.5 9.5h2' opacity='0.6' />
    </>
  ),

  /* Blocks */
  'voice-call': (
    /* The block: the frame with the orb performing inside it. */
    <>
      <rect x='1.5' y='2' width='12' height='10' />
      <circle cx='7.5' cy='7' r='2.6' />
    </>
  )
};

/** The specimen annotation for a nav row, or nothing for reference pages
    that are not components — an empty slot would be noise, so reference
    rows simply carry no glyph. */
function NavGlyph({ slug }: { slug: string }) {
  const glyph = GLYPHS[slug];
  if (!glyph) return null;
  return (
    <svg
      aria-hidden='true'
      viewBox='0 0 15 14'
      className='size-[13px] shrink-0 opacity-70'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.1'
      strokeLinecap='square'
      strokeLinejoin='miter'
    >
      {glyph}
    </svg>
  );
}

/* ------------------------------------------------------------------------ */
/*  Active indication: a structural edge bar that SLIDES to the active row    */
/*  rather than teleporting. The bar is one persistent element translated     */
/*  to the measured position of the active link, so a route change reads as   */
/*  the emphasis traveling, not as two unrelated states blinking. First       */
/*  paint is exact (mounted gate) — the slide is reserved for navigation,     */
/*  the moment it carries information. The fill stays as the static cue:      */
/*  motion is never the only channel.                                         */
/* ------------------------------------------------------------------------ */

function useSlidingIndicator(navRef: React.RefObject<HTMLElement | null>, pathname: string) {
  const barRef = useRef<HTMLSpanElement | null>(null);
  const [mounted, setMounted] = useState(false);

  useLayoutEffect(() => {
    const measure = () => {
      const nav = navRef.current;
      const bar = barRef.current;
      if (!nav || !bar) return;
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) {
        bar.style.opacity = '0';
        return;
      }
      const navBox = nav.getBoundingClientRect();
      const box = active.getBoundingClientRect();
      /* A zero-height active box means the nav is inside a closed
         disclosure — the correct position is "none yet", and the observer
         below re-measures the moment geometry exists. Without this the bar
         parks at the top of the list like a stuck emphasis on the first
         item. */
      if (box.height === 0) {
        bar.style.opacity = '0';
        return;
      }
      bar.style.opacity = '1';
      bar.style.transform = `translateY(${box.top - navBox.top}px)`;
      bar.style.height = `${box.height}px`;
      setMounted(true);
    };
    measure();
    /* The bar position is geometry, so it must re-measure when geometry
       changes — window resize, the fonts settling after first paint, and
       the nav itself gaining layout (the mobile disclosure opening: a nav
       inside closed <details> has no boxes at mount, and ResizeObserver is
       the only mechanism that notices visibility flips without polling). */
    const nav = navRef.current;
    const observer = nav ? new ResizeObserver(measure) : null;
    if (nav && observer) observer.observe(nav);
    window.addEventListener('resize', measure);
    const fonts = document.fonts;
    fonts?.addEventListener?.('loadingdone', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      fonts?.removeEventListener?.('loadingdone', measure);
    };
  }, [navRef, pathname]);

  return { barRef, mounted };
}

/* Row keyboard navigation: ↑/↓ walk the links within a section — the same
   contract a tree control carries. Home/End jump the rails. Tab still owns
   leaving; this adds, never replaces. The handler rides keyup-bubbling on
   the interactive anchor itself: the listener is attached where the
   interactivity lives, not on a non-interactive ancestor. */
function onLinkKeyDown(event: React.KeyboardEvent<HTMLAnchorElement>) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  const list = event.currentTarget.closest('ul');
  if (!list) return;
  const links = Array.from(list.querySelectorAll<HTMLAnchorElement>('a[href]'));
  const index = links.indexOf(event.currentTarget);
  if (index === -1) return;
  event.preventDefault();
  const next =
    event.key === 'ArrowDown'
      ? links[Math.min(links.length - 1, index + 1)]
      : event.key === 'ArrowUp'
        ? links[Math.max(0, index - 1)]
        : event.key === 'Home'
          ? links[0]
          : links[links.length - 1];
  next?.focus();
}

function SidebarSection({
  label,
  items,
  pathname
}: {
  label?: string;
  items: Array<{ href: string; name: string }>;
  pathname: string;
}) {
  return (
    <div>
      {label && (
        <p className='text-muted-foreground mb-2 px-2 font-mono text-[10px] font-medium tracking-[0.16em] uppercase'>
          {label}
        </p>
      )}
      <ul className='space-y-0.5'>
        {items.map((item) => {
          const active = pathname === item.href;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                onKeyDown={onLinkKeyDown}
                className={cn(
                  /* -0.01em: key UI text carries the tiny optical tightening
                     display faces are designed for — the libraries.dev
                     discipline, applied only to chrome labels. */
                  'sidebar-row relative flex items-center gap-2 px-2 py-1.5 text-[13px] tracking-[-0.01em] transition-[color,background-color] duration-[var(--chrome-micro-dur)] ease-chrome focus-visible:outline-none',
                  'focus-visible:ring-ring/60 focus-visible:ring-2 focus-visible:ring-inset',
                  active
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                )}
              >
                <NavGlyph slug={item.href.slice(1)} />
                {item.name}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Docs navigation: the catalog grouped by tier, active route highlighted.
    One nav serves both placements — the sticky desktop aside and the mobile
    disclosure — because navigation is one truth in two viewports. */
export function DocsSidebar() {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement | null>(null);
  const { barRef, mounted } = useSlidingIndicator(navRef, pathname);

  return (
    <nav aria-label='Components' ref={navRef} className='relative space-y-6'>
      {/* The sliding edge bar: structural (brand-inked), flush against the
          row's leading edge. Logical-start positioning keeps it on the text
          side in RTL — an emphasis marker belongs with the ink, not the
          physical edge. z-10 because the active row's accent fill is opaque
          and painted after this element in DOM order: without the lift the
          fill covers the bar and the emphasis vanishes exactly where it is
          needed — on the active row. */}
      <span
        ref={barRef}
        aria-hidden='true'
        className={cn(
          'bg-foreground pointer-events-none absolute start-0 top-0 z-10 w-[3px] opacity-0 transition-[transform,height,opacity] duration-[var(--chrome-open-dur)] ease-chrome',
          !mounted && 'transition-none'
        )}
      />
      {TIERS.map((tier) => {
        const entries = CATALOG.filter((entry) => entry.tier === tier.id);
        if (!entries.length) return null;
        return (
          <SidebarSection
            key={tier.id}
            label={tier.label}
            pathname={pathname}
            items={entries.map((entry) => ({ href: `/${entry.slug}`, name: entry.name }))}
          />
        );
      })}
      <SidebarSection
        label='Reference'
        pathname={pathname}
        items={PAGES.map((page) => ({ href: page.href, name: page.name }))}
      />
      <style>{`
        /* The hover inverse pair, sidebar-wide: the state answers the hand
           in 100ms and settles back over 150ms, so a fast pass never reads
           as flicker. Declared once here rather than per-row utilities —
           the pair is chrome law, not a per-element choice. */
        .sidebar-row:hover,
        .sidebar-row:focus-visible {
          transition-duration: var(--chrome-micro-in-dur);
        }
        /* Mobile disclosure choreography, progressive enhancement: where
           ::details-content exists, the fold interpolates between hidden
           and visible with a small rise — the same arrival the rest of the
           chrome speaks. Platforms without the pseudo-element keep the
           native instant disclosure, which is correct, never broken. */
        @supports selector(::details-content) {
          /* Honest asymmetric pair: closing rides the base rule at the
             close duration, opening overrides to the open duration — the
             same 200/120 the rest of the chrome keeps. */
          [data-chrome='mobile-nav']::details-content {
            transition:
              content-visibility var(--chrome-close-dur) allow-discrete,
              opacity var(--chrome-close-dur),
              transform var(--chrome-close-dur);
            transition-timing-function: var(--ease-chrome);
            opacity: 0;
            transform: translateY(-4px);
          }
          [data-chrome='mobile-nav'][open]::details-content {
            transition-duration: var(--chrome-open-dur);
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </nav>
  );
}
