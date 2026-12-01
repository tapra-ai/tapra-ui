import Link from 'next/link';

/**
 * The closing spread: the brand line in display serif — one sentence in each
 * direction the registry serves, Latin carrying the claim and Arabic giving
 * it back — then a small-print row of links. Kept inside the home page:
 * docs pages carry no footer, reference surfaces end where the reference ends.
 */
export function HomeFooter() {
  return (
    <footer className='border-border border-t'>
      <div className='mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20'>
        <div className='max-w-2xl space-y-5'>
          <p className='font-display text-3xl leading-snug font-semibold tracking-tight text-balance sm:text-4xl sm:leading-snug'>
            The world&rsquo;s conversations don&rsquo;t happen in one script —{' '}
            <span className='text-muted-foreground font-light'>
              neither should the interfaces that listen to them.
            </span>
          </p>
          {/* The same sentence, returned in the script the registry was built
              for. Not decoration: the proof that this page's own typography
              carries both directions in one line. */}
          <p
            dir='rtl'
            lang='ar'
            className='font-display text-muted-foreground/80 max-w-xl text-xl leading-relaxed font-light text-pretty'
          >
            الدنيا ما تكلمش بخطّ واحد — والواجهات لازمها تسمع الكلّ.
          </p>
        </div>

        <div className='border-border mt-12 flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-6 text-xs'>
          <Link
            href='/orb'
            className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
          >
            Components
          </Link>
          <Link
            href='/personas'
            className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
          >
            Personas matrix
          </Link>
          <Link
            href='/voice-core'
            className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
          >
            Voice core
          </Link>
          <Link
            href='/voice-call'
            className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
          >
            Voice Call block
          </Link>
          <Link
            href='/studio'
            className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
          >
            Theme studio
          </Link>
          <a
            href='https://tapra.tn'
            className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
          >
            tapra.tn
          </a>
          <span
            className='text-muted-foreground/70 ms-auto font-mono text-[10px] tracking-[0.1em] uppercase'
            dir='ltr'
          >
            Tapra AI Lab — Tunis
          </span>
        </div>
      </div>
    </footer>
  );
}
