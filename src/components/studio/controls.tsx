'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Plus, Terminal, Trash2 } from 'lucide-react';

import { cn } from '@/lib/utils';

import { buildAgentPrompt } from './copy-prompt';
import { generateThemeCss } from './export-css';
import { PRESETS } from './presets';
import {
  deleteSavedPreset,
  readSavedPresets,
  saveCurrentPreset,
  type SavedPreset
} from './saved-presets';
import {
  applyPreset,
  flatteningEngaged,
  normalizeHex,
  setColor,
  setDir,
  setMode,
  setRadius,
  type StudioTheme,
  type TokenKey
} from './theme-state';

/* ------------------------------------------------------------------------ */
/*  The studio chrome motion language — one canonical ease, lifted from      */
/*  libraries.dev's system discipline (their --nav-ease): every sliding or   */
/*  opening chrome element in the studio moves on cubic-bezier(0.22,1,0.36,1),*/
/*  written inline in the motion classes below. Open 200ms, close 120ms,     */
/*  pill slides 250ms. Reduced motion snaps everything — motion-reduce is    */
/*  class-applied everywhere, never inline (inline styles would beat it).    */
/* ------------------------------------------------------------------------ */

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className='text-muted-foreground font-mono text-[10px] tracking-[0.16em] uppercase'>
      {children}
    </p>
  );
}

const CONTROL_INPUT =
  'border-border bg-background text-foreground focus-visible:ring-ring/50 border px-2 py-1 font-mono text-[11px] transition-colors focus-visible:ring-2 focus-visible:outline-none';

/* ------------------------------------------------------------------------ */
/*  Sliding-pill segmented control                                            */
/*                                                                            */
/*  The pill SLIDES; it never fades. Text inversion rides Emil Kowalski's    */
/*  clip trick: the active layer carries the pill AND its inverted copy of   */
/*  the labels as one element, clip-pathed to the active cell. The clip      */
/*  values are pre-transform, so text and pill move in perfect lockstep —    */
/*  no ghosting, no color transition lagging behind geometry. Rectangular    */
/*  by decree: the studio's own chrome is Tapra-brand in every preset.       */
/* ------------------------------------------------------------------------ */

