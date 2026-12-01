import Link from 'next/link';

/**
 * The closing spread: the brand line in display serif, then a small-print
 * row of links. Kept inside the home page — docs pages carry no footer,
 * reference surfaces end where the reference ends.
 */
export function HomeFooter() {
  return (
    <footer className='border-border border-t'>
      <div className='mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-16'>
        <p className='font-display max-w-2xl text-2xl leading-snug font-semibold tracking-tight text-balance sm:text-3xl sm:leading-snug'>
          The world&rsquo;s conversations don&rsquo;t happen in one script —{' '}
          <span className='text-muted-foreground font-light'>
            neither should the interfaces that listen to them.
          </span>
        </p>
        <div className='border-border mt-10 flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-6 text-xs'>
          <Link
            href='/orb'
            className='text-muted-foreground hover:text-foreground transition-colors duration-150'
          >
            Components
          </Link>
          <Link
            href='/voice-core'
            className='text-muted-foreground hover:text-foreground transition-colors duration-150'
          >
            Voice core
          </Link>
          <Link
            href='/voice-call'
            className='text-muted-foreground hover:text-foreground transition-colors duration-150'
          >
            Voice Call block
          </Link>
          <a
            href='https://tapra.tn'
            className='text-muted-foreground hover:text-foreground transition-colors duration-150'
          >
            tapra.tn
          </a>
          <span className='text-muted-foreground/70 ms-auto' dir='ltr'>
            Tapra AI Lab — Tunis
          </span>
        </div>
      </div>
    </footer>
  );
}
