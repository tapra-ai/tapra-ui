'use client';

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X, SlidersHorizontal } from 'lucide-react';

import { cn } from '@/lib/utils';

import { ColorEditor, ExportPanel, PresetMenu, RadiusControl, ScopeToggles } from './controls';
import { StudioChromeStyles, useScrollFadeVertical } from './studio-chrome';
import { StageBar } from './stage-bar';
import { buildAgentPrompt } from './copy-prompt';
import { tokensSnapshot } from './export-css';
import { PRESETS, presetById } from './presets';
import { decodeStudioState, encodeStudioState, mergeOverBase } from './studio-url';
import { getMotionPref, initMotionPref, subscribeMotionPref } from './motion-pref';
import { StudioWall } from './wall';
import {
  applyTunable,
  dirtyControls,
  flatteningEngaged,
  getStudioTheme,
  initStudioTheme,
  radiusWrites,
  registerThemeWriter,
  setDir,
  setMode,
  subscribeStudioTheme,
  surfaceSystemCss,
  TOKEN_KEYS,
  type StudioTheme,
  type TokenKey
} from './theme-state';

/* The store starts on the docs site's own look: the rectangular preset is
   the proof that the docs theme is itself just one token set. */
const initialPreset = presetById('tapra-rectangular') ?? PRESETS[0]!;
initStudioTheme({
  preset: initialPreset.id,
  edited: false,
  mode: 'light',
  dir: 'ltr',
  radius: initialPreset.radius,
  elevation: initialPreset.elevation,
  colors: {
    light: { ...initialPreset.tokens.light },
    dark: { ...initialPreset.tokens.dark }
  },
  base: {
    preset: initialPreset.id,
    radius: initialPreset.radius,
    colors: {
      light: { ...initialPreset.tokens.light },
      dark: { ...initialPreset.tokens.dark }
    },
    elevation: initialPreset.elevation
  }
});

/**
 * Serialize the preset tables onto the studio root for the verification
 * script: `check-studio.mjs` reads this attribute and applies presets to the
 * live scope through the DOM — the exact mechanism a consumer's paste uses.
 * Elevation travels with each preset so the verifier's DOM-driven application
 * reproduces the preset byte-for-byte, shadows included.
 */
function presetDefsJson(): string {
  return JSON.stringify(
    PRESETS.map((preset) => ({
      id: preset.id,
      radius: preset.radius,
      elevation: preset.elevation,
      light: tokensSnapshot(preset.tokens, 'light'),
      dark: tokensSnapshot(preset.tokens, 'dark')
    }))
  );
}

/* ------------------------------------------------------------------------ */
/*  URL — the shareable tuning link. Read once before first paint, written   */
/*  back debounced on every commit; hashchange covers a link pasted into an  */
/*  already-open studio. Elevation serializes by reference to the shipped    */
/*  preset it came from; anything else degrades to flat honestly — colors    */
/*  and radius always survive exactly.                                       */
/* ------------------------------------------------------------------------ */

function elevationRefOf(theme: StudioTheme): string | null {
  if (!theme.elevation) return null;
  const byPreset = theme.base?.preset ? presetById(theme.base.preset) : undefined;
  if (byPreset?.elevation) return byPreset.id;
  /* A non-preset elevation (custom future state) cannot round-trip by
     reference; the honest degradation is flat. */
  for (const preset of PRESETS) {
    if (JSON.stringify(preset.elevation) === JSON.stringify(theme.elevation)) return preset.id;
  }
  return null;
}

