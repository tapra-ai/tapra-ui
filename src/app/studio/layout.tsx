import { DocsSidebar } from '@/components/docs-sidebar';

/**
 * The studio is a reference surface like the component pages, so it carries
 * the same docs shell: sidebar navigation beside a working column. Wider
 * than the personas reading column — the workbench needs the room.
 */
export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className='mx-auto flex max-w-[88rem] gap-8 px-4 sm:px-6'>
      <aside
        data-chrome='sidebar'
        className='sticky top-13 hidden h-[calc(100vh-3.25rem)] w-52 shrink-0 overflow-y-auto py-6 md:block'
      >
        <DocsSidebar />
      </aside>
      <div className='min-w-0 flex-1 py-6'>{children}</div>
    </div>
  );
}
