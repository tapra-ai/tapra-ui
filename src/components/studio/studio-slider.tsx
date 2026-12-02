'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

/**
 * The studio's continuous control — the libraries.dev PgSlider anatomy
 * (their Figma pattern, `controls.tsx:238`), translated rectangular and
 * then beaten on the three axes they left open:
 *
 *   theirs                                                    ours
 *   ───────────────────────────────────────────────────────────────────
 *   value readout, not mono, not editable                     mono tabular-nums AND a click
 *                                                             opens a type-in field
 *   arrow keys at native step only                            shift ×10, alt ÷10
 *   no reset                                                  double-click restores the base
 *
 * The anatomy, exact: a 32px bar, the fill block growing inside it with a
 * 2px grab-hint edge bar (opacity 0 → 0.6 hover → 1 drag, 150ms), the label
 * riding the fill at left, the value at right in mono tabular-nums, the
 * invisible native range on top as the single control for pointer,
 * keyboard and AT — one element in the accessibility tree. Float dust never
 * reaches the label: snapped to step, re-rounded to 3 decimals.
 *
 * Gesture discipline: pointer drags move the fill imperatively and write
 * the wall through the preview channel; the one React commit lands at
 * gesture end. Keyboard presses are discrete commits by nature.
 */
export function StudioSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  baseValue,
  onPreview,
  onCommit,
  dirty
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  /** The base (preset) value — double-click restores it. Undefined when
      there is no base, in which case double-click does nothing. */
  baseValue?: number;
  onPreview: (value: number) => void;
  onCommit: (value: number) => void;
  dirty?: boolean;
}) {
  const snap = (raw: number) => {
    const snapped = Math.round(raw / step) * step;
    return Math.min(max, Math.max(min, Math.round(snapped * 1000) / 1000));
  };

  const inputRef = useRef<HTMLInputElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const valueRef = useRef<HTMLOutputElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const lastClickAt = useRef(0);
  const draggingRef = useRef(false);
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState('');
  const typeRef = useRef<HTMLInputElement | null>(null);

  const percent = (v: number) => ((v - min) / (max - min)) * 100;
  const display = (v: number) => `${v}${unit ?? ''}`;

  /* Imperative paint: the fill width, min-width and the readout move
     without React — the drag never waits for a commit. */
  const paint = (v: number) => {
    const pct = percent(v);
    if (fillRef.current) {
      fillRef.current.style.width = `${pct}%`;
      /* Their min-width: the fill never collapses below a visible block —
         but AT the floor it must vanish entirely, or a zeroed control
         reads as slightly filled. 26px above the floor, 0 at it. */
      fillRef.current.style.minWidth = v <= min ? '0px' : '26px';
    }
    if (valueRef.current) valueRef.current.textContent = display(v);
  };

  /* Sync from the committed value — covers undo, reverts and presets.
     During a drag the input already holds the pointer's value; writing it
     again is a no-op either way. */
  useLayoutEffect(() => {
    paint(value);
    if (inputRef.current) inputRef.current.value = String(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  useEffect(() => {
    if (typing) typeRef.current?.select();
  }, [typing]);

  const beginTypeIn = () => {
    setDraft(String(value));
    setTyping(true);
  };

  const commitTypeIn = () => {
    const parsed = Number.parseFloat(draft);
    if (Number.isFinite(parsed)) {
      const next = snap(parsed);
      paint(next);
      if (inputRef.current) inputRef.current.value = String(next);
      onCommit(next);
    }
    setTyping(false);
  };

  return (
    /* The scale never mirrors: like media time, a numeric slider is a
       physical quantity — min stays on the left in every direction. */
    <div
      ref={barRef}
      dir='ltr'
      data-slot='studio-slider'
      data-dragging={draggingRef.current ? 'true' : undefined}
      className={cn(
        'border-border bg-background has-[:focus-visible]:ring-ring/50 hover:bg-muted/40 group/slider relative flex h-8 items-center border transition-colors has-[:focus-visible]:ring-2',
        typing && 'bg-muted/40'
      )}
    >
      {/* Fill block: grows inside the bar, carries the grab hint at its
          edge. Painted imperatively — width is never a React prop. */}
      <div
        ref={fillRef}
        aria-hidden='true'
        className='bg-foreground/[0.07] group-active/slider:bg-foreground/[0.1] group-hover/slider:bg-foreground/[0.09] absolute inset-y-0 left-0 transition-colors'
        style={{ width: `${percent(value)}%`, minWidth: value <= min ? '0px' : '26px' }}
      >
        {/* The grab hint: 2px edge bar, opacity 0 → 0.6 hover → 1 drag,
            150ms — their exact choreography. */}
        <span
          className='bg-foreground/45 absolute inset-y-[6px] end-[5px] w-[2px] opacity-0 transition-opacity duration-150 group-hover/slider:opacity-60 group-active/slider:opacity-100 motion-reduce:transition-none'
          data-slot='studio-slider-grab'
        />
      </div>

      <span className='pointer-events-none relative z-10 flex-1 truncate ps-2.5 text-[12px] font-medium'>
        {label}
      </span>

      {/* The dirty dot: a 4px square in the editing ink, click reverts to
          the base value — its own button so the gesture is keyboard-
          reachable and AT-visible. Hidden entirely when clean. */}
      {dirty && baseValue !== undefined && (
        <button
          type='button'
          aria-label={`Revert ${label} to ${display(baseValue)}`}
          title={`Revert to ${display(baseValue)}`}
          data-slot='studio-dirty-revert'
          onClick={() => onCommit(baseValue)}
          className='bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 relative z-20 me-1 size-1.5 shrink-0 cursor-pointer transition-transform focus-visible:ring-2 focus-visible:outline-none hover:scale-125'
        />
      )}

      {typing ? (
        <input
          ref={typeRef}
          type='text'
          value={draft}
          inputMode='decimal'
          aria-label={`${label} value, typed`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitTypeIn}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitTypeIn();
            if (event.key === 'Escape') setTyping(false);
            event.stopPropagation();
          }}
          className='border-foreground/40 bg-background focus-visible:ring-ring/50 relative z-20 me-1.5 h-5.5 w-[7ch] border px-1 font-mono text-[11px] tabular-nums focus-visible:ring-1 focus-visible:outline-none'
        />
      ) : (
        /* The readout is a BUTTON: click (or Enter/Space) opens the type-
           in — the beat theirs doesn't have. It sits above the invisible
           range input, so its strip of the bar types instead of dragging. */
        <button
          type='button'
          tabIndex={-1}
          aria-label={`Edit ${label} by typing`}
          title='Click to type a value'
          onClick={(event) => {
            event.stopPropagation();
            beginTypeIn();
          }}
          className='relative z-20 me-0.5 cursor-text self-stretch px-2'
        >
          <output
            ref={valueRef}
            htmlFor={undefined}
            className='text-muted-foreground pointer-events-none font-mono text-[11px] tabular-nums'
          >
            {display(value)}
          </output>
        </button>
      )}

      {/* The native range — the single control for pointer, keyboard and
          screen readers, invisible over the bar. Inset end 34px: the
          readout strip types rather than scrubs. */}
      <input
        ref={inputRef}
        type='range'
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        aria-label={`${label}, in ${unit ?? 'units'}`}
        aria-valuetext={display(value)}
        onInput={(event) => {
          const next = snap(Number.parseFloat((event.target as HTMLInputElement).value));
          draggingRef.current = true;
          paint(next);
          onPreview(next);
        }}
        onChange={(event) => {
          const next = snap(Number.parseFloat((event.target as HTMLInputElement).value));
          draggingRef.current = false;
          paint(next);
          onCommit(next);
        }}
        onClick={() => {
          /* Double-click resets to the base — tracked manually because
             dblclick on range inputs is unreliable across engines. */
          const now = Date.now();
          if (now - lastClickAt.current < 380 && baseValue !== undefined) {
            const next = snap(baseValue);
            paint(next);
            if (inputRef.current) inputRef.current.value = String(next);
            onCommit(next);
          }
          lastClickAt.current = now;
        }}
        onKeyDown={(event) => {
          /* Arrow acceleration — shift ×10, alt ÷10 — intercepting before
             the native step so the control announces honestly. */
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          if (!event.shiftKey && !event.altKey) return;
          event.preventDefault();
          const direction = event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1;
          const magnitude = event.shiftKey ? step * 10 : step / 10;
          const next = snap(value + direction * magnitude);
          paint(next);
          if (inputRef.current) inputRef.current.value = String(next);
          onCommit(next);
        }}
        className='absolute inset-y-0 left-0 right-[34px] h-full w-[calc(100%-34px)] cursor-ew-resize opacity-0 focus-visible:outline-none'
      />
    </div>
  );
}
