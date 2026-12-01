'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';

import { cn } from '@/lib/utils';

import { ColorEditor, ExportPanel, PresetMenu, RadiusControl, ScopeToggles } from './controls';
import { buildAgentPrompt } from './copy-prompt';
import { tokenWrites, tokensSnapshot } from './export-css';
import { PRESETS, presetById } from './presets';
import { StudioWall } from './wall';
import {
  flatteningEngaged,
  getStudioTheme,
  initStudioTheme,
  registerThemeWriter,
  subscribeStudioTheme,
  surfaceSystemCss,
  type StudioTheme
} from './theme-state';

/* The store starts on the docs site's own look: the rectangular preset is
   the proof that the docs theme is itself just one token set. */
const initialPreset = presetById('tapra-rectangular') ?? PRESETS[0]!;
initStudioTheme({
  preset: initialPreset.id,
  mode: 'light',
  dir: 'ltr',
  radius: initialPreset.radius,
  elevation: initialPreset.elevation,
  colors: {
    light: { ...initialPreset.tokens.light },
    dark: { ...initialPreset.tokens.dark }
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

/**
 * The imperative half of the studio. Token commits write straight onto the
 * scope element's inline style — custom properties inherit, so every canvas
 * loop, every token-referencing utility and every voice surface inside
 * repaints on the same frame WITHOUT a React render. The writer fires once
 * per commit, outside React's scheduling entirely.
 */
function useImperativeScope(scopeRef: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const scope = scopeRef.current;
    if (!scope) return;
    return registerThemeWriter((theme: StudioTheme) => {
      for (const [token, value] of tokenWrites(theme)) {
        scope.style.setProperty(token, value);
      }
    });
  }, [scopeRef]);
}

/**
 * The workbench. One React subscription in the whole tree — the controls —
 * while the wall is mounted once and never re-rendered for a theme edit.
 */
export function ThemeStudio() {
  const theme = useSyncExternalStore(subscribeStudioTheme, getStudioTheme, getStudioTheme);
  const scopeRef = useRef<HTMLDivElement | null>(null);
  useImperativeScope(scopeRef);

  const surfaceCss = surfaceSystemCss('#studio-preview-scope', theme.radius, theme.elevation);
  const copyPrompt = buildAgentPrompt(theme);
  const flattening = flatteningEngaged(theme.radius);

  return (
    <div data-slot='studio-root' data-preset-defs={presetDefsJson()} data-copy-prompt={copyPrompt}>
      <div className='grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)] xl:gap-8'>
        {/* Control panel — studio chrome, theme-locked hairlines. */}
        <div className='space-y-5 lg:sticky lg:top-20 lg:self-start'>
          <PresetMenu theme={theme} />
          <ScopeToggles theme={theme} />
          <RadiusControl theme={theme} />
          <ColorEditor theme={theme} />
          <ExportPanel theme={theme} />
        </div>

        {/* The token scope: everything inside reads its theme off this
            element. `dark` carries its own class so previewing dark mode
            never touches the visitor's page theme. */}
        <div
          ref={scopeRef}
          id='studio-preview-scope'
          dir={theme.dir}
          data-slot='studio-preview-scope'
          data-preset={theme.preset ?? 'custom'}
          data-mode={theme.mode}
          data-radius={theme.radius}
          data-flattening={flattening ? 'true' : 'false'}
          data-elevation={theme.elevation ? 'true' : 'false'}
          className={cn(
            theme.mode === 'dark' && 'dark',
            'border-border bg-background text-foreground motion-reduce:transition-none border p-4 transition-colors duration-200 sm:p-5'
          )}
        >
          {/*
            One stable style node carries the surface system: shape flattening
            when the radius engages it (the inverse restore when it does not —
            the docs app's own preset flattens these slots at :root, so a
            rounded scope must win its pills back), plus the elevation layer
            when the preset carries one. Always mounted, so the verification
            script can overwrite through the DOM without ever fighting React
            over child removal.
            */}
          <style data-slot='studio-shape-system'>{surfaceCss}</style>
          <StudioWall />
        </div>
      </div>
    </div>
  );
}