function applyUrlHash(hash: string): boolean {
  const decoded = decodeStudioState(hash);
  if (!decoded) return false;
  const current = getStudioTheme();
  const basePreset = decoded.preset ? presetById(decoded.preset) : undefined;
  /* Delta reference: colors merge over the base preset when the link names
     one — everything else rides over the current state (a no-op for every
     key the link writes, and the link writes all 29 when base-less). */
  const reference = basePreset
    ? basePreset.tokens
    : { light: { ...current.colors.light }, dark: { ...current.colors.dark } };
  const merged = mergeOverBase(decoded, reference);
  const elevationPreset = decoded.elevationPreset ? presetById(decoded.elevationPreset) : undefined;
  const elevation = decoded.elevationPreset ? (elevationPreset?.elevation ?? null) : null;

  const tunable = {
    preset: basePreset ? decoded.preset : null,
    edited: false,
    radius: decoded.radius,
    colors: merged,
    elevation,
    base: basePreset
      ? {
          preset: decoded.preset,
          radius: decoded.radius,
          /* The base is the PRESET's truth, not the link's divergences —
             dirty tracking measures how far the link departs from it. */
          colors: {
            light: { ...basePreset.tokens.light },
            dark: { ...basePreset.tokens.dark }
          },
          elevation: basePreset.elevation
        }
      : {
          preset: null,
          radius: decoded.radius,
          colors: {
            light: { ...merged.light },
            dark: { ...merged.dark }
          },
          elevation
        }
  };
  applyTunable(
    { ...tunable, edited: basePreset ? editedAgainstBase(tunable) : false },
    'url-restore',
    'restored from link'
  );
  /* Mode and direction are viewpoint — applied outside history, after the
     tunable, so one pasted link restores the exact workbench. */
  const withView = getStudioTheme();
  if (withView.mode !== decoded.mode) setMode(decoded.mode);
  if (withView.dir !== decoded.dir) setDir(decoded.dir);
  return true;
}

/** Divergence test for the applied link: anything differing from the base
    means the shared tuning is an EDITED preset, ledger and all. */
function editedAgainstBase(tunable: {
  radius: number;
  colors: { light: Partial<Record<TokenKey, string>>; dark: Partial<Record<TokenKey, string>> };
  base: {
    radius: number;
    colors: { light: Partial<Record<TokenKey, string>>; dark: Partial<Record<TokenKey, string>> };
  } | null;
}): boolean {
  const base = tunable.base;
  if (!base) return false;
  if (base.radius !== tunable.radius) return true;
  for (const key of TOKEN_KEYS) {
    if (tunable.colors.light[key] !== base.colors.light[key]) return true;
    if (tunable.colors.dark[key] !== base.colors.dark[key]) return true;
  }
  return false;
}

/* ------------------------------------------------------------------------ */
/*  The control column — one component, two homes: the sticky desktop        */
/*  sidebar, or the phone's bottom sheet. Rendered ONCE so control state     */
/*  (folds, drafts, scroll) survives the breakpoint crossing.                */
/* ------------------------------------------------------------------------ */

