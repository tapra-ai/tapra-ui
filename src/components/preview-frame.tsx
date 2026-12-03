'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { cn } from '@/lib/utils';

/* ------------------------------------------------------------------------ */
/*  Sliding-pill segmented control (preview chrome)                           */
/*                                                                            */
/*  The pill SLIDES; it never fades and never swaps. Text inversion rides    */
/*  Emil Kowalski's clip trick: the active layer carries the pill AND an     */
/*  inverted copy of the labels as ONE element, clip-pathed to the active    */
/*  cell. Because clip values apply pre-layout-shift, text and pill are the  */
/*  same clipped object — they can never drift apart, ghost, or lag a frame  */
/*  behind the geometry the way independent color transitions do.            */
/*                                                                            */
/*  Rectangular by decree: the pill is flush and sharp — the rectangular     */
/*  system is Tapra's identity, and this chrome is Tapra-brand in every      */
/*  theme. In dark, the relationship inverts deliberately: --muted recedes   */
/*  toward the page (the bar reads pressed-in) while --foreground lifts      */
/*  toward cream (the pill reads raised) — one mechanism, inversion for      */
/*  free from the token pairing, no per-mode values.                         */
/*                                                                            */
/*  clip-path insets are physical percentages, so they are computed against  */
/*  the measured writing direction: in RTL the grid fills right-to-left and  */
/*  the clip mirror-matches. Mount-time default is LTR — correct for the     */
/*  docs app — and corrected before paint for RTL consumers.                 */
/* ------------------------------------------------------------------------ */

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
  className
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [rtl, setRtl] = useState(false);

  useLayoutEffect(() => {
    const read = () => {
      if (rootRef.current) {
        setRtl(getComputedStyle(rootRef.current).direction === 'rtl');
      }
    };
    read();
    /* Direction is inherited, so a locale flip above the frame never
       reaches this element as an attribute change — but it DOES change
       layout direction, and MutationObserver on the ancestor chain is the
       cheap watcher: dir attributes on any ancestor, observed from the
       root's parent upward through the document. */
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['dir'],
      subtree: true
    });
    return () => observer.disconnect();
  }, []);

  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );
  const columns = `repeat(${options.length}, minmax(0, 1fr))`;
  const cellPct = 100 / options.length;
  /* In RTL the first grid cell sits flush right, so the leading edge of the
     active cell measures from the physical right: mirror the insets. The
     direction is re-read whenever the value moves — a consumer flipping
     document direction live (an RTL locale toggle) never freezes the pill
     in the mirrored-wrong position. */
  const before = rtl ? 100 - (activeIndex + 1) * cellPct : activeIndex * cellPct;
  const after = rtl ? activeIndex * cellPct : 100 - (activeIndex + 1) * cellPct;
  const clip = `inset(0% ${after}% 0% ${before}%)`;

  return (
    <div
      role='group'
      aria-label={label}
      ref={rootRef}
      className={cn(
        'bg-muted/80 relative grid flex-none select-none',
        /* One ring around the group when any button inside is focused —
           the control is one widget, so focus reads once. */
        'has-[:focus-visible]:ring-ring/60 has-[:focus-visible]:ring-2',
        className
      )}
    >
      {/* Inactive labels: always rendered in muted ink, interactive. The hit
          area grows past the visual cell through an inset pseudo-element —
          40px effective target without inflating the toolbar's row height,
          and nothing about the look changes. */}
      <div className='relative z-10 grid' style={{ gridTemplateColumns: columns }}>
        {options.map((option) => (
          <button
            key={option.value}
            type='button'
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
            className={cn(
              'text-muted-foreground hover:text-foreground relative px-2 py-1.5 text-[11px] font-medium tracking-[0.04em] uppercase transition-colors duration-[var(--chrome-micro-dur)] ease-chrome focus-visible:outline-none',
              /* The active cell's own inactive copy hides: the clipped layer
                 carries the visible text for it. `invisible` would keep
                 layout but the cells are grid-fixed, so transparent ink is
                 enough — and cheaper than a second paint. */
              option.value === value && 'text-transparent hover:text-transparent',
              // Pseudo-element hit expansion: ±6px vertical, ±2px horizontal.
              'before:absolute before:-inset-y-1.5 before:-inset-x-0.5 before:content-[""]'
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
      {/* Active layer: pill + inverted labels as one clipped element. The
          clip animates on the canonical ease — 200ms, the open duration,
          because a slide is always an arrival. clip-path clips hit-testing
          too, but pointer-events:none is still explicit: the layer must
          never intercept the press meant for the button underneath. */}
      <div
        aria-hidden='true'
        className='bg-foreground text-background ease-chrome pointer-events-none absolute inset-0 grid transition-[clip-path] duration-[var(--chrome-pill-dur)]'
        style={{
          gridTemplateColumns: columns,
          clipPath: clip
        }}
      >
        {options.map((option) => (
          <span
            key={option.value}
            className='px-2 py-1.5 text-center text-[11px] font-medium tracking-[0.04em] uppercase'
          >
            {option.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/* Width presets for the stage: the physical widths a consumer's layout will
   actually hand the component. Full is the fluid default; 390 and 320 are
   the two phone classes worth auditing (modern standard, narrow floor). */
const WIDTHS = [
  { value: 'full', label: 'full', maxWidth: undefined },
  { value: '390', label: '390', maxWidth: 390 },
  { value: '320', label: '320', maxWidth: 320 }
] as const;
type WidthPreset = (typeof WIDTHS)[number]['value'];

/**
 * The docs demo surface. Every component preview runs inside this frame so
 * the three axes this library is built around are one click away everywhere:
 * direction (LTR/RTL), theme (light/dark) and width. The theme pill forces
 * BOTH directions: `.dark` scopes dark tokens onto the frame, `.light`
 * re-declares the light scale inside it — without the explicit light class
   the pill can only ADD dark, never subtract it, so on a dark page "light"
   was a no-op and the control lied. The custom `dark` variant excludes
   `.light` subtrees, so utilities follow the tokens through the inversion.
 */
export function PreviewFrame({
  children,
  padded = true,
  initialDir = 'ltr',
  allowThemeToggle = true,
  className
}: {
  children: ReactNode;
  padded?: boolean;
  initialDir?: 'ltr' | 'rtl';
  allowThemeToggle?: boolean;
  className?: string;
}) {
  const [dir, setDir] = useState<'ltr' | 'rtl'>(initialDir);
  const [dark, setDark] = useState(false);
  const [width, setWidth] = useState<WidthPreset>('full');
  const maxWidth = WIDTHS.find((preset) => preset.value === width)?.maxWidth;

  return (
    <div
      data-slot='preview-frame'
      className={cn('border-border overflow-hidden rounded-xl border shadow-frame', className)}
    >
      <div className='border-border bg-muted/50 flex items-center gap-1.5 border-b px-2 py-1.5'>
        <SegmentedControl
          label='Direction'
          value={dir}
          options={[
            { value: 'ltr', label: 'ltr' },
            { value: 'rtl', label: 'rtl' }
          ]}
          onChange={setDir}
          className='w-[104px]'
        />
        {allowThemeToggle && (
          <SegmentedControl
            label='Theme'
            value={dark ? 'dark' : 'light'}
            options={[
              { value: 'light', label: 'light' },
              { value: 'dark', label: 'dark' }
            ]}
            onChange={(value) => setDark(value === 'dark')}
            className='w-[124px]'
          />
        )}
        {/* Width is a desktop audit tool: below sm the frame already IS a
            narrow viewport, so the control steps aside and never crowds
            the two axes that still matter. */}
        <SegmentedControl
          label='Preview width'
          value={width}
          options={WIDTHS.map((preset) => ({ value: preset.value, label: preset.label }))}
          onChange={setWidth}
          className='ms-auto hidden w-[168px] sm:grid'
        />
      </div>
      <div dir={dir} className={dark ? 'dark' : 'light'}>
        <div
          className={cn(
            'bg-background text-foreground transition-colors duration-[var(--chrome-micro-dur)] ease-chrome'
          )}
        >
          {/* The width constraint animates because it is the answer to a
              click — an instant jump would hide what changed. max-width is
              a layout property, which is correct here: the point of the
              control IS to watch the component relayout. At "full" the
              property is omitted entirely — max-width:none interpolates
              against nothing, and a 100% max-width would be an always-on
              clamp that never needs a transition. Off the critical path,
              opt-in, and snapped under reduced motion. */}
          <div
            className={cn(
              'preview-width-shell mx-auto',
              maxWidth && 'preview-width-constrained'
            )}
            style={maxWidth ? { maxWidth } : undefined}
          >
            <div
              className={cn(
                padded && 'flex min-h-40 items-center justify-center overflow-x-auto p-6 sm:p-10'
              )}
            >
              {children}
            </div>
          </div>
        </div>
      </div>
      <style>{`
        /* The width constraint rails: they fade in on the same duration the
           width itself travels, so the frame's answer to the width control
           is one gesture — never rails teleporting ahead of the layout they
           are supposed to be measuring. max-width is a layout property and
           transitioning it is the point here: the control exists to watch
           the component relayout. Snapped under reduced motion by the
           global contract. */
        .preview-width-shell {
          border-inline: 1px solid transparent;
          transition-property: max-width, border-color;
          transition-duration: var(--chrome-open-dur);
          transition-timing-function: var(--ease-chrome);
        }
        .preview-width-shell.preview-width-constrained {
          border-color: color-mix(in oklab, var(--line-strong) 80%, transparent);
        }
      `}</style>
    </div>
  );
}
