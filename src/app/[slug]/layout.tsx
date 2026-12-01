import { DocsSidebar } from '@/components/docs-sidebar';

/**
 * The docs shell: sidebar navigation beside a constrained reading column.
 * Lives here rather than the root layout so the home page can run full-bleed
 * — the sidebar belongs to reference pages, not to the landing.
 */
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className='mx-auto flex max-w-7xl gap-8 px-4 sm:px-6'>
      <aside className='sticky top-13 hidden h-[calc(100vh-3.25rem)] w-52 shrink-0 overflow-y-auto py-6 md:block'>
        <DocsSidebar />
      </aside>
      <div className='min-w-0 flex-1 py-6'>{children}</div>
    </div>
  );
}
