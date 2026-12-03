import Link from 'next/link';

import { Reveal } from '@/components/home/reveal';

/* The footer link voice, declared once: quiet ink at rest, full ink on
   hover, and an underline that was always there at 40% — the affordance is
   a constant, the hover only darkens it. Focus gets the ring floor. */
const footerLink =
  'text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 underline decoration-current/30 underline-offset-[3px] transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none hover:decoration-current/60';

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
        <Reveal className='max-w-2xl space-y-5'>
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
        </Reveal>

        <div className='border-border mt-12 flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-6 text-xs'>
          <Link href='/orb' className={footerLink}>
            Components
          </Link>
          <Link href='/personas' className={footerLink}>
            Personas matrix
          </Link>
          <Link href='/voice-core' className={footerLink}>
            Voice core
          </Link>
          <Link href='/voice-call' className={footerLink}>
            Voice Call block
          </Link>
          <Link href='/studio' className={footerLink}>
            Theme studio
          </Link>
          <a href='https://tapra.tn' dir='ltr' className={footerLink}>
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
