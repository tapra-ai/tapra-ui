'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

import { rgbToHex, parseHexColor } from './contrast';
import { normalizeHex } from './theme-state';

/**
 * The studio's color picker — the libraries.dev panel mechanism (spectrum
 * canvas + hue strip + hex, their jakubantalik.com port) as the floor, then
 * beaten on every axis they left open:
 *
 * - ALPHA. Their picker is HSV-only, hex-only, opaque-only. This one carries
 *   an alpha strip over a checkerboard and writes 8-digit hex when the
 *   channel drops below 1 — the contrast engine composites it honestly.
 * - KEYBOARD. Their canvas is pointer-only — a keyboard user cannot pick a
 *   color at all. Here the spectrum is a two-dimensional slider (arrows
 *   move saturation/brightness, shift accelerates), the hue and alpha
 *   strips are sliders proper, and hex+alpha fields take direct input.
 * - RECENTS. The last ten committed colors ride along as a swatch row with
 *   full arrow-key traversal (roving tabindex) — a tuner bouncing between
 *   two hues never re-types.
 * - GESTURE DISCIPLINE. Drags repaint canvas and cursors imperatively and
 *   write the wall through the preview channel — React commits land once,
 *   at gesture end, exactly the scrub-bar contract. Zero renders per frame.
 */

/* ------------------------------------------------------------------------ */
/*  HSV math — the naive 1978 kind, same as theirs: honest for a picker,     */
/*  where perceptual uniformity matters less than a stable, learnable        */
/*  geometry. Contrast math (the part that must be correct) is WCAG-exact    */
/*  and lives in contrast.ts.                                                */
/* ------------------------------------------------------------------------ */

interface Hsva {
  h: number;
  s: number;
  v: number;
  a: number;
}

function hsvToRgb(h: number, sat: number, v: number): [number, number, number] {
  const i = Math.floor(h / 60) % 6;
  const f = h / 60 - Math.floor(h / 60);
  const pC = v * (1 - sat);
  const q = v * (1 - f * sat);
  const t = v * (1 - (1 - f) * sat);
  const pick: Array<[number, number, number]> = [
    [v, t, pC],
    [q, v, pC],
    [pC, v, t],
    [pC, q, v],
    [t, pC, v],
    [v, pC, q]
  ];
  const [r, g, b] = pick[i]!;
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const sat = max === 0 ? 0 : d / max;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s: sat, v: max };
}

function hsvaToHex(hsva: Hsva): string {
  const [r, g, b] = hsvToRgb(hsva.h, hsva.s, hsva.v);
  return rgbToHex({ r, g, b, a: hsva.a });
}

function hexToHsva(hex: string): Hsva | null {
  const rgba = parseHexColor(hex);
  if (!rgba) return null;
  const { h, s, v } = rgbToHsv(rgba.r, rgba.g, rgba.b);
  return { h, s, v, a: rgba.a };
}

/* ------------------------------------------------------------------------ */
/*  Recents — the last ten committed colors, persisted. Written on commit    */
/*  (never during a drag), read once at panel open.                          */
/* ------------------------------------------------------------------------ */

const RECENTS_KEY = 'tapra:ui-studio:recent-colors';
const RECENTS_MAX = 10;

