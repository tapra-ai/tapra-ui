import { DocsSidebar } from '@/components/docs-sidebar';

/**
 * The docs shell: sidebar navigation beside a constrained reading column.
 * Lives here rather than the root layout so the home page can run full-bleed
 * — the sidebar belongs to reference pages, not to the landing.
 *
 * Mobile gets the same truth through a native disclosure: the catalog is the
 * whole point of these pages, so hiding it below md was never acceptable —
 * a phone reader had no way to move between components. details/summary is
 * disclosure for free: keyboard, screen reader and state all native, the
 * chevron rotation the only chrome it needs. The sticky aside uses the
 * dynamic viewport height so mobile browser chrome never leaves dead space.
 */
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className='mx-auto flex max-w-7xl gap-8 px-4 sm:px-6'>
      <aside
        data-chrome='sidebar'
        className='sticky top-13 hidden h-[calc(100dvh-3.25rem)] h-[calc(100vh-3.25rem)] w-52 shrink-0 overflow-y-auto py-6 md:block'
      >
        <DocsSidebar />
      </aside>
      <div className='min-w-0 flex-1 py-6'>
        <details
          data-chrome='mobile-nav'
          className='group/mobile-nav border-border mb-6 border-b pb-4 md:hidden'
        >
          <summary className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/60 ease-chrome flex cursor-pointer list-none items-center gap-2 py-1 text-[13px] font-medium tracking-[-0.01em] transition-colors duration-[var(--chrome-micro-dur)] select-none focus-visible:ring-2 focus-visible:outline-none [&::-webkit-details-marker]:hidden'>
            {/* The chevron rotates, it never flips — rotation is
                direction-neutral, so the glyph is correct in both writing
                directions without a mirror. */}
            <span
              aria-hidden='true'
              className='ease-chrome inline-block transition-transform duration-[var(--chrome-micro-dur)] group-open/mobile-nav:rotate-90 rtl:-scale-x-100'
            >
              ▸
            </span>
            Browse components
          </summary>
          {/* The disclosure is capped and scrolls internally: the catalog is
              long, and a phone reader who opens it must still be able to
              reach the page below without closing it first. Where the
              platform supports it, the fold animates — content-visibility
              transitions on ::details-content, progressive enhancement over
              the instant native disclosure, the open/close duration pair. */}
          <div className='mobile-nav-body max-h-[62dvh] overflow-y-auto overscroll-contain pt-3'>
            <DocsSidebar />
          </div>
        </details>
        {children}
      </div>
    </div>
  );
}
