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
                  'relative block px-2 py-1.5 text-[13px] tracking-[-0.01em] transition-[color,background-color] duration-[var(--chrome-micro-dur)] ease-chrome focus-visible:outline-none',
                  'focus-visible:ring-ring/60 focus-visible:ring-2 focus-visible:ring-inset',
                  active
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                )}
              >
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
          physical edge. */}
      <span
        ref={barRef}
        aria-hidden='true'
        className={cn(
          'bg-foreground absolute start-0 top-0 w-[2.5px] opacity-0 transition-[transform,height,opacity] duration-[var(--chrome-open-dur)] ease-chrome',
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
    </nav>
  );
}