export function SlidingSegmented<T extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value)
  );
  const columns = `repeat(${options.length}, minmax(0, 1fr))`;
  /* The active layer never moves: its clip window does. clip-path insets
     interpolate as plain CSS transitions, so the visible pill glides across
     the bar while the labels beneath it are always the correct cell's text —
     text and pill are one clipped element, so they can never drift apart.
     The window animates 250ms on the canonical ease; reduced motion snaps. */
  const cellPct = 100 / options.length;
  const clip = `inset(0% ${100 - (activeIndex + 1) * cellPct}% 0% ${activeIndex * cellPct}%)`;

  return (
    <div className='space-y-1.5'>
      <SectionLabel>{label}</SectionLabel>
      <div
        role='group'
        aria-label={label}
        className='bg-muted/60 has-[:focus-visible]:ring-ring/50 relative border border-transparent transition-colors has-[:focus-visible]:ring-2'
      >
        {/* Inactive labels — always rendered in muted ink, interactive. */}
        <div className='relative z-10 grid' style={{ gridTemplateColumns: columns }}>
          {options.map((option) => (
            <button
              key={option.value}
              type='button'
              aria-pressed={option.value === value}
              onClick={() => onChange(option.value)}
              className={cn(
                'text-muted-foreground hover:text-foreground px-2 py-1.5 font-mono text-[11px] uppercase transition-colors focus-visible:outline-none',
                option.value === value && 'text-transparent hover:text-transparent'
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        {/* Active layer: pill + inverted labels, one clipped element. */}
        <div
          aria-hidden='true'
          className='bg-foreground text-background absolute inset-0 grid transition-[clip-path] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'
          style={{
            gridTemplateColumns: columns,
            clipPath: clip
          }}
        >
          {options.map((option) => (
            <span
              key={option.value}
              className='px-2 py-1.5 text-center font-mono text-[11px] uppercase'
            >
              {option.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ScopeToggles({ theme }: { theme: StudioTheme }) {
  return (
    <div className='grid grid-cols-2 gap-3'>
      <SlidingSegmented
        label='Mode'
        value={theme.mode}
        options={[
          { value: 'light', label: 'light' },
          { value: 'dark', label: 'dark' }
        ]}
        onChange={setMode}
      />
      <SlidingSegmented
        label='Direction'
        value={theme.dir}
        options={[
          { value: 'ltr', label: 'ltr' },
          { value: 'rtl', label: 'rtl' }
        ]}
        onChange={setDir}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Preset menu — a dropdown because eight complete presets outgrow any      */
/*  vertical list. The floating panel earns the studio's one deliberate      */
/*  elevation: layered shadows calibrated warm (never pure black on cream),  */
/*  entering at scale 0.97 on the canonical ease, leaving faster than it     */
/*  came. Content surfaces stay hairline-flat; floating chrome floats.       */
/* ------------------------------------------------------------------------ */

function PresetChips({ chips }: { chips: [string, string] }) {
  return (
    <span className='flex shrink-0' aria-hidden='true'>
      {chips.map((chip, index) => (
        <span
          key={chip}
          /* Two overlapping squares, no seam machinery: on the menu's uniform
             panel the color edge IS the separation — a border would only
             draw a visible ring around the trailing chip. */
          className={cn('size-3.5', index > 0 && 'ms-[-5px]')}
          style={{ backgroundColor: chip }}
        />
      ))}
    </span>
  );
}

/** The chip pair for a saved preset: primary then orb accent, same contract
    the shipped presets follow. */
function savedChips(preset: SavedPreset): [string, string] {
  return [
    preset.tokens.light['--primary'] ?? '#888888',
    preset.tokens.light['--orb-color-a'] ?? '#aaaaaa'
  ];
}

export function PresetMenu({ theme }: { theme: StudioTheme }) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [saved, setSaved] = useState<SavedPreset[]>([]);
  const [draftName, setDraftName] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);

  /* localStorage is client-only; read once mounted. Deleting a saved preset
     or saving a new one updates this state, not the store — the shelf is
     chrome, the theme is truth. */
  useEffect(() => {
    setSaved(readSavedPresets());
  }, []);

  const active = PRESETS.find((preset) => preset.id === theme.preset);
  const activeSaved = saved.find((preset) => preset.id === theme.preset);

  const close = () => {
    setOpen(false);
    setClosing(true);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setClosing(false), 120);
  };

  const openMenu = () => {
    window.clearTimeout(closeTimer.current);
    setClosing(false);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onDoc = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const save = () => {
    setSaved(saveCurrentPreset(theme, draftName));
    setDraftName('');
  };

  return (
    <div className='space-y-1.5'>
      <SectionLabel>Preset</SectionLabel>
      <div ref={rootRef} className='relative'>
        <button
          type='button'
          aria-haspopup='menu'
          aria-expanded={open}
          onClick={() => (open ? close() : openMenu())}
          className={cn(
            'border-border bg-background hover:border-foreground/40 focus-visible:ring-ring/50 flex w-full items-center gap-2.5 border px-2.5 py-2 text-start transition-colors focus-visible:ring-2 focus-visible:outline-none',
            open && 'border-foreground/50'
          )}
        >
          {active ? (
            <PresetChips chips={active.chips} />
          ) : activeSaved ? (
            <PresetChips chips={savedChips(activeSaved)} />
          ) : (
            <span className='flex shrink-0' aria-hidden='true'>
              <span className='border-muted-foreground/50 size-3.5 border border-dashed' />
            </span>
          )}
          <span className='min-w-0 flex-1'>
            <span className='block text-[13px] font-medium'>
              {active?.name ?? activeSaved?.name ?? 'Custom'}
            </span>
            <span className='text-muted-foreground block truncate text-[11px]'>
              {active
                ? `${active.blurb} · r${active.radius}`
                : activeSaved
                  ? `yours · r${activeSaved.radius}`
                  : 'your edits · unsaved'}
            </span>
          </span>
          <ChevronDown
            aria-hidden='true'
            className={cn(
              'text-muted-foreground size-3.5 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
              open && 'rotate-180'
            )}
          />
        </button>

        {(open || closing) && (
          <div
            role='menu'
            aria-label='Theme presets'
            data-state={open && !closing ? 'open' : 'closed'}
            className={cn(
              'border-border bg-background absolute inset-x-0 top-full z-40 mt-1 max-h-[min(60vh,460px)] overflow-y-auto border py-1',
              'ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none motion-reduce:data-[state=closed]:opacity-0',
              'transition-[opacity,transform] data-[state=closed]:pointer-events-none data-[state=closed]:scale-[0.98] data-[state=closed]:opacity-0',
              /* Open 200ms, close 120 — asymmetric inverses, the libraries.dev
                 duration pair adapted to the studio's chrome budget. */
              open && !closing ? 'duration-200' : 'duration-120'
            )}
            style={{
              transformOrigin: 'top center',
              /* Layered warm shadows: brown-black at low alpha over limestone,
                 never gray-black — the ring layer does the structural work,
                 the ambient layers do the floating. */
              boxShadow:
                '0 0 0 1px rgba(60, 42, 20, 0.05), 0 2px 6px rgba(60, 42, 20, 0.07), 0 12px 32px rgba(60, 42, 20, 0.12)'
            }}
          >
            {PRESETS.map((preset) => {
              const isActive = theme.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type='button'
                  role='menuitemradio'
                  aria-checked={isActive}
                  onClick={() => {
                    applyPreset(preset.id, preset.radius, preset.tokens, preset.elevation);
                    close();
                  }}
                  className={cn(
                    'hover:bg-muted/60 active:bg-muted flex w-full items-center gap-2.5 px-2.5 py-2 text-start transition-colors focus-visible:outline-none',
                    'focus-visible:bg-muted/60 focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:ring-inset',
                    isActive && 'bg-foreground/[0.04]'
                  )}
                >
                  <PresetChips chips={preset.chips} />
                  <span className='min-w-0 flex-1'>
                    <span className='block text-[13px] font-medium'>{preset.name}</span>
                    <span className='text-muted-foreground block truncate text-[11px]'>
                      {preset.blurb} · r{preset.radius}
                      {preset.elevation ? ' · elevated' : ''}
                    </span>
                  </span>
                  {isActive && (
                    <span aria-hidden='true' className='bg-foreground size-1.5 shrink-0' />
                  )}
                </button>
              );
            })}

            {/* The user's own shelf: saved snapshots, deletable. Sits below
                the shipped library with its own rule so the two never blur. */}
            {saved.length > 0 && (
              <>
                <div className='border-border mx-2 my-1 border-t' aria-hidden='true' />
                {saved.map((preset) => {
                  const isActive = theme.preset === preset.id;
                  return (
                    <div key={preset.id} className='flex items-center pe-1'>
                      <button
                        type='button'
                        role='menuitemradio'
                        aria-checked={isActive}
                        onClick={() => {
                          applyPreset(preset.id, preset.radius, preset.tokens, preset.elevation);
                          close();
                        }}
                        className={cn(
                          'hover:bg-muted/60 active:bg-muted flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-start transition-colors focus-visible:outline-none',
                          'focus-visible:bg-muted/60 focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:ring-inset',
                          isActive && 'bg-foreground/[0.04]'
                        )}
                      >
                        <PresetChips chips={savedChips(preset)} />
                        <span className='min-w-0 flex-1'>
                          <span className='block truncate text-[13px] font-medium'>
                            {preset.name}
                          </span>
                          <span className='text-muted-foreground block truncate text-[11px]'>
                            yours · r{preset.radius}
                            {preset.elevation ? ' · elevated' : ''}
                          </span>
                        </span>
                        {isActive && (
                          <span aria-hidden='true' className='bg-foreground size-1.5 shrink-0' />
                        )}
                      </button>
                      <button
                        type='button'
                        aria-label={`Delete preset ${preset.name}`}
                        onClick={() => setSaved(deleteSavedPreset(preset.id))}
                        className='text-muted-foreground/60 hover:text-destructive hover:bg-muted/60 focus-visible:ring-ring/50 inline-flex size-6 shrink-0 items-center justify-center transition-colors focus-visible:ring-2 focus-visible:outline-none active:scale-95'
                      >
                        <Trash2 className='size-3' aria-hidden='true' />
                      </button>
                    </div>
                  );
                })}
              </>
            )}

            {/* Save row: the shelf's only input. Kept inside the menu so the
                mental model stays one surface — the menu IS the preset shelf. */}
            <div className='border-border mx-2 mt-1 border-t pt-2 pb-1'>
              <div className='flex items-center gap-1.5 px-1'>
                <input
                  type='text'
                  value={draftName}
                  maxLength={40}
                  placeholder={theme.preset ? 'Save a copy as…' : 'Save current as…'}
                  aria-label='Save current theme as a preset'
                  onChange={(event) => setDraftName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      save();
                    }
                  }}
                  className='border-border bg-background focus-visible:ring-ring/50 h-7 min-w-0 flex-1 border px-2 text-[12px] transition-colors focus-visible:ring-2 focus-visible:outline-none'
                />
                <button
                  type='button'
                  onClick={save}
                  className='bg-foreground text-background focus-visible:ring-ring/50 inline-flex h-7 shrink-0 items-center gap-1 px-2.5 text-[12px] font-medium transition-opacity focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98]'
                >
                  <Plus className='size-3' aria-hidden='true' />
                  Save
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      <p className='text-muted-foreground text-[11px] leading-4'>
        {theme.preset
          ? 'A preset is a complete token truth — every surface, both modes, its elevation.'
          : 'Edited away from the preset — name it in the menu to keep it.'}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Radius — the tactile slider. Their Figma pattern adapted rectangular:    */
/*  a 32px block the fill grows inside, label riding the fill, value at      */
/*  the right in mono tabular-nums. The invisible native range stays on top  */
/*  for pointer, keyboard and screen readers — one control, no parallel      */
/*  accessibility tree.                                                      */
/* ------------------------------------------------------------------------ */

export function RadiusControl({ theme }: { theme: StudioTheme }) {
  const engaged = flatteningEngaged(theme.radius);
  const min = 0;
  const max = 16;
  const pct = ((theme.radius - min) / (max - min)) * 100;
  const fillRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  /* The fill is painted imperatively: dragging fires input events faster
     than a React commit, and the store commit already skips the wall — the
     control should not pay a render either for every pixel of the drag. */
  useLayoutEffect(() => {
    if (fillRef.current) fillRef.current.style.width = `${pct}%`;
  }, [pct]);

  return (
    <div className='space-y-1.5'>
      <SectionLabel>Shape — radius</SectionLabel>
      {/* The scale never mirrors: like media time, a numeric slider is a
          physical quantity — min stays on the left in every direction. */}
      <div
        dir='ltr'
        className='border-border bg-background has-[:focus-visible]:ring-ring/50 hover:bg-muted/30 relative flex h-8 items-center border transition-colors has-[:focus-visible]:ring-2'
      >
        <div
          ref={fillRef}
          aria-hidden='true'
          className='bg-foreground/[0.08] border-foreground/[0.06] absolute inset-y-0 start-0 border-e transition-[width] duration-75 motion-reduce:transition-none'
          style={{ width: `${pct}%` }}
        />
        <span className='pointer-events-none relative z-10 flex-1 truncate px-2.5 text-[12px] font-medium'>
          Corner radius
        </span>
        <output
          htmlFor='studio-radius'
          dir='ltr'
          className='text-muted-foreground pointer-events-none relative z-10 px-2.5 font-mono text-[11px] tabular-nums'
        >
          {theme.radius}px
        </output>
        <input
          ref={inputRef}
          id='studio-radius'
          type='range'
          min={min}
          max={max}
          step={1}
          value={theme.radius}
          aria-label='Corner radius master, in pixels'
          onChange={(event) => setRadius(Number(event.target.value))}
          className='absolute inset-0 h-full w-full cursor-pointer opacity-0 focus-visible:outline-none'
        />
      </div>
      <div className='flex justify-between px-0.5' dir='ltr' aria-hidden='true'>
        {[0, 4, 8, 12, 16].map((tick) => (
          <span key={tick} className='text-muted-foreground/60 font-mono text-[9px] tabular-nums'>
            {tick}
          </span>
        ))}
      </div>
      <p className='text-muted-foreground text-[11px] leading-4'>
        {engaged
          ? 'Below 2px the rectangular system engages: pill and thumb chrome flattens with the surfaces.'
          : 'Pill shapes stay pills — thumbs, badges and rails keep their full rounding.'}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Colors                                                                   */
/* ------------------------------------------------------------------------ */

const COLOR_GROUPS: Array<{ label: string; keys: TokenKey[]; defaultOpen?: boolean }> = [
  {
    label: 'Surfaces',
    keys: [
      '--background',
      '--foreground',
      '--card',
      '--card-foreground',
      '--popover',
      '--popover-foreground',
      '--muted',
      '--muted-foreground',
      '--border',
      '--input'
    ],
    defaultOpen: true
  },
  {
    label: 'Accents',
    keys: ['--secondary', '--secondary-foreground', '--accent', '--accent-foreground']
  },
  {
    label: 'Brand',
    keys: ['--primary', '--primary-foreground', '--primary-hover', '--primary-active', '--ring'],
    defaultOpen: true
  },
  {
    label: 'Destructive',
    keys: ['--destructive', '--destructive-foreground', '--destructive-tint']
  },
  {
    label: 'Voice layer',
    keys: [
      '--voice-user',
      '--voice-user-foreground',
      '--voice-agent',
      '--voice-agent-foreground',
      '--transcript-active'
    ],
    defaultOpen: true
  },
  { label: 'Orb', keys: ['--orb-color-a', '--orb-color-b'] }
];

function ColorField({ token, value }: { token: TokenKey; value: string }) {
  // Draft state: while the user types an invalid or partial hex the field
  // keeps their text instead of snapping back; a valid value commits live.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  const valid = normalizeHex(shown) !== null;

  return (
    <div className='group flex items-center gap-1.5'>
      <input
        type='color'
        value={normalizeHex(value) ?? '#000000'}
        aria-label={`${token} color picker`}
        onChange={(event) => {
          setDraft(null);
          setColor(token, event.target.value);
        }}
        className='border-border bg-background focus-visible:ring-ring/50 hover:border-foreground/40 h-7 w-8 shrink-0 cursor-pointer border p-0.5 transition-colors focus-visible:ring-2 focus-visible:outline-none active:scale-95'
      />
      <input
        type='text'
        value={shown}
        aria-label={`${token} hex value`}
        aria-invalid={!valid}
        spellCheck={false}
        dir='ltr'
        onChange={(event) => {
          const text = event.target.value;
          const normalized = normalizeHex(text);
          if (normalized) {
            setDraft(null);
            setColor(token, normalized);
          } else {
            setDraft(text);
          }
        }}
        onBlur={() => setDraft(null)}
        className={cn(
          CONTROL_INPUT,
          'w-[9ch] shrink-0 px-1 uppercase tabular-nums',
          !valid && 'border-destructive ring-destructive/30 ring-2'
        )}
      />
      <span
        className='text-muted-foreground group-hover:text-foreground/70 min-w-0 flex-1 truncate font-mono text-[10px] transition-colors'
        dir='ltr'
      >
        {token}
      </span>
    </div>
  );
}

export function ColorEditor({ theme }: { theme: StudioTheme }) {
  const colors = theme.colors[theme.mode];
  return (
    <div className='space-y-4'>
      <SectionLabel>Colors — {theme.mode}</SectionLabel>
      {COLOR_GROUPS.map((group) => (
        /* Native details/summary: disclosure behavior for free, keyboard and
           screen-reader correct, no state. The chevron mirrors the group's
           open state through the [open] selector — RTL-safe because it rotates,
           it never flips. */
        <details key={group.label} open={group.defaultOpen} className='group/details'>
          <summary className='hover:text-foreground focus-visible:ring-ring/50 flex cursor-pointer list-none items-center gap-1.5 py-0.5 transition-colors select-none focus-visible:ring-2 focus-visible:outline-none [&::-webkit-details-marker]:hidden'>
            <ChevronDown
              aria-hidden='true'
              className='text-muted-foreground size-3 shrink-0 -rotate-90 transition-transform duration-150 group-open/details:rotate-0 motion-reduce:transition-none rtl:-scale-x-100'
            />
            <span className='text-muted-foreground/80 font-mono text-[10px] tracking-[0.12em] uppercase'>
              {group.label}
            </span>
            <span className='text-muted-foreground/50 font-mono text-[9px]' aria-hidden='true'>
              {group.keys.length}
            </span>
          </summary>
          <div className='mt-2 space-y-1.5 pb-1'>
            {group.keys.map((token) => (
              <ColorField key={token} token={token} value={colors[token] ?? '#000000'} />
            ))}
          </div>
        </details>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Copy actions — the confirmation micro-interaction: label crossfades to   */
/*  the past participle with the check icon, the button flashes the success  */
/*  tint for a breath, then everything returns. Static cues always present:  */
/*  color, icon AND label change together.                                   */
/* ------------------------------------------------------------------------ */

function CopyAction({
  text,
  label,
  icon,
  className
}: {
  text: string;
  label: string;
  icon?: React.ReactNode;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  /* Icon swap per the better-ui contextual-icon recipe: both icons stay in
     the DOM, one absolutely positioned, and they cross-fade with scale
     0.25→1, opacity 0→1 and a 4px blur that clears — never a visibility
     toggle, so the swap reads as a morph rather than a cut. */
  const iconBox = (children: React.ReactNode, on: boolean) => (
    <span
      aria-hidden='true'
      className={cn(
        'inline-flex size-3.5 items-center justify-center transition-[transform,opacity,filter] duration-150 ease-out motion-reduce:transition-none',
        on ? 'scale-100 opacity-100 blur-none' : 'scale-[0.25] opacity-0 blur-[4px]'
      )}
    >
      {children}
    </span>
  );

  return (
    <button
      type='button'
      aria-label={copied ? 'Copied' : label}
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => setCopied(false), 1600);
        });
      }}
      className={cn(
        'border-border focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 border px-2.5 text-[12px] font-medium transition-[color,background-color,border-color,transform] focus-visible:ring-2 focus-visible:outline-none active:scale-[0.98]',
        copied
          ? 'border-transparent bg-[#e5ebd8] text-[#4f6b2c] dark:bg-[#252c19] dark:text-[#a7c27a]'
          : 'bg-background text-foreground hover:border-foreground/40',
        className
      )}
    >
      <span className='relative inline-flex size-3.5 items-center justify-center'>
        <span className='absolute inset-0'>{iconBox(<Check className='size-3.5' />, copied)}</span>
        <span className='absolute inset-0'>
          {iconBox(icon ?? <Copy className='size-3.5' />, !copied)}
        </span>
      </span>
      {copied ? 'Copied' : label}
    </button>
  );
}

/* ------------------------------------------------------------------------ */
/*  Export                                                                   */
/* ------------------------------------------------------------------------ */

export function ExportPanel({ theme }: { theme: StudioTheme }) {
  const css = generateThemeCss(theme);
  const prompt = buildAgentPrompt(theme);
  return (
    <div className='space-y-3'>
      <div className='space-y-1.5'>
        <SectionLabel>Export</SectionLabel>
        <div className='flex flex-wrap items-center gap-1.5'>
          <CopyAction text={css} label='Copy CSS' />
          {/* The agent-first export: one paste carrying install + theme +
              instruction, designed for Claude Code, Cursor and Codex — the
              2026 distribution channel. */}
          <CopyAction
            text={prompt}
            label='Copy prompt'
            icon={<Terminal className='size-3.5' aria-hidden='true' />}
          />
        </div>
        <p className='text-muted-foreground text-[11px] leading-4'>
          The prompt paste carries the install commands for every component on the wall, this exact
          CSS, and the instructions — built for coding agents.
        </p>
      </div>
      <div className='border-border bg-muted/30 max-h-72 overflow-auto border'>
        <pre
          data-slot='studio-export-css'
          className='p-3 font-mono text-[10.5px] leading-[1.5] whitespace-pre'
          dir='ltr'
        >
          {css}
        </pre>
      </div>
    </div>
  );
}