function ControlsColumn({ theme }: { theme: StudioTheme }) {
  const scrollRef = useScrollFadeVertical<HTMLDivElement>();
  return (
    <div
      ref={scrollRef}
      data-slot='studio-controls-scroll'
      className='max-lg:max-h-[62dvh] max-lg:overflow-y-auto lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto'
    >
      <div className='space-y-5 px-0.5 max-lg:px-3 max-lg:pb-6'>
        <PresetMenu theme={theme} />
        <ScopeToggles theme={theme} />
        <RadiusControl theme={theme} />
        <ColorEditor theme={theme} />
        <ExportPanel theme={theme} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  One preview pane. Token writes land imperatively; the elevation block    */
/*  is pane-local because split mode shows both modes at once.               */
/* ------------------------------------------------------------------------ */

function PreviewPane({
  scopeRef,
  mode,
  dir,
  theme,
  split,
  editing
}: {
  scopeRef: React.RefObject<HTMLDivElement | null>;
  mode: 'light' | 'dark';
  dir: 'ltr' | 'rtl';
  theme: StudioTheme;
  split: boolean;
  /** True when this pane shows the mode currently being tuned — the split
      view's honest answer to "which half does the slider move". */
  editing: boolean;
}) {
  const flattening = flatteningEngaged(theme.radius);
  const motionPref = useSyncExternalStore(subscribeMotionPref, getMotionPref, () => 'system' as const);
  const id = mode === 'dark' ? 'studio-preview-scope-dark' : 'studio-preview-scope';
  const surfaceCss = surfaceSystemCss(`#${id}`, theme.elevation);

  return (
    <div
      ref={scopeRef}
      id={id}
      dir={dir}
      data-slot='studio-preview-scope'
      data-pane-mode={mode}
      data-preset={theme.preset ?? 'custom'}
      data-mode={mode}
      data-radius={flattening ? '0' : String(theme.radius)}
      data-flattening={flattening ? 'true' : 'false'}
      data-elevation={theme.elevation ? 'true' : 'false'}
      data-editing={split ? (editing ? 'true' : 'false') : undefined}
      data-motion={motionPref}
      className={cn(
        /* Explicit both ways: the scope writes its own tokens inline,
           but `dark:` UTILITIES inside the wall still key off the class
           chain — without `light`, a light-mode scope inside a dark
           page would render dark utilities through the html ancestor. */
        mode === 'dark' ? 'dark' : 'light',
        'border-border bg-background text-foreground motion-reduce:transition-none min-w-0 flex-1 border p-4 transition-colors duration-200 sm:p-5',
        /* The editing cue in split: a hairline in the editing ink at the
           pane's head — positional AND colored, never color-only. */
        split && editing && 'ring-ring/40 ring-1 ring-inset'
      )}
    >
      {/*
        One stable style node carries the surface system — the elevation
        layer when the preset carries one. Shape flattening is not part of
        this composition: the attribute contract above IS the shape decision.
        */}
      <style data-slot='studio-shape-system'>{surfaceCss}</style>
      {split && (
        <p className='text-muted-foreground mb-2 flex items-center gap-1.5 font-mono text-[9.5px] tracking-[0.14em] uppercase'>
          <span className={cn('size-1', editing ? 'bg-primary' : 'bg-border')} aria-hidden='true' />
          {mode}
          {editing ? ' · tuning' : ''}
        </p>
      )}
      <StudioWall />
    </div>
  );
}

function writeAll(element: HTMLElement | null, writes: Array<[string, string]>) {
  if (!element) return;
  for (const [token, value] of writes) {
    element.style.setProperty(token, value);
  }
}

/**
 * The imperative half of the studio. Token commits write straight onto the
 * scope elements' inline styles — custom properties inherit, so every canvas
 * loop, every token-referencing utility and every voice surface inside
 * repaints on the same frame WITHOUT a React render. In split mode each
 * pane receives its OWN mode's writes; previews (drag gestures) land on
 * whichever pane shows the mode being tuned.
 */
function useImperativeScopes(
  lightRef: React.RefObject<HTMLDivElement | null>,
  darkRef: React.RefObject<HTMLDivElement | null>,
  split: boolean
) {
  useEffect(() => {
    return registerThemeWriter((theme: StudioTheme, preview) => {
      if (preview) {
        /* Drag previews: colors hit the pane showing the tuned mode; radius
           writes (mode-independent) hit every pane. */
        writeAll(lightRef.current, preview);
        writeAll(darkRef.current, preview);
        return;
      }
      /* Committed truth: each pane gets its own mode's writes. In single
         mode only one pane is mounted — the refs answer null honestly. */
      const writesFor = (mode: 'light' | 'dark'): Array<[string, string]> => {
        const writes: Array<[string, string]> = [];
        const colors = theme.colors[mode];
        for (const key of TOKEN_KEYS) {
          const value = colors[key];
          if (value) writes.push([key, value]);
        }
        writes.push(...radiusWrites(theme.radius));
        return writes;
      };
      /* Committed truth: each pane gets its own mode's writes. Unmounted
         panes read null honestly — single mode mounts one. */
      writeAll(lightRef.current, writesFor('light'));
      writeAll(darkRef.current, writesFor('dark'));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [split]);
}

/**
 * The workbench. One React subscription in the whole tree — the controls —
 * while the wall is mounted once and never re-rendered for a theme edit.
 */
export function ThemeStudio() {
  const theme = useSyncExternalStore(subscribeStudioTheme, getStudioTheme, getStudioTheme);
  const lightRef = useRef<HTMLDivElement | null>(null);
  const darkRef = useRef<HTMLDivElement | null>(null);
  const [split, setSplit] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useImperativeScopes(lightRef, darkRef, split);

  /* Motion judging: restore the session override before the wall mounts —
     the matchMedia virtualization must exist before components subscribe. */
  useLayoutEffect(() => {
    initMotionPref();
  }, []);

  /* URL restore — once, before first paint. The SSR HTML renders the
     default state; a shared link's truth lands here, pre-paint, so the
     first visible frame is already the shared tuning. */
  useLayoutEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#s=')) {
      applyUrlHash(window.location.hash);
    }
  }, []);

  /* A link pasted into an already-open studio applies as one undoable
     step — exploring never destroys the work it replaced. */
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash.startsWith('#s=')) applyUrlHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /* Write-back: every commit re-serializes into the hash, debounced a
     breath so a drag's trailing commit is the only write. replaceState
     never fires hashchange — no loop. */
  useEffect(() => {
    let timer = 0;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const current = getStudioTheme();
        const basePreset = current.base?.preset ? presetById(current.base.preset) : undefined;
        /* Delta reference: only a resolvable preset halves the payload.
           Anything base-less encodes all 29 colors per side — correctness
           beats brevity. */
        const deltaRef = basePreset ? basePreset.tokens : { light: {}, dark: {} };
        const hash = encodeStudioState(current, deltaRef, elevationRefOf(current));
        if (window.location.hash !== hash) {
          window.history.replaceState(null, '', `${window.location.pathname}${hash}`);
        }
      }, 250);
    };
    const unsubscribe = subscribeStudioTheme(update);
    update();
    return () => {
      unsubscribe();
      window.clearTimeout(timer);
    };
  }, []);

  /* The sheet: inert + hidden while closed on phones, focus trapped while
     open, Escape/scrim close, trigger refocused. Desktop never sheets. */
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const mobile = window.matchMedia('(max-width: 1023px)');
    const apply = () => {
      const hidden = mobile.matches && !sheetOpen;
      sheet.toggleAttribute('inert', hidden);
      sheet.setAttribute('aria-hidden', hidden ? 'true' : 'false');
    };
    apply();
    mobile.addEventListener('change', apply);
    return () => mobile.removeEventListener('change', apply);
  }, [sheetOpen]);

  useEffect(() => {
    if (!sheetOpen) return;
    const sheet = sheetRef.current;
    const closeButton = sheet?.querySelector<HTMLButtonElement>('[data-slot="studio-sheet-close"]');
    closeButton?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSheetOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (event.key !== 'Tab' || !sheet) return;
      /* The focus trap: Tab cycles inside the sheet while it overlays. */
      const focusables = sheet.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"]), summary'
      );
      if (!focusables.length) return;
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sheetOpen]);

  const copyPrompt = buildAgentPrompt(theme);
  const dirty = dirtyControls(theme);

  return (
    <div data-slot='studio-root' data-preset-defs={presetDefsJson()} data-copy-prompt={copyPrompt}>
      <StudioChromeStyles />
      <StageBar theme={theme} split={split} onSplitChange={setSplit} />

      <div className='grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_300px] xl:gap-8'>
        {/* The preview — first in the DOM, so the wall greets both eyes and
            screen readers before the knobs. Split mode mounts both panes. */}
        <div className={cn('min-w-0', split && 'flex flex-col gap-4 xl:flex-row')}>
          {split ? (
            <>
              <PreviewPane
                scopeRef={lightRef}
                mode='light'
                dir={theme.dir}
                theme={theme}
                split={split}
                editing={theme.mode === 'light'}
              />
              <PreviewPane
                scopeRef={darkRef}
                mode='dark'
                dir={theme.dir}
                theme={theme}
                split={split}
                editing={theme.mode === 'dark'}
              />
            </>
          ) : (
            <PreviewPane
              scopeRef={theme.mode === 'dark' ? darkRef : lightRef}
              mode={theme.mode}
              dir={theme.dir}
              theme={theme}
              split={split}
              editing
            />
          )}
        </div>

        {/* The control column — the desktop sidebar, or the phone's bottom
            sheet. ONE render, one state; the breakpoint only repositions.
            Mobile: fixed bottom sheet sliding up on the canonical ease,
            scrim behind, focus trapped inside. Desktop: sticky ledger. */}
        <div
          ref={sheetRef}
          data-slot='studio-controls'
          data-open={sheetOpen ? 'true' : undefined}
          className={cn(
            'z-40 transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            /* Mobile sheet geometry: pinned to the bottom edge, full width,
               translated away while closed. */
            'max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:border-border max-lg:bg-background max-lg:border-t max-lg:pt-2',
            sheetOpen ? 'max-lg:translate-y-0' : 'max-lg:pointer-events-none max-lg:translate-y-full',
            /* Desktop: the sticky ledger column. */
            'lg:sticky lg:top-20 lg:self-start'
          )}
          style={{
            boxShadow: sheetOpen ? '0 -12px 40px rgba(60, 42, 20, 0.18)' : undefined
          }}
        >
          {/* Sheet grip + close — mobile chrome only. */}
          <div className='flex items-center justify-between px-3 pb-1.5 lg:hidden'>
            <span className='text-muted-foreground font-mono text-[10px] tracking-[0.14em] uppercase'>
              tune
            </span>
            <span className='bg-foreground/25 h-0.5 w-8' aria-hidden='true' />
            <button
              type='button'
              data-slot='studio-sheet-close'
              aria-label='Close tuning panel'
              onClick={() => {
                setSheetOpen(false);
                triggerRef.current?.focus();
              }}
              className='text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex size-6 items-center justify-center transition-colors focus-visible:ring-2 focus-visible:outline-none active:scale-95'
            >
              <X className='size-3.5' aria-hidden='true' />
            </button>
          </div>
          <ControlsColumn theme={theme} />
        </div>
      </div>

      {/* The scrim: behind the sheet, over the wall — mobile only, only
          while open. */}
      {sheetOpen && (
        <button
          type='button'
          aria-label='Close tuning panel'
          onClick={() => setSheetOpen(false)}
          className='fixed inset-0 z-30 cursor-default bg-black/35 lg:hidden'
          style={{ animation: 'none' }}
        />
      )}

      {/* The tune trigger — the phone's way in. Carries the dirty count so
          a closed sheet still says whether work is in flight. */}
      <button
        ref={triggerRef}
        type='button'
        data-slot='studio-tune-trigger'
        aria-label='Open tuning controls'
        aria-expanded={sheetOpen}
        onClick={() => setSheetOpen(true)}
        className={cn(
          'border-border bg-background text-foreground focus-visible:ring-ring/50 fixed end-3 bottom-3 z-30 inline-flex h-9 items-center gap-2 border px-3 text-[12px] font-medium shadow-[0_2px_10px_rgba(60,42,20,0.14)] transition-transform focus-visible:ring-2 focus-visible:outline-none active:scale-95 lg:hidden',
          sheetOpen && 'pointer-events-none translate-y-2 opacity-0'
        )}
      >
        <SlidersHorizontal className='size-3.5' aria-hidden='true' />
        tune
        {dirty && dirty.count > 0 && (
          <span
            className='bg-primary text-primary-foreground inline-flex h-4 min-w-4 items-center justify-center px-1 font-mono text-[9px] tabular-nums'
            aria-label={`${dirty.count} changes from preset`}
          >
            {dirty.count}
          </span>
        )}
      </button>
    </div>
  );
}