export function readRecentColors(): string[] {
  try {
    const raw = localStorage.getItem(RECENTS_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string').slice(0, RECENTS_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecentColor(hex: string) {
  try {
    const normalized = normalizeHex(hex);
    if (!normalized) return;
    const list = [normalized, ...readRecentColors().filter((c) => c !== normalized)].slice(0, RECENTS_MAX);
    localStorage.setItem(RECENTS_KEY, JSON.stringify(list));
  } catch {
    /* Storage blocked — recents degrade to session-only, silently. */
  }
}

/* ------------------------------------------------------------------------ */
/*  Swatch — the selected-state mechanism, translated rectangular: theirs    */
/*  is a 26px disc whose paint insets on selection so a 2px ring of its own  */
/*  color appears behind a panel-colored gap. Ours is a square — same        */
/*  anatomy, instant like a radio (animating the swap flashed, their words   */
/*  and ours), the faint inset ring keeping pale colors visible. Arrow keys  */
/*  traverse the row: roving tabindex, the radio-group contract.             */
/* ------------------------------------------------------------------------ */

export function SwatchRow({
  colors,
  value,
  onPick,
  label
}: {
  colors: string[];
  value: string;
  onPick: (hex: string) => void;
  label: string;
}) {
  const normalizedValue = normalizeHex(value);
  const selectedIndex = colors.findIndex((c) => normalizeHex(c) === normalizedValue);
  const [focusIndex, setFocusIndex] = useState(Math.max(0, selectedIndex));
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  /* Keep roving focus aligned when the value changes externally. */
  useEffect(() => {
    if (selectedIndex >= 0) setFocusIndex(selectedIndex);
  }, [selectedIndex]);

  const move = (index: number) => {
    const clamped = (index + colors.length) % colors.length;
    setFocusIndex(clamped);
    refs.current[clamped]?.focus();
  };

  return (
    <div role='radiogroup' aria-label={label} className='flex flex-wrap gap-1.5' dir='ltr'>
      {colors.map((color, index) => {
        const selected = normalizeHex(color) === normalizedValue;
        return (
          <button
            key={color}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type='button'
            role='radio'
            aria-checked={selected}
            aria-label={color}
            tabIndex={index === focusIndex ? 0 : -1}
            data-active={selected ? 'true' : undefined}
            onClick={() => {
              setFocusIndex(index);
              onPick(color);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault();
                move(index + 1);
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault();
                move(index - 1);
              }
            }}
            /* 18px squares, panel-colored body; paint lives on ::before via
               box-shadow tricks — implemented with nested spans here because
               Tailwind cannot express inset-copy pseudos generically. The
               anatomy is identical to theirs: selected = paint insets 2px
               and the outer copy appears → color ring, panel gap, inner dot. */
            className={cn(
              'focus-visible:ring-ring/60 relative size-[18px] shrink-0 cursor-pointer transition-transform focus-visible:ring-2 focus-visible:outline-none active:scale-90',
              'bg-background'
            )}
            style={{ boxShadow: selected ? `0 0 0 2px ${color}` : undefined }}
          >
            <span
              aria-hidden='true'
              className='border-foreground/15 absolute block border'
              style={{
                backgroundColor: color,
                inset: selected ? 3 : 0
              }}
            />
          </button>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  The picker panel                                                          */
/* ------------------------------------------------------------------------ */

function keyStep(event: React.KeyboardEvent, base: number): number {
  return event.shiftKey ? base * 5 : base;
}

const SPEC_W = 196;
const SPEC_H = 132;
const STRIP_W = 196;
const STRIP_H = 12;

export function ColorPickerPanel({
  value,
  onPreview,
  onCommit,
  onClose
}: {
  value: string;
  /** Live write during a gesture — the wall tracks without a React commit. */
  onPreview: (hex: string) => void;
  /** Gesture end — the one React commit, the one history step. */
  onCommit: (hex: string) => void;
  onClose: () => void;
}) {
  const initial = hexToHsva(value) ?? { h: 20, s: 0.8, v: 0.8, a: 1 };
  const hsvaRef = useRef<Hsva>(initial);
  const [, setCommitTick] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const specRef = useRef<HTMLCanvasElement | null>(null);
  const hueRef = useRef<HTMLCanvasElement | null>(null);
  const alphaRef = useRef<HTMLCanvasElement | null>(null);
  const specCursorRef = useRef<HTMLDivElement | null>(null);
  const hueCursorRef = useRef<HTMLDivElement | null>(null);
  const alphaCursorRef = useRef<HTMLDivElement | null>(null);
  const [hexText, setHexText] = useState(hsvaToHex(initial).replace('#', '').toUpperCase());
  const [alphaText, setAlphaText] = useState(String(Math.round(initial.a * 100)));
  const [recents, setRecents] = useState<string[]>([]);

  useEffect(() => {
    setRecents(readRecentColors());
  }, []);

  const currentHex = () => hsvaToHex(hsvaRef.current);

  /* ---- imperative painters: canvas and cursors move without React ---- */

  const drawSpectrum = () => {
    const canvas = specRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = `hsl(${hsvaRef.current.h}, 100%, 50%)`;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const white = ctx.createLinearGradient(0, 0, canvas.width, 0);
    white.addColorStop(0, 'rgba(255,255,255,1)');
    white.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = white;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const black = ctx.createLinearGradient(0, 0, 0, canvas.height);
    black.addColorStop(0, 'rgba(0,0,0,0)');
    black.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = black;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  const drawAlpha = () => {
    const canvas = alphaRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const hex = hsvaToHex({ ...hsvaRef.current, a: 1 });
    const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
    grad.addColorStop(0, 'transparent');
    grad.addColorStop(1, hex);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };

  const placeCursors = () => {
    const { h, s, v, a } = hsvaRef.current;
    if (specCursorRef.current) {
      specCursorRef.current.style.left = `${s * 100}%`;
      specCursorRef.current.style.top = `${(1 - v) * 100}%`;
    }
    if (hueCursorRef.current) {
      hueCursorRef.current.style.left = `${(h / 360) * 100}%`;
    }
    if (alphaCursorRef.current) {
      alphaCursorRef.current.style.left = `${a * 100}%`;
    }
  };

  const repaint = () => {
    drawSpectrum();
    drawAlpha();
    placeCursors();
  };

  useLayoutEffect(() => {
    repaint();
    const hue = hueRef.current;
    const ctx = hue?.getContext('2d');
    if (hue && ctx) {
      const grad = ctx.createLinearGradient(0, 0, hue.width, 0);
      for (let i = 0; i <= 6; i += 1) grad.addColorStop(i / 6, `hsl(${i * 60}, 100%, 50%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, hue.width, hue.height);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Sync readouts after keyboard/discrete commits. */
  const syncReadouts = () => {
    const hex = currentHex();
    setHexText(hex.replace('#', '').toUpperCase());
    setAlphaText(String(Math.round(hsvaRef.current.a * 100)));
  };

  /* ---- close contract: outside pointerdown, Escape ---- */
  useEffect(() => {
    const onDoc = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  /* Fixed positioning, measured: the panel lives inside the controls
     scroll column, whose overflow clips anything absolutely positioned.
     Fixed placement escapes the clip entirely — anchored below the field
     row, flipping above when the viewport runs out, clamped horizontally.
     Scroll (capture — the column's own scroll included) and resize
     re-anchor. Runs in useLayoutEffect: placed before first paint, no
     flash at the origin. Styles are written imperatively — zero React
     renders per scroll frame. */
  useLayoutEffect(() => {
    const panel = rootRef.current;
    const anchor = panel?.parentElement;
    if (!panel || !anchor) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const width = panel.offsetWidth || 220;
      const height = panel.offsetHeight || 340;
      let x = rect.left;
      x = Math.max(8, Math.min(x, window.innerWidth - width - 8));
      let y = rect.bottom + 6;
      if (y + height > window.innerHeight - 8 && rect.top - height - 6 > 8) {
        y = rect.top - height - 6;
      }
      y = Math.max(8, Math.min(y, window.innerHeight - height - 8));
      panel.style.left = `${x}px`;
      panel.style.top = `${y}px`;
    };
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
  }, []);

  /* ---- mutation core: mutate → repaint → preview, commit at gesture end ---- */

  const mutate = (patch: Partial<Hsva>, phase: 'drag' | 'commit' | 'discrete') => {
    Object.assign(hsvaRef.current, patch);
    repaint();
    const hex = currentHex();
    if (phase === 'drag') {
      onPreview(hex);
    } else {
      syncReadouts();
      onCommit(hex);
      pushRecentColor(hex);
      setRecents(readRecentColors());
      setCommitTick((tick) => tick + 1);
    }
  };

  const dragTrack =
    (pick: (event: PointerEvent | React.PointerEvent) => void) =>
    (event: React.PointerEvent) => {
      event.preventDefault();
      pick(event);
      const move = (ev: PointerEvent) => pick(ev);
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        /* Gesture end: the single commit. */
        mutate({}, 'commit');
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    };

  const pickSpectrum = (event: PointerEvent | React.PointerEvent) => {
    const wrap = specRef.current?.parentElement;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    mutate(
      {
        s: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
        v: Math.max(0, Math.min(1, 1 - (event.clientY - rect.top) / rect.height))
      },
      'drag'
    );
  };

  const pickHue = (event: PointerEvent | React.PointerEvent) => {
    const wrap = hueRef.current?.parentElement;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    mutate(
      { h: Math.max(0, Math.min(359.9, ((event.clientX - rect.left) / rect.width) * 360)) },
      'drag'
    );
  };

  const pickAlpha = (event: PointerEvent | React.PointerEvent) => {
    const wrap = alphaRef.current?.parentElement;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    mutate({ a: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) }, 'drag');
  };

  /* ---- keyboard: every surface the pointer has, the keyboard has ---- */

  const onSpectrumKey = (event: React.KeyboardEvent) => {
    const step = keyStep(event, 0.02);
    const { s, v } = hsvaRef.current;
    if (event.key === 'ArrowRight') mutate({ s: Math.min(1, s + step) }, 'discrete');
    else if (event.key === 'ArrowLeft') mutate({ s: Math.max(0, s - step) }, 'discrete');
    else if (event.key === 'ArrowUp') mutate({ v: Math.min(1, v + step) }, 'discrete');
    else if (event.key === 'ArrowDown') mutate({ v: Math.max(0, v - step) }, 'discrete');
    else return;
    event.preventDefault();
  };

  const onHueKey = (event: React.KeyboardEvent) => {
    const step = keyStep(event, 2);
    const { h } = hsvaRef.current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      mutate({ h: Math.min(359.9, h + step) }, 'discrete');
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      mutate({ h: Math.max(0, h - step) }, 'discrete');
    } else return;
    event.preventDefault();
  };

  const onAlphaKey = (event: React.KeyboardEvent) => {
    const step = keyStep(event, 0.01);
    const { a } = hsvaRef.current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      mutate({ a: Math.min(1, a + step) }, 'discrete');
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      mutate({ a: Math.max(0, a - step) }, 'discrete');
    } else return;
    event.preventDefault();
  };

  const commitHex = () => {
    const parsed = normalizeHex(hexText);
    if (!parsed) return;
    const hsva = hexToHsva(parsed);
    if (!hsva) return;
    hsvaRef.current = hsva;
    mutate({}, 'commit');
  };

  const commitAlphaText = () => {
    const parsed = Number.parseFloat(alphaText);
    if (!Number.isFinite(parsed)) return;
    mutate({ a: Math.max(0, Math.min(1, parsed / 100)) }, 'commit');
  };

  const { h, s, v, a } = hsvaRef.current;

  return (
    <div
      ref={rootRef}
      role='dialog'
      aria-label='Color picker'
      data-slot='studio-color-picker'
      className='border-border bg-background fixed z-50 w-[220px] border p-2.5'
      style={{
        boxShadow:
          '0 0 0 1px rgba(60, 42, 20, 0.05), 0 2px 6px rgba(60, 42, 20, 0.07), 0 12px 32px rgba(60, 42, 20, 0.12)'
      }}
      dir='ltr'
    >
      {/* Spectrum: saturation × brightness. Pointer drags; keyboard moves
          in 2% steps (10% with shift) — their canvas is pointer-only, this
          one is the full keyboard path they never built. */}
      <div
        className='focus-visible:ring-ring/60 relative cursor-crosshair focus-visible:ring-2 focus-visible:outline-none'
        onPointerDown={dragTrack(pickSpectrum)}
        role='slider'
        tabIndex={0}
        aria-label='Saturation and brightness'
        aria-valuetext={`saturation ${Math.round(s * 100)}%, brightness ${Math.round(v * 100)}%`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(s * 100)}
        onKeyDown={onSpectrumKey}
      >
        <canvas ref={specRef} width={SPEC_W} height={SPEC_H} aria-hidden='true' className='block h-[132px] w-full' />
        <div
          ref={specCursorRef}
          aria-hidden='true'
          className='pointer-events-none absolute size-3 -translate-x-1/2 -translate-y-1/2 border-2 border-white'
          style={{ boxShadow: '0 0 0 1px rgba(0,0,0,0.45), inset 0 0 0 1px rgba(0,0,0,0.2)' }}
        />
      </div>

      {/* Hue strip. */}
      <div
        className='focus-visible:ring-ring/60 relative mt-2 cursor-crosshair focus-visible:ring-2 focus-visible:outline-none'
        onPointerDown={dragTrack(pickHue)}
        role='slider'
        tabIndex={0}
        aria-label='Hue'
        aria-valuetext={`${Math.round(h)} degrees`}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(h)}
        onKeyDown={onHueKey}
      >
        <canvas ref={hueRef} width={STRIP_W} height={STRIP_H} aria-hidden='true' className='block h-3 w-full' />
        <div
          ref={hueCursorRef}
          aria-hidden='true'
          className='pointer-events-none absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 border border-white'
          style={{ boxShadow: '0 0 0 1px rgba(0,0,0,0.45)' }}
        />
      </div>

      {/* Alpha strip over the checkerboard — the channel they don't have. */}
      <div
        className='focus-visible:ring-ring/60 relative mt-2 cursor-crosshair focus-visible:ring-2 focus-visible:outline-none'
        onPointerDown={dragTrack(pickAlpha)}
        role='slider'
        tabIndex={0}
        aria-label='Alpha'
        aria-valuetext={`${Math.round(a * 100)}%`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(a * 100)}
        onKeyDown={onAlphaKey}
        style={{
          backgroundImage:
            'repeating-conic-gradient(rgba(0,0,0,0.18) 0% 25%, transparent 0% 50%)',
          backgroundSize: '8px 8px'
        }}
      >
        <canvas ref={alphaRef} width={STRIP_W} height={STRIP_H} aria-hidden='true' className='block h-3 w-full' />
        <div
          ref={alphaCursorRef}
          aria-hidden='true'
          className='pointer-events-none absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 border border-white'
          style={{ boxShadow: '0 0 0 1px rgba(0,0,0,0.45)' }}
        />
      </div>

      {/* Hex + alpha fields — both keyboard-operable by nature, both live
          in mono uppercase. */}
      <div className='mt-2 flex items-center gap-1.5'>
        <span className='text-muted-foreground font-mono text-[10px]' aria-hidden='true'>
          #
        </span>
        <input
          type='text'
          value={hexText}
          maxLength={8}
          spellCheck={false}
          aria-label='Hex color, 6 or 8 digits'
          onChange={(event) => setHexText(event.target.value)}
          onBlur={commitHex}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commitHex();
              onClose();
            }
          }}
          className='border-border bg-background focus-visible:ring-ring/50 h-6.5 w-[9ch] border px-1 font-mono text-[10px] uppercase tabular-nums focus-visible:ring-2 focus-visible:outline-none'
        />
        <input
          type='text'
          value={alphaText}
          maxLength={3}
          spellCheck={false}
          inputMode='numeric'
          aria-label='Alpha percent'
          onChange={(event) => setAlphaText(event.target.value)}
          onBlur={commitAlphaText}
          onKeyDown={(event) => {
            if (event.key === 'Enter') commitAlphaText();
          }}
          className='border-border bg-background focus-visible:ring-ring/50 h-6.5 w-[4ch] border px-1 font-mono text-[10px] tabular-nums focus-visible:ring-2 focus-visible:outline-none'
        />
        <span className='text-muted-foreground font-mono text-[10px]' aria-hidden='true'>
          %
        </span>
      </div>

      {/* Recents — full roving-tabindex traversal. */}
      {recents.length > 0 && (
        <div className='mt-2 space-y-1'>
          <span className='text-muted-foreground/80 font-mono text-[9px] tracking-[0.12em] uppercase'>
            recent
          </span>
          <SwatchRow
            colors={recents}
            value={currentHex()}
            label='Recent colors'
            onPick={(hex) => {
              const hsva = hexToHsva(hex);
              if (hsva) {
                hsvaRef.current = hsva;
                mutate({}, 'commit');
              }
            }}
          />
        </div>
      )}
    </div>
  );
}
