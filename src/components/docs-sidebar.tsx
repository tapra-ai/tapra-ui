'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { CATALOG, TIERS } from '@/lib/catalog';
import { cn } from '@/lib/utils';

/** Reference pages outside the component catalog, in sidebar order. */
const PAGES = [
  { href: '/studio', name: 'Theme Studio' },
  { href: '/personas', name: 'Personas' }
];

/** Docs navigation: the catalog grouped by tier, active route highlighted. */
export function DocsSidebar() {
  const pathname = usePathname();
  return (
    <nav aria-label='Components' className='space-y-6 text-sm'>
      {TIERS.map((tier) => {
        const entries = CATALOG.filter((entry) => entry.tier === tier.id);
        if (!entries.length) return null;
        return (
          <div key={tier.id}>
            <p className='text-muted-foreground mb-2 px-2 text-xs font-semibold tracking-widest uppercase'>
              {tier.label}
            </p>
            <ul className='space-y-0.5'>
              {entries.map((entry) => {
                const active = pathname === `/${entry.slug}`;
                return (
                  <li key={entry.slug}>
                    <Link
                      href={`/${entry.slug}`}
                      aria-current={active ? 'page' : undefined}
                      className={cn(
                        'block rounded-md px-2 py-1.5 transition-colors',
                        active
                          ? 'bg-accent font-medium text-accent-foreground'
                          : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                      )}
                    >
                      {entry.name}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
      <div>
        <p className='text-muted-foreground mb-2 px-2 text-xs font-semibold tracking-widest uppercase'>
          Reference
        </p>
        <ul className='space-y-0.5'>
          {PAGES.map((page) => {
            const active = pathname === page.href;
            return (
              <li key={page.href}>
                <Link
                  href={page.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'block rounded-md px-2 py-1.5 transition-colors',
                    active
                      ? 'bg-accent font-medium text-accent-foreground'
                      : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
                  )}
                >
                  {page.name}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
