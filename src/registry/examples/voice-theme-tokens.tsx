'use client';

import { useState, type CSSProperties } from 'react';

export const demoMeta = [
  { id: 'tokens', title: 'The semantic layer, live', component: 'VoiceThemeTokens' }
];

interface TokenRow {
  token: string;
  meaning: string;
  swatch: 'fill' | 'pair';
  foreground?: string;
}

const VOICE_ROWS: TokenRow[] = [
  {
    token: '--voice-user',
    meaning: 'User bubble surface',
    swatch: 'pair',
    foreground: '--voice-user-foreground'
  },
  {
    token: '--voice-agent',
    meaning: 'Agent bubble surface',
    swatch: 'pair',
    foreground: '--voice-agent-foreground'
  },
  { token: '--voice-ring', meaning: 'Listening ring around voice controls', swatch: 'fill' },
  { token: '--voice-read', meaning: 'Read-receipt tint', swatch: 'fill' },
  {
    token: '--voice-accent',
    meaning: 'Selection / playing accent surfaces',
    swatch: 'pair',
    foreground: '--voice-accent-foreground'
  }
];

const TRANSCRIPT_ROWS: TokenRow[] = [
  { token: '--transcript-active', meaning: 'The playing word (karaoke frontier)', swatch: 'fill' },
  { token: '--transcript-tentative', meaning: 'Uncommitted recognition text', swatch: 'fill' },
  { token: '--transcript-match', meaning: 'Search match highlight', swatch: 'fill' },
  { token: '--transcript-corrected', meaning: 'Human correction underline', swatch: 'fill' },
  { token: '--transcript-confidence-low', meaning: 'Low-confidence honesty mark', swatch: 'fill' },
  {
    token: '--transcript-speaker-1…5',
    meaning: 'Diarized speaker lanes, hashed per id',
    swatch: 'fill'
  }
];

function Swatch({ row }: { row: TokenRow }) {
  return (
    <span
      aria-hidden='true'
      className='border-border inline-block size-7 shrink-0 rounded-md border'
      style={{
        backgroundColor: `var(${row.token}, var(--muted))`,
        color: row.foreground ? `var(${row.foreground}, var(--foreground))` : undefined
      }}
    >
      {row.swatch === 'pair' ? (
        <span className='grid h-full place-items-center text-[10px] font-bold'>Aa</span>
      ) : null}
    </span>
  );
}

function Row({ row }: { row: TokenRow }) {
  return (
    <div className='flex items-center gap-3 py-1.5'>
      <Swatch row={row} />
      <div className='min-w-0 flex-1'>
        <code dir='ltr' className='text-xs font-medium'>
          {row.token}
        </code>
        <p className='text-muted-foreground m-0 truncate text-xs'>{row.meaning}</p>
      </div>
    </div>
  );
}

/**
 * What installing the item does: writes the semantic voice layer as globals —
 * pure aliases over YOUR shadcn tokens, so the layer re-themes itself when
 * your brand changes. The demo below previews the layer live: every swatch
 * reads the token with the component fallback chain, exactly as the shipped
 * components do. Toggle the override to simulate a re-theme: one variable
 * moves every user-lane surface at once, which is the entire point.
 */
export function VoiceThemeTokens() {
  const [branded, setBranded] = useState(false);
  return (
    <div className='w-full max-w-xl space-y-4'>
      <div className='border-border flex items-center justify-between rounded-lg border p-3'>
        <div>
          <p className='m-0 text-sm font-medium'>Simulate a re-theme</p>
          <p className='text-muted-foreground m-0 text-xs'>
            --voice-user: var(--primary) → teal override, one write
          </p>
        </div>
        <button
          type='button'
          role='switch'
          aria-checked={branded}
          aria-label='Simulate re-theming the user lane'
          onClick={() => setBranded((value) => !value)}
          className='bg-muted data-[checked]:bg-primary relative h-5 w-9 rounded-full transition-colors'
          data-checked={branded || undefined}
        >
          <span
            className='bg-background absolute start-0.5 top-0.5 size-4 rounded-full shadow transition-transform data-[checked]:translate-x-4 rtl:data-[checked]:-translate-x-4'
            data-checked={branded || undefined}
          />
        </button>
      </div>
      <div
        className='border-border divide-border grid gap-0 divide-y rounded-lg border px-3 sm:grid-cols-2 sm:divide-x sm:divide-y-0'
        style={
          branded
            ? ({
                '--voice-user': 'oklch(0.6 0.12 195)',
                '--voice-user-foreground': 'white'
              } as CSSProperties)
            : undefined
        }
      >
        <div className='sm:pe-3'>
          <p className='text-muted-foreground pt-2 text-[11px] font-semibold tracking-widest uppercase'>
            Conversation lanes
          </p>
          {VOICE_ROWS.map((row) => (
            <Row key={row.token} row={row} />
          ))}
        </div>
        <div className='sm:ps-3'>
          <p className='text-muted-foreground pt-2 text-[11px] font-semibold tracking-widest uppercase'>
            Transcript honesty palette
          </p>
          {TRANSCRIPT_ROWS.map((row) => (
            <Row key={row.token} row={row} />
          ))}
        </div>
      </div>
      <div className='border-border bg-muted/60 rounded-lg border p-3'>
        <p className='text-muted-foreground m-0 text-xs leading-5'>
          Also in the item: <code dir='ltr'>--orb-color-a/b</code> aliased to your palette, and
          Tailwind utility registration (<code dir='ltr'>bg-voice-user</code>,{' '}
          <code dir='ltr'>text-transcript-active</code>…) for custom chrome. Installation is a
          visual no-op by design: every value mirrors the fallback chain the components already use,
          so nothing shifts until YOU re-point a token. The flip side matters more: this is the only
          sanctioned global-write surface — components never write globals themselves.
        </p>
      </div>
    </div>
  );
}
