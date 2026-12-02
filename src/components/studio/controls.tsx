'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Terminal, Trash2 } from 'lucide-react';

import { cn } from '@/lib/utils';

import { CopyAction } from './copy-action';
import { ColorPickerPanel } from './color-picker';
import { ControlGroup } from './studio-chrome';
import { buildAgentPrompt } from './copy-prompt';
import { generateThemeCss } from './export-css';
import { PRESETS } from './presets';
import {
  deleteSavedPreset,
  readSavedPresets,
  resolveSavedPreset,
  saveCurrentPreset,
  type SavedPreset
} from './saved-presets';
import {
  applyPreset,
  dirtyControls,
  flatteningEngaged,
  normalizeHex,
  previewWrites,
  radiusWrites,
  revertControl,
  setColor,
  setDir,
  setMode,
  setRadius,
  type StudioTheme,
  type TokenKey
} from './theme-state';
import { StudioSlider } from './studio-slider';
import { contrastGrade, contrastRatio, nudgeToContrast, pairsForToken } from './contrast';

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
  onChange,
  hideLabel = false
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  hideLabel?: boolean;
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
    <div className={hideLabel ? undefined : 'space-y-1.5'}>
      {!hideLabel && <SectionLabel>{label}</SectionLabel>}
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
    the shipped presets follow. Reads the TUNED half — per-theme storage
    means the other may not exist. */
function savedChips(preset: SavedPreset): [string, string] {
  const half = preset.tokens[preset.tunedMode] ?? preset.tokens.light ?? preset.tokens.dark ?? {};
  return [half['--primary'] ?? '#888888', half['--orb-color-a'] ?? '#aaaaaa'];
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
              {theme.edited ? ' · edited' : ''}
            </span>
            <span className='text-muted-foreground block truncate text-[11px]'>
              {active
                ? `${active.blurb} · r${active.radius}`
                : activeSaved
                  ? `yours · ${activeSaved.tunedMode} · r${activeSaved.radius}`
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
                    isActive && !theme.edited && 'bg-foreground/[0.04]'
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
                          applyPreset(
                            preset.id,
                            preset.radius,
                            resolveSavedPreset(preset),
                            preset.elevation
                          );
                          close();
                        }}
                        className={cn(
                          'hover:bg-muted/60 active:bg-muted flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-start transition-colors focus-visible:outline-none',
                          'focus-visible:bg-muted/60 focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:ring-inset',
                          isActive && !theme.edited && 'bg-foreground/[0.04]'
                        )}
                      >
                        <PresetChips chips={savedChips(preset)} />
                        <span className='min-w-0 flex-1'>
                          <span className='block truncate text-[13px] font-medium'>
                            {preset.name}
                          </span>
                          <span className='text-muted-foreground block truncate text-[11px]'>
                            yours · tuned in {preset.tunedMode} · r{preset.radius}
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
              <p className='text-muted-foreground px-1 pt-1 text-[10px] leading-4'>
                Saves the {theme.mode} values you tuned — the other side rides along only when you
                tuned it too.
              </p>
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
/*  Radius — the studio slider's first seat. Gesture discipline: the drag    */
/*  previews imperatively (wall tracks the pointer, zero React commits),     */
/*  the commit lands at release or keypress.                                 */
/* ------------------------------------------------------------------------ */

