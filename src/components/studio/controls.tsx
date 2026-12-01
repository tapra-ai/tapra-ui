'use client';

import { useState } from 'react';

import { cn } from '@/lib/utils';
import { CopyButton } from '@/components/copy-button';

import { generateThemeCss } from './export-css';
import { PRESETS } from './presets';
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
/*  Small chrome pieces — the studio itself speaks rectangular hairlines     */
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
/*  Presets                                                                  */
/* ------------------------------------------------------------------------ */

export function PresetRow({ theme }: { theme: StudioTheme }) {
  return (
    <div className='space-y-2'>
      <SectionLabel>Preset</SectionLabel>
      <div className='grid grid-cols-1 gap-1.5' role='group' aria-label='Theme presets'>
        {PRESETS.map((preset) => {
          const active = theme.preset === preset.id;
          return (
            <button
              key={preset.id}
              type='button'
              aria-pressed={active}
              onClick={() => applyPreset(preset.id, preset.radius, preset.tokens)}
              className={cn(
                'group flex items-center gap-2.5 border px-2.5 py-2 text-start transition-colors focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none',
                active
                  ? 'border-foreground bg-foreground/[0.04]'
                  : 'border-border hover:border-foreground/40 hover:bg-muted/40'
              )}
            >
              <span className='flex shrink-0' aria-hidden='true'>
                {preset.chips.map((chip) => (
                  <span
                    key={chip}
                    className='border-background size-3.5 border first:me-[-5px]'
                    style={{ backgroundColor: chip }}
                  />
                ))}
              </span>
              <span className='min-w-0 flex-1'>
                <span className='block text-[13px] font-medium'>{preset.name}</span>
                <span className='text-muted-foreground block truncate text-[11px]'>
                  {preset.blurb} · r{preset.radius}
                </span>
              </span>
              {active && <span aria-hidden='true' className='bg-foreground size-1.5 shrink-0' />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Mode + direction toggles                                                 */
/* ------------------------------------------------------------------------ */

function Segmented<T extends string>({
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
  return (
    <div className='space-y-1.5'>
      <SectionLabel>{label}</SectionLabel>
      <div className='border-border flex border' role='group' aria-label={label}>
        {options.map((option) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              type='button'
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={cn(
                'flex-1 px-2 py-1.5 font-mono text-[11px] uppercase transition-colors focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none',
                active
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ScopeToggles({ theme }: { theme: StudioTheme }) {
  return (
    <div className='grid grid-cols-2 gap-3'>
      <Segmented
        label='Preview mode'
        value={theme.mode}
        options={[
          { value: 'light', label: 'light' },
          { value: 'dark', label: 'dark' }
        ]}
        onChange={setMode}
      />
      <Segmented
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
/*  Radius                                                                   */
/* ------------------------------------------------------------------------ */

export function RadiusControl({ theme }: { theme: StudioTheme }) {
  const engaged = flatteningEngaged(theme.radius);
  return (
    <div className='space-y-2'>
      <div className='flex items-baseline justify-between gap-3'>
        <SectionLabel>Radius</SectionLabel>
        <output htmlFor='studio-radius' className='font-mono text-[11px] tabular-nums' dir='ltr'>
          {theme.radius}px
        </output>
      </div>
      <input
        id='studio-radius'
        type='range'
        min={0}
        max={16}
        step={1}
        value={theme.radius}
        aria-label='Corner radius master, in pixels'
        onChange={(event) => setRadius(Number(event.target.value))}
        className='accent-primary focus-visible:ring-ring/50 h-1.5 w-full focus-visible:ring-2 focus-visible:outline-none'
      />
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

const COLOR_GROUPS: Array<{ label: string; keys: TokenKey[] }> = [
  {
    label: 'Surfaces',
    keys: ['--background', '--foreground', '--card', '--muted', '--muted-foreground', '--border']
  },
  { label: 'Brand', keys: ['--primary', '--primary-foreground', '--ring'] },
  {
    label: 'Voice layer',
    keys: [
      '--voice-user',
      '--voice-user-foreground',
      '--voice-agent',
      '--voice-agent-foreground',
      '--transcript-active'
    ]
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
    <div className='flex items-center gap-1.5'>
      <input
        type='color'
        value={normalizeHex(value) ?? '#000000'}
        aria-label={`${token} color picker`}
        onChange={(event) => {
          setDraft(null);
          setColor(token, event.target.value);
        }}
        className='border-border bg-background focus-visible:ring-ring/50 h-7 w-8 shrink-0 cursor-pointer border p-0.5 focus-visible:ring-2 focus-visible:outline-none'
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
          'w-[9ch] shrink-0 px-1 uppercase',
          !valid && 'border-destructive ring-destructive/30 ring-2'
        )}
      />
      <span
        className='text-muted-foreground min-w-0 flex-1 truncate font-mono text-[10px]'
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
      {COLOR_GROUPS.map((group) => (
        <fieldset key={group.label} className='space-y-2'>
          <legend className='sr-only'>{group.label} colors</legend>
          <SectionLabel>{group.label}</SectionLabel>
          <div className='space-y-1.5'>
            {group.keys.map((token) => (
              <ColorField key={token} token={token} value={colors[token] ?? '#000000'} />
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Export                                                                   */
/* ------------------------------------------------------------------------ */

export function ExportPanel({ theme }: { theme: StudioTheme }) {
  const css = generateThemeCss(theme);
  return (
    <div className='space-y-2'>
      <div className='flex items-center justify-between gap-3'>
        <SectionLabel>Export — paste into globals.css</SectionLabel>
        <CopyButton text={css} />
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
