'use client';

import { Select as SelectPrimitive } from '@base-ui/react/select';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import { useCallback, useRef } from 'react';

import { cn } from '@/lib/utils';

/* ------------------------------------------------------------------------ */
/* Theme-scope inheritance for the portaled popup                            */
/* ------------------------------------------------------------------------ */

/**
 * Portaled overlays escape their DOM subtree — and with it every scoped
 * theme below the document root. shadcn theming is plain inheritance:
 * `.dark { --background: … }` on a scoped element reaches descendants and
 * nothing else, so a popup portaled to body renders in the ROOT theme
 * while its trigger sits in a dark scope (or vice versa). The fix reads the
 * inheritance-relevant carriers found BELOW the document element —
 * `.dark`/`.light` classes, `data-theme`, `data-radius` — from a hidden
 * sentinel rendered next to the trigger, then re-declares them on the
 * positioner so the popup inherits exactly what its trigger inherits. The
 * document element itself needs no copying: a body-level portal inherits
 * it naturally.
 *
 * Reading happens when the positioner MOUNTS — which is open time, since
 * the popup unmounts when closed. That is exactly right: a theme toggle
 * flipped while every overlay is closed is the case a mount-time-of-the-
 * select snapshot would miss. The walk runs once per open; a theme flipped
 * MID-open is a one-frame edge no user hits twice, and the scope corrects
 * on the next open.
 */

function applyOverlayThemeScope(positioner: HTMLElement | null, sentinel: HTMLElement | null) {
  if (!positioner) return;
  let mode: string | null = null;
  const attrs: Record<string, string> = {};
  if (sentinel && typeof document !== 'undefined') {
    for (
      let node: HTMLElement | null = sentinel;
      node && node !== document.documentElement;
      node = node.parentElement
    ) {
      if (!mode) {
        if (node.classList.contains('dark')) mode = 'dark';
        else if (node.classList.contains('light')) mode = 'light';
      }
      if (!('data-theme' in attrs) && node.hasAttribute('data-theme')) {
        attrs['data-theme'] = node.getAttribute('data-theme') ?? '';
      }
      if (!('data-radius' in attrs) && node.hasAttribute('data-radius')) {
        attrs['data-radius'] = node.getAttribute('data-radius') ?? '';
      }
    }
  }
  positioner.classList.remove('dark', 'light');
  if (mode) positioner.classList.add(mode);
  for (const name of ['data-theme', 'data-radius']) {
    if (name in attrs) positioner.setAttribute(name, attrs[name]);
    else positioner.removeAttribute(name);
  }
}

const Select = SelectPrimitive.Root;

function SelectValue({ className, ...props }: SelectPrimitive.Value.Props) {
  return <SelectPrimitive.Value data-slot='select-value' className={cn(className)} {...props} />;
}

function SelectTrigger({ className, children, ...props }: SelectPrimitive.Trigger.Props) {
  return (
    <SelectPrimitive.Trigger
      data-slot='select-trigger'
      className={cn(
        "flex h-8 w-fit min-w-24 items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent px-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive data-placeholder:text-muted-foreground dark:bg-input/30 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon>
        <ChevronDown className='text-muted-foreground size-4' />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  side = 'bottom',
  sideOffset = 4,
  align = 'center',
  alignOffset = 0,
  alignItemWithTrigger,
  container,
  ...props
}: SelectPrimitive.Popup.Props &
  Pick<
    SelectPrimitive.Positioner.Props,
    'side' | 'sideOffset' | 'align' | 'alignOffset' | 'alignItemWithTrigger'
  > &
  Pick<SelectPrimitive.Portal.Props, 'container'>) {
  // The sentinel renders OUTSIDE the portal, inside the consumer's own
  // subtree — its ancestry is exactly the theme scope the trigger inherits.
  // Hidden, inert, zero visual cost.
  const sentinelRef = useRef<HTMLSpanElement | null>(null);
  const positionerRef = useCallback((node: HTMLElement | null) => {
    if (node) applyOverlayThemeScope(node, sentinelRef.current);
  }, []);
  return (
    <>
      <span ref={sentinelRef} aria-hidden hidden data-overlay-scope-sentinel='' />
      {/* `container` is forwarded verbatim: a scoped surface (the theme
          studio, a themed widget island) may still mount its overlays
          INSIDE the scope explicitly — which inherits correctly without the
          sentinel machinery, and the re-declared attributes are then a
          harmless no-op restatement. Positioning is unaffected either way:
          the positioner computes against the trigger. */}
      <SelectPrimitive.Portal container={container}>
        {/* `dir` lands on the POSITIONER as well as the popup below: Floating
            UI's platform reads computed direction off the floating element —
            which IS the positioner, not the popup — so a portaled popup in an
            RTL subtree computes logical alignments backwards unless the
            positioner carries the direction itself. */}
        <SelectPrimitive.Positioner
          ref={positionerRef}
          dir={props.dir}
          side={side}
          sideOffset={sideOffset}
          align={align}
          alignOffset={alignOffset}
          alignItemWithTrigger={alignItemWithTrigger}
          className='z-50 outline-none'
        >
          <SelectPrimitive.Popup
            data-slot='select-content'
            className={cn(
              'max-h-72 min-w-32 overflow-y-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md transition-[scale,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-ending-style:duration-[120ms] data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0',
              className
            )}
            {...props}
          >
            {children}
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </>
  );
}

function SelectGroup({ className, ...props }: SelectPrimitive.Group.Props) {
  return <SelectPrimitive.Group data-slot='select-group' className={cn(className)} {...props} />;
}

function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot='select-label'
      className={cn('px-2 py-1.5 text-xs text-muted-foreground', className)}
      {...props}
    />
  );
}

function SelectItem({ className, children, ...props }: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item
      data-slot='select-item'
      className={cn(
        // Check-space reservation is LOGICAL (ps-2 pe-8), not upstream's
        // physical pl-2 pr-8: the indicator sits at the inline END in every
        // direction, so in RTL the padding must follow it or the checkmark
        // collides with the label. Same decision for the indicator's
        // end-2 below.
        "relative flex w-full cursor-pointer items-center gap-1.5 rounded-md py-1 ps-2 pe-8 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {/* min-w-0 on the text wrapper is the load-bearing link of the
          truncation chain: item → ItemText (flex-1) → consumer's truncated
          child. Without it a flex item's min-content width (the longest
          unbreakable word) forces the row wider than the popup and truncate
          never engages. Stock shadcn omits it; consumers patching long
          labels into items hit the blowout either way, so the primitive
          carries the zero minimum itself. */}
      <SelectPrimitive.ItemText className='flex min-w-0 flex-1 items-center gap-1.5'>
        {children}
      </SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className='absolute end-2 flex size-4 items-center justify-center'>
        <Check className='size-4' />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

function SelectScrollUpButton({ className, ...props }: SelectPrimitive.ScrollUpArrow.Props) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot='select-scroll-up-button'
      className={cn('flex items-center justify-center py-1', className)}
      {...props}
    >
      <ChevronUp className='size-4' />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({ className, ...props }: SelectPrimitive.ScrollDownArrow.Props) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot='select-scroll-down-button'
      className={cn('flex items-center justify-center py-1', className)}
      {...props}
    >
      <ChevronDown className='size-4' />
    </SelectPrimitive.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectTrigger,
  SelectValue
};