export function RadiusControl({ theme }: { theme: StudioTheme }) {
  const engaged = flatteningEngaged(theme.radius);
  const dirty = dirtyControls(theme);
  return (
    <div className='space-y-1.5'>
      <SectionLabel>Shape — radius</SectionLabel>
      <StudioSlider
        label='Corner radius'
        value={theme.radius}
        min={0}
        max={16}
        step={1}
        unit='px'
        baseValue={theme.base?.radius}
        dirty={dirty?.radius ?? false}
        onPreview={(value) => previewWrites(radiusWrites(value))}
        onCommit={setRadius}
      />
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
        {' Drag, use arrows (shift ×10, alt ÷10), click the value to type, double-click to reset.'}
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

/**
 * The live contrast badge — nobody in this tool class has it. Every ink
 * token shows its WCAG ratio against the surface it actually reads on,
 * recomputed live from the token truth: AA at 4.5, AAA at 7, failing in the
 * destructive ink. Clicking a failing or weak badge AUTO-FIXES: the ink
 * walks its lightness axis (hue and saturation untouched) to the minimal
 * change that passes AA — one history step, fully undoable.
 */
function ContrastBadge({ token, colors }: { token: TokenKey; colors: Partial<Record<TokenKey, string>> }) {
  const pairs = pairsForToken(token);
  if (!pairs.length) return null;

  /* Worst pairing wins — one illegible pairing is one too many. `surface`
     carries the pairing's TOKEN, not its value: the fix lookup keys back
     into the token table through it. */
  let worst: { ratio: number; surface: string; hint: string } | null = null;
  for (const pair of pairs) {
    const ink = colors[pair.ink as TokenKey];
    const surface = colors[pair.surface as TokenKey];
    if (!ink || !surface) continue;
    const ratio = contrastRatio(ink, surface);
    if (ratio === null) continue;
    if (!worst || ratio < worst.ratio) worst = { ratio, surface: pair.surface, hint: pair.hint };
  }
  if (!worst) return null;

  const grade = contrastGrade(worst.ratio);
  const failing = worst.ratio < 4.5;
  const ink = colors[token];
  const surfaceValue = worst.surface ? colors[worst.surface as TokenKey] : undefined;
  const fixed =
    failing && ink && surfaceValue ? nudgeToContrast(ink, surfaceValue, 4.5) : null;
  const fixedRatio = fixed && surfaceValue ? contrastRatio(fixed, surfaceValue) : null;

  return (
    <button
      type='button'
      data-slot='studio-contrast'
      data-grade={grade}
      disabled={!fixed || fixed === ink}
      title={
        failing
          ? fixed && fixed !== ink
            ? `${worst.ratio.toFixed(2)}:1 ${worst.hint} — click to fix toward AA${
                fixedRatio ? ` (→ ${fixedRatio.toFixed(2)}:1)` : ''
              }`
            : `${worst.ratio.toFixed(2)}:1 ${worst.hint} — below AA`
          : `${worst.ratio.toFixed(2)}:1 ${worst.hint} — ${grade}`
      }
      aria-label={
        failing && fixed && fixed !== ink
          ? `Contrast ${worst.ratio.toFixed(2)} to 1, below AA. Activate to auto-fix.`
          : `Contrast ${worst.ratio.toFixed(2)} to 1, grade ${grade}`
      }
      onClick={() => {
        if (fixed && fixed !== ink) setColor(token, fixed);
      }}
      className={cn(
        'focus-visible:ring-ring/50 inline-flex h-4.5 shrink-0 items-center gap-0.5 px-1 font-mono text-[9px] tabular-nums transition-colors focus-visible:ring-2 focus-visible:outline-none',
        grade === 'AAA' && 'text-[#4f6b2c] dark:text-[#a7c27a]',
        grade === 'AA' && 'text-muted-foreground',
        grade === 'AA-large' && 'text-[#8a5b0e] dark:text-[#e2b35a]',
        grade === 'fail' && 'text-destructive',
        failing && fixed && fixed !== ink && 'cursor-pointer underline decoration-dotted underline-offset-2 hover:bg-muted/60'
      )}
    >
      {worst.ratio.toFixed(1)}
      {grade === 'AAA' ? 'aa+' : grade === 'AA' ? 'aa' : grade === 'AA-large' ? 'lg' : '✕'}
    </button>
  );
}

function ColorField({
  token,
  value,
  theme,
  dirty
}: {
  token: TokenKey;
  value: string;
  theme: StudioTheme;
  dirty?: { from: string; to: string };
}) {
  // Draft state: while the user types an invalid or partial hex the field
  // keeps their text instead of snapping back; a valid value commits live.
  const [draft, setDraft] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const shown = draft ?? value;
  const valid = normalizeHex(shown) !== null;
  const rootRef = useRef<HTMLDivElement | null>(null);

  return (
    <div ref={rootRef} className='group relative flex items-center gap-1.5'>
      {/* The swatch — opens the picker. Rectangular translation of their
          disc: panel-colored body, paint inset when active, faint inset
          ring keeping pale colors visible. */}
      <button
        type='button'
        aria-label={`${token} — open color picker`}
        aria-expanded={pickerOpen}
        onClick={() => setPickerOpen((openState) => !openState)}
        className='border-foreground/15 bg-background focus-visible:ring-ring/50 relative size-[18px] shrink-0 cursor-pointer border transition-transform focus-visible:ring-2 focus-visible:outline-none hover:scale-105 active:scale-95'
        data-slot='studio-swatch'
      >
        <span aria-hidden='true' className='absolute inset-[1px] block' style={{ backgroundColor: value }} />
      </button>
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
      <ContrastBadge token={token} colors={theme.colors[theme.mode]} />
      {/* The dirty dot: diverged from the base preset. Click reverts —
          keyboard-reachable, AT-visible, undoable. */}
      {dirty && (
        <button
          type='button'
          aria-label={`Revert ${token} to ${dirty.from}`}
          title={`${dirty.from} → ${dirty.to} — click to revert`}
          data-slot='studio-dirty-revert'
          onClick={() => revertControl(token)}
          className='bg-primary hover:bg-primary-hover focus-visible:ring-ring/50 size-1.5 shrink-0 cursor-pointer transition-transform focus-visible:ring-2 focus-visible:outline-none hover:scale-125'
        />
      )}
      {pickerOpen && (
        <ColorPickerPanel
          value={value}
          onPreview={(hex) => previewWrites([[token, hex]])}
          onCommit={(hex) => {
            setColor(token, hex);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </div>
  );
}

export function ColorEditor({ theme }: { theme: StudioTheme }) {
  const colors = theme.colors[theme.mode];
  const dirty = dirtyControls(theme);
  return (
    <div className='space-y-2.5'>
      <SectionLabel>Colors — {theme.mode}</SectionLabel>
      {COLOR_GROUPS.map((group) => {
        const groupDirty = group.keys.filter((key) => dirty?.colors.has(key)).length;
        return (
          <ControlGroup
            key={group.label}
            label={group.label}
            count={group.keys.length}
            defaultOpen={group.defaultOpen}
            dirtyCount={groupDirty}
            onRevertAll={() => {
              for (const key of group.keys) {
                if (dirty?.colors.has(key)) revertControl(key);
              }
            }}
          >
            {group.keys.map((token) => (
              <ColorField
                key={token}
                token={token}
                value={colors[token] ?? '#000000'}
                theme={theme}
                dirty={dirty?.colors.get(token)}
              />
            ))}
          </ControlGroup>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Export                                                                   */
/* ------------------------------------------------------------------------ */

export function ExportPanel({ theme }: { theme: StudioTheme }) {
  const css = generateThemeCss(theme);
  const prompt = buildAgentPrompt(theme);
  const dirty = dirtyControls(theme);
  return (
    <div className='space-y-3'>
      <div className='space-y-1.5'>
        <SectionLabel>Export</SectionLabel>
        {/* The changes ledger — the honest diff against the base preset,
            in the export where a user decides whether the work is worth
            shipping. Libraries.dev cannot produce this line: they track
            nothing. */}
        {dirty && dirty.count > 0 && theme.base && (
          <p
            data-slot='studio-changes-ledger'
            className='text-muted-foreground font-mono text-[10px] leading-4 tabular-nums'
          >
            {dirty.count} change{dirty.count === 1 ? '' : 's'} from{' '}
            {theme.base.preset ?? 'the rolled theme'}
          </p>
        )}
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
